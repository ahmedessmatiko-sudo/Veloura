// API integration tests — run with: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate data dir BEFORE importing the server modules
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'veloura-test-'));
process.env.VELOURA_DATA_DIR = tmp;
process.env.VELOURA_ADMIN_USER = 'admin';
process.env.VELOURA_ADMIN_PASSWORD = 'test-pass';
// Raise submission limits for the test run (many leads created from one IP);
// the limiting behavior itself is covered by a dedicated test below.
process.env.VELOURA_LEAD_RATE_MAX = '1000';
process.env.VELOURA_RATE_MAX = '5000';
process.env.VELOURA_LOGIN_RATE_MAX = '1000';

const { createServer } = await import('../server/index.js');

let server, base;
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

const j = (p, opts) => fetch(base + p, opts).then(async (r) => ({ status: r.status, body: await r.json() }));
const post = (p, data, headers = {}) => j(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });

const validLead = {
  fullName: 'Test Person', email: 'test@brand.com', brand: 'Test Brand',
  packageId: 'glow', timeline: 'Within a month', budget: '$10,000 – $50,000',
  goals: 'Holiday campaign test', website: 'https://testbrand.com'
};

test('health endpoint responds', async () => {
  const { status, body } = await j('/api/health');
  assert.equal(status, 200);
  assert.equal(body.ok, true);
});

test('content endpoint returns all sections', async () => {
  const { status, body } = await j('/api/content');
  assert.equal(status, 200);
  assert.equal(body.packages.length, 4);
  assert.equal(body.calendar.length, 6);
  assert.ok(body.faqs.length >= 5);
  assert.ok(body.caseStudies.length >= 2);
});

test('package detail + 404', async () => {
  const ok = await j('/api/packages/glow');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.videos, 60);
  const bad = await j('/api/packages/nope');
  assert.equal(bad.status, 404);
});

test('estimate returns scope only — no prices leak', async () => {
  const { status, body } = await post('/api/estimate', { packageId: 'glow', standardWorkflow: true, adRights: true });
  assert.equal(status, 200);
  assert.equal(body.videos, 60);
  assert.equal(body.pricing, 'quote');
  assert.equal(body.workflow, 'Atelier Review');
  assert.equal(body.addons.length, 2);
  // no monetary fields anywhere in the public estimate
  const raw = JSON.stringify(body);
  assert.ok(!raw.includes('base') || !body.base);
  assert.equal(body.estimatedTotal, undefined);
  assert.ok(!/\$\d/.test(raw));
  for (const a of body.addons) assert.equal(a.amount, undefined);
});

test('public packages never expose internal costs', async () => {
  const { body } = await j('/api/packages');
  const raw = JSON.stringify(body);
  assert.ok(!raw.includes('baseCost'));
  assert.ok(!raw.includes('4900') && !raw.includes('13900') && !raw.includes('25900'));
  for (const p of body.packages) { assert.equal(p.priceFrom, null); assert.equal(p.perVideo, null); }
  const content = await j('/api/content');
  assert.ok(!JSON.stringify(content.body).includes('baseCost'));
});

test('estimate alt variant reduces videos', async () => {
  const { body } = await post('/api/estimate', { packageId: 'aurora', altVariant: true });
  assert.equal(body.videos, 106);
});

test('estimate rejects unknown package', async () => {
  const { status } = await post('/api/estimate', { packageId: 'zzz' });
  assert.equal(status, 400);
});

test('lead creation validates required fields', async () => {
  const { status, body } = await post('/api/leads', { fullName: 'X', email: 'bad', brand: '' });
  assert.equal(status, 422);
  assert.ok(body.fields.fullName && body.fields.email && body.fields.brand);
});

test('lead creation succeeds and lookup works', async () => {
  const created = await post('/api/leads', validLead);
  assert.equal(created.status, 201);
  assert.ok(created.body.id.startsWith('lead_'));
  const lookup = await j(`/api/leads/lookup?id=${created.body.id}&email=${encodeURIComponent(validLead.email)}`);
  assert.equal(lookup.status, 200);
  assert.equal(lookup.body.status, 'new');
  assert.equal(lookup.body.packageInterest, 'Lumière');
  const wrongEmail = await j(`/api/leads/lookup?id=${created.body.id}&email=other@x.com`);
  assert.equal(wrongEmail.status, 404);
});

