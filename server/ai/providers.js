// VELOURA AI engine — provider adapters.
// Each adapter: submit(job) -> { externalId }, poll(job) -> { state, progress, assetUrl? }.
// Demo adapter simulates the full premium pipeline deterministically.
// Real adapters implement the documented REST flows; they activate when keys exist.
import { aiConfig, providerUrl, providerKey, providerModel } from './config.js';
import { seededRandom, compileProsePrompt } from './presets.js';
import { getSettings } from '../settings.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const now = () => Date.now();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKFLOW = path.join(__dirname, 'workflows', 'wan-t2v.json');
import { fetchRetry } from './http.js';

/* ---------------- Demo renderer (Veloura Render Lab) ---------------- */
// Simulates staged premium production with realistic timing and deterministic QC.
export const demoAdapter = {
  id: 'demo',
  async submit(job) {
    return { externalId: 'demo_' + job.id, startedAt: now() };
  },
  async poll(job) {
    const stages = aiConfig.worker.demoStageMs;
    const order = ['concept', 'casting', 'storyboard', 'render', 'grade', 'qc', 'master'];
    const elapsed = now() - (job.engine.startedAt || now());
    let acc = 0, stageIdx = order.length - 1, stageProgress = 1;
    for (let i = 0; i < order.length; i++) {
      const dur = stages[order[i]] * (job.attempt > 1 ? 0.7 : 1); // retries are faster (cached concept)
      if (elapsed < acc + dur) { stageIdx = i; stageProgress = (elapsed - acc) / dur; break; }
      acc += dur;
    }
    const total = order.reduce((s, k) => s + stages[k], 0);
    const progress = Math.min(0.99, elapsed / total);
    if (elapsed >= total) {
      return { state: 'succeeded', progress: 1, stage: 'master', assetUrl: null };
    }
    return { state: 'running', progress, stage: order[stageIdx], stageProgress };
  }
};

/* ---------------- Google Veo 3 ---------------- */
export const veoAdapter = {
  id: 'veo',
  async submit(job) {
    const model = job.engine.model || providerModel('veo');
    const url = `${providerUrl('veo')}/models/${model}:predictLongRunning?key=${providerKey('veo')}`;
    const res = await fetchRetry(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: job.prompt.positive.slice(0, 2000) }],
        parameters: {
          aspectRatio: job.engine.ratio || ((aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok).ratio === '16:9' ? '16:9' : '9:16'),
          negativePrompt: job.prompt.negative.slice(0, 500),
          durationSeconds: job.engine.durationSec || 8
        }
      })
    });
    if (!res.ok) throw new Error('Veo submit failed: ' + res.status + ' ' + (await res.text()).slice(0, 200));
    const d = await res.json();
    return { externalId: d.name, startedAt: now() };
  },
  async poll(job) {
    const url = `${providerUrl('veo')}/${job.engine.externalId}?key=${providerKey('veo')}`;
    const res = await fetchRetry(url);
    if (!res.ok) throw new Error('Veo poll failed: ' + res.status);
    const d = await res.json();
    if (!d.done) return { state: 'running', progress: 0.5, stage: 'render' };
    if (d.error) return { state: 'failed', progress: 1, stage: 'render', failReason: d.error.message || 'Veo operation error' };
    const resp = d.response?.generateVideoResponse || {};
    const vid = resp.generatedSamples?.[0]?.video;
    const filtered = resp.raiMediaFilteredReasons?.[0];
    return { state: vid ? 'succeeded' : 'failed', progress: 1, stage: 'render', assetUrl: vid?.uri || null, failReason: vid ? null : (filtered || 'Veo returned no video') };
  }
};

