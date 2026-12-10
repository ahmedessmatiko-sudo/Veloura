// Engine reconfiguration tests — Agnes adapter (against a local mock), duration/aspect
// normalization, local persistence of renders, client provider lock, copy-assist import.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'veloura-eng-'));
const gen = fs.mkdtempSync(path.join(os.tmpdir(), 'veloura-gen-'));
process.env.VELOURA_DATA_DIR = tmp;
process.env.VELOURA_GENERATED_DIR = gen;
process.env.VELOURA_ADMIN_USER = 'admin';
process.env.VELOURA_ADMIN_PASSWORD = 'test-pass';
process.env.VELOURA_RATE_MAX = '5000';
process.env.VELOURA_LEAD_RATE_MAX = '1000';

// ---- mock Agnes API ----
const seen = { create: null, polls: [] };
let polls = 0;
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.headers.authorization !== 'Bearer agnes-test-key') { res.writeHead(401); return res.end('{}'); }
  if (req.method === 'POST' && u.pathname === '/v1/videos') {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      seen.create = JSON.parse(b);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'task_1', task_id: 'task_1', video_id: 'video_1', status: 'queued', progress: 0 }));
    });
    return;
  }
  if (u.pathname === '/agnesapi') {
    seen.polls.push(Object.fromEntries(u.searchParams));
    if (u.searchParams.get('video_id') !== 'video_1') { res.writeHead(404); return res.end('{}'); }
    polls++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(polls < 2 ? { status: 'in_progress', progress: 40 } : { status: 'completed', progress: 100, url: `http://127.0.0.1:${mock.address().port}/files/out.mp4` }));
  }
  res.writeHead(404); res.end();
});
// asset host does not require auth
const assetHandler = (req, res) => { res.writeHead(200, { 'Content-Type': 'video/mp4' }); res.end(Buffer.from('FAKE-MP4-BYTES')); };
const realHandler = mock.listeners('request')[0];
mock.removeAllListeners('request');
mock.on('request', (req, res) => (req.url.startsWith('/files/') ? assetHandler(req, res) : realHandler(req, res)));

const { createServer } = await import('../server/index.js');
const { normalizeForEngine } = await import('../server/ai/engine.js');
const { patchSettings } = await import('../server/settings.js');
let server, base, adminToken, clientToken;

before(async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  adminToken = (await post('/api/admin/login', { user: 'admin', password: 'test-pass' })).body.token;
  clientToken = (await post('/api/client/register', { fullName: 'Eng Tester', brand: 'Eng', email: 'eng@brand.com', password: 'initial-pass-1' })).body.token;
});
after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => mock.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(gen, { recursive: true, force: true });
});

const j = (p, opts) => fetch(base + p, opts).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const post = (p, data, headers = {}) => j(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });
const auth = (t) => ({ Authorization: 'Bearer ' + t });

test('normalizeForEngine clamps to real engine limits', () => {
  assert.deepEqual(normalizeForEngine('veo', { durationSec: 30, aspect: 'tiktok' }).durationSec, 8);
  assert.equal(normalizeForEngine('veo', { durationSec: 5, aspect: 'square' }).ratio, '9:16');
  const a = normalizeForEngine('agnes', { durationSec: 60, aspect: 'feed' });
  assert.equal(a.durationSec, 12); assert.equal(a.ratio, '3:4'); assert.equal(a.notes.length, 2);
  assert.equal(normalizeForEngine('agnes', { durationSec: 2, aspect: 'tiktok' }).durationSec, 4);
  assert.equal(normalizeForEngine('alibaba', { durationSec: 10, aspect: 'tiktok' }).notes.length, 0);
});

test('Agnes engine appears in setup with resolved endpoint', async () => {
  const { body } = await j('/api/ai/admin/setup', { headers: auth(adminToken) });
  assert.ok(body.providers.agnes);
  assert.match(body.active.agnes.endpoint, /apihub\.agnes-ai\.com\/v1\/videos/);
  assert.equal(body.active.agnes.live, false); // no key yet
});

test('Agnes job: documented request shape, polls with model_name, render stored locally', async () => {
  const mockBase = `http://127.0.0.1:${mock.address().port}`;
  await patchSettings({ providerKeys: { agnes: 'agnes-test-key' }, providerUrls: { agnes: mockBase + '/v1' }, providerModels: { agnes: 'agnes-video-2.5-flash' } });
  const probe = await post('/api/ai/admin/test', { provider: 'agnes' }, auth(adminToken));
  assert.equal(probe.body.ok, true, probe.body.detail);

  const created = await post('/api/ai/admin/jobs', { product: 'Glow Serum', provider: 'agnes', aspect: 'tiktok', durationSec: 30 }, auth(adminToken));
  assert.equal(created.status, 201);
  assert.equal(created.body.engine.durationSec, 12);
  assert.ok(created.body.warnings.some((w) => /30s → 12s/.test(w)));

  let job;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    job = (await j('/api/ai/admin/jobs/' + created.body.id, { headers: auth(adminToken) })).body;
    if (['delivered', 'failed', 'qc_failed'].includes(job.status)) break;
  }
  // request matches the Agnes 2.5 Flash contract
  assert.equal(seen.create.model, 'agnes-video-2.5-flash');
  assert.equal(seen.create.mode, 'text');
  assert.equal(seen.create.size, '720P');
  assert.equal(seen.create.seconds, '12');
  assert.equal(seen.create.aspect_ratio, '9:16');
  assert.ok(!('width' in seen.create) && !('num_frames' in seen.create));
  assert.ok(seen.polls.some((q) => q.video_id === 'video_1' && q.model_name === 'agnes-video-2.5-flash'));

  if (job.status === 'delivered') {
    assert.match(job.videoUrl, /^\/generated\/.+\.mp4$/);
    const file = path.join(gen, path.basename(job.videoUrl));
    assert.equal(fs.readFileSync(file, 'utf8'), 'FAKE-MP4-BYTES');
    // deleting the job removes its stored render
    const del = await j('/api/ai/admin/jobs/' + job.id, { method: 'DELETE', headers: auth(adminToken) });
    assert.equal(del.status, 200);
    assert.equal(fs.existsSync(file), false);
  } else {
    assert.equal(job.status, 'qc_failed', 'only the simulated QC gate may reject the render: ' + job.error);
  }
});

test('clients cannot force a provider/model', async () => {
  await patchSettings({ aiDefaultProvider: '' });
  const out = await post('/api/ai/client/jobs', { product: 'Lip Oil', provider: 'runway', model: 'gen4' }, auth(clientToken));
  assert.equal(out.status, 201);
  assert.notEqual(out.body.engine.provider, 'runway');
});

test('client copy-assist route loads its module (no 500 import error)', async () => {
  const out = await post('/api/ai/client/copy-assist', { product: 'Lip Oil' }, auth(clientToken));
  // with no LLM running this is a 502 from the provider call, never a module-resolution failure
  assert.ok([200, 502].includes(out.status), 'status ' + out.status);
  assert.doesNotMatch(String(out.body.error || ''), /Cannot find module|ERR_MODULE_NOT_FOUND/);
});
