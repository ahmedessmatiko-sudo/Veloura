// v6 integration tests — integrations, realtime, notifications, password lifecycle, AI setup.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'veloura-v6-'));
process.env.VELOURA_DATA_DIR = tmp;
process.env.VELOURA_ADMIN_USER = 'admin';
process.env.VELOURA_ADMIN_PASSWORD = 'test-pass';
process.env.VELOURA_LEAD_RATE_MAX = '1000';
process.env.VELOURA_RATE_MAX = '5000';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';

const { createServer } = await import('../server/index.js');
let server, base;
let adminToken, clientToken, clientEmail = 'v6@brand.com';
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  adminToken = (await post('/api/admin/login', { user: 'admin', password: 'test-pass' })).body.token;
  const reg = await post('/api/client/register', { fullName: 'V6 Tester', brand: 'V6 Brand', email: clientEmail, password: 'initial-pass-1' });
  clientToken = reg.body.token;
});
after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(tmp, { recursive: true, force: true }); });

const j = (p, opts) => fetch(base + p, opts).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const post = (p, data, headers = {}) => j(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });
const auth = (t) => ({ Authorization: 'Bearer ' + t });

test('integrations endpoint reports email, payments, ai and realtime', async () => {
  const { status, body } = await j('/api/admin/integrations', { headers: auth(adminToken) });
  assert.equal(status, 200);
  assert.ok(body.email && body.payments && body.ai && body.realtime);
  assert.equal(body.email.live, false); // no provider key in tests → demo outbox
  assert.equal(body.payments.provider, 'stripe');
  assert.ok(body.ai.providers.comfyui && body.ai.providers.mpt && body.ai.providers.fal);
});

test('AI setup guide exposes local + cloud engines and routing', async () => {
  const { status, body } = await j('/api/ai/admin/setup', { headers: auth(adminToken) });
  assert.equal(status, 200);
  assert.ok(body.providers.comfyui.setup.steps.length >= 3);
  assert.ok(body.providers.mpt.setup.steps.length >= 3);
  assert.ok(body.falModels.length >= 5);
  assert.equal(body.routing.aiProviderPreference, 'auto');
});

test('AI connection test: demo ok, unconfigured local reports helpful detail', async () => {
  const demo = await post('/api/ai/admin/test', { provider: 'demo' }, auth(adminToken));
  assert.equal(demo.body.ok, true);
  const comfy = await post('/api/ai/admin/test', { provider: 'comfyui' }, auth(adminToken));
  assert.equal(comfy.status, 200);
  assert.ok(typeof comfy.body.detail === 'string');
});

test('settings patch persists toggles and AI routing', async () => {
  const patched = await j('/api/admin/settings', { method: 'PATCH', headers: auth(adminToken), body: JSON.stringify({ messageAutoEmail: true, aiProviderPreference: 'local', comfyuiEnabled: true, comfyuiUrl: 'http://127.0.0.1:9999' }) });
  assert.equal(patched.body.settings.messageAutoEmail, true);
  assert.equal(patched.body.settings.aiProviderPreference, 'local');
  const got = await j('/api/admin/settings', { headers: auth(adminToken) });
  assert.equal(got.body.settings.comfyuiUrl, 'http://127.0.0.1:9999');
  // restore so routing tests below are unaffected
  await j('/api/admin/settings', { method: 'PATCH', headers: auth(adminToken), body: JSON.stringify({ aiProviderPreference: 'auto', comfyuiEnabled: false }) });
});

test('quote send captures a demo email in the outbox; resend works', async () => {
  const q = await post('/api/admin/quotes', { packageId: 'glow', clientEmail, brand: 'V6 Brand' }, auth(adminToken));
  assert.equal(q.status, 201);
  const sent = await post(`/api/admin/quotes/${q.body.id}/send`, {}, auth(adminToken));
  assert.equal(sent.body.status, 'sent');
  const outbox = await j('/api/admin/outbox', { headers: auth(adminToken) });
  assert.ok(outbox.body.messages.some((m) => m.kind === 'quote_sent' && m.to === clientEmail));
  const msg = outbox.body.messages.find((m) => m.kind === 'quote_sent');
  const resend = await post(`/api/admin/outbox/${msg.id}/resend`, {}, auth(adminToken));
  assert.equal(resend.body.ok, true);
});

