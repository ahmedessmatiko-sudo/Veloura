// VELOURA AI engine — HTTP routes (mounted from index.js).
// Admin: full control. Client: create/list/view own jobs, tied to their projects.
import { readCollection } from '../store.js';
import { llmProviders, providerKey, aiConfig, activeProviders, providerConfigured, providerUrl, providerModel } from './config.js';
import { createJob, cancelJob, retryJob, engineStats, clientJobView, ensureWorker } from './engine.js';
import { probeProvider, probeCached, peekHealth, invalidateHealth } from './providers.js';
import { clientFromToken } from '../platform.js';
import { getSettings, patchSettings } from '../settings.js';
import { timingSafeEqual } from 'node:crypto';

const clean = (v, max = 500) => String(v ?? '').trim().slice(0, max);

function availableWriters(admin) {
  const current = getSettings().assistProvider;
  return Object.entries(llmProviders)
    .filter(([id, p]) => admin || !p.envKey || id === 'openrouterfree' || id === current)
    .map(([id, p]) => ({ id, label: p.label }));
}

export async function handleAiRoutes(req, res, url, ctx) {
  const { json, readBody } = ctx;
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method;
  if (!p.startsWith('/api/ai/')) return false;
  const bearer = (req.headers.authorization || '').startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;

  // ---- shared meta (presets/providers/aspects) — admin or client ----
  const adminSession = ctx.adminSession;
  const client = bearer ? clientFromToken(bearer) : null;

  if (method === 'GET' && p === '/api/ai/meta') {
    if (!adminSession && !client) return json(res, 401, { error: 'Authentication required' }), true;
    const stats = engineStats();
    return json(res, 200, {
      writers: availableWriters(Boolean(adminSession)), defaultWriter: getSettings().assistProvider,
      providers: stats.providers, presets: stats.presets, aspects: stats.aspects,
      quality: stats.quality, hooks: stats.hooks, ctas: stats.ctas
    }), true;
  }

  // ---- engine self-registration (Colab / Kaggle notebook) ----
  // The notebook posts its new public tunnel URLs on every start, so the desk never
  // needs a manual URL paste. Guarded by VELOURA_ENGINE_TOKEN (shared secret).
  if (method === 'POST' && p === '/api/ai/engines/register') {
    const expected = process.env.VELOURA_ENGINE_TOKEN || getSettings().engineToken || '';
    const given = String(req.headers['x-veloura-engine-token'] || '');
    const ok = expected && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) return json(res, 401, { error: 'Invalid engine token' }), true;
    const body = await readBody(req);
    const isUrl = (u) => /^https?:\/\/[^\s]+$/.test(String(u || ''));
    const patch = {};
    if (isUrl(body.comfyuiUrl)) { patch.comfyuiUrl = clean(body.comfyuiUrl, 300).replace(/\/+$/, ''); patch.comfyuiEnabled = true; patch.comfyuiProfile = body.profile === 'wan-quality' ? 'wan-quality' : 'ltx-fast'; }
    if (isUrl(body.llmUrl)) { patch.providerUrls = { ...(getSettings().providerUrls || {}), ollama: clean(body.llmUrl, 300).replace(/\/+$/, '') }; patch.assistProvider = 'ollama'; if (body.llmModel) patch.assistModel = clean(body.llmModel, 120); }
    if (!Object.keys(patch).length) return json(res, 400, { error: 'Send comfyuiUrl and/or llmUrl' }), true;
    patch.engineHost = clean(body.host || 'notebook', 40); patch.engineRegisteredAt = new Date().toISOString();
    await patchSettings(patch);
    invalidateHealth();
    return json(res, 200, { ok: true, registered: Object.keys(patch) }), true;
  }

  // ================= ADMIN =================
  if (p.startsWith('/api/ai/admin/')) {
    if (!adminSession) return json(res, 401, { error: 'Authentication required' }), true;

    if (method === 'GET' && p === '/api/ai/admin/stats') {
      const s = engineStats();
      return json(res, 200, {
        total: s.total, queued: s.queued, running: s.running, delivered: s.delivered,
        failed: s.failed, avgQcScore: s.avgQcScore,
        concurrency: aiConfig.worker.concurrency, minScore: aiConfig.quality.minOverallScore
      }), true;
    }
    // Setup guide + current routing config for the desk Integrations view.
    if (method === 'GET' && p === '/api/ai/admin/setup') {
      const s = getSettings();
      const { llmProviders } = await import('./config.js');
      const active = activeProviders();
      // Health is served from cache instantly; probes refresh in the background
      // so this page never blocks on a dead tunnel or a slow models list.
      const health = {};
      for (const id of ['comfyui', 'mpt', 'veo']) {
        if (!providerConfigured(id)) continue;
        const cached = peekHealth(id);
        if (cached) health[id] = cached;
        probeCached(id).catch(() => {});
      }
      const notices = [];
      if (health.comfyui && !health.comfyui.ok) notices.push({ provider: 'comfyui', level: 'bad', text: 'ComfyUI session unreachable (tunnel may have ended). Start the Kaggle notebook again and paste the new URL, or disable it — automatic routing now skips it.' });
      if (providerConfigured('veo')) notices.push({ provider: 'veo', level: 'warn', text: 'Veo is the paid premium engine. It is never picked automatically; choose it per job.' });
      for (const [id, h] of Object.entries(health)) if (active[id]) active[id].health = h;
      return json(res, 200, {
        providers: aiConfig.providers,
        active,
        notices,
        falModels: Object.entries(aiConfig.falModels).map(([id, m]) => ({ id, label: m.label, endpoint: m.endpoint })),
        llm: llmProviders,
        assist: { provider: s.assistProvider, model: s.assistModel },
        storedKeys: Object.keys(s.providerKeys || {}),
        resolvedUrls: Object.fromEntries([...Object.keys(aiConfig.providers), ...Object.keys(llmProviders)].map((id) => [id, llmProviders[id] ? providerUrl(id, 'llm') : providerUrl(id)])),
        storedUrls: s.providerUrls || {},
        chosenModels: s.providerModels || {},
        routing: {
          aiProviderPreference: s.aiProviderPreference, aiDefaultProvider: s.aiDefaultProvider,
          comfyuiEnabled: s.comfyuiEnabled, comfyuiUrl: s.comfyuiUrl, comfyuiProfile: s.comfyuiProfile, comfyuiWorkflow: s.comfyuiWorkflow ? '(custom workflow set)' : '',
          mptEnabled: s.mptEnabled, mptUrl: s.mptUrl, mptVideoSource: s.mptVideoSource, mptApiKey: s.mptApiKey ? '••••' : ''
        }
      }), true;
    }
    // Live connection test for a provider (video engines + language endpoints).
    if (method === 'POST' && p === '/api/ai/admin/test') {
      const body = await readBody(req);
      const id = clean(body.provider, 30);
      const { llmProviders } = await import('./config.js');
      if (llmProviders[id]) {
        const { listModels } = await import('./llm.js');
        const out = await listModels(id);
        return json(res, 200, { ok: out.ok, detail: out.ok ? `${out.models.length} models via ${out.source}` : out.detail }), true;
      }
      const out = await probeProvider(id);
      return json(res, 200, out), true;
    }
    // Live model discovery: LLM endpoints, video endpoints, or ComfyUI installed files.
    if (method === 'GET' && p === '/api/ai/admin/models') {
      const provider = clean(url.searchParams.get('provider'), 30);
      const { listModels, listComfyModels, listVideoModels } = await import('./llm.js');
      const { llmProviders } = await import('./config.js');
      const out = provider === 'comfyui' ? await listComfyModels()
        : llmProviders[provider] ? await listModels(provider)
        : await listVideoModels(provider);
      return json(res, 200, out), true;
    }
    // Draft ad copy with the configured language model.
    if (method === 'POST' && p === '/api/ai/admin/copy-assist') {
      const body = await readBody(req);
      const writer = clean(body.writer, 40);
      if (writer && !availableWriters(true).some(p => p.id === writer)) return json(res, 422, { error: 'Choose an available script assistant.' }), true;
      if (writer === 'openrouterfree' && !providerKey(writer)) return json(res, 422, { error: 'OpenRouter Free needs an API key in Studio desk → Integrations → Copy assistants.' }), true;
      try {
        const { copyAssist } = await import('./llm.js');
        const out = await copyAssist({ writer, product: clean(body.product, 200), brand: clean(body.brand, 120), audience: clean(body.audience, 200), scene: clean(body.scene, 300), preset: clean(body.preset, 40) });
        return json(res, 200, out), true;
      } catch (e) { return json(res, 502, { error: String(e.message || e) }), true; }
    }
    if (method === 'GET' && p === '/api/ai/admin/jobs') {
      let list = readCollection('aiJobs');
      const status = url.searchParams.get('status');
      if (status) list = list.filter((j) => j.status === status);
      const q = clean(url.searchParams.get('q'), 120).toLowerCase();
      if (q) list = list.filter((j) => [j.brief.product, j.brief.brand, j.id].join(' ').toLowerCase().includes(q));
      return json(res, 200, { total: list.length, jobs: list }), true;
    }
    if (method === 'POST' && p === '/api/ai/admin/jobs') {
      const body = await readBody(req);
      const out = await createJob(body, { type: 'admin', email: adminSession.user });
      if (out.errors) return json(res, 422, { error: 'Validation failed', fields: out.errors }), true;
      return json(res, 201, out.job), true;
    }
    const m = p.match(/^\/api\/ai\/admin\/jobs\/([\w-]+)(?:\/(cancel|retry))?$/);
    if (m) {
      const jobs = readCollection('aiJobs');
      const job = jobs.find((j) => j.id === m[1]);
      if (!job) return json(res, 404, { error: 'Job not found' }), true;
      if (method === 'GET') return json(res, 200, job), true;
      if (method === 'POST' && m[2] === 'cancel') {
        const out = await cancelJob(m[1]);
        if (out.error) return json(res, 409, { error: out.error }), true;
        return json(res, 200, { ok: true }), true;
      }
      if (method === 'POST' && m[2] === 'retry') {
        const out = await retryJob(m[1]);
        if (out.error) return json(res, 409, { error: out.error }), true;
        return json(res, 200, { ok: true }), true;
      }
      if (method === 'DELETE') {
        if (!['delivered', 'failed', 'cancelled', 'qc_failed'].includes(job.status)) {
          return json(res, 409, { error: 'Cancel the job before deleting.' }), true;
        }
        const { updateCollection } = await import('../store.js');
        const { removeJobAssets } = await import('./media.js');
        removeJobAssets(m[1]);
        await updateCollection('aiJobs', (list) => {
          const i = list.findIndex((j) => j.id === m[1]);
          list.splice(i, 1);
        });
        return json(res, 200, { ok: true }), true;
      }
    }
    return json(res, 404, { error: 'Not found' }), true;
  }

  // ================= CLIENT =================
  if (p.startsWith('/api/ai/client/')) {
    if (!client) return json(res, 401, { error: 'Client authentication required' }), true;
    const email = client.email;
    const ownsProject = (pid) => !pid || readCollection('projects').some((x) => x.id === pid && x.clientEmail === email);

    if (method === 'GET' && p === '/api/ai/client/jobs') {
      const list = readCollection('aiJobs').filter((j) => j.owner?.email === email);
      return json(res, 200, { total: list.length, jobs: list.map(clientJobView) }), true;
    }
    if (method === 'POST' && p === '/api/ai/client/copy-assist') {
      const body = await readBody(req);
      const writer = clean(body.writer, 40);
      if (writer && !availableWriters(false).some(p => p.id === writer)) return json(res, 422, { error: 'Choose an available script assistant.' }), true;
      if (writer === 'openrouterfree' && !providerKey(writer)) return json(res, 422, { error: 'OpenRouter Free needs an API key in Studio desk → Integrations → Copy assistants.' }), true;
      try {
        const { copyAssist } = await import('./llm.js');
        const out = await copyAssist({ writer, product: clean(body.product, 200), brand: clean(body.brand, 120) || client.brand, audience: clean(body.audience, 200), scene: clean(body.scene, 300), preset: clean(body.preset, 40) });
        return json(res, 200, out), true;
      } catch (e) { return json(res, 502, { error: String(e.message || e) }), true; }
    }
    if (method === 'POST' && p === '/api/ai/client/jobs') {
      const body = await readBody(req);
      if (!ownsProject(clean(body.projectId, 60))) return json(res, 403, { error: 'Project does not belong to you.' }), true;
      // clients use live providers only via server pick; brand defaults to their account
      body.brand = body.brand || client.brand;
      // Clients never choose the engine/model: routing is server-side (prevents forcing paid or unconfigured providers).
      delete body.provider; delete body.model;
      if (body.renderEngine) {
        const id = clean(body.renderEngine, 40);
        if (!Object.hasOwn(aiConfig.providers, id) || aiConfig.providers[id].kind !== 'local' || !providerConfigured(id)) {
          return json(res, 422, { error: 'Choose an enabled local video engine or Studio default.' }), true;
        }
        body.provider = id;
      }
      const out = await createJob(body, { type: 'client', email });
      if (out.errors) return json(res, 422, { error: 'Validation failed', fields: out.errors }), true;
      return json(res, 201, clientJobView(out.job)), true;
    }
    const m = p.match(/^\/api\/ai\/client\/jobs\/([\w-]+)(?:\/(cancel))?$/);
    if (m) {
      const job = readCollection('aiJobs').find((j) => j.id === m[1] && j.owner?.email === email);
      if (!job) return json(res, 404, { error: 'Job not found' }), true;
      if (method === 'GET') return json(res, 200, clientJobView(job)), true;
      if (method === 'POST' && m[2] === 'cancel') {
        const out = await cancelJob(m[1]);
        if (out.error) return json(res, 409, { error: out.error }), true;
        return json(res, 200, { ok: true }), true;
      }
    }
    return json(res, 404, { error: 'Not found' }), true;
  }

  // preview stub for demo deliverables (real providers return CDN URLs directly)
  const pv = p.match(/^\/api\/ai\/jobs\/([\w-]+)\/preview$/);
  if (pv && method === 'GET') {
    const job = readCollection('aiJobs').find((j) => j.id === pv[1]);
    if (!job) return json(res, 404, { error: 'Job not found' }), true;
    // Demo mode: serve a branded SVG slate describing the mastered output.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#171b12"/><stop offset="1" stop-color="#0e110b"/></linearGradient></defs>
      <rect width="1080" height="1920" fill="url(#g)"/>
      <circle cx="540" cy="760" r="170" fill="#fc3300" opacity="0.9"/>
      <text x="540" y="800" font-size="120" text-anchor="middle" fill="#fff" font-family="Arial Black">▶</text>
      <text x="540" y="1080" font-size="56" text-anchor="middle" fill="#f5f5e7" font-family="Arial">VELOURA AI FILM</text>
      <text x="540" y="1150" font-size="34" text-anchor="middle" fill="#d8f27a" font-family="Arial">${escapeXml(job.brief.product)} · QC ${job.qc?.overall ?? '—'}/100</text>
      <text x="540" y="1210" font-size="26" text-anchor="middle" fill="#8d8175" font-family="Arial">Demo render slate — connect a provider key for real video</text>
    </svg>`;
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    return res.end(svg), true;
  }

  return json(res, 404, { error: 'Not found' }), true;
}

function escapeXml(s) {
  return String(s ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}
