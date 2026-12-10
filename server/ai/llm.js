// VELOURA language-model layer: live model discovery + ad-copy assistance.
// Local installed runtimes (Ollama / LM Studio / vLLM / llama.cpp) and OpenAI-compatible
// clouds (GMI, OpenAI, …) are queried at their real endpoints — no hardcoded model lists.
import { llmProviders, providerKey, providerUrl, providerModel } from './config.js';
import { getSettings } from '../settings.js';
import { fetchRetry } from './http.js';

const authHeaders = (id) => {
  const key = providerKey(id);
  return key ? { Authorization: 'Bearer ' + key } : {};
};

const apiBase = id => providerUrl(id, 'llm').replace(/\/v1$/, '') + '/v1';
const freeModel = id => id === 'openrouter/free' || id.endsWith(':free');

// Discover installed/available models from the live endpoint.
export async function listModels(id) {
  const reg = llmProviders[id];
  if (!reg) return { ok: false, models: [], detail: 'Unknown language provider' };
  const base = providerUrl(id, 'llm');
  const headers = authHeaders(id);
  try {
    const r = await fetchRetry(apiBase(id) + '/models', { headers }, 2);
    if (r.ok) {
      const d = await r.json().catch(() => ({}));
      let models = (d.data || []).map((m) => m.id).filter(Boolean);
      if (id === 'openrouterfree') models = ['openrouter/free', ...models.filter(m => m.endsWith(':free'))];
      if (models.length) return { ok: true, models, source: '/v1/models' };
    }
  } catch { /* fall through to native */ }
  if (reg.native) {
    try {
      const r = await fetchRetry(base + reg.native, { headers }, 2);
      if (r.ok) {
        const d = await r.json().catch(() => ({}));
        const models = (d.models || []).map((m) => m.name).filter(Boolean);
        if (models.length) return { ok: true, models, source: reg.native };
      }
    } catch { /* ignore */ }
  }
  return { ok: false, models: [], detail: 'No models discovered — is the server running at ' + base + '?' };
}

// Installed ComfyUI model files, straight from the node definitions.
export async function listComfyModels() {
  const base = providerUrl('comfyui');
  const out = { checkpoints: [], diffusion_models: [], text_encoders: [], vae: [] };
  const nodes = { CheckpointLoaderSimple: 'checkpoints', UNETLoader: 'diffusion_models', CLIPLoader: 'text_encoders', VAELoader: 'vae' };
  for (const [node, folder] of Object.entries(nodes)) {
    try {
      const r = await fetchRetry(base + '/object_info/' + node, {}, 2);
      if (!r.ok) continue;
      const d = await r.json().catch(() => ({}));
      const req = d[node]?.input?.required || {};
      const list = req.ckpt_name?.[0] || req.unet_name?.[0] || req.clip_name?.[0] || req.vae_name?.[0] || [];
      out[folder] = Array.isArray(list) ? list : [];
    } catch { /* node absent */ }
  }
  const all = [...out.checkpoints, ...out.diffusion_models, ...out.text_encoders, ...out.vae];
  return { ok: all.length > 0, models: all, folders: out, detail: all.length ? all.length + ' installed model files' : 'ComfyUI unreachable or no models installed' };
}

export async function chat(id, messages, model) {
  const s = getSettings();
  const m = model || s.providerModels?.[id] || (id === s.assistProvider ? s.assistModel : '') || (id === 'openrouterfree' ? 'openrouter/free' : (await listModels(id)).models[0]);
  if (!m) throw new Error('No model available for ' + id + ' — check its URL/key in Integrations');
  if (id === 'openrouterfree' && !freeModel(m)) throw new Error('Choose the free router or a model ending in :free.');
  const r = await fetchRetry(apiBase(id) + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(id) },
    body: JSON.stringify({ model: m, messages, temperature: 0.7 })
  }, 2);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error?.message || ('LLM HTTP ' + r.status));
  return d.choices?.[0]?.message?.content || '';
}

// Video-model discovery per provider (registry merged with live endpoint listings).
export async function listVideoModels(id) {
  const { aiConfig } = await import('./config.js');
  const reg = aiConfig.providers[id];
  if (!reg) return { ok: false, models: [], detail: 'Unknown video provider' };
  let live = [];
  try {
    if (id === 'alibaba') {
      // Token-Plan / DashScope share the compatible-mode model list on the same origin.
      const base = providerUrl('alibaba-llm', 'llm');
      const r = await fetchRetry(base + '/models', { headers: authHeaders('alibaba-llm') }, 2);
      if (r.ok) {
        const d = await r.json().catch(() => ({}));
        live = (d.data || []).map((m) => m.id).filter((x) => /wan|happyhorse|happywan|video/i.test(x));
      }
    } else if (id === 'gemini' || id === 'veo') {
      const r = await fetchRetry(providerUrl('veo') + '/models', { headers: { 'x-goog-api-key': providerKey(id) } }, 2);
      if (r.ok) {
        const d = await r.json().catch(() => ({}));
        const names = (d.models || []).map((m) => String(m.name || '').replace('models/', ''));
        live = names.filter((x) => id === 'gemini' ? /omni/i.test(x) : /veo/i.test(x));
      }
    }
  } catch { /* registry fallback below */ }
  const models = [...new Set([...live, ...(reg.models || [])])];
  return { ok: models.length > 0, models, source: live.length ? 'live endpoint + registry' : 'registry (endpoint list unavailable)' };
}

// Draft ad copy (hook / visual beats / CTA / persona) with the configured language model.
export async function copyAssist(brief) {
  const s = getSettings();
  const id = brief.writer || s.assistProvider || 'ollama';
  const sys = 'You write copy for short-form vertical video ads (TikTok/Reels/Shorts). Reply with ONLY a JSON object: {"hook":string,"keyPoints":[string,string,string],"cta":string,"persona":string}. hook: <=12 spoken words, scroll-stopping, no quotes. keyPoints: three visual must-show beats. cta: <=10 spoken words. persona: one sentence describing the on-screen creator.';
  const user = `Product: ${brief.product || 'the product'}. Brand: ${brief.brand || '-'}. Audience: ${brief.audience || '-'}. Scene: ${brief.scene || '-'}. Directing style: ${brief.preset || 'ugc-selfie'}.`;
  const txt = await chat(id, [{ role: 'system', content: sys }, { role: 'user', content: user }]);
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('The model did not return JSON — try a larger instruct model');
  const j = JSON.parse(m[0]);
  return {
    hook: String(j.hook || '').slice(0, 200),
    keyPoints: (Array.isArray(j.keyPoints) ? j.keyPoints : []).slice(0, 8).map((x) => String(x).slice(0, 160)),
    cta: String(j.cta || '').slice(0, 200),
    persona: String(j.persona || '').slice(0, 300),
    provider: id,
    model: s.providerModels?.[id] || (id === s.assistProvider ? s.assistModel : '') || (id === 'openrouterfree' ? 'openrouter/free' : '')
  };
}