test('honeypot silently drops bots', async () => {
  const { status, body } = await post('/api/leads', { ...validLead, company_fax: 'spam-bot' });
  assert.equal(status, 200);
  assert.equal(body.id, 'ignored');
});

test('admin routes require auth', async () => {
  const { status } = await j('/api/admin/leads');
  assert.equal(status, 401);
});

test('admin login rejects bad credentials', async () => {
  const { status } = await post('/api/admin/login', { user: 'admin', password: 'wrong' });
  assert.equal(status, 401);
});

test('admin full lifecycle: login, list, patch, note, stats, export, delete, logout', async () => {
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  assert.equal(login.status, 200);
  const auth = { Authorization: 'Bearer ' + login.body.token };

  const created = await post('/api/leads', { ...validLead, email: 'lifecycle@brand.com', brand: 'Lifecycle Co' });
  const id = created.body.id;

  const list = await j('/api/admin/leads?q=lifecycle', { headers: auth });
  assert.equal(list.status, 200);
  assert.equal(list.body.total, 1);

  const patched = await j('/api/admin/leads/' + id, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'qualified', note: 'Called the brand.' }) });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.status, 'qualified');
  assert.equal(patched.body.notes.length, 1);

  const badPatch = await j('/api/admin/leads/' + id, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'banana' }) });
  assert.equal(badPatch.status, 422);

  const stats = await j('/api/admin/stats', { headers: auth });
  assert.equal(stats.status, 200);
  assert.ok(stats.body.byStatus.qualified >= 1);

  const csv = await fetch(base + '/api/admin/export', { headers: auth });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const text = await csv.text();
  assert.ok(text.includes('Lifecycle Co'));

  const del = await j('/api/admin/leads/' + id, { method: 'DELETE', headers: auth });
  assert.equal(del.status, 200);
  const gone = await j('/api/admin/leads/' + id, { headers: auth });
  assert.equal(gone.status, 404);

  await post('/api/admin/logout', {}, auth);
  const afterLogout = await j('/api/admin/leads', { headers: auth });
  assert.equal(afterLogout.status, 401);
});

test('static pages served', async () => {
  for (const [p, marker] of [['/', 'VELOURA'], ['/dashboard', 'Client workspace'], ['/admin', 'Studio desk'], ['/nope', 'Not found']]) {
    const res = await fetch(base + p);
    const text = await res.text();
    assert.ok(text.includes(marker), `${p} should contain "${marker}"`);
    assert.equal(res.status, p === '/nope' ? 404 : 200);
  }
});

test('path traversal blocked', async () => {
  const res = await fetch(base + '/../server/config.js', { redirect: 'manual' });
  assert.ok([403, 404].includes(res.status));
});

