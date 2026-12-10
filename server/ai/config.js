// VELOURA AI Ad Engine — configuration.
// Hybrid by design: a premium demo renderer runs out of the box; LOCAL open-source
// engines (ComfyUI GPU + MoneyPrinterTurbo ad factory) and CLOUD providers activate
// when enabled/configured. Routing preference is admin-configurable (local-first).
import { getSettings } from '../settings.js';

export const aiConfig = {
  providers: {
    // ---- LOCAL / OPEN-SOURCE ----
    comfyui: {
      label: 'ComfyUI · Local GPU', kind: 'local', envKey: null,
      baseUrl: 'http://127.0.0.1:8188',
      models: ['wan2.1-t2v-1.3b', 'wan2.2-ti2v-5b', 'ltx-video', 'custom-workflow'],
      maxDurationSec: 10, strengths: ['free local renders', 'Wan / LTX / HunyuanVideo', 'full control & privacy'], costPerSec: 0,
      setup: {
        summary: 'Run open-weight video models on your own GPU through ComfyUI’s HTTP API. Best quality-per-dollar; needs an NVIDIA GPU.',
        docs: 'https://github.com/comfyanonymous/ComfyUI',
        requirements: 'NVIDIA GPU · 8GB VRAM (Wan 1.3B / 5B) · 12–24GB for 14B / LTX-2 · Python 3.11+',
        env: [{ name: 'COMFYUI_URL', desc: 'ComfyUI base URL', example: 'http://127.0.0.1:8188' }],
        steps: [
          'Install ComfyUI: git clone https://github.com/comfyanonymous/ComfyUI && pip install -r requirements.txt',
          'Download Wan 2.1 T2V 1.3B weights into models/diffusion_models, umt5_xxl text encoder into models/text_encoders, wan_2.1_vae into models/vae (links in the docs).',
          'Start ComfyUI: python main.py --listen 127.0.0.1 --port 8188',
          'In VELOURA Desk → Integrations, set the URL, press Test, then Enable.',
          'Optional: load any Wan/LTX template in ComfyUI, export “Save (API Format)”, paste it into the custom workflow box using {{prompt}} {{negative}} {{seed}} {{width}} {{height}} {{frames}} {{fps}} tokens.'
        ],
        notes: 'Default template renders ~5s 480×832 WEBM (Wan 1.3B). Install VideoHelperSuite and swap SaveWEBM for VHS_VideoCombine to output MP4. For 9:16 ads use width 480 / height 832.'
      }
    },
    mpt: {
      label: 'MoneyPrinterTurbo · Ad Factory', kind: 'local', envKey: null,
      baseUrl: 'http://127.0.0.1:8080',
      models: ['mpt-reels'],
      maxDurationSec: 60, strengths: ['script → voice → footage → subtitles → music', 'faceless TikTok/Reels ads', 'no GPU required'], costPerSec: 0,
      setup: {
        summary: 'Open-source (MIT) short-video factory: an LLM writes the ad script, stock/AI footage is matched, Edge-TTS voices it, Whisper subtitles + BGM are burned in. Perfect for faceless ad Reels at volume.',
        docs: 'https://github.com/harry0703/MoneyPrinterTurbo',
        requirements: 'Python 3.11+ (or Docker) · CPU-only works · free Pexels/Pixabay key for footage · any LLM key (or local Ollama)',
        env: [
          { name: 'MPT_URL', desc: 'MoneyPrinterTurbo API base URL', example: 'http://127.0.0.1:8080' },
          { name: 'MPT_API_KEY', desc: 'Optional API key (x-api-key) if you secured the MPT API', example: '' }
        ],
        steps: [
          'Easiest: docker compose -f docker-compose.release.yml up  (WebUI :8501, API :8080/docs)',
          'Or: pip install mpt && mpt webui  (desktop/WebUI); run the API with: python main.py',
          'In MPT config.toml / WebUI set an LLM provider (OpenAI, DeepSeek, Gemini, or local Ollama) and a Pexels/Pixabay API key for footage.',
          'In VELOURA Desk → Integrations, set the URL, Test, then Enable. VELOURA sends the ad brief; MPT returns a finished 9:16 reel.'
        ],
        notes: 'Fully local possible: Ollama for scripts + Edge-TTS (free) for voice + local footage. Output is ready-to-post MP4 with captions and music.'
      }
    },
    // ---- CLOUD ----
    fal: {
      label: 'fal.ai · Model Hub', kind: 'cloud', envKey: 'FAL_KEY',
      baseUrl: 'https://queue.fal.run',
      models: ['wan-2.2', 'kling-2.1', 'luma-ray-2', 'minimax', 'veo-3', 'ltx-video'],
      maxDurationSec: 10, strengths: ['one key → many models', 'Wan / Kling / Luma / MiniMax / Veo / LTX', 'fast queue inference'], costPerSec: 0.06,
      setup: {
        summary: 'One API key unlocks dozens of video models through a single queue API — the widest variety with the least setup.',
        docs: 'https://fal.ai/models?categories=text-to-video',
        env: [{ name: 'FAL_KEY', desc: 'fal.ai API key', example: 'key_id:key_secret' }],
        steps: ['Create a key at fal.ai/dashboard/keys', 'Set FAL_KEY in the environment and restart', 'Pick a model per job (Wan 2.2, Kling 2.1, Luma Ray 2, MiniMax, Veo 3, LTX-Video).'],
        notes: 'Pay-per-use. Model ids map to fal endpoints in the engine; add more in aiConfig.falModels.'
      }
    },
    runway: {
      label: 'Runway Gen-4', kind: 'cloud', envKey: 'RUNWAY_API_KEY', baseUrl: 'https://api.dev.runwayml.com/v1',
      models: ['gen4_turbo', 'gen4'], maxDurationSec: 10, strengths: ['cinematic motion', 'camera control'], costPerSec: 0.05,
      setup: { summary: 'Cinematic motion and camera control.', docs: 'https://docs.dev.runwayml.com', env: [{ name: 'RUNWAY_API_KEY', desc: 'Runway API key', example: 'key_…' }], steps: ['Get a key at dev.runwayml.com', 'Set RUNWAY_API_KEY and restart.'], notes: 'Image-to-video endpoint; reference image optional.' }
    },
    kling: {
      label: 'Kling 2.1 Master', kind: 'cloud', envKey: 'KLING_API_KEY', baseUrl: 'https://api.klingai.com',
      models: ['kling-v2-master', 'kling-v2-1'], maxDurationSec: 10, strengths: ['human realism', 'product handling'], costPerSec: 0.07,
      setup: { summary: 'Strong human realism and product handling.', docs: 'https://app.klingai.com/global/dev/document-api', env: [{ name: 'KLING_API_KEY', desc: 'Kling bearer/JWT', example: '' }], steps: ['Create API access in the Kling dev console', 'Set KLING_API_KEY and restart.'], notes: 'Kling signs requests with JWT; supply a pre-signed bearer or use fal.ai’s Kling route instead.' }
    },
    veo: {
      label: 'Google Veo 3', kind: 'cloud', envKey: 'GOOGLE_AI_API_KEY', baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      models: ['veo-3.1-generate-preview', 'veo-3.1-fast-generate-preview', 'veo-3.0-generate-preview', 'veo-3.0-fast-generate-preview'], maxDurationSec: 8, strengths: ['native audio', 'physics'], costPerSec: 0.15,
      setup: { summary: 'Native audio and strong physics.', docs: 'https://ai.google.dev/gemini-api/docs/video', env: [{ name: 'GOOGLE_AI_API_KEY', desc: 'Google AI Studio key', example: 'AIza…' }], steps: ['Get a key at aistudio.google.com/app/apikey', 'Set GOOGLE_AI_API_KEY and restart.'], notes: 'Long-running predict operation; polled until done.' }
    },
    gemini: {
      label: 'Google Gemini Omni (video+audio)', kind: 'cloud', envKey: 'GOOGLE_AI_API_KEY', baseUrl: 'https://generativelanguage.googleapis.com', originOnly: true,
      models: ['gemini-omni-1.2-flash', 'gemini-omni-1.1-flash', 'gemini-omni-flash-preview'], maxDurationSec: 10,
      strengths: ['video with native audio', '720p 24fps', 'reference images/videos', '3–10s clips'], costPerSec: 0.14,
      setup: {
        summary: 'Gemini Omni Flash via the Interactions API: text/reference-to-video with synchronized audio. Duration and aspect ratio are stated in the prompt.',
        docs: 'https://ai.google.dev/gemini-api/docs/video',
        env: [{ name: 'GOOGLE_AI_API_KEY', desc: 'Google AI Studio key (shared with Veo)', example: 'AIza…' }],
        steps: ['Get a key at aistudio.google.com/app/apikey', 'Paste it in Integrations (or set GOOGLE_AI_API_KEY)', 'Pick an Omni Flash model'],
        notes: 'Outputs 720p/24fps with audio; 9:16 or 16:9; 3–10 seconds.'
      }
    },
    luma: {
      label: 'Luma Ray 2', kind: 'cloud', envKey: 'LUMA_API_KEY', baseUrl: 'https://api.lumalabs.ai/dream-machine/v1',
      models: ['ray-2', 'ray-flash-2'], maxDurationSec: 9, strengths: ['natural motion', 'speed'], costPerSec: 0.04,
      setup: { summary: 'Natural motion, fast turns.', docs: 'https://docs.lumalabs.ai', env: [{ name: 'LUMA_API_KEY', desc: 'Luma API key', example: 'luma-…' }], steps: ['Get a key at lumalabs.ai/dream-machine/api', 'Set LUMA_API_KEY and restart.'], notes: '' }
    },
    replicate: {
      label: 'Replicate', kind: 'cloud', envKey: 'REPLICATE_API_TOKEN', baseUrl: 'https://api.replicate.com/v1',
      models: ['minimax/video-01', 'luma/ray'], maxDurationSec: 6, strengths: ['model variety', 'open models on demand'], costPerSec: 0.05,
      setup: { summary: 'Run many open video models on demand.', docs: 'https://replicate.com/docs', env: [{ name: 'REPLICATE_API_TOKEN', desc: 'Replicate token', example: 'r8_…' }], steps: ['Get a token at replicate.com/account/api-tokens', 'Set REPLICATE_API_TOKEN and restart.'], notes: '' }
    },
    alibaba: {
      label: 'Alibaba Wan · Token Plan / DashScope', kind: 'cloud', envKey: 'DASHSCOPE_API_KEY', baseUrl: 'https://token-plan.maas.qwencloudapi.com', originOnly: true,
      // Token-Plan keys (sk-sp-…) only work on token-plan.maas.qwencloudapi.com with these models.
      // Classic wan2.x IDs require a pay-as-you-go key on dashscope.aliyuncs.com.
      models: ['happyhorse-1.1-t2v', 'wan3.0-video', 'happywan', 'wan2.6-t2v', 'wan2.5-t2v-preview', 'wan2.2-t2v-plus', 'wanx2.1-t2v-turbo'], maxDurationSec: 15,
      strengths: ['Wan 2.6/2.5 native audio', 'strong prompt adherence', 'Token Plan pricing'], costPerSec: 0.07,
      setup: {
        summary: 'Alibaba Wan text-to-video (async task API). Token-Plan keys (sk-sp-…) must use the token-plan origin with happyhorse/wan3.0 models; classic wan2.x models need a pay-as-you-go DashScope key.',
        docs: 'https://docs.qwencloud.com/token-plan/best-practices/video-generation',
        env: [{ name: 'DASHSCOPE_API_KEY', desc: 'Model Studio API key', example: 'sk-sp-…' }],
        steps: ['Paste your Token-Plan (sk-sp-…) or DashScope key', 'Base URL is the ORIGIN only — the /api/v1 task paths are added automatically', 'Pick happyhorse-1.1-t2v / wan3.0-video for Token Plan; wan2.x for pay-as-you-go'],
        notes: 'Submit POST /api/v1/services/aigc/video-generation/video-synthesis (X-DashScope-Async), poll /api/v1/tasks/{id}. The /compatible-mode/v1 URL is for LLM calls only and is auto-separated.'
      }
    },
    agnes: {
      label: 'Agnes Video 2.5', kind: 'cloud', envKey: 'AGNES_API_KEY', baseUrl: 'https://apihub.agnes-ai.com', originOnly: true,
      // Docs: https://wiki.agnes-ai.com/en/docs/agnes-video-25 — POST /v1/videos, poll GET /agnesapi?video_id=&model_name=
      models: ['agnes-video-2.5-flash', 'agnes-video-2.5', 'agnes-video-v2.0'], maxDurationSec: 12,
      strengths: ['text / keyframe / reference-to-video', 'native audio', '9:16 · 3:4 · 1:1 · 16:9', '2.5 Flash free for a limited time'], costPerSec: 0.025,
      resolutions: ['720P', '1080P', '1K', '2K'],
      setup: {
        summary: 'Agnes AI video (OpenAI Videos-compatible async API). 2.5 Flash = 720P only (currently free trial pricing); 2.5 = 720P/1080P/2K. Reference image → keyframe (first frame) mode.',
        docs: 'https://wiki.agnes-ai.com/en/docs/agnes-video-25',
        env: [{ name: 'AGNES_API_KEY', desc: 'Agnes AI platform API key', example: 'sk-…' }],
        steps: ['Create a key at platform.agnes-ai.com', 'Paste it in Integrations (or set AGNES_API_KEY)', 'Base URL is the origin https://apihub.agnes-ai.com — /v1/videos and /agnesapi are added automatically', 'Pick agnes-video-2.5-flash (720P) or agnes-video-2.5 (up to 2K)'],
        notes: 'Duration 4–12s. Aspect 4:5 is not supported and is sent as 3:4. Polled with video_id + model_name (required for keyframe mode). Output URL is downloaded and stored locally.'
      }
    },
    demo: {
      label: 'Veloura Render Lab (demo)', kind: 'demo', envKey: null, baseUrl: null,
      models: ['veloura-cinema-1'], maxDurationSec: 12, strengths: ['offline demo', 'deterministic QC'], costPerSec: 0,
      setup: { summary: 'Always-on offline simulator for previews and tests.', docs: '', env: [], steps: [], notes: 'No keys needed. Renders staged progress and uses local sample films as deliverables.' }
    }
  },

  // fal.ai model registry: job.engine.model → endpoint + input builder.
  falModels: {
    'wan-2.2': { endpoint: 'fal-ai/wan/v2.2-a14b/text-to-video', label: 'Wan 2.2 A14B', build: (b, p, ratio) => ({ prompt: p.positive, negative_prompt: p.negative, resolution: '720p', duration: String(Math.min(b.durationSec || 5, 10)), aspect_ratio: ratio }) },
    'kling-2.1': { endpoint: 'fal-ai/kling-video/v2.1/master/text-to-video', label: 'Kling 2.1 Master', build: (b, p, ratio) => ({ prompt: p.positive, duration: String(Math.min(b.durationSec || 5, 10)), aspect_ratio: ratio }) },
    'luma-ray-2': { endpoint: 'fal-ai/luma-dream-machine/ray-2', label: 'Luma Ray 2', build: (b, p, ratio) => ({ prompt: p.positive, aspect_ratio: ratio, resolution: '1080p', duration: '5s' }) },
    'minimax': { endpoint: 'fal-ai/minimax/video-01', label: 'MiniMax video-01', build: (b, p) => ({ prompt: p.positive, prompt_optimizer: true }) },
    'veo-3': { endpoint: 'fal-ai/veo3', label: 'Google Veo 3', build: (b, p, ratio) => ({ prompt: p.positive, aspect_ratio: ratio, duration: '8s', resolution: '720p' }) },
    'ltx-video': { endpoint: 'fal-ai/ltx-video', label: 'LTX-Video', build: (b, p, ratio) => ({ prompt: p.positive, negative_prompt: p.negative, aspect_ratio: ratio }) }
  },

  worker: {
    concurrency: Number(process.env.VELOURA_AI_CONCURRENCY || 2),
    pollMs: 400,
    demoStageMs: { concept: 900, casting: 1100, storyboard: 1200, render: 2600, grade: 1000, qc: 1100, master: 800 },
    maxRetries: 2,
    jobTimeoutMs: 45 * 60_000
  },

  quality: {
    targetResolution: '2160p',
    deliveryResolutions: ['2160p', '1080p', '720p'],
    frameRate: 30,
    hdr: true,
    colorSpace: 'Rec.2020 / PQ',
    loudnessTarget: -14,
    minOverallScore: Number(process.env.VELOURA_AI_MIN_SCORE || 82),
    gates: [
      { key: 'promptAdherence', label: 'Prompt adherence', weight: 0.25, min: 80 },
      { key: 'motionCoherence', label: 'Motion coherence', weight: 0.20, min: 78 },
      { key: 'subjectConsistency', label: 'Subject consistency', weight: 0.20, min: 80 },
      { key: 'visualFidelity', label: 'Visual fidelity', weight: 0.15, min: 80 },
      { key: 'brandSafety', label: 'Brand safety', weight: 0.10, min: 90 },
      { key: 'audioQuality', label: 'Audio quality', weight: 0.10, min: 75 }
    ],
    upscale: { engine: 'temporal-superres-x2', denoise: true, deband: true, sharpen: 0.35 },
    grade: { lut: 'Veloura Warm Film v3', contrast: 1.06, saturation: 1.04, grain: 0.015 },
    audio: { normalize: true, denoise: true, limiterDb: -1.0 }
  },

  aspects: {
    'tiktok': { ratio: '9:16', width: 2160, height: 3840, label: 'TikTok / Reels / Shorts' },
    'feed': { ratio: '4:5', width: 2160, height: 2700, label: 'Instagram feed' },
    'square': { ratio: '1:1', width: 2160, height: 2160, label: 'Square / carousel' },
    'wide': { ratio: '16:9', width: 3840, height: 2160, label: 'YouTube / landscape' }
  },

  demoVideos: Array.from({ length: 13 }, (_, i) => `/assets/videos/film-${String(i + 1).padStart(2, '0')}.mp4`),
  retentionDays: Number(process.env.VELOURA_AI_RETENTION_DAYS || 30)
};