/* ---------------- ComfyUI (local open-weight GPU engine) ---------------- */
// Submits an API-format workflow to /prompt, polls /history, resolves /view output.
// The bundled Wan 2.1 T2V template uses {{tokens}}; a custom workflow can be pasted
// in desk settings using the same tokens (works with Wan 2.2 / LTX / HunyuanVideo).
function injectTokens(wf, tokens) {
  const walk = (v) => {
    if (typeof v === 'string') {
      const whole = v.match(/^\{\{(\w+)\}\}$/);
      if (whole && whole[1] in tokens) return tokens[whole[1]];
      return v.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in tokens ? String(tokens[k]) : `{{${k}}}`));
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = walk(v[k]); return o; }
    return v;
  };
  return walk(wf);
}
function comfyDims(aspect) {
  if (aspect === 'wide') return { width: 832, height: 480 };
  if (aspect === 'square') return { width: 480, height: 480 };
  if (aspect === 'feed') return { width: 480, height: 608 };
  return { width: 480, height: 832 }; // tiktok / reels 9:16
}
// LTX-Video sweet spot: multiples of 32, under 720x1280. Higher than Wan's 480p draft size.
function comfyDimsFast(aspect) {
  if (aspect === 'wide') return { width: 1024, height: 576 };
  if (aspect === 'square') return { width: 768, height: 768 };
  if (aspect === 'feed') return { width: 608, height: 768 };
  return { width: 576, height: 1024 };
}
export const comfyuiAdapter = {
  id: 'comfyui',
  async submit(job) {
    const base = providerUrl('comfyui');
    const s = getSettings();
    const profile = s.comfyuiProfile === 'ltx-fast' ? 'ltx-fast' : 'wan-quality';
    let custom = null;
    if (s.comfyuiWorkflow && s.comfyuiWorkflow.trim()) {
      try { custom = JSON.parse(s.comfyuiWorkflow); }
      catch (e) { throw new Error('ComfyUI rejected workflow: custom workflow is not valid JSON (' + e.message + ')'); }
    }
    const wf = custom || JSON.parse(fs.readFileSync(path.join(__dirname, 'workflows', profile === 'ltx-fast' ? 'ltxv-fast.json' : 'wan-t2v.json'), 'utf8'));
    const dims = profile === 'ltx-fast' ? comfyDimsFast(job.brief.aspect) : comfyDims(job.brief.aspect);
    const fps = profile === 'ltx-fast' ? 24 : 16;
    const step = profile === 'ltx-fast' ? 8 : 4;   // LTX latents: 8k+1 frames; Wan: 4k+1
    const cap = profile === 'ltx-fast' ? 257 : 121;
    const frames = Math.max(17, Math.min(cap, Math.round((job.brief.durationSec || 5) * fps / step) * step + 1));
    // Small models need prose, not director instructions.
    const pkg = profile === 'ltx-fast' ? compileProsePrompt(job.brief, job.brief.preset) : job.prompt;
    const prompt = injectTokens(wf, {
      prompt: pkg.positive, negative: pkg.negative,
      seed: Math.floor(Math.random() * 2 ** 32), width: dims.width, height: dims.height, frames, fps,
      steps: profile === 'ltx-fast' ? 8 : 30
    });
    const res = await fetchRetry(base + '/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, client_id: 'veloura' }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || (data.node_errors && Object.keys(data.node_errors).length)) {
      const ne = data.node_errors ? Object.entries(data.node_errors).map(([id, e]) => `node ${id} (${e.class_type}): ${e.errors?.map((x) => x.details || x.message).join(', ')}`).join(' | ') : '';
      throw new Error('ComfyUI rejected workflow: ' + (ne || (data.error ? JSON.stringify(data.error).slice(0, 200) : 'HTTP ' + res.status)));
    }
    return { externalId: data.prompt_id, startedAt: now() };
  },
  async poll(job) {
    const base = providerUrl('comfyui');
    const res = await fetchRetry(base + '/history/' + job.engine.externalId);
    if (!res.ok) throw new Error('ComfyUI poll failed: ' + res.status);
    const entry = (await res.json())[job.engine.externalId];
    if (!entry) return { state: 'running', progress: 0.5, stage: 'render' };
    if (entry.status?.status_str === 'error') {
      const err = (entry.status.messages || []).find((m) => m[0] === 'execution_error')?.[1];
      const why = err ? `${err.node_type || 'node'}: ${String(err.exception_message || '').trim().slice(0, 200)}` : 'execution error';
      return { state: 'failed', progress: 1, stage: 'render', failReason: 'ComfyUI ' + why };
    }
    let file = null;
    for (const node of Object.values(entry.outputs || {})) {
      for (const key of ['gifs', 'videos', 'images']) {
        const arr = node[key];
        if (Array.isArray(arr) && arr.length) { file = arr.find((f) => /\.(mp4|webm|mkv|mov|webp|gif)$/i.test(f.filename || '')) || arr[0]; break; }
      }
      if (file) break;
    }
    if (!file) return { state: 'running', progress: 0.8, stage: 'render' };
    const url = `${base}/view?filename=${encodeURIComponent(file.filename)}&subfolder=${encodeURIComponent(file.subfolder || '')}&type=${encodeURIComponent(file.type || 'output')}`;
    return { state: 'succeeded', progress: 1, stage: 'render', assetUrl: url };
  }
};

