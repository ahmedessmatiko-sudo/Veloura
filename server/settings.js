// VELOURA desk settings — persisted toggles for automated communications.
import { readCollection, writeCollection } from './store.js';

const DEFAULTS = {
  emailNotifications: true,     // master switch for transactional email
  quoteAutoEmail: true,         // email clients when a quote is sent
  invoiceAutoEmail: true,       // email clients on invoice issue / payment
  messageAutoEmail: false,      // email clients on team replies (in-app always)
  welcomeAutoEmail: true,       // email new client accounts
  supportEmail: 'concierge@veloura.maison',
  // ---- AI generation routing & local engines ----
  aiProviderPreference: 'auto', // auto (local-first) | local | cloud
  aiDefaultProvider: '',        // force a provider id when set (e.g. 'comfyui', 'veo')
  comfyuiEnabled: false,        // enable the local ComfyUI GPU engine
  comfyuiUrl: process.env.COMFYUI_URL || 'http://127.0.0.1:8188',
  comfyuiProfile: 'wan-quality', // wan-quality (Wan 2.1, 30 steps) | ltx-fast (LTX-Video distilled, 8 steps)
  comfyuiWorkflow: '',          // optional custom API-format workflow JSON ({{tokens}})
  mptEnabled: false,            // enable the local MoneyPrinterTurbo ad factory
  mptUrl: process.env.MPT_URL || 'http://127.0.0.1:8080',
  mptApiKey: process.env.MPT_API_KEY || '',
  mptVideoSource: 'pexels',      // pexels | pixabay | local
  // ---- per-provider credentials / endpoints / chosen models (editable in Integrations) ----
  providerKeys: {},             // { providerId: apiKey }  (stored locally in data/settings.json)
  providerUrls: {},             // { providerId: baseUrl }
  providerModels: {},           // { providerId: modelId }
  engineToken: '',              // shared secret for notebook self-registration (env VELOURA_ENGINE_TOKEN wins)
  engineHost: '',               // where the free engine runs: colab | kaggle | local
  engineRegisteredAt: '',       // last time the notebook registered its tunnel URLs
  assistProvider: 'ollama',     // which LLM writes ad copy
  assistModel: ''               // empty = first discovered model
};

const ALLOWED = Object.keys(DEFAULTS);

export function getSettings() {
  const stored = readCollection('settings', {});
  return { ...DEFAULTS, ...(stored && typeof stored === 'object' ? stored : {}) };
}

export async function patchSettings(patch = {}) {
  const next = { ...getSettings() };
  for (const k of ALLOWED) {
    if (!(k in patch)) continue;
    if (k === 'providerKeys' || k === 'providerUrls' || k === 'providerModels') {
      const incoming = patch[k] && typeof patch[k] === 'object' ? patch[k] : {};
      next[k] = { ...next[k] };
      for (const [id, val] of Object.entries(incoming)) {
        if (val === '' || val == null) delete next[k][id];
        else next[k][id] = String(val).slice(0, 400);
      }
      continue;
    }
    if (typeof DEFAULTS[k] === 'boolean') next[k] = Boolean(patch[k]);
    else if (k === 'comfyuiWorkflow') next[k] = String(patch[k] ?? '').slice(0, 200000);
    else next[k] = String(patch[k] ?? '').slice(0, 400);
  }
  await writeCollection('settings', next);
  return next;
}