// Resolved base URL for a provider (desk settings override env/defaults).
// purpose: 'video' (default for aiConfig providers) | 'llm' (llmProviders).
// Legacy migration: the old shared 'alibaba' ID stored the LLM compatible-mode URL;
// video calls now normalize to the origin, LLM calls to …/compatible-mode/v1.
export function originOf(raw) {
  try { return new URL(String(raw)).origin; } catch { return String(raw || '').replace(/\/+$/, ''); }
}

const SHARED_KEY_GROUPS = [['alibaba', 'alibaba-llm'], ['gemini', 'veo']];

export function providerUrl(id, purpose) {
  const s = getSettings();
  const storedUrls = s.providerUrls || {};
  if (purpose === 'llm' || llmProviders[id]) {
    let base = storedUrls[id];
    if (id === 'alibaba-llm' && !base && storedUrls.alibaba) base = storedUrls.alibaba;
    base = base || llmProviders[id]?.defaultUrl || '';
    if (id === 'alibaba-llm' && !/\/compatible-mode\/v1\/?$/.test(base)) base = originOf(base) + '/compatible-mode/v1';
    return String(base).replace(/\/+$/, '');
  }
  let base = storedUrls[id];
  if (id === 'alibaba' && !base && storedUrls['alibaba-llm']) base = storedUrls['alibaba-llm'];
  if (!base) {
    if (id === 'comfyui') base = s.comfyuiUrl || process.env.COMFYUI_URL || 'http://127.0.0.1:8188';
    else if (id === 'mpt') base = s.mptUrl || process.env.MPT_URL || 'http://127.0.0.1:8080';
    else base = aiConfig.providers[id]?.baseUrl || '';
  }
  base = String(base || '').replace(/\/+$/, '');
  const reg = aiConfig.providers[id];
  if (reg?.originOnly) base = originOf(base);
  if (id === 'alibaba') base = originOf(base);
  if (id === 'fal') base = originOf(base);
  if (id === 'veo' && /\/models\/?$/.test(base)) base = base.replace(/\/models\/?$/, '');
  return base;
}

