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

/* ---------------- Runway Gen-4 ---------------- */
export const runwayAdapter = {
  id: 'runway',
  async submit(job) {
    const key = providerKey('runway');
    const model = job.engine.model || providerModel('runway');
    const ratio = aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok;
    const res = await fetchRetry(providerUrl('runway') + '/image_to_video', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'X-Runway-Version': '2024-11-06'
      },
      body: JSON.stringify({
        model,
        promptText: job.prompt.positive.slice(0, 1000),
        duration: Math.min(job.brief.durationSec || 8, 10),
        ratio: ratio.ratio === '9:16' ? '720:1280' : ratio.ratio === '16:9' ? '1280:720' : '960:960',
        ...(job.brief.referenceImageUrl ? { promptImage: job.brief.referenceImageUrl } : {})
      })
    });
    if (!res.ok) throw new Error('Runway submit failed: ' + res.status + ' ' + (await res.text()).slice(0, 200));
    const data = await res.json();
    return { externalId: data.id, startedAt: now() };
  },
  async poll(job) {
    const res = await fetchRetry(providerUrl('runway') + '/tasks/' + job.engine.externalId, {
      headers: { Authorization: 'Bearer ' + providerKey('runway'), 'X-Runway-Version': '2024-11-06' }
    });
    if (!res.ok) throw new Error('Runway poll failed: ' + res.status);
    const d = await res.json();
    const map = { PENDING: 'running', RUNNING: 'running', SUCCEEDED: 'succeeded', FAILED: 'failed', THROTTLED: 'running' };
    return {
      state: map[d.status] || 'running',
      progress: typeof d.progress === 'number' ? d.progress : (d.status === 'SUCCEEDED' ? 1 : 0.5),
      stage: 'render',
      assetUrl: d.output?.[0] || null,
      failReason: d.failure || null
    };
  }
};

/* ---------------- Kling ---------------- */
export const klingAdapter = {
  id: 'kling',
  async submit(job) {
    // Kling uses JWT-signed API access; env may hold a pre-signed bearer for simplicity.
    const key = providerKey('kling');
    const res = await fetchRetry(providerUrl('kling') + '/v1/videos/text2video', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model_name: job.engine.model || providerModel('kling'),
        prompt: job.prompt.positive.slice(0, 2500),
        negative_prompt: job.prompt.negative.slice(0, 500),
        duration: String(Math.min(job.brief.durationSec || 5, 10)),
        aspect_ratio: (aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok).ratio,
        mode: 'pro'
      })
    });
    if (!res.ok) throw new Error('Kling submit failed: ' + res.status);
    const d = await res.json();
    return { externalId: d.data?.task_id, startedAt: now() };
  },
  async poll(job) {
    const res = await fetchRetry(providerUrl('kling') + '/v1/videos/text2video/' + job.engine.externalId, {
      headers: { Authorization: 'Bearer ' + providerKey('kling') }
    });
    if (!res.ok) throw new Error('Kling poll failed: ' + res.status);
    const d = (await res.json()).data || {};
    const st = d.task_status;
    return {
      state: st === 'succeed' ? 'succeeded' : st === 'failed' ? 'failed' : 'running',
      progress: st === 'succeed' ? 1 : 0.5,
      stage: 'render',
      assetUrl: d.task_result?.videos?.[0]?.url || null,
      failReason: d.task_status_msg || null
    };
  }
};

