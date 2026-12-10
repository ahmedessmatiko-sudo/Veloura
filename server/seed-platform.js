// Demo lifecycle seed: gives the desk + salon realistic data to explore.
import { updateCollection, uid, readCollection } from './store.js';
import { makeClientRecord, computeQuote, defaultMilestones, logActivity } from './platform.js';
import { seedAll } from './content.js';

const content = seedAll();
const now = Date.now();
const iso = (daysAgo) => new Date(now - daysAgo * 864e5).toISOString();

// 1. demo client account (password: demo-client-2026)
await updateCollection('clients', (list) => {
  if (!list.some((c) => c.email === 'camille@velvetbloom.co')) {
    list.push(makeClientRecord('camille@velvetbloom.co', 'demo-client-2026', { fullName: 'Camille Roux', brand: 'Velvet Bloom', phone: '+1 555 0142', website: 'https://velvetbloom.co' }));
  }
});

// 2. an accepted quote + active project for that client
const glow = content.packages.find((p) => p.id === 'glow');
const calc = computeQuote(glow, { standardWorkflow: true, adRights: true });
let quoteId, projectId;
await updateCollection('quotes', (list) => {
  if (list.some((q) => q.clientEmail === 'camille@velvetbloom.co')) { quoteId = list.find((q) => q.clientEmail === 'camille@velvetbloom.co').id; return; }
  quoteId = uid('q_');
  list.unshift({
    id: quoteId, clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom', contactName: 'Camille Roux',
    packageId: 'glow', packageName: glow.name, videos: calc.videos, items: calc.items, total: calc.total,
    currency: 'USD', validDays: 14, status: 'accepted', internalNotes: [{ at: iso(9), by: 'admin', text: 'Priority gifting client — holiday fragrance launch.' }],
    createdAt: iso(10), sentAt: iso(9), respondedAt: iso(8), updatedAt: iso(8)
  });
});
await updateCollection('projects', (list) => {
  const existing = list.find((p) => p.clientEmail === 'camille@velvetbloom.co');
  if (existing) { projectId = existing.id; return; }
  projectId = uid('pr_');
  const ms = defaultMilestones();
  ms[0].done = true; ms[0].at = iso(7);
  ms[1].done = true; ms[1].at = iso(5);
  ms[2].done = true; ms[2].at = iso(2);
  list.unshift({
    id: projectId, quoteId, clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom',
    packageName: glow.name, videos: calc.videos, status: 'production', milestones: ms,
    deliverables: [
      { id: uid('dl_'), label: 'Batch 1 — gift-guide film 01', link: '/assets/videos/film-01.mp4', at: iso(1) },
      { id: uid('dl_'), label: 'Batch 1 — unboxing film 02', link: '/assets/videos/film-02.mp4', at: iso(1) },
      { id: uid('dl_'), label: 'Batch 1 — creator selfie film 03', link: '/assets/videos/film-03.mp4', at: iso(1) }
    ],
    notes: [{ at: iso(2), by: 'admin', text: 'Creator ensemble locked: 8 L3 + 2 L4.' }],
    createdAt: iso(8), updatedAt: iso(1)
  });
});
await updateCollection('invoices', (list) => {
  if (list.some((i) => i.projectId === projectId)) return;
  list.unshift({ id: uid('inv_'), projectId, quoteId, clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom', label: 'Production deposit (50%)', amount: Math.round(calc.total * 0.5), currency: 'USD', status: 'paid', dueAt: iso(1), paidAt: iso(6), method: 'demo', createdAt: iso(8) });
  list.unshift({ id: uid('inv_'), projectId, quoteId, clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom', label: 'Final balance (50%)', amount: Math.round(calc.total * 0.5), currency: 'USD', status: 'due', dueAt: new Date(now + 7 * 864e5).toISOString(), createdAt: iso(1) });
});

// 3. a fresh sent quote awaiting response (second client, provisioned)
await updateCollection('clients', (list) => {
  if (!list.some((c) => c.email === 'jordan@dermapure.com')) {
    list.push(makeClientRecord('jordan@dermapure.com', 'demo-client-2026', { fullName: 'Jordan Reyes', brand: 'DermaPure', provisioned: true }));
  }
});
const aurora = content.packages.find((p) => p.id === 'aurora');
const calc2 = computeQuote(aurora, { adRights: true, rush: true });
await updateCollection('quotes', (list) => {
  if (list.some((q) => q.clientEmail === 'jordan@dermapure.com')) return;
  list.unshift({
    id: uid('q_'), clientEmail: 'jordan@dermapure.com', brand: 'DermaPure', contactName: 'Jordan Reyes',
    packageId: 'aurora', packageName: aurora.name, videos: calc2.videos, items: calc2.items, total: calc2.total,
    currency: 'USD', validDays: 14, status: 'sent', internalNotes: [],
    createdAt: iso(2), sentAt: iso(1), updatedAt: iso(1)
  });
});

// 4. a new inbound quote request
await updateCollection('quoteRequests', (list) => {
  if (list.some((r) => r.email === 'sam@hearthgoods.shop')) return;
  list.unshift({
    id: uid('qr_'), fullName: 'Sam Okafor', email: 'sam@hearthgoods.shop', brand: 'Hearth Goods',
    phone: '', website: 'https://hearthgoods.shop', packageId: 'spark',
    altVariant: false, standardWorkflow: false, adRights: false, rush: false, marketingAccount: false,
    goals: 'First TikTok Shop campaign — kitchen essentials demos ahead of the holidays.',
    timeline: 'Within a month', budget: '< $5,000', status: 'new', createdAt: iso(0.2)
  });
});

// 5. message thread
await updateCollection('messages', (list) => {
  if (list.some((m) => m.clientEmail === 'camille@velvetbloom.co')) return;
  list.push({ id: uid('msg_'), clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom', from: 'client', text: 'Loving batch 1! Can we get two more unboxing angles for the gift set?', at: iso(0.5), readByTeam: false, readByClient: true });
  list.push({ id: uid('msg_'), clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom', from: 'team', by: 'admin', text: 'Absolutely — adding two unboxing cuts to batch 2, delivering Friday. ✦', at: iso(0.3), readByTeam: true, readByClient: false });
});

// 6. richer history: an archived delivered project + earlier paid invoices
await updateCollection('projects', (list) => {
  if (list.some((p) => p.brand === 'Velvet Bloom' && p.status === 'delivered')) return;
  const ms = defaultMilestones().map((m) => ({ ...m, done: true, at: iso(60) }));
  list.unshift({
    id: uid('pr_'), quoteId: null, clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom',
    packageName: content.packages.find((p) => p.id === 'spark')?.name || 'Étincelle', videos: 19,
    status: 'delivered', milestones: ms,
    deliverables: [
      { id: uid('dl_'), label: 'Archive campaign — film 04', link: '/assets/videos/film-04.mp4', at: iso(58) },
      { id: uid('dl_'), label: 'Archive campaign — film 05', link: '/assets/videos/film-05.mp4', at: iso(58) }
    ],
    notes: [], createdAt: iso(75), updatedAt: iso(58)
  });
});
await updateCollection('invoices', (list) => {
  if (list.some((i) => i.label === 'Archive production — final')) return;
  list.unshift({ id: uid('inv_'), projectId: null, quoteId: null, clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom', label: 'Archive production — deposit', amount: 2450, currency: 'USD', status: 'paid', dueAt: iso(72), paidAt: iso(70), method: 'demo', createdAt: iso(75) });
  list.unshift({ id: uid('inv_'), projectId: null, quoteId: null, clientEmail: 'camille@velvetbloom.co', brand: 'Velvet Bloom', label: 'Archive production — final', amount: 2450, currency: 'USD', status: 'paid', dueAt: iso(45), paidAt: iso(43), method: 'demo', createdAt: iso(50) });
});

// 7. client briefs at different stages for the new Briefs views
await updateCollection('briefs', (list) => {
  if (list.length) return;
  list.unshift({ id: uid('br_'), clientEmail: 'camille@velvetbloom.co', clientName: 'Camille Roux', brand: 'Velvet Bloom', product: 'Holiday gift-set hero film', preset: 'gift-guide', aspect: 'tiktok', goals: 'Warm unboxing with a personal scent story for gifting season.', priority: 'rush', status: 'new', createdAt: iso(0.2), updatedAt: iso(0.2) });
  list.unshift({ id: uid('br_'), clientEmail: 'jordan@dermapure.com', clientName: 'Jordan Reyes', brand: 'DermaPure', product: 'Serum texture macro series', preset: 'cinematic-product', aspect: 'feed', goals: 'Three macro shots showing absorption and finish.', priority: 'standard', status: 'reviewing', createdAt: iso(1.5), updatedAt: iso(1) });
});

await logActivity('seed', 'Demo lifecycle seeded (clients, quotes, projects, invoices, messages, briefs)');
console.log('Seeded platform demo data.');
console.log('  Client login: camille@velvetbloom.co / demo-client-2026 (active project)');
console.log('  Client login: jordan@dermapure.com / demo-client-2026 (quote awaiting)');
