// Seed demo AI generations so the Studio has premium delivered examples.
import { createJob } from './ai/engine.js';
import { readCollection, updateCollection } from './store.js';

const existing = readCollection('aiJobs');
if (existing.length) { console.log('AI jobs already present — skipping seed.'); process.exit(0); }

const demos = [
  { product: 'Aurora Serum', brand: 'DermaPure', preset: 'cinematic-product', aspect: 'tiktok', durationSec: 15, keyPoints: ['texture macro shot', 'morning application routine', 'before/after glow'], scene: 'sunlit bathroom vanity, marble surface', creatorPersona: 'skincare-savvy creator, late 20s, warm and credible' },
  { product: 'Velvet Bloom Eau de Parfum', brand: 'Velvet Bloom', preset: 'gift-guide', aspect: 'tiktok', durationSec: 30, keyPoints: ['bottle reveal', 'scent story told personally', 'who it is perfect for'], scene: 'cozy living room with warm practicals and gift wrap' },
  { product: 'Hearth Ceramic Pour-Over Set', brand: 'Hearth Goods', preset: 'demo-tutorial', aspect: 'tiktok', durationSec: 45, keyPoints: ['unbox components', 'brew step-by-step', 'final pour close-up'], scene: 'bright kitchen counter, morning light' }
];

for (const d of demos) {
  const out = await createJob(d, { type: 'admin', email: 'admin' });
  if (out.job) console.log('Queued demo generation:', out.job.id, '—', d.product);
}

// One client-owned film so the Client Salon → AI Films view is populated too.
const camilleProject = readCollection('projects').find((p) => p.clientEmail === 'camille@velvetbloom.co');
const clientDemo = {
  product: 'Velvet Bloom Gift Set', brand: 'Velvet Bloom', preset: 'gift-guide',
  aspect: 'feed', durationSec: 20, keyPoints: ['gift set reveal', 'personal scent story', 'CTA'],
  scene: 'warm studio with gift wrap and soft practicals',
  projectId: camilleProject?.id || null
};
const clientJob = await createJob(clientDemo, { type: 'client', email: 'camille@velvetbloom.co' });
if (clientJob.job) console.log('Queued client demo generation:', clientJob.job.id, '—', clientDemo.product);
console.log('Demo generations queued — they will render through the full QC pipeline (~10s each).');