test('invalid JSON body returns 400', async () => {
  const res = await fetch(base + '/api/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(res.status, 400);
});

// ---------- v2 features ----------

test('content includes testimonials and concierge services', async () => {
  const { body } = await j('/api/content');
  assert.ok(body.testimonials.length >= 3);
  assert.ok(body.conciergeServices.length >= 4);
  assert.equal(body.brand.name, 'VELOURA');
});

test('ROI endpoint returns reach scenarios without money', async () => {
  const { status, body } = await post('/api/roi', { packageId: 'glow', aov: 50, viewsPerVideo: 10000, cvr: 1 });
  assert.equal(status, 200);
  assert.equal(body.videos, 60);
  // expected: 60 * 10000 views * 1% = 6000 orders
  assert.equal(body.scenarios.expected.orders, 6000);
  assert.equal(body.scenarios.expected.views, 600000);
  assert.ok(body.scenarios.conservative.orders < body.scenarios.expected.orders);
  assert.ok(body.scenarios.strong.orders > body.scenarios.expected.orders);
  // no revenue/roas/spend fields exposed publicly
  assert.equal(body.scenarios.expected.revenue, undefined);
  assert.equal(body.scenarios.expected.roas, undefined);
  assert.equal(body.spend, undefined);
  assert.ok(body.disclaimer.includes('not a forecast'));
});

test('ROI clamps hostile inputs', async () => {
  const { body } = await post('/api/roi', { packageId: 'spark', aov: -5, viewsPerVideo: 1e12, cvr: 900 });
  assert.equal(body.inputs.aov, 5);
  assert.equal(body.inputs.viewsPerVideo, 500000);
  assert.equal(body.inputs.cvrPercent, 10);
});

test('lead scoring assigns score and priority', async () => {
  const hi = await post('/api/leads', { ...validLead, email: 'haute@brand.com', budget: '$100,000+', packageId: 'atelier', phone: '+15551234', marketingAccount: true, goals: 'A very detailed brief about our seasonal ambitions and product priorities for the coming quarter.' });
  assert.equal(hi.status, 201);
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const auth = { Authorization: 'Bearer ' + login.body.token };
  const detail = await j('/api/admin/leads/' + hi.body.id, { headers: auth });
  assert.ok(detail.body.score >= 70);
  assert.equal(detail.body.priority, 'haute');
  const lo = await post('/api/leads', { fullName: 'Lo Lead', email: 'lo@brand.com', brand: 'Lo Co', packageId: 'help-me-choose' });
  const loDetail = await j('/api/admin/leads/' + lo.body.id, { headers: auth });
  assert.ok(loDetail.body.score < 45);
  assert.equal(loDetail.body.priority, 'standard');
  // sort by score puts haute first
  const sorted = await j('/api/admin/leads?sort=score', { headers: auth });
  assert.ok(sorted.body.leads[0].score >= sorted.body.leads[sorted.body.leads.length - 1].score);
  // priority filter
  const hauteOnly = await j('/api/admin/leads?priority=haute', { headers: auth });
  assert.ok(hauteOnly.body.leads.every((l) => l.priority === 'haute'));
});

test('slots are future weekdays and booking flow works end-to-end', async () => {
  const slotsRes = await j('/api/slots');
  assert.equal(slotsRes.status, 200);
  assert.ok(slotsRes.body.slots.length > 0);
  for (const s of slotsRes.body.slots) {
    const d = new Date(s.slot);
    assert.ok(d.getTime() > Date.now());
    assert.ok(![0, 6].includes(d.getUTCDay()));
  }
  const lead = await post('/api/leads', { ...validLead, email: 'booking@brand.com', brand: 'Booking Co' });
  const slot = slotsRes.body.slots[0].slot;
  // wrong email rejected
  const bad = await post('/api/bookings', { leadId: lead.body.id, email: 'wrong@x.com', slot });
  assert.equal(bad.status, 404);
  // past slot rejected
  const past = await post('/api/bookings', { leadId: lead.body.id, email: 'booking@brand.com', slot: '2020-01-01T14:00:00.000Z' });
  assert.equal(past.status, 422);
  // valid booking
  const ok = await post('/api/bookings', { leadId: lead.body.id, email: 'booking@brand.com', slot, topic: 'Holiday casting' });
  assert.equal(ok.status, 201);
  assert.ok(ok.body.id.startsWith('bk_'));
  // double-booking conflict
  const lead2 = await post('/api/leads', { ...validLead, email: 'booking2@brand.com', brand: 'Second Co' });
  const conflict = await post('/api/bookings', { leadId: lead2.body.id, email: 'booking2@brand.com', slot });
  assert.equal(conflict.status, 409);
  // slot no longer offered
  const after = await j('/api/slots');
  assert.ok(!after.body.slots.some((s) => s.slot === slot));
  // lookup shows booking
  const lookup = await j(`/api/leads/lookup?id=${lead.body.id}&email=booking%40brand.com`);
  assert.equal(lookup.body.booking.id, ok.body.id);
  // admin bookings list
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const auth = { Authorization: 'Bearer ' + login.body.token };
  const list = await j('/api/admin/bookings', { headers: auth });
  assert.ok(list.body.bookings.some((b) => b.id === ok.body.id));
});

test('newsletter subscribes, dedupes, validates and traps bots', async () => {
  const first = await post('/api/newsletter', { email: 'reader@maison.com' });
  assert.equal(first.status, 201);
  const dup = await post('/api/newsletter', { email: 'reader@maison.com' });
  assert.equal(dup.status, 200);
  assert.match(dup.body.message, /already/);
  const bad = await post('/api/newsletter', { email: 'nope' });
  assert.equal(bad.status, 422);
  const bot = await post('/api/newsletter', { email: 'bot@maison.com', company_fax: 'x' });
  assert.equal(bot.status, 200);
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const list = await j('/api/admin/newsletter', { headers: { Authorization: 'Bearer ' + login.body.token } });
  assert.ok(list.body.subscribers.some((s) => s.email === 'reader@maison.com'));
  assert.ok(!list.body.subscribers.some((s) => s.email === 'bot@maison.com'));
});

// ---------- v3 platform: quotes, clients, projects, invoices, messages ----------

test('quote-request public endpoint validates and stores', async () => {
  const bad = await post('/api/quote-request', { fullName: 'X', email: 'nope', brand: '' });
  assert.equal(bad.status, 422);
  const ok = await post('/api/quote-request', { fullName: 'Quinn Tester', email: 'quinn@brand.com', brand: 'Quinn Co', packageId: 'aurora', adRights: true, goals: 'BFCM push' });
  assert.equal(ok.status, 201);
  assert.ok(ok.body.id.startsWith('qr_'));
  const bot = await post('/api/quote-request', { fullName: 'Bot Bot', email: 'bot@brand.com', brand: 'BotCo', packageId: 'glow', company_fax: 'x' });
  assert.equal(bot.body.id, 'ignored');
});

test('full commercial lifecycle: request → convert → send → client accept → project → invoice → pay', async () => {
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const auth = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };

  // 1. public quote request
  const qr = await post('/api/quote-request', { fullName: 'Lena Flow', email: 'lena@flowco.com', brand: 'Flow Co', packageId: 'glow', standardWorkflow: true, adRights: true });
  assert.equal(qr.status, 201);

  // 2. admin converts to draft quote (internal pricing computed)
  const conv = await post('/api/admin/quote-requests/' + qr.body.id + '/convert', {}, auth);
  assert.equal(conv.status, 201);
  const q = conv.body;
  assert.equal(q.status, 'draft');
  // 13900 base + 1500 review + 2780 ads
  assert.equal(q.total, 13900 + 1500 + 2780);
  assert.equal(q.videos, 60);

  // 3. drafts invisible to clients; unauthenticated client routes rejected
  const noAuth = await j('/api/client/quotes');
  assert.equal(noAuth.status, 401);

  // 4. send → auto-provisions client account with temp password
  const sent = await post('/api/admin/quotes/' + q.id + '/send', {}, auth);
  assert.equal(sent.status, 200);
  assert.ok(sent.body.tempPassword);
  // double-send rejected
  const again = await post('/api/admin/quotes/' + q.id + '/send', {}, auth);
  assert.equal(again.status, 409);

  // 5. client logs in with provisioned credentials
  const cl = await post('/api/client/login', { email: 'lena@flowco.com', password: sent.body.tempPassword });
  assert.equal(cl.status, 200);
  const cauth = { Authorization: 'Bearer ' + cl.body.token, 'Content-Type': 'application/json' };
  // wrong password rejected
  const badLogin = await post('/api/client/login', { email: 'lena@flowco.com', password: 'wrong-pass' });
  assert.equal(badLogin.status, 401);

  // 6. client sees sent quote (with amounts — it's their proposal) but not internal notes
  const cq = await j('/api/client/quotes', { headers: cauth });
  assert.equal(cq.body.quotes.length, 1);
  assert.equal(cq.body.quotes[0].total, q.total);
  assert.equal(cq.body.quotes[0].internalNotes, undefined);

  // 7. accept → project + deposit invoice auto-created
  const acc = await post('/api/client/quotes/' + q.id + '/accept', {}, cauth);
  assert.equal(acc.status, 200);
  assert.ok(acc.body.projectId.startsWith('pr_'));
  assert.ok(acc.body.invoiceId.startsWith('inv_'));
  // accepting twice rejected
  const acc2 = await post('/api/client/quotes/' + q.id + '/accept', {}, cauth);
  assert.equal(acc2.status, 409);

  // 8. project visible with milestones; invoice = 50% deposit
  const projs = await j('/api/client/projects', { headers: cauth });
  assert.equal(projs.body.projects.length, 1);
  assert.equal(projs.body.projects[0].status, 'kickoff');
  assert.equal(projs.body.projects[0].milestones.length, 5);
  const invs = await j('/api/client/invoices', { headers: cauth });
  assert.equal(invs.body.invoices[0].amount, Math.round(q.total * 0.5));
  assert.equal(invs.body.invoices[0].status, 'due');

  // 9. pay invoice (demo)
  const pay = await post('/api/client/invoices/' + invs.body.invoices[0].id + '/pay', {}, cauth);
  assert.equal(pay.status, 200);
  const pay2 = await post('/api/client/invoices/' + invs.body.invoices[0].id + '/pay', {}, cauth);
  assert.equal(pay2.status, 409);

  // 10. admin toggles milestones → status auto-advances
  for (const key of ['brief', 'samples', 'filming']) {
    const m = await post('/api/admin/projects/' + acc.body.projectId + '/milestone', { key, done: true }, auth);
    assert.equal(m.status, 200);
  }
  const projAfter = await j('/api/admin/projects/' + acc.body.projectId, { headers: auth });
  assert.equal(projAfter.body.status, 'production');

  // 11. deliverable + final invoice from admin
  const dl = await post('/api/admin/projects/' + acc.body.projectId + '/deliverable', { label: 'Batch 1 — 20 films', link: 'https://drive.example.com/batch1' }, auth);
  assert.equal(dl.status, 201);
  const inv2 = await post('/api/admin/invoices', { projectId: acc.body.projectId, amount: Math.round(q.total * 0.5), label: 'Final balance (50%)' }, auth);
  assert.equal(inv2.status, 201);

  // 12. messaging both directions + unread counts
  const cm = await post('/api/client/messages', { text: 'When does batch 2 land?' }, cauth);
  assert.equal(cm.status, 201);
  const stats1 = await j('/api/admin/platform-stats', { headers: auth });
  assert.ok(stats1.body.unreadMessages >= 1);
  const tm = await post('/api/admin/messages', { clientEmail: 'lena@flowco.com', text: 'Next Friday!' }, auth);
  assert.equal(tm.status, 201);
  const clientMsgs = await j('/api/client/messages', { headers: cauth });
  assert.equal(clientMsgs.body.messages.length, 2);
  const ov = await j('/api/client/overview', { headers: cauth });
  assert.equal(ov.body.counts.unreadMessages, 0); // reading marks read

  // 13. platform stats reflect revenue
  const ps = await j('/api/admin/platform-stats', { headers: auth });
  assert.ok(ps.body.revenuePaid >= Math.round(q.total * 0.5));
  assert.equal(ps.body.projects.active, 1);

  // 14. activity log captured the journey
  const act = await j('/api/admin/activity?limit=100', { headers: auth });
  const kinds = act.body.activity.map((a) => a.kind);
  for (const k of ['quote_request', 'quote', 'project', 'invoice']) assert.ok(kinds.includes(k), 'activity kind ' + k);

  // 15. client cannot see another client's data
  const reg2 = await post('/api/client/register', { fullName: 'Other Person', brand: 'Other Co', email: 'other@co.com', password: 'password123' });
  assert.equal(reg2.status, 201);
  const otherAuth = { Authorization: 'Bearer ' + reg2.body.token };
  const otherQuotes = await j('/api/client/quotes', { headers: otherAuth });
  assert.equal(otherQuotes.body.quotes.length, 0);
  const crossProj = await j('/api/client/projects/' + acc.body.projectId, { headers: otherAuth });
  assert.equal(crossProj.status, 404);
  // duplicate registration rejected
  const dup = await post('/api/client/register', { fullName: 'Other Person', brand: 'Other Co', email: 'other@co.com', password: 'password123' });
  assert.equal(dup.status, 409);
  // weak password rejected
  const weak = await post('/api/client/register', { fullName: 'W K', brand: 'WK', email: 'wk@co.com', password: 'short' });
  assert.equal(weak.status, 422);
});