test('client accepts quote with e-signature → project + deposit invoice', async () => {
  const quotes = await j('/api/client/quotes', { headers: auth(clientToken) });
  const sent = quotes.body.quotes.find((q) => q.status === 'sent');
  const acc = await post(`/api/client/quotes/${sent.id}/accept`, { signature: 'V6 Tester' }, auth(clientToken));
  assert.equal(acc.body.status, 'accepted');
  assert.ok(acc.body.projectId && acc.body.invoiceId);
  const detail = await j(`/api/client/quotes/${sent.id}`, { headers: auth(clientToken) });
  assert.equal(detail.body.acceptedBy, 'V6 Tester');
});

test('invoice print route renders branded HTML for the owning client', async () => {
  const inv = await j('/api/client/invoices', { headers: auth(clientToken) });
  const id = inv.body.invoices[0].id;
  const res = await fetch(`${base}/api/invoices/${id}/print?token=${clientToken}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('VELOURA') && html.includes('Invoice'));
  const anon = await fetch(`${base}/api/invoices/${id}/print`);
  assert.equal(anon.status, 401);
});

test('demo pay settles invoice and emails a receipt', async () => {
  const inv = await j('/api/client/invoices', { headers: auth(clientToken) });
  const due = inv.body.invoices.find((i) => i.status === 'due');
  const pay = await post(`/api/client/invoices/${due.id}/pay`, {}, auth(clientToken));
  assert.equal(pay.body.status, 'paid');
  assert.equal(pay.body.demo, true);
  const outbox = await j('/api/admin/outbox', { headers: auth(adminToken) });
  assert.ok(outbox.body.messages.some((m) => m.kind === 'invoice_paid'));
});

test('notifications: client and admin lists + mark read', async () => {
  const cn = await j('/api/client/notifications', { headers: auth(clientToken) });
  assert.ok(cn.body.notifications.length >= 1);
  assert.ok(cn.body.unread >= 1);
  const read = await post('/api/client/notifications/read', {}, auth(clientToken));
  assert.equal(read.body.unread, 0);
  const an = await j('/api/admin/notifications', { headers: auth(adminToken) });
  assert.ok(an.body.notifications.length >= 1);
});

test('password change then login with new password', async () => {
  const ch = await post('/api/client/password', { current: 'initial-pass-1', next: 'brand-new-pass-2' }, auth(clientToken));
  assert.equal(ch.body.ok, true);
  const bad = await post('/api/client/login', { email: clientEmail, password: 'initial-pass-1' });
  assert.equal(bad.status, 401);
  const good = await post('/api/client/login', { email: clientEmail, password: 'brand-new-pass-2' });
  assert.equal(good.status, 200);
  clientToken = good.body.token;
});

test('forgot/reset password lifecycle via emailed token', async () => {
  const forgot = await post('/api/client/forgot-password', { email: clientEmail });
  assert.equal(forgot.body.ok, true);
  const clients = JSON.parse(fs.readFileSync(path.join(tmp, 'clients.json'), 'utf8'));
  const c = clients.find((x) => x.email === clientEmail);
  assert.ok(c.resetToken && c.resetExpires > Date.now());
  const bad = await post('/api/client/reset-password', { token: 'wrong', password: 'another-pass-3' });
  assert.equal(bad.status, 400);
  const ok = await post('/api/client/reset-password', { token: c.resetToken, password: 'another-pass-3' });
  assert.equal(ok.body.ok, true);
  const login = await post('/api/client/login', { email: clientEmail, password: 'another-pass-3' });
  assert.equal(login.status, 200);
});

test('SSE events endpoint requires auth and streams for a valid token', async () => {
  const anon = await fetch(`${base}/api/events`);
  assert.equal(anon.status, 401);
  const res = await fetch(`${base}/api/events?token=${adminToken}`);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('content-type').includes('text/event-stream'));
  const reader = res.body.getReader();
  const { value } = await reader.read();
  assert.ok(new TextDecoder().decode(value).includes('hello'));
  await reader.cancel();
});

test('Stripe webhook rejects invalid signature, accepts a valid one', async () => {
  const payload = JSON.stringify({ type: 'checkout.session.completed', data: { object: { metadata: { invoiceId: 'nope' }, client_reference_id: 'nope' } } });
  const bad = await fetch(`${base}/api/webhooks/stripe`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=1,v1=deadbeef' }, body: payload });
  assert.equal(bad.status, 400);
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', 'whsec_test').update(`${t}.${payload}`).digest('hex');
  const good = await fetch(`${base}/api/webhooks/stripe`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${t},v1=${sig}` }, body: payload });
  assert.equal(good.status, 200);
  assert.equal((await good.json()).received, true);
});

