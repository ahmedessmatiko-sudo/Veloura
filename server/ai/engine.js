// VELOURA AI Creator Video Engine — job orchestrator.
// Queue → provider submit → staged progress → QC gates → refine/retry → master → deliverables.
import { aiConfig, activeProviders, pickProvider, providerConfigured, resolveVideoModel, providerModel } from './config.js';
import { stylePresets, compilePrompt, hookLibrary, ctaLibrary } from './presets.js';
import { adapters, probeCached } from './providers.js';
import { scoreRender, refinePrompt, masterSpec } from './quality.js';
import { readCollection, updateCollection, uid } from '../store.js';
import { logActivity } from '../platform.js';
import { notifyClient, notifyAdmin } from '../notify.js';
import { broadcast, broadcastClient } from '../realtime.js';
import { sendEmail, templates } from '../integrations/email.js';
import { getSettings } from '../settings.js';
import { persistAsset } from './media.js';

// Real per-engine limits. Requests outside them are clamped up-front (and recorded on the job)
// instead of being rejected by the provider with a 400 after queueing.
export const ENGINE_LIMITS = {
  veo: { durations: [4, 6, 8], ratios: ['16:9', '9:16'] },
  agnes: { min: 4, max: 12, ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], fallbackRatio: { '4:5': '3:4' } },
  gemini: { min: 3, max: 10, ratios: ['16:9', '9:16'] },
  alibaba: { min: 3, max: 15 },
  comfyui: { min: 1, max: 10 },
  fal: { min: 5, max: 10 },
  runway: { durations: [5, 10] },
  kling: { durations: [5, 10] },
  luma: { durations: [5, 9] },
  replicate: { min: 5, max: 6 }
};

export function normalizeForEngine(providerId, brief) {
  const lim = ENGINE_LIMITS[providerId];
  const notes = [];
  if (!lim) return { durationSec: brief.durationSec, ratio: aiConfig.aspects[brief.aspect]?.ratio, notes };
  let d = Number(brief.durationSec) || 5;
  if (lim.durations) {
    const nd = lim.durations.reduce((best, x) => (Math.abs(x - d) <= Math.abs(best - d) ? x : best), lim.durations[0]);
    if (nd !== d) notes.push(`duration ${d}s → ${nd}s (engine supports ${lim.durations.join('/')}s)`);
    d = nd;
  } else {
    const nd = Math.max(lim.min, Math.min(lim.max, d));
    if (nd !== d) notes.push(`duration ${d}s → ${nd}s (engine supports ${lim.min}–${lim.max}s per clip)`);
    d = nd;
  }
  let ratio = aiConfig.aspects[brief.aspect]?.ratio || '9:16';
  if (lim.ratios && !lim.ratios.includes(ratio)) {
    const to = lim.fallbackRatio?.[ratio] || '9:16';
    notes.push(`aspect ${ratio} → ${to} (engine supports ${lim.ratios.join(' / ')})`);
    ratio = to;
  }
  return { durationSec: d, ratio, notes };
}

const STAGES = ['queued', 'concept', 'casting', 'storyboard', 'render', 'grade', 'qc', 'master', 'delivered'];
let workerTimer = null;
let processing = false;

export const JOB_STATUSES = ['queued', 'running', 'qc_failed', 'retrying', 'delivered', 'failed', 'cancelled'];

/* ---------------- brief validation ---------------- */
const clean = (v, max = 500) => String(v ?? '').trim().slice(0, max);