test('admin quote builder applies discount and guards edits', async () => {
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const auth = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const q = await post('/api/admin/quotes', { packageId: 'spark', clientEmail: 'disc@brand.com', brand: 'Disc Co', discountPercent: 10 }, auth);
  assert.equal(q.status, 201);
  assert.equal(q.body.total, Math.round(4900 * 0.9));
  assert.ok(q.body.items.some((i) => i.amount < 0));
  // note works
  const note = await post('/api/admin/quotes/' + q.body.id + '/note', { text: 'VIP courtesy' }, auth);
  assert.equal(note.status, 200);
  // sent quotes cannot be edited or deleted
  await post('/api/admin/quotes/' + q.body.id + '/send', {}, auth);
  const edit = await j('/api/admin/quotes/' + q.body.id, { method: 'PATCH', headers: auth, body: JSON.stringify({ reprice: true }) });
  assert.equal(edit.status, 409);
  const del = await j('/api/admin/quotes/' + q.body.id, { method: 'DELETE', headers: auth });
  assert.equal(del.status, 409);
});

// ---------- v4 AI creator video engine ----------

test('AI meta requires auth and exposes premium pipeline config', async () => {
  const noAuth = await j('/api/ai/meta');
  assert.equal(noAuth.status, 401);
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const auth = { Authorization: 'Bearer ' + login.body.token };
  const meta = await j('/api/ai/meta', { headers: auth });
  assert.equal(meta.status, 200);
  assert.ok(meta.body.presets.length >= 5);
  assert.ok(meta.body.providers.demo.live);
  assert.equal(meta.body.quality.targetResolution, '2160p');
  assert.equal(meta.body.quality.gates.length, 6);
  assert.ok(meta.body.aspects.tiktok.ratio === '9:16');
});