// Resolved API key: desk-stored key wins, shared-key aliases, then environment.
export function providerKey(id) {
  const s = getSettings();
  const keys = s.providerKeys || {};
  if (keys[id]) return keys[id];
  for (const group of SHARED_KEY_GROUPS) {
    if (group.includes(id)) for (const other of group) if (keys[other]) return keys[other];
  }
  const reg = aiConfig.providers[id] || llmProviders[id];
  if (reg?.envKey && process.env[reg.envKey]) return process.env[reg.envKey];
  for (const group of SHARED_KEY_GROUPS) {
    if (!group.includes(id)) continue;
    for (const other of group) {
      const r2 = aiConfig.providers[other] || llmProviders[other];
      if (r2?.envKey && process.env[r2.envKey]) return process.env[r2.envKey];
    }
  }
  return '';
}

// Full submit endpoint shown in the desk (and used by adapters) — one source of truth.
export function providerEndpoint(id) {
  const base = providerUrl(id);
  switch (id) {
    case 'alibaba': return base + '/api/v1/services/aigc/video-generation/video-synthesis';
    case 'agnes': return base + '/v1/videos → /agnesapi?video_id=';
    case 'gemini': return base + '/v1beta/interactions';
    case 'fal': return base + '/fal-ai/{model}';
    case 'comfyui': return base + '/prompt → /history → /view';
    case 'mpt': return base + '/api/v1/videos';
    case 'veo': return base + '/models/{model}:predictLongRunning';
    case 'runway': return base + '/image_to_video';
    case 'kling': return base + '/v1/videos/text2video';
    case 'luma': return base + '/generations';
    case 'replicate': return base + '/models/{model}/predictions';
    default: return base || '';
  }
}