export function validateBrief(body) {
  const errors = {};
  const brief = {
    product: clean(body.product, 200),
    brand: clean(body.brand, 120),
    audience: clean(body.audience, 200),
    creatorPersona: clean(body.creatorPersona, 300),
    scene: clean(body.scene, 300),
    preset: clean(body.preset, 40) || 'ugc-selfie',
    aspect: clean(body.aspect, 20) || 'tiktok',
    durationSec: Math.max(5, Math.min(60, Number(body.durationSec) || 30)),
    hook: clean(body.hook, 200),
    cta: clean(body.cta, 200),
    keyPoints: Array.isArray(body.keyPoints) ? body.keyPoints.slice(0, 8).map((x) => clean(x, 160)).filter(Boolean) : [],
    referenceImageUrl: clean(body.referenceImageUrl, 400),
    language: clean(body.language, 20) || 'en-US'
  };
  if (!brief.product) errors.product = 'Product is required.';
  if (!stylePresets[brief.preset]) errors.preset = 'Unknown style preset.';
  if (!aiConfig.aspects[brief.aspect]) errors.aspect = 'Unknown aspect preset.';
  if (brief.referenceImageUrl && !/^https?:\/\//.test(brief.referenceImageUrl)) errors.referenceImageUrl = 'Reference must be an http(s) URL.';
  return { brief, errors };
}

/* ---------------- routing: health-aware, with failover ---------------- */
const ROUTE_ORDER = {
  auto: ['comfyui', 'mpt', 'agnes', 'fal', 'alibaba', 'gemini', 'runway', 'kling', 'veo', 'luma', 'replicate'],
  local: ['comfyui', 'mpt', 'agnes', 'fal', 'alibaba', 'gemini', 'runway', 'kling', 'veo', 'luma', 'replicate'],
  cloud: ['agnes', 'fal', 'alibaba', 'gemini', 'runway', 'kling', 'veo', 'luma', 'replicate', 'comfyui', 'mpt']
};
const NON_RETRIABLE = /401|403|404|InvalidApiKey|rate limit|quota|not listed|rejected workflow/i;

async function providerHealthy(id) {
  if (!providerConfigured(id)) return false;
  if (id === 'demo') return true;
  const probe = await probeCached(id).catch(() => ({ ok: false }));
  return Boolean(probe?.ok);
}

// Picks the engine for a new job. Explicit/forced choices are respected; automatic
// routing skips configured-but-dead engines (e.g. an ended Kaggle tunnel).
export async function pickProviderAsync(preferred) {
  const s = getSettings();
  const want = (preferred || '').trim();
  if (want && aiConfig.providers[want]) return { providerId: want, autoRouted: false };
  if (s.aiDefaultProvider && aiConfig.providers[s.aiDefaultProvider]) return { providerId: s.aiDefaultProvider, autoRouted: false };
  const order = ROUTE_ORDER[s.aiProviderPreference] || ROUTE_ORDER.auto;
  for (const id of order) {
    if (!providerConfigured(id)) continue;
    if (await providerHealthy(id)) return { providerId: id, autoRouted: true };
  }
  return { providerId: 'demo', autoRouted: true };
}

async function nextFailover(job) {
  const s = getSettings();
  const order = ROUTE_ORDER[s.aiProviderPreference] || ROUTE_ORDER.auto;
  const tried = new Set(job.engine.triedProviders || [job.engine.provider]);
  for (const id of order) {
    if (tried.has(id) || !providerConfigured(id)) continue;
    if (await providerHealthy(id)) return id;
  }
  return null;
}

/* ---------------- job creation ---------------- */
export async function createJob(input, owner) {
  const { brief, errors } = validateBrief(input);
  if (Object.keys(errors).length) return { errors };
  const { providerId, autoRouted } = await pickProviderAsync(clean(input.provider, 20));
  const prov = aiConfig.providers[providerId];
  const model = resolveVideoModel(providerId, clean(input.model, 80));
  // auto-fill hook/cta from library when absent (premium creative defaults)
  if (!brief.hook) brief.hook = hookLibrary[Math.floor(Math.random() * hookLibrary.length)];
  if (!brief.cta) brief.cta = ctaLibrary[Math.floor(Math.random() * ctaLibrary.length)];
  const prompt = compilePrompt(brief, brief.preset);
  const norm = normalizeForEngine(providerId, brief);
  const job = {
    id: uid('gen_'),
    owner: owner || null,                    // { type: 'admin'|'client', email }
    projectId: clean(input.projectId, 60) || null,
    brief, prompt,
    engine: { provider: providerId, model, externalId: null, startedAt: null, autoRouted, triedProviders: [providerId], durationSec: norm.durationSec, ratio: norm.ratio },
    status: 'queued', stage: 'queued', progress: 0,
    attempt: 1, maxAttempts: aiConfig.worker.maxRetries + 1,
    qc: null, qcHistory: [], master: null, deliverables: [],
    events: [
      { at: new Date().toISOString(), text: 'Job queued · ' + prov.label + ' · ' + model },
      ...norm.notes.map((n) => ({ at: new Date().toISOString(), text: 'Adjusted for engine: ' + n }))
    ],
    warnings: norm.notes,
    costEstimate: +(prov.costPerSec * norm.durationSec).toFixed(2),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    error: null
  };
  await updateCollection('aiJobs', (list) => list.unshift(job));
  await logActivity('ai', `Generation queued: ${brief.product} (${stylePresets[brief.preset].label})`, { id: job.id });
  ensureWorker();
  return { job };
}

/* ---------------- worker loop ---------------- */
export function ensureWorker() {
  if (workerTimer) return;
  workerTimer = setInterval(tick, aiConfig.worker.pollMs);
  workerTimer.unref?.();
}
export function stopWorker() {
  if (workerTimer) { clearInterval(workerTimer); workerTimer = null; }
}

async function tick() {
  if (processing) return;
  processing = true;
  try {
    const jobs = readCollection('aiJobs');
    const active = jobs.filter((j) => ['queued', 'running', 'retrying'].includes(j.status));
    const runningCount = active.filter((j) => j.status !== 'queued').length;
    let slots = Math.max(0, aiConfig.worker.concurrency - runningCount);
    for (const job of active) {
      if (job.status === 'queued') {
        if (slots <= 0) continue;
        slots--;
        await startJob(job);
      } else {
        await advanceJob(job);
      }
    }
    if (!active.length) {
      // keep a slow heartbeat instead of stopping: external processes (seeds,
      // other workers) may enqueue jobs into the shared store at any time
      if (workerTimer) { clearInterval(workerTimer); }
      workerTimer = setInterval(tick, 2000);
      workerTimer.unref?.();
    }
  } catch (e) {
    console.error('[ai-engine]', e.message);
  } finally {
    processing = false;
  }
}

async function patchJob(id, fn) {
  let out = null;
  await updateCollection('aiJobs', (list) => {
    const j = list.find((x) => x.id === id);
    if (j) { fn(j); j.updatedAt = new Date().toISOString(); out = j; }
  });
  if (out) {
    broadcast('admin', 'ai-job', out);
    if (out.owner?.type === 'client' && out.owner.email) broadcastClient(out.owner.email, 'ai-job', clientJobView(out));
  }
  return out;
}

async function startJob(job) {
  const adapter = adapters[job.engine.provider];
  try {
    const sub = await adapter.submit(job);
    await patchJob(job.id, (j) => {
      j.status = 'running'; j.stage = 'concept'; j.progress = 0.02;
      j.engine.externalId = sub.externalId; j.engine.startedAt = sub.startedAt || Date.now();
      j.engine.statusUrl = sub.statusUrl || null; j.engine.responseUrl = sub.responseUrl || null;
      j.events.push({ at: new Date().toISOString(), text: `Submitted to ${aiConfig.providers[j.engine.provider].label} (attempt ${j.attempt})` });
    });
  } catch (e) {
    const reason = 'submit: ' + e.message;
    // Automatic jobs fail over to the next healthy engine instead of burning
    // retries (and paid quota) on a dead / quota-empty provider.
    if (job.engine.autoRouted) {
      const next = await nextFailover(job).catch(() => null);
      if (next) {
        const nextModel = providerModel(next);
        const n2 = normalizeForEngine(next, job.brief);
        await patchJob(job.id, (j) => {
          j.engine.triedProviders = [...(j.engine.triedProviders || []), next];
          j.engine.provider = next; j.engine.model = nextModel;
          j.engine.durationSec = n2.durationSec; j.engine.ratio = n2.ratio;
          j.warnings = n2.notes;
          j.status = 'queued'; j.stage = 'queued'; j.progress = 0; j.engine.externalId = null; j.engine.startedAt = null;
          j.events.push({ at: new Date().toISOString(), text: `${aiConfig.providers[job.engine.provider].label} failed (${reason}) — failing over to ${aiConfig.providers[next].label} / ${nextModel}` });
        });
        await logActivity('ai', `Failover ${job.id}: ${job.engine.provider} → ${next}`, { id: job.id });
        return;
      }
    }
    if (NON_RETRIABLE.test(reason)) {
      await patchJob(job.id, (j) => { j.status = 'failed'; j.error = reason; j.events.push({ at: new Date().toISOString(), text: 'Failed (non-retriable): ' + reason }); });
      await logActivity('ai', `Generation ${job.id} failed: ${reason}`, { id: job.id });
      if (job.owner?.type === 'client' && job.owner.email) await notifyClient(job.owner.email, 'ai', 'Generation failed', `"${job.brief.product}" could not be rendered (${reason}).`, { jobId: job.id });
      else await notifyAdmin('ai', 'Generation failed', `${job.brief.product}: ${reason}`, { jobId: job.id });
      return;
    }
    await failOrRetry(job, reason);
  }
}

async function advanceJob(job) {
  // timeout guard
  if (Date.now() - new Date(job.updatedAt).getTime() > aiConfig.worker.jobTimeoutMs) {
    return failOrRetry(job, 'timeout');
  }
  const adapter = adapters[job.engine.provider];
  let result;
  try {
    result = await adapter.poll(job);
  } catch (e) {
    return failOrRetry(job, 'poll: ' + e.message);
  }
  if (result.state === 'failed') return failOrRetry(job, result.failReason || 'provider failure');
  if (result.state !== 'succeeded') {
    await patchJob(job.id, (j) => {
      j.stage = result.stage || j.stage;
      j.progress = Math.max(j.progress, Math.min(0.9, result.progress || j.progress));
    });
    return;
  }
  // render complete → QC gate
  const qc = scoreRender(job, result);
  if (!qc.passed) {
    await patchJob(job.id, (j) => {
      j.qcHistory.push(qc); j.qc = qc; j.stage = 'qc'; j.progress = 0.92;
      j.events.push({ at: new Date().toISOString(), text: `QC gate failed (${qc.overall}) — gates: ${qc.failedGates.join(', ') || 'overall'}` });
    });
    if (job.attempt < job.maxAttempts) {
      const refined = refinePrompt(job.prompt, qc);
      await patchJob(job.id, (j) => {
        j.attempt += 1; j.prompt = refined; j.status = 'queued'; j.stage = 'queued'; j.progress = 0;
        j.engine.externalId = null; j.engine.startedAt = null;
        j.events.push({ at: new Date().toISOString(), text: `Auto-retry ${j.attempt}/${j.maxAttempts} with refined prompt` });
      });
      await logActivity('ai', `QC retry ${job.attempt} for ${job.id} (${qc.overall})`, { id: job.id });
    } else {
      await patchJob(job.id, (j) => {
        j.status = 'qc_failed';
        j.events.push({ at: new Date().toISOString(), text: 'QC failed after max attempts — needs human review' });
      });
      await logActivity('ai', `Generation ${job.id} failed QC after ${job.maxAttempts} attempts`, { id: job.id });
      if (job.owner?.type === 'client' && job.owner.email) {
        await notifyClient(job.owner.email, 'ai', 'Film needs review', `"${job.brief.product}" did not clear QC — our team is reviewing it.`, { jobId: job.id });
      } else {
        await notifyAdmin('ai', 'QC failure', `${job.brief.product} failed QC after ${job.maxAttempts} attempts.`, { jobId: job.id });
      }
    }
    return;
  }
  // QC passed → persist the real render locally (provider URLs expire / need keys)
  if (result.assetUrl && job.engine.provider !== 'demo') {
    try {
      result.assetUrl = await persistAsset(job.id, job.engine.provider, result.assetUrl, job.attempt);
    } catch (e) {
      const tries = (job.persistTries || 0) + 1;
      if (tries < 4) {
        await patchJob(job.id, (j) => { j.persistTries = tries; j.stage = 'master'; j.events.push({ at: new Date().toISOString(), text: `Download of render failed (${e.message}) — retry ${tries}/3` }); });
        return;
      }
      await patchJob(job.id, (j) => { j.events.push({ at: new Date().toISOString(), text: `Could not store render locally (${e.message}) — using provider URL (may expire)` }); });
    }
  }
  // master + deliverables
  const master = masterSpec(job);
  const previewUrl = `/api/ai/jobs/${job.id}/preview`;
  // Real providers return a CDN URL; the offline demo renderer uses local sample films.
  const pool = aiConfig.demoVideos || [];
  const seedNum = [...job.id].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const assetBase = result.assetUrl || (pool.length ? pool[seedNum % pool.length] : previewUrl);
  const deliverables = master.deliverables.map((d, i) => ({
    ...d, id: uid('dl_'),
    url: d.kind === 'thumbnail' && !result.assetUrl ? previewUrl : (pool.length && !result.assetUrl ? pool[(seedNum + i) % pool.length] : assetBase),
    ready: true
  }));
  await patchJob(job.id, (j) => {
    j.qc = qc; j.qcHistory.push(qc); j.master = master; j.deliverables = deliverables;
    j.videoUrl = assetBase;
    j.status = 'delivered'; j.stage = 'delivered'; j.progress = 1;
    j.events.push({ at: new Date().toISOString(), text: `QC passed (${qc.overall}/100) · mastered ${master.master.resolution} HDR · ${deliverables.length} deliverables` });
  });
  await logActivity('ai', `Generation delivered: ${job.brief.product} — QC ${qc.overall}/100`, { id: job.id });
  if (job.owner?.type === 'client' && job.owner.email) {
    await notifyClient(job.owner.email, 'ai', 'Film delivered', `"${job.brief.product}" passed QC (${qc.overall}/100) — deliverables ready.`, { jobId: job.id });
    const settings = getSettings();
    if (settings.emailNotifications) {
      const tpl = templates.filmDelivered(job, '/dashboard#ai');
      await sendEmail({ to: job.owner.email, ...tpl, kind: 'film_delivered', meta: { jobId: job.id } });
    }
  } else {
    await notifyAdmin('ai', 'Film delivered', `"${job.brief.product}" passed QC (${qc.overall}/100).`, { jobId: job.id });
  }
  // attach to project deliverables if linked
  if (job.projectId) {
    await updateCollection('projects', (list) => {
      const p = list.find((x) => x.id === job.projectId);
      if (p) {
        p.deliverables.push({ id: uid('dl_'), label: `AI film — ${job.brief.product} (${stylePresets[job.brief.preset].label}, QC ${qc.overall})`, link: `/dashboard#ai-${job.id}`, at: new Date().toISOString() });
        p.updatedAt = new Date().toISOString();
      }
    });
  }
}

async function failOrRetry(job, reason) {
  if (job.attempt < job.maxAttempts) {
    await patchJob(job.id, (j) => {
      j.attempt += 1; j.status = 'queued'; j.stage = 'queued'; j.progress = 0;
      j.engine.externalId = null; j.engine.startedAt = null;
      j.events.push({ at: new Date().toISOString(), text: `Error (${reason}) — retry ${j.attempt}/${j.maxAttempts}` });
    });
  } else {
    await patchJob(job.id, (j) => {
      j.status = 'failed'; j.error = reason;
      j.events.push({ at: new Date().toISOString(), text: 'Failed: ' + reason });
    });
    await logActivity('ai', `Generation ${job.id} failed: ${reason}`, { id: job.id });
    if (job.owner?.type === 'client' && job.owner.email) {
      await notifyClient(job.owner.email, 'ai', 'Generation failed', `"${job.brief.product}" could not be rendered (${reason}).`, { jobId: job.id });
    } else {
      await notifyAdmin('ai', 'Generation failed', `${job.brief.product}: ${reason}`, { jobId: job.id });
    }
  }
}

/* ---------------- control ---------------- */
export async function cancelJob(id) {
  const jobs = readCollection('aiJobs');
  const job = jobs.find((j) => j.id === id);
  if (!job) return { error: 'not_found' };
  if (['delivered', 'failed', 'cancelled', 'qc_failed'].includes(job.status)) return { error: 'terminal' };
  await patchJob(id, (j) => {
    j.status = 'cancelled';
    j.events.push({ at: new Date().toISOString(), text: 'Cancelled by operator' });
  });
  return { ok: true };
}

export async function retryJob(id) {
  const jobs = readCollection('aiJobs');
  const job = jobs.find((j) => j.id === id);
  if (!job) return { error: 'not_found' };
  if (!['failed', 'qc_failed', 'cancelled'].includes(job.status)) return { error: 'not_retryable' };
  await patchJob(id, (j) => {
    j.attempt = 1; j.status = 'queued'; j.stage = 'queued'; j.progress = 0; j.error = null;
    j.engine.externalId = null; j.engine.startedAt = null;
    j.events.push({ at: new Date().toISOString(), text: 'Manual re-queue' });
  });
  ensureWorker();
  return { ok: true };
}

export function engineStats() {
  const jobs = readCollection('aiJobs');
  const delivered = jobs.filter((j) => j.status === 'delivered');
  const avgQc = delivered.length ? Math.round(delivered.reduce((s, j) => s + (j.qc?.overall || 0), 0) / delivered.length * 10) / 10 : null;
  return {
    total: jobs.length,
    queued: jobs.filter((j) => j.status === 'queued').length,
    running: jobs.filter((j) => ['running', 'retrying'].includes(j.status)).length,
    delivered: delivered.length,
    failed: jobs.filter((j) => ['failed', 'qc_failed'].includes(j.status)).length,
    avgQcScore: avgQc,
    providers: activeProviders(),
    presets: Object.entries(stylePresets).map(([id, p]) => ({ id, label: p.label, desc: p.desc })),
    aspects: aiConfig.aspects,
    quality: { minOverallScore: aiConfig.quality.minOverallScore, gates: aiConfig.quality.gates, targetResolution: aiConfig.quality.targetResolution, hdr: aiConfig.quality.hdr, loudnessTarget: aiConfig.quality.loudnessTarget },
    hooks: hookLibrary, ctas: ctaLibrary
  };
}

// Public/client-safe view of a job (prompt internals hidden from clients? no —
// clients own their briefs; hide only engine externals).
export function clientJobView(j) {
  const { engine, ...rest } = j;
  return { ...rest, engine: { provider: engine.provider, model: engine.model } };
}