test('AI job validation rejects bad briefs', async () => {
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const auth = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const bad = await post('/api/ai/admin/jobs', { product: '', preset: 'nope', aspect: 'zzz' }, auth);
  assert.equal(bad.status, 422);
  assert.ok(bad.body.fields.product && bad.body.fields.preset && bad.body.fields.aspect);
});

test('AI full pipeline: create → staged progress → QC gates → 4K master → deliverables', async () => {
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const auth = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const created = await post('/api/ai/admin/jobs', {
    product: 'Test Serum', brand: 'TestCo', preset: 'cinematic-product', aspect: 'tiktok',
    durationSec: 15, keyPoints: ['texture macro', 'routine', 'glow result'], hook: 'Watch this before you buy'
  }, auth);
  assert.equal(created.status, 201);
  const id = created.body.id;
  assert.ok(id.startsWith('gen_'));
  assert.equal(created.body.engine.provider, 'demo');
  assert.ok(created.body.prompt.positive.includes('Test Serum'));
  assert.ok(created.body.prompt.positive.includes('MUST-SHOW BEATS'));
  assert.ok(created.body.prompt.negative.includes('warped hands'));
  // poll to completion (demo pipeline ~9s)
  let job; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    await new Promise((r) => setTimeout(r, 600));
    job = (await j('/api/ai/admin/jobs/' + id, { headers: auth })).body;
    if (['delivered', 'failed', 'qc_failed'].includes(job.status)) break;
  }
  assert.equal(job.status, 'delivered');
  assert.equal(job.progress, 1);
  assert.ok(job.qc.passed);
  assert.ok(job.qc.overall >= 82);
  assert.equal(job.qc.gateReport.length, 6);
  for (const g of job.qc.gateReport) assert.ok(g.pass, g.key + ' should pass');
  assert.equal(job.master.master.resolution, '2160x3840');
  assert.ok(job.master.master.hdr);
  assert.equal(job.master.pipeline.length, 7);
  assert.equal(job.deliverables.length, 6);
  assert.ok(job.deliverables.some((d) => d.kind === 'master-4k'));
  assert.ok(job.deliverables.some((d) => d.kind === 'hook-variant'));
  // stats reflect delivery
  const stats = await j('/api/ai/admin/stats', { headers: auth });
  assert.ok(stats.body.delivered >= 1);
  assert.ok(stats.body.avgQcScore >= 82);
  // preview slate served
  const pv = await fetch(base + '/api/ai/jobs/' + id + '/preview');
  assert.equal(pv.status, 200);
  assert.match(pv.headers.get('content-type'), /image\/svg/);
  // delivered jobs cannot be cancelled; can be deleted
  const cancel = await post('/api/ai/admin/jobs/' + id + '/cancel', {}, auth);
  assert.equal(cancel.status, 409);
  const del = await j('/api/ai/admin/jobs/' + id, { method: 'DELETE', headers: auth });
  assert.equal(del.status, 200);
});

