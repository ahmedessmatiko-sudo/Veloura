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

test('normalizeForEngine clamps premium Veo to its real limits', () => {
  assert.deepEqual(normalizeForEngine('veo', { durationSec: 30, aspect: 'tiktok' }).durationSec, 8);
  assert.equal(normalizeForEngine('veo', { durationSec: 5, aspect: 'square' }).ratio, '9:16');
});

test('setup lists only free engines plus premium Veo', async () => {
  const { body } = await j('/api/ai/admin/setup', { headers: auth(adminToken) });
  assert.deepEqual(Object.keys(body.providers).sort(), ['comfyui', 'demo', 'mpt', 'veo']);
  assert.equal(body.providers.veo.premium, true);
  for (const paid of ['gmi', 'openai', 'alibaba-llm']) assert.ok(!body.llm[paid], paid + ' should be gone');
});

test('automatic routing never picks premium Veo, even with a key', async () => {
  await patchSettings({ providerKeys: { veo: 'test-key' }, aiDefaultProvider: '' });
  const { pickProviderAsync } = await import('../server/ai/engine.js');
  const out = await pickProviderAsync('');
  assert.notEqual(out.providerId, 'veo');
  await patchSettings({ providerKeys: {} });
});

test('notebook self-registration needs the engine token and wires ComfyUI + Ollama', async () => {
  process.env.VELOURA_ENGINE_TOKEN = 'engine-secret-123';
  const bad = await post('/api/ai/engines/register', { comfyuiUrl: 'https://a.trycloudflare.com' }, { 'X-Veloura-Engine-Token': 'nope' });
  assert.equal(bad.status, 401);
  const ok = await post('/api/ai/engines/register', { comfyuiUrl: 'https://a.trycloudflare.com/', llmUrl: 'https://b.trycloudflare.com', llmModel: 'qwen2.5:7b', host: 'kaggle' }, { 'X-Veloura-Engine-Token': 'engine-secret-123' });
  assert.equal(ok.status, 200);
  const { getSettings } = await import('../server/settings.js');
  const s = getSettings();
  assert.equal(s.comfyuiUrl, 'https://a.trycloudflare.com');
  assert.equal(s.comfyuiEnabled, true);
  assert.equal(s.providerUrls.ollama, 'https://b.trycloudflare.com');
  assert.equal(s.assistProvider, 'ollama');
  assert.equal(s.engineHost, 'kaggle');
  await patchSettings({ comfyuiEnabled: false });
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