test('client sessions persist across a simulated reload (store-backed)', async () => {
  const sessions = JSON.parse(fs.readFileSync(path.join(tmp, 'clientSessions.json'), 'utf8'));
  assert.ok(sessions.some((s) => s.token === clientToken));
});

// ---- v6.5 endpoint reconfiguration ----
test('providerUrl normalizes Alibaba video to origin and LLM to compatible-mode', async () => {
  const { providerUrl, resolveVideoModel, providerModel, providerEndpoint } = await import('../server/ai/config.js');
  const { patchSettings } = await import('../server/settings.js');
  await patchSettings({ providerUrls: { alibaba: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1', 'alibaba-llm': 'https://token-plan.maas.qwencloudapi.com' }, providerModels: { alibaba: 'wan2.6-t2v' } });
  assert.equal(providerUrl('alibaba'), 'https://token-plan.maas.qwencloudapi.com');
  assert.equal(providerUrl('alibaba-llm', 'llm'), 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1');
  assert.equal(providerEndpoint('alibaba'), 'https://token-plan.maas.qwencloudapi.com/api/v1/services/aigc/video-generation/video-synthesis');
  // classic wan2.x IDs can't run on a Token-Plan origin — effective model falls back
  assert.equal(providerModel('alibaba'), 'happyhorse-1.1-t2v');
  assert.equal(resolveVideoModel('alibaba', ''), 'happyhorse-1.1-t2v');
  assert.equal(resolveVideoModel('alibaba', 'happywan'), 'happywan');
  // on a pay-as-you-go origin the classic choice is honored
  await patchSettings({ providerUrls: { alibaba: 'https://dashscope.aliyuncs.com' }, providerModels: { alibaba: 'wan2.6-t2v' } });
  assert.equal(resolveVideoModel('alibaba', ''), 'wan2.6-t2v');
  // tidy up for later tests that share settings
  await patchSettings({ providerUrls: { alibaba: '', 'alibaba-llm': '' }, providerModels: { alibaba: '' } });
});

test('admin can edit a due invoice (label, amount, due date)', async () => {
  const projects = await j('/api/admin/projects', { headers: auth(adminToken) });
  const created = await post('/api/admin/invoices', { projectId: projects.body.projects[0].id, amount: 1000, label: 'Test balance' }, auth(adminToken));
  assert.equal(created.status, 201);
  const id = created.body.id;
  const patch = await j(`/api/admin/invoices/${id}`, { method: 'PATCH', headers: auth(adminToken), body: JSON.stringify({ label: 'Revised balance', amount: 4321, dueAt: '2027-01-15' }) });
  assert.equal(patch.status, 200);
  assert.equal(patch.body.invoice.label, 'Revised balance');
  assert.equal(patch.body.invoice.amount, 4321);
  const bad = await j(`/api/admin/invoices/${id}`, { method: 'PATCH', headers: auth(adminToken), body: JSON.stringify({ amount: -5 }) });
  assert.equal(bad.body.invoice.amount, 4321); // negative ignored
  const paid = await j(`/api/admin/invoices/${id}`, { method: 'PATCH', headers: auth(adminToken), body: JSON.stringify({ status: 'paid' }) });
  assert.equal(paid.status, 200);
  const locked = await j(`/api/admin/invoices/${id}`, { method: 'PATCH', headers: auth(adminToken), body: JSON.stringify({ label: 'Should not change' }) });
  assert.equal(locked.body.invoice.label, 'Revised balance'); // paid invoices are locked
});

test('admin client dossier returns related records and profile edits persist', async () => {
  const dossier = await j(`/api/admin/clients/${encodeURIComponent(clientEmail)}`, { headers: auth(adminToken) });
  assert.equal(dossier.status, 200);
  assert.ok(Array.isArray(dossier.body.quotes) && Array.isArray(dossier.body.projects) && Array.isArray(dossier.body.invoices));
  assert.equal(dossier.body.client.email, clientEmail);
  const patch = await j(`/api/admin/clients/${encodeURIComponent(clientEmail)}`, { method: 'PATCH', headers: auth(adminToken), body: JSON.stringify({ brand: 'V6 Renamed', phone: '+1 555 0100' }) });
  assert.equal(patch.body.client.brand, 'V6 Renamed');
  const again = await j(`/api/admin/clients/${encodeURIComponent(clientEmail)}`, { headers: auth(adminToken) });
  assert.equal(again.body.client.phone, '+1 555 0100');
  const missing = await j('/api/admin/clients/nobody@nowhere.test', { headers: auth(adminToken) });
  assert.equal(missing.status, 404);
});