test('AI client isolation: own jobs only, project ownership enforced', async () => {
  // register two clients
  const c1 = await post('/api/client/register', { fullName: 'Ai One', brand: 'AiOne', email: 'ai1@co.com', password: 'password123' });
  const c2 = await post('/api/client/register', { fullName: 'Ai Two', brand: 'AiTwo', email: 'ai2@co.com', password: 'password123' });
  const a1 = { Authorization: 'Bearer ' + c1.body.token, 'Content-Type': 'application/json' };
  const a2 = { Authorization: 'Bearer ' + c2.body.token, 'Content-Type': 'application/json' };
  const created = await post('/api/ai/client/jobs', { product: 'Client Product', preset: 'ugc-selfie' }, a1);
  assert.equal(created.status, 201);
  assert.equal(created.body.brief.brand, 'AiOne'); // brand auto-filled from account
  // engine internals hidden from client view
  assert.equal(created.body.engine.externalId, undefined);
  // other client cannot see it
  const otherList = await j('/api/ai/client/jobs', { headers: a2 });
  assert.equal(otherList.body.jobs.length, 0);
  const cross = await j('/api/ai/client/jobs/' + created.body.id, { headers: a2 });
  assert.equal(cross.status, 404);
  // foreign project rejected
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const adminAuth = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const qr = await post('/api/quote-request', { fullName: 'Ai One', email: 'ai1@co.com', brand: 'AiOne', packageId: 'spark' });
  const conv = await post('/api/admin/quote-requests/' + qr.body.id + '/convert', {}, adminAuth);
  await post('/api/admin/quotes/' + conv.body.id + '/send', {}, adminAuth);
  const acc = await post('/api/client/quotes/' + conv.body.id + '/accept', {}, a1);
  const foreign = await post('/api/ai/client/jobs', { product: 'X', projectId: acc.body.projectId }, a2);
  assert.equal(foreign.status, 403);
  const own = await post('/api/ai/client/jobs', { product: 'Linked Film', projectId: acc.body.projectId }, a1);
  assert.equal(own.status, 201);
  // cancel own queued/running job works
  const cancel = await post('/api/ai/client/jobs/' + own.body.id + '/cancel', {}, a1);
  assert.equal(cancel.status, 200);
});

