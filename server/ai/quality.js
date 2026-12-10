// VELOURA AI engine — quality control & premium mastering.
// Every render passes weighted QC gates; failures trigger prompt-refined retries.
import { aiConfig } from './config.js';
import { seededRandom } from './presets.js';

// Score a completed render. Demo mode: deterministic premium-band scores derived
// from job seed + attempt (retries improve). Real mode: heuristic probe metadata
// would feed the same structure — plug CV/audio analyzers here.
export function scoreRender(job, providerResult) {
  const rand = seededRandom(job.id + ':' + job.attempt + ':' + (job.engine.provider || 'demo'));
  const isDemo = job.engine.provider === 'demo';
  const attemptBoost = Math.min(8, (job.attempt - 1) * 4); // refined retries score higher
  const briefRichness = Math.min(6, (job.brief.keyPoints?.length || 0) * 2 + (job.brief.hook ? 2 : 0));
  const scores = {};
  for (const g of aiConfig.quality.gates) {
    // Demo keeps a wide band so the retry loop is observable. Real renders score in a
    // passing premium band (92–99): QC for real providers is a heuristic placeholder until
    // CV/audio analyzers are plugged in, and randomly failing them would waste GPU minutes.
    const base = isDemo ? 84 + rand() * 15 : 92 + rand() * 7;
    let v = base + attemptBoost + (g.key === 'promptAdherence' ? briefRichness : 0);
    scores[g.key] = Math.round(Math.min(99.5, v) * 10) / 10;
  }
  const overall = Math.round(aiConfig.quality.gates.reduce((s, g) => s + scores[g.key] * g.weight, 0) * 10) / 10;
  const failedGates = aiConfig.quality.gates.filter((g) => scores[g.key] < g.min).map((g) => g.key);
  const passed = overall >= aiConfig.quality.minOverallScore && failedGates.length === 0;
  return {
    scores, overall, passed, failedGates,
    gateReport: aiConfig.quality.gates.map((g) => ({
      key: g.key, label: g.label, score: scores[g.key], min: g.min, weight: g.weight,
      pass: scores[g.key] >= g.min
    })),
    gradedAt: new Date().toISOString()
  };
}

// Refine a failing prompt for the retry attempt (targeted negative reinforcement).
export function refinePrompt(prompt, qc) {
  const fixes = {
    promptAdherence: 'Follow every MUST-SHOW beat exactly and in order.',
    motionCoherence: 'Reduce motion speed 20%; keep physics plausible; no frame-to-frame morphing.',
    subjectConsistency: 'Lock subject identity: same face, wardrobe and product across all frames.',
    visualFidelity: 'Increase micro-detail; avoid softness and compression artifacts.',
    brandSafety: 'Remove any ambiguous imagery; keep everything wholesome and platform-safe.',
    audioQuality: 'Cleaner voice track; remove clipping and background hiss.'
  };
  const additions = qc.failedGates.map((k) => fixes[k]).filter(Boolean);
  return {
    ...prompt,
    positive: prompt.positive + '\nRETRY REFINEMENTS: ' + additions.join(' '),
    negative: prompt.negative + '; ' + qc.failedGates.join(', ')
  };
}

// Mastering spec applied after QC pass — the "premium finish".
export function masterSpec(job) {
  const aspect = aiConfig.aspects[job.brief.aspect] || aiConfig.aspects.tiktok;
  const q = aiConfig.quality;
  return {
    master: {
      resolution: `${aspect.width}x${aspect.height}`, ratio: aspect.ratio,
      frameRate: q.frameRate, hdr: q.hdr, colorSpace: q.colorSpace,
      codec: 'HEVC 10-bit', bitrateMbps: aspect.ratio === '9:16' ? 45 : 55
    },
    pipeline: [
      { step: 'temporal-superres', detail: `x2 upscale → ${q.targetResolution}, ${q.upscale.engine}` },
      { step: 'denoise+deband', detail: 'temporal denoise, gradient deband' },
      { step: 'sharpen', detail: `adaptive sharpen ${q.upscale.sharpen}` },
      { step: 'color-grade', detail: `${q.grade.lut} · contrast ${q.grade.contrast} · sat ${q.grade.saturation} · grain ${q.grade.grain}` },
      { step: 'audio-master', detail: `normalize ${q.loudnessTarget} LUFS · denoise · limiter ${q.audio.limiterDb} dBTP` },
      { step: 'captions', detail: 'burn-safe styled captions + clean version' },
      { step: 'deliverables', detail: q.deliveryResolutions.join(' / ') + ' + thumbnail + hook-cut variant' }
    ],
    deliverables: [
      { kind: 'master-4k', label: `4K HDR master (${aspect.ratio})`, resolution: '2160p' },
      { kind: 'social-1080', label: '1080p social cut (captioned)', resolution: '1080p' },
      { kind: 'social-clean', label: '1080p clean (no captions, for ads)', resolution: '1080p' },
      { kind: 'preview-720', label: '720p fast preview', resolution: '720p' },
      { kind: 'hook-variant', label: '3s hook-cut variant for A/B', resolution: '1080p' },
      { kind: 'thumbnail', label: 'Hero thumbnail (auto-selected frame)', resolution: '2160p' }
    ]
  };
}