export const TOKEN_PLAN_MODELS = ['happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v', 'wan3.0-video', 'happywan'];

// Chosen model for a provider (desk selection), else registry default.
// Token-Plan origins can't run classic wan2.x IDs — fall back to a Token-Plan model.
export function providerModel(id) {
  const s = getSettings();
  const chosen = s.providerModels?.[id] || '';
  if (id === 'alibaba' && /token-plan/i.test(providerUrl('alibaba')) && chosen && !TOKEN_PLAN_MODELS.includes(chosen)) {
    return 'happyhorse-1.1-t2v';
  }
  return chosen || aiConfig.providers[id]?.models?.[0] || '';
}

// Resolve the model for a new job: explicit model → desk choice → registry default.
export function resolveVideoModel(id, requested) {
  const req = String(requested || '').trim();
  const known = aiConfig.providers[id]?.models || [];
  if (req && known.includes(req)) return req;
  if (req && req.includes('-') && id === 'alibaba' && !/token-plan/i.test(providerUrl('alibaba'))) return req;
  if (req && req.includes('-') && id === 'alibaba' && TOKEN_PLAN_MODELS.includes(req)) return req;
  return providerModel(id);
}

// OpenAI-compatible language-model endpoints: local installed runtimes + cloud hubs.
// Used for ad copy / prompt assistance; models are discovered live from the endpoint.
export const llmProviders = {
  localai: { label: 'LocalAI', kind: 'llm', defaultUrl: 'http://127.0.0.1:8090', envKey: null, hint: 'Run LocalAI on port 8090 or enter your server address, then discover its installed models.' },
  openrouterfree: { label: 'OpenRouter Free', kind: 'llm', defaultUrl: 'https://openrouter.ai/api', envKey: 'OPENROUTER_API_KEY', hint: 'Add an OpenRouter key. The free router picks an available model. Free usage is rate-limited.' },
  ollama: { label: 'Ollama (local)', kind: 'llm', defaultUrl: 'http://127.0.0.1:11434', envKey: null, native: '/api/tags', hint: 'ollama list' },
  lmstudio: { label: 'LM Studio (local)', kind: 'llm', defaultUrl: 'http://127.0.0.1:1234', envKey: null, hint: 'LM Studio → Developer → Start server' },
  vllm: { label: 'vLLM (local)', kind: 'llm', defaultUrl: 'http://127.0.0.1:8000', envKey: null, hint: 'vllm serve <model>' },
  llamacpp: { label: 'llama.cpp server (local)', kind: 'llm', defaultUrl: 'http://127.0.0.1:8080', envKey: null, hint: 'llama-server -m <model.gguf>' },
  gmi: { label: 'GMI Cloud', kind: 'llm', defaultUrl: 'https://api.gmicloud.ai', envKey: 'GMI_API_KEY', hint: 'GMI Cloud console → API keys' },
  'alibaba-llm': { label: 'Alibaba Qwen (Token Plan)', kind: 'llm', defaultUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1', envKey: 'DASHSCOPE_API_KEY', hint: 'Model Studio key; OpenAI-compatible mode' },
  openai: { label: 'OpenAI / compatible cloud', kind: 'llm', defaultUrl: 'https://api.openai.com', envKey: 'OPENAI_API_KEY', hint: 'any OpenAI-compatible base URL' }
};

// A provider is usable when: demo (always), cloud key present, or local enabled + URL set.
export function providerConfigured(id) {
  const p = aiConfig.providers[id];
  if (!p) return false;
  if (p.kind === 'demo') return true;
  if (p.kind === 'local') {
    const s = getSettings();
    const enabled = id === 'comfyui' ? s.comfyuiEnabled : s.mptEnabled;
    return Boolean(enabled && providerUrl(id));
  }
  return Boolean(providerKey(id));
}

export function activeProviders() {
  const out = {};
  for (const [id, p] of Object.entries(aiConfig.providers)) {
    out[id] = {
      id, label: p.label, kind: p.kind, models: p.models, maxDurationSec: p.maxDurationSec,
      strengths: p.strengths, costPerSec: p.costPerSec, live: providerConfigured(id),
      url: providerUrl(id), endpoint: providerEndpoint(id), effectiveModel: providerModel(id),
      ...(p.kind === 'local' ? { enabled: id === 'comfyui' ? getSettings().comfyuiEnabled : getSettings().mptEnabled } : {})
    };
  }
  return out;
}

// Routing: explicit request → desk default → preference order (local-first by default) → demo.
export function pickProvider(preferred) {
  const s = getSettings();
  const provs = activeProviders();
  const want = preferred || s.aiDefaultProvider;
  if (want && provs[want]?.live) return want;
  const local = ['comfyui', 'mpt'];
  const cloud = ['agnes', 'fal', 'alibaba', 'gemini', 'runway', 'kling', 'veo', 'luma', 'replicate'];
  const pref = s.aiProviderPreference || 'auto';
  const order = pref === 'cloud' ? [...cloud, ...local] : [...local, ...cloud]; // auto & local prefer free local engines
  for (const id of order) if (provs[id]?.live) return id;
  return 'demo';
}