test('insight, brief and report endpoints serve admin + client', async () => {
  const login = await post('/api/admin/login', { user: 'admin', password: 'test-pass' });
  const admin = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const ins = await j('/api/admin/insights', { headers: admin });
  assert.equal(ins.status, 200);
  assert.ok(ins.body.funnel.length >= 6);
  assert.ok(Array.isArray(ins.body.finance.trend));
  const briefs = await j('/api/admin/briefs', { headers: admin });
  assert.equal(briefs.status, 200);
  const report = await fetch(base + '/api/admin/reports?kind=leads', { headers: admin });
  assert.equal(report.status, 200);
  assert.match(report.headers.get('content-type'), /text\/csv/);

  const reg = await post('/api/client/register', { fullName: 'Insight Tester', brand: 'InsightCo', email: 'insight@co.com', password: 'test-pass' });
  assert.equal(reg.status, 201);
  const cli = await post('/api/client/login', { email: 'insight@co.com', password: 'test-pass' });
  const auth = { Authorization: 'Bearer ' + cli.body.token, 'Content-Type': 'application/json' };
  const ci = await j('/api/client/insights', { headers: auth });
  assert.equal(ci.status, 200);
  assert.ok(Array.isArray(ci.body.films));
  const bad = await post('/api/client/briefs', { product: 'x', preset: 'nope' }, auth);
  assert.equal(bad.status, 400);
  const made = await post('/api/client/briefs', { product: 'Test Film', preset: 'ugc-selfie', goals: 'demo' }, auth);
  assert.equal(made.status, 201);
  const list = await j('/api/client/briefs', { headers: auth });
  assert.ok(list.body.briefs.some((b) => b.id === made.body.brief.id));
});

test('background traffic and client sign-ins have independent limits', async () => {
  const { config } = await import('../server/config.js');
  const { rateLimitMax, loginRateLimitMax } = config.security;
  const headers = { 'x-forwarded-for': '192.0.2.12' };
  try {
    config.security.rateLimitMax = 1;
    config.security.loginRateLimitMax = 1;
    await j('/api/health', { headers });
    assert.equal((await j('/api/health', { headers })).status, 429);
    assert.equal((await post('/api/client/login', {}, headers)).status, 401);
    const limited = await fetch(base + '/api/client/login', { method: 'POST', headers });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('Retry-After')) > 0);
    assert.equal((await post('/api/admin/login', { user: 'admin', password: 'test-pass' }, headers)).status, 200);
  } finally {
    Object.assign(config.security, { rateLimitMax, loginRateLimitMax });
  }
});