/* ---------------- MoneyPrinterTurbo (local faceless ad-reel factory) ---------------- */
// POST /api/v1/videos → task_id; GET /api/v1/tasks/{id} → finished reel URL.
export const mptAdapter = {
  id: 'mpt',
  async submit(job) {
    const base = providerUrl('mpt');
    const s = getSettings();
    const ratio = (aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok).ratio;
    const aspect = ratio === '16:9' ? '16:9' : ratio === '1:1' ? '1:1' : '9:16';
    const script = [job.brief.hook, ...(job.brief.keyPoints || []), job.brief.cta].filter(Boolean).join('. ');
    const body = {
      video_subject: `${job.brief.product} — ${job.brief.brand || 'VELOURA'} ad`,
      video_script: script || job.prompt.positive.slice(0, 500),
      video_terms: (job.brief.keyPoints || []).join(', ') || job.brief.product,
      video_count: 1, video_aspect: aspect, video_concat_mode: 'sequential', video_clip_duration: 5,
      video_source: s.mptVideoSource || 'pexels',
      subtitle_enabled: true, font_size: 60, text_fore_color: '#FFFFFF', stroke_color: '#000000', stroke_width: 1.5, subtitle_position: 'bottom',
      bgm_type: 'random', bgm_volume: 0.2, voice_name: 'en-US-JennyNeural', voice_volume: 1.0, voice_rate: 1.0,
      video_language: job.brief.language || 'en-US'
    };
    const headers = { 'Content-Type': 'application/json' };
    if (s.mptApiKey) headers['x-api-key'] = s.mptApiKey;
    const res = await fetchRetry(base + '/api/v1/videos', { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('MoneyPrinterTurbo submit failed: ' + (data.message || 'HTTP ' + res.status));
    return { externalId: data.data?.task_id, startedAt: now() };
  },
  async poll(job) {
    const base = providerUrl('mpt');
    const s = getSettings();
    const headers = s.mptApiKey ? { 'x-api-key': s.mptApiKey } : {};
    const res = await fetchRetry(base + '/api/v1/tasks/' + job.engine.externalId, { headers });
    if (!res.ok) throw new Error('MoneyPrinterTurbo poll failed: ' + res.status);
    const d = (await res.json()).data || {};
    const vids = (d.combined_videos && d.combined_videos.length) ? d.combined_videos : d.videos;
    const abs = (u) => (/^https?:\/\//.test(u) ? u : base + (u.startsWith('/') ? u : '/' + u));
    if (vids && vids.length) return { state: 'succeeded', progress: 1, stage: 'render', assetUrl: abs(vids[0]) };
    if (d.state === 3 || d.error) return { state: 'failed', progress: 1, stage: 'render', failReason: d.error || 'MPT task failed' };
    return { state: 'running', progress: Math.min(0.9, (Number(d.progress) || 40) / 100), stage: 'render' };
  }
};

/* ---------------- connection probes (desk Integrations → Test) ---------------- */
const healthCache = new Map(); // id -> { at, result }
export async function probeCached(id, maxAgeMs = 30000) {
  const hit = healthCache.get(id);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.result;
  const result = await probeProvider(id);
  healthCache.set(id, { at: Date.now(), result });
  return result;
}
export function peekHealth(id, maxAgeMs = 60000) {
  const hit = healthCache.get(id);
  return hit && Date.now() - hit.at < maxAgeMs ? hit.result : null;
}
export function invalidateHealth(id) { if (id) healthCache.delete(id); else healthCache.clear(); }

export async function probeProvider(id) {
  const t0 = now();
  const p = aiConfig.providers[id];
  if (!p) return { ok: false, detail: 'Unknown provider' };
  for (let attempt = 1; attempt <= 2; attempt++) {
    const out = await probeOnce(id, p, t0);
    if (out.ok || attempt === 2 || !/fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|socket|Timeout/i.test(out.detail)) return out;
    await new Promise((r) => setTimeout(r, 1200));
  }
}

async function probeOnce(id, p, t0) {
  try {
    if (p.kind === 'demo') return { ok: true, detail: 'Demo renderer always available', latencyMs: 0 };
    if (id === 'comfyui') {
      const res = await fetchRetry(providerUrl('comfyui') + '/system_stats', { timeoutMs: 6000 }, 1);
      if (!res.ok) return { ok: false, detail: 'ComfyUI responded HTTP ' + res.status };
      const d = await res.json().catch(() => ({}));
      const gpu = d.devices?.[0]?.name || 'GPU';
      return { ok: true, detail: `ComfyUI online · ${gpu}`, latencyMs: now() - t0 };
    }
    if (id === 'mpt') {
      const s = getSettings();
      const headers = s.mptApiKey ? { 'x-api-key': s.mptApiKey } : {};
      const res = await fetchRetry(providerUrl('mpt') + '/api/v1/tasks?page=1&page_size=1', { headers });
      if (res.status === 401 || res.status === 403) return { ok: false, detail: 'MPT requires an API key (set MPT_API_KEY)' };
      if (!res.ok) return { ok: false, detail: 'MPT responded HTTP ' + res.status };
      return { ok: true, detail: 'MoneyPrinterTurbo API online', latencyMs: now() - t0 };
    }
    if (id === 'veo') {
      if (!providerKey(id)) return { ok: false, detail: 'Premium: add a GOOGLE_AI_API_KEY to enable Veo' };
      const res = await fetchRetry(providerUrl('veo') + '/models', { headers: { 'x-goog-api-key': providerKey(id) }, timeoutMs: 8000 }, 1);
      if (res.status === 401 || res.status === 403) return { ok: false, detail: 'Google key rejected (401/403)' };
      if (!res.ok) return { ok: false, detail: 'Google API responded HTTP ' + res.status };
      const d = await res.json().catch(() => ({}));
      const names = (d.models || []).map((m) => String(m.name || '').replace('models/', ''));
      const want = providerModel(id);
      const listed = !want || names.includes(want);
      const paidNote = id === 'gemini' ? ' · Omni needs a paid billing tier (free limit 0/day)' : ' · Veo generation needs a paid billing tier on most keys';
      // Veo models aren't always enumerated by /models — a 200 means the key is accepted.
      if (id === 'veo') return { ok: true, detail: `Key accepted · ${want} via predictLongRunning${paidNote}`, latencyMs: now() - t0 };
      return { ok: listed, detail: listed ? `Key accepted · ${want || 'model'} listed${paidNote}` : `Key accepted but ${want} not listed for this key`, latencyMs: now() - t0 };
    }
    // other cloud providers: key presence is the gate; live call exercised on first job
    if (p.envKey && !providerKey(id)) return { ok: false, detail: `Set ${p.envKey} (or add a key in Integrations) to enable` };
    return { ok: true, detail: `${p.envKey} configured · live call tested on first job`, latencyMs: 0 };
  } catch (e) {
    const cause = e.cause?.code || e.cause?.message || e.cause?.name || '';
    return { ok: false, detail: (e.name === 'TimeoutError' ? 'Timed out — is the service running?' : String(e.message || e)) + (cause ? ` [${cause}]` : ''), latencyMs: now() - t0 };
  }
}

export const adapters = { demo: demoAdapter, comfyui: comfyuiAdapter, mpt: mptAdapter, veo: veoAdapter };
