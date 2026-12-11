// VELOURA AI Ad Engine — configuration.
// Hybrid by design: a premium demo renderer runs out of the box; LOCAL open-source
// engines (ComfyUI GPU + MoneyPrinterTurbo ad factory) and CLOUD providers activate
// when enabled/configured. Routing preference is admin-configurable (local-first).
import { getSettings } from '../settings.js';

export const aiConfig = {
  providers: {
    // ---- LOCAL / OPEN-SOURCE ----
    comfyui: {
      label: 'Open-source engine · Colab / Kaggle / local GPU', kind: 'local', envKey: null,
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
    // ---- PREMIUM (paid, opt-in per project) ----
    veo: {
      label: 'Google Veo 3 · Premium (paid)', kind: 'cloud', premium: true, envKey: 'GOOGLE_AI_API_KEY', baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      models: ['veo-3.1-generate-preview', 'veo-3.1-fast-generate-preview', 'veo-3.0-generate-preview', 'veo-3.0-fast-generate-preview'], maxDurationSec: 8, strengths: ['native audio', 'physics'], costPerSec: 0.15,
      setup: { summary: 'Native audio and strong physics.', docs: 'https://ai.google.dev/gemini-api/docs/video', env: [{ name: 'GOOGLE_AI_API_KEY', desc: 'Google AI Studio key', example: 'AIza…' }], steps: ['Get a key at aistudio.google.com/app/apikey', 'Set GOOGLE_AI_API_KEY and restart.'], notes: 'Long-running predict operation; polled until done.' }
    },
    demo: {
      label: 'Veloura Render Lab (demo)', kind: 'demo', envKey: null, baseUrl: null,
      models: ['veloura-cinema-1'], maxDurationSec: 12, strengths: ['offline demo', 'deterministic QC'], costPerSec: 0,
      setup: { summary: 'Always-on offline simulator for previews and tests.', docs: '', env: [], steps: [], notes: 'No keys needed. Renders staged progress and uses local sample films as deliverables.' }
    }
  },

  // fal.ai model registry: job.engine.model → endpoint + input builder.
  falModels: {},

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

const SHARED_KEY_GROUPS = [];

export function providerUrl(id, purpose) {
  const s = getSettings();
  const storedUrls = s.providerUrls || {};
  if (purpose === 'llm' || llmProviders[id]) {
    let base = storedUrls[id];
    base = base || llmProviders[id]?.defaultUrl || '';
    return String(base).replace(/\/+$/, '');
  }
  let base = storedUrls[id];
  if (!base) {
    if (id === 'comfyui') base = s.comfyuiUrl || process.env.COMFYUI_URL || 'http://127.0.0.1:8188';
    else if (id === 'mpt') base = s.mptUrl || process.env.MPT_URL || 'http://127.0.0.1:8080';
    else base = aiConfig.providers[id]?.baseUrl || '';
  }
  base = String(base || '').replace(/\/+$/, '');
  const reg = aiConfig.providers[id];
  if (reg?.originOnly) base = originOf(base);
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
    case 'comfyui': return base + '/prompt → /history → /view';
    case 'mpt': return base + '/api/v1/videos';
    case 'veo': return base + '/models/{model}:predictLongRunning';
    default: return base || '';
  }
}


// Chosen model for a provider (desk selection), else registry default.
// Token-Plan origins can't run classic wan2.x IDs — fall back to a Token-Plan model.
export function providerModel(id) {
  const s = getSettings();
  const chosen = s.providerModels?.[id] || '';
  return chosen || aiConfig.providers[id]?.models?.[0] || '';
}

// Resolve the model for a new job: explicit model → desk choice → registry default.
export function resolveVideoModel(id, requested) {
  const req = String(requested || '').trim();
  const known = aiConfig.providers[id]?.models || [];
  if (req && known.includes(req)) return req;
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
  llamacpp: { label: 'llama.cpp server (local)', kind: 'llm', defaultUrl: 'http://127.0.0.1:8080', envKey: null, hint: 'llama-server -m <model.gguf>' }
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
  const order = local; // free open-source engines only; premium Veo runs only when explicitly requested
  for (const id of order) if (provs[id]?.live) return id;
  return 'demo';
}
