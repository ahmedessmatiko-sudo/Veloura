// Optional demo seed: creates sample leads so the admin console has data.
import { updateCollection, uid } from './store.js';

const samples = [
  { fullName: 'Maya Chen', email: 'maya@velvetbloom.co', brand: 'Velvet Bloom', packageId: 'glow', timeline: 'Within a month', budget: '$10,000 – $50,000', goals: 'Holiday gifting push for our fragrance line; want haul + gift-guide mix.', status: 'qualified' },
  { fullName: 'Jordan Reyes', email: 'jordan@dermapure.com', brand: 'DermaPure', packageId: 'aurora', timeline: 'In 1–3 months', budget: '$50,000 – $100,000', goals: 'Scale creator library ahead of BFCM; need ad rights on top performers.', status: 'proposal' },
  { fullName: 'Sam Okafor', email: 'sam@hearthgoods.shop', brand: 'Hearth Goods', packageId: 'spark', timeline: 'Still planning', budget: '< $5,000', goals: 'First TikTok Shop campaign — kitchen essentials demos.', status: 'new' },
  { fullName: 'Elena Petrova', email: 'elena@atelier-nord.com', brand: 'Atelier Nord', packageId: 'atelier', timeline: 'For a specific launch', budget: '$100,000+', goals: 'Custom program with L5 headliners for a spring home refresh launch.', status: 'contacted' }
];

await updateCollection('leads', (leads) => {
  for (const s of samples) {
    if (leads.some((l) => l.email === s.email)) continue;
    const now = new Date(Date.now() - Math.floor(Math.random() * 5) * 864e5).toISOString();
    leads.push({ id: uid('lead_'), phone: '', website: '', variant: '', marketingAccount: false, notes: [], source: 'seed', ip: 'seed', createdAt: now, updatedAt: now, ...s });
  }
});
console.log('Seeded demo leads.');