/* ---------------- Luma Ray 2 ---------------- */
export const lumaAdapter = {
  id: 'luma',
  async submit(job) {
    const res = await fetchRetry(providerUrl('luma') + '/generations', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + providerKey('luma'), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: job.engine.model || providerModel('luma'),
        prompt: job.prompt.positive.slice(0, 2000),
        aspect_ratio: (aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok).ratio,
        resolution: '1080p', loop: false
      })
    });
    if (!res.ok) throw new Error('Luma submit failed: ' + res.status);
    const d = await res.json();
    return { externalId: d.id, startedAt: now() };
  },
  async poll(job) {
    const res = await fetchRetry(providerUrl('luma') + '/generations/' + job.engine.externalId, {
      headers: { Authorization: 'Bearer ' + providerKey('luma') }
    });
    if (!res.ok) throw new Error('Luma poll failed: ' + res.status);
    const d = await res.json();
    return {
      state: d.state === 'completed' ? 'succeeded' : d.state === 'failed' ? 'failed' : 'running',
      progress: d.state === 'completed' ? 1 : 0.5,
      stage: 'render',
      assetUrl: d.assets?.video || null,
      failReason: d.failure_reason || null
    };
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

/* ---------------- Replicate ---------------- */
export const replicateAdapter = {
  id: 'replicate',
  async submit(job) {
    const model = job.engine.model || providerModel('replicate');
    const res = await fetchRetry(`${providerUrl('replicate')}/models/${model}/predictions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + providerKey('replicate'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: { prompt: job.prompt.positive.slice(0, 2000), prompt_optimizer: true } })
    });
    if (!res.ok) throw new Error('Replicate submit failed: ' + res.status);
    const d = await res.json();
    return { externalId: d.id, startedAt: now() };
  },
  async poll(job) {
    const res = await fetchRetry(providerUrl('replicate') + '/predictions/' + job.engine.externalId, {
      headers: { Authorization: 'Bearer ' + providerKey('replicate') }
    });
    if (!res.ok) throw new Error('Replicate poll failed: ' + res.status);
    const d = await res.json();
    const out = Array.isArray(d.output) ? d.output[0] : d.output;
    return {
      state: d.status === 'succeeded' ? 'succeeded' : ['failed', 'canceled'].includes(d.status) ? 'failed' : 'running',
      progress: d.status === 'succeeded' ? 1 : 0.5,
      stage: 'render', assetUrl: out || null, failReason: d.error || null
    };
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

/* ---------------- fal.ai (one key → many video models) ---------------- */
export const falAdapter = {
  id: 'fal',
  async submit(job) {
    const key = providerKey('fal');
    const modelId = aiConfig.falModels[job.engine.model] ? job.engine.model : 'wan-2.2';
    const m = aiConfig.falModels[modelId];
    const ratio = (aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok).ratio;
    const res = await fetchRetry(providerUrl('fal') + '/' + m.endpoint, {
      method: 'POST', headers: { Authorization: 'Key ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(m.build(job.brief, job.prompt, ratio))
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('fal submit failed: ' + (data.detail ? JSON.stringify(data.detail).slice(0, 200) : 'HTTP ' + res.status));
    // fal returns canonical status/response URLs; sub-path endpoints (wan/v2.2-a14b/…) must use them.
    return { externalId: data.request_id, startedAt: now(), statusUrl: data.status_url || null, responseUrl: data.response_url || null };
  },
  async poll(job) {
    const key = providerKey('fal');
    const modelId = aiConfig.falModels[job.engine.model] ? job.engine.model : 'wan-2.2';
    const endpoint = aiConfig.falModels[modelId].endpoint;
    const headers = { Authorization: 'Key ' + key };
    const appId = endpoint.split('/').slice(0, 2).join('/'); // owner/app — fal queue paths use the app id only
    const statusUrl = job.engine.statusUrl || `${providerUrl('fal')}/${appId}/requests/${job.engine.externalId}/status`;
    const responseUrl = job.engine.responseUrl || `${providerUrl('fal')}/${appId}/requests/${job.engine.externalId}`;
    const st = await fetchRetry(statusUrl, { headers });
    if (!st.ok) throw new Error('fal status failed: ' + st.status);
    const s = await st.json();
    if (s.status !== 'COMPLETED') return { state: 'running', progress: s.status === 'IN_PROGRESS' ? 0.6 : 0.3, stage: 'render' };
    const rr = await fetchRetry(responseUrl, { headers });
    const data = await rr.json().catch(() => ({}));
    const url = data.video?.url || data.videos?.[0]?.url || null;
    return { state: url ? 'succeeded' : 'failed', progress: 1, stage: 'render', assetUrl: url, failReason: url ? null : 'fal returned no video' };
  }
};

/* ---------------- Alibaba Model Studio (DashScope / Token Plan) Wan ---------------- */
export const alibabaAdapter = {
  id: 'alibaba',
  async submit(job) {
    const ratio = (aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok).ratio;
    const model = job.engine.model || providerModel('alibaba');
    const dur = job.engine.durationSec || Math.max(3, Math.min(15, Number(job.brief.durationSec) || 5));
    // Token-Plan families (happyhorse / wan3.0 / happywan) take resolution+ratio+duration;
    // classic wan2.x takes size "W*H". Sending the wrong shape is a hard 400.
    const tokenPlan = model.startsWith('happy') || model.startsWith('wan3');
    const parameters = tokenPlan
      ? { resolution: '720P', ratio, duration: dur, ...(model === 'happywan' ? { audio: true } : {}) }
      : {
          size: ratio === '16:9' ? '1280*720' : ratio === '1:1' ? '960*960' : '720*1280',
          prompt_extend: true
        };
    const input = { prompt: job.prompt.positive.slice(0, 1500) };
    if (!tokenPlan) input.negative_prompt = job.prompt.negative.slice(0, 500);
    const res = await fetchRetry(providerUrl('alibaba') + '/api/v1/services/aigc/video-generation/video-synthesis', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + providerKey('alibaba'), 'Content-Type': 'application/json', 'X-DashScope-Async': 'enable' },
      body: JSON.stringify({ model, input, parameters })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.output?.task_id) throw new Error('DashScope submit failed: ' + (d.message || d.code || 'HTTP ' + res.status));
    return { externalId: d.output.task_id, startedAt: now() };
  },
  async poll(job) {
    const res = await fetchRetry(providerUrl('alibaba') + '/api/v1/tasks/' + job.engine.externalId, { headers: { Authorization: 'Bearer ' + providerKey('alibaba') } });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('DashScope poll failed: ' + res.status);
    const st = d.output?.task_status;
    return {
      state: st === 'SUCCEEDED' ? 'succeeded' : (st === 'FAILED' || st === 'UNKNOWN') ? 'failed' : 'running',
      progress: st === 'SUCCEEDED' ? 1 : 0.5, stage: 'render',
      assetUrl: d.output?.video_url || null, failReason: d.output?.message || d.message || null
    };
  }
};

/* ---------------- Agnes Video 2.5 / 2.5 Flash (OpenAI Videos-compatible) ---------------- */
// POST {origin}/v1/videos → video_id; GET {origin}/agnesapi?video_id=&model_name= → status/url.
// width/height/fps/num_frames are rejected (400) by 2.5 — only seconds/size/aspect_ratio.
export const agnesAdapter = {
  id: 'agnes',
  async submit(job) {
    const model = job.engine.model || providerModel('agnes');
    const flash = /flash/.test(model);
    const legacy = /v2\.0/.test(model);
    const ratio = job.engine.ratio || '9:16';
    const seconds = String(Math.max(4, Math.min(12, job.engine.durationSec || 5)));
    let body;
    if (legacy) {
      // agnes-video-v2.0 uses the older width/height/num_frames shape.
      const dims = { '9:16': [720, 1280], '16:9': [1152, 768], '1:1': [960, 960], '3:4': [834, 1112] }[ratio] || [720, 1280];
      body = { model, prompt: job.prompt.positive.slice(0, 2500), width: dims[0], height: dims[1], num_frames: Number(seconds) * 24 + 1, frame_rate: 24 };
      if (job.brief.referenceImageUrl) body.extra_body = { image: [job.brief.referenceImageUrl] };
    } else {
      body = {
        model, prompt: job.prompt.positive.slice(0, 2500), seconds, n: 1,
        size: flash ? '720P' : (getSettings().agnesSize || '1080P'),
        aspect_ratio: ratio,
        mode: job.brief.referenceImageUrl ? 'keyframe' : 'text',
        ...(job.brief.referenceImageUrl ? { first_frame: job.brief.referenceImageUrl } : {})
      };
    }
    const res = await fetchRetry(providerUrl('agnes') + '/v1/videos', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + providerKey('agnes'), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }, 2);
    const d = await res.json().catch(() => ({}));
    const vid = d.video_id || d.task_id || d.id;
    if (!res.ok || !vid) throw new Error(`Agnes submit failed: HTTP ${res.status} ${typeof d.detail === 'string' ? d.detail : (d.error?.message || '')}`.trim());
    return { externalId: vid, startedAt: now() };
  },
  async poll(job) {
    const model = job.engine.model || providerModel('agnes');
    const q = `video_id=${encodeURIComponent(job.engine.externalId)}&model_name=${encodeURIComponent(model)}`;
    const res = await fetchRetry(`${providerUrl('agnes')}/agnesapi?${q}`, { headers: { Authorization: 'Bearer ' + providerKey('agnes') } });
    if (res.status === 429) return { state: 'running', progress: 0.5, stage: 'render' }; // back off, keep waiting
    if (!res.ok) throw new Error('Agnes poll failed: ' + res.status);
    const d = await res.json().catch(() => ({}));
    const pct = Math.max(0.05, Math.min(0.95, (Number(d.progress) || 0) / 100));
    if (d.status === 'failed') return { state: 'failed', progress: 1, stage: 'render', failReason: d.error?.message || 'Agnes generation failed' };
    if (d.status !== 'completed') return { state: 'running', progress: pct, stage: 'render' };
    const url = d.url || d.video_url || d.remixed_from_video_id || null;
    return { state: url ? 'succeeded' : 'failed', progress: 1, stage: 'render', assetUrl: url, failReason: url ? null : 'Agnes returned no video url' };
  }
};

/* ---------------- Google Gemini Omni (Interactions API, video+audio) ---------------- */
export const geminiAdapter = {
  id: 'gemini',
  async submit(job) {
    const ratio = (aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok).ratio;
    const dur = job.engine.durationSec || Math.max(3, Math.min(10, job.brief.durationSec || 5));
    const text = `${job.prompt.positive}\nThe clip is ${dur} seconds long in ${ratio === '16:9' ? '16:9 landscape' : '9:16 portrait'} aspect ratio.`;
    const res = await fetchRetry(providerUrl('gemini') + '/v1beta/interactions', {
      method: 'POST',
      headers: { 'x-goog-api-key': providerKey('gemini'), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: job.engine.model || providerModel('gemini'),
        input: [{ type: 'text', text }],
        generation_config: { temperature: 1, top_p: 0.95 }
      })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.id) throw new Error('Gemini Omni submit failed: ' + (d.error?.message || 'HTTP ' + res.status));
    return { externalId: d.id, startedAt: now() };
  },
  async poll(job) {
    const res = await fetchRetry(providerUrl('gemini') + '/v1beta/interactions/' + job.engine.externalId, { headers: { 'x-goog-api-key': providerKey('gemini') } });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('Gemini Omni poll failed: ' + res.status);
    if (d.status !== 'completed') {
      return { state: ['failed', 'cancelled', 'incomplete'].includes(d.status) ? 'failed' : 'running', progress: 0.5, stage: 'render', failReason: d.status };
    }
    let url = null;
    for (const step of d.steps || []) for (const c of step.content || []) {
      if ((c.mime_type || '').startsWith('video')) { url = c.uri || (c.data ? `data:${c.mime_type};base64,${c.data}` : null); break; }
    }
    return { state: url ? 'succeeded' : 'failed', progress: 1, stage: 'render', assetUrl: url, failReason: url ? null : 'no video in interaction output' };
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
    if (id === 'fal') {
      if (!providerKey('fal')) return { ok: false, detail: 'Set FAL_KEY to enable' };
      const res = await fetchRetry(providerUrl('fal') + '/fal-ai/wan/v2.2-a14b/text-to-video/requests/ping/status', { headers: { Authorization: 'Key ' + providerKey('fal') } });
      if (res.status === 401 || res.status === 403) return { ok: false, detail: 'fal key rejected (401/403)' };
      return { ok: true, detail: 'fal.ai reachable · key accepted', latencyMs: now() - t0 };
    }
    if (id === 'alibaba') {
      if (!providerKey('alibaba')) return { ok: false, detail: 'Add a DashScope / Token-Plan key to enable' };
      // Non-billing auth probe: polling a nonexistent task returns 200 UNKNOWN with a valid key.
      const res = await fetchRetry(providerUrl('alibaba') + '/api/v1/tasks/veloura-probe', { headers: { Authorization: 'Bearer ' + providerKey('alibaba') }, timeoutMs: 8000 }, 1);
      if (res.status === 401 || res.status === 403) return { ok: false, detail: `Key rejected on ${new URL(providerUrl('alibaba')).host} — Token-Plan (sk-sp-) keys only work on token-plan.maas.qwencloudapi.com` };
      if (!res.ok) return { ok: false, detail: 'DashScope responded HTTP ' + res.status };
      return { ok: true, detail: `Key accepted on ${new URL(providerUrl('alibaba')).host} · model ${providerModel('alibaba')}`, latencyMs: now() - t0 };
    }
    if (id === 'gemini' || id === 'veo') {
      if (!providerKey(id)) return { ok: false, detail: 'Add a GOOGLE_AI_API_KEY (shared by Veo + Gemini Omni) to enable' };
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
    if (id === 'agnes') {
      if (!providerKey('agnes')) return { ok: false, detail: 'Add an Agnes AI key (platform.agnes-ai.com) to enable' };
      // Non-billing auth probe: a bogus video_id returns 404 with a valid key, 401/403 otherwise.
      const res = await fetchRetry(providerUrl('agnes') + '/agnesapi?video_id=veloura-probe&model_name=' + encodeURIComponent(providerModel('agnes')), { headers: { Authorization: 'Bearer ' + providerKey('agnes') }, timeoutMs: 8000 }, 1);
      if (res.status === 401 || res.status === 403) return { ok: false, detail: 'Agnes key rejected (401/403)' };
      if (res.status >= 500) return { ok: false, detail: 'Agnes API responded HTTP ' + res.status };
      return { ok: true, detail: `Agnes key accepted · ${providerModel('agnes')}`, latencyMs: now() - t0 };
    }
    // other cloud providers: key presence is the gate; live call exercised on first job
    if (p.envKey && !providerKey(id)) return { ok: false, detail: `Set ${p.envKey} (or add a key in Integrations) to enable` };
    return { ok: true, detail: `${p.envKey} configured · live call tested on first job`, latencyMs: 0 };
  } catch (e) {
    const cause = e.cause?.code || e.cause?.message || e.cause?.name || '';
    return { ok: false, detail: (e.name === 'TimeoutError' ? 'Timed out — is the service running?' : String(e.message || e)) + (cause ? ` [${cause}]` : ''), latencyMs: now() - t0 };
  }
}

export const adapters = {
  demo: demoAdapter, agnes: agnesAdapter, comfyui: comfyuiAdapter, mpt: mptAdapter, fal: falAdapter, alibaba: alibabaAdapter, gemini: geminiAdapter,
  runway: runwayAdapter, kling: klingAdapter, luma: lumaAdapter, veo: veoAdapter, replicate: replicateAdapter
};
