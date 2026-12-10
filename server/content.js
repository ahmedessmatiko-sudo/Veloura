// VELOURA — seed content: collections, calendar, case studies, workflow, FAQ,
// creator tiers, testimonials, concierge services.
// All figures are illustrative demo data for this build.

export const packages = [
  {
    id: 'spark',
    name: 'Étincelle',
    legacyName: 'Spark',
    badge: 'Première · Introductory',
    videos: 19,
    headline: '19 creator films.',
    sub: 'The first spark of your season.',
    description:
      'A focused première batch of AI-generated shoppable ads for your next seasonal moment — rendered, voiced and captioned by the engine.',
    breakdown: '15 L3 films + 4 bonus L2 films',
    creators: '5 L3 creators + 4 L2 creators',
    priceFrom: null, baseCost: 4900,
    currency: 'USD',
    perVideo: null,
    turnaroundWeeks: '3–4',
    workflow: 'Maison Direct',
    features: [
      'Direct casting from the designated creator roster',
      'Shoppable links on every film',
      'Gift guides, unboxings & demonstration formats',
      'Usage rights for organic TikTok Shop posting',
      'Dedicated campaign attaché'
    ],
    note: 'A one-time introductory collection for new maisons.',
    altOption: null,
    popular: false,
    accent: '#d4a94e'
  },
  {
    id: 'glow',
    name: 'Lumière',
    legacyName: 'Glow',
    badge: 'Signature · Most chosen',
    videos: 60,
    headline: '60 creator films.',
    sub: 'More voices. A richer product story.',
    description:
      'A broader mix of AI demonstrations, unboxings and everyday product ads, with multiple AI personas bringing their own perspectives.',
    breakdown: '50 core films + 10 L1/L2 bonus films',
    creators: '8 L3 + 2 L4 core creators',
    priceFrom: null, baseCost: 13900,
    currency: 'USD',
    perVideo: null,
    turnaroundWeeks: '4–5',
    workflow: 'Direct or Atelier Review',
    features: [
      'Everything in Étincelle',
      'Atelier Review available: casting review + 1 revision round',
      'Multi-angle content strategy across 3 formats',
      'Mid-campaign performance readout',
      'Priority creator matching'
    ],
    note: 'Prefer L3 bonus cinema? Choose 3 L3 bonus films for 53 films in total.',
    altOption: { label: 'L3 bonus variant', videos: 53, detail: '50 core + 3 L3 bonus films' },
    popular: true,
    accent: '#c9788f'
  },
  {
    id: 'aurora',
    name: 'Aurore',
    legacyName: 'Aurora',
    badge: 'Grand Saison · Scale',
    videos: 120,
    headline: '120 creator films.',
    sub: 'A grand saison of creator cinema.',
    description:
      'Give your seasonal campaign more depth with a larger AI persona ensemble and a substantial library of shoppable ad films for your products.',
    breakdown: '100 core films + 20 L1/L2 bonus films',
    creators: '16 L3 + 4 L4 core creators',
    priceFrom: null, baseCost: 25900,
    currency: 'USD',
    perVideo: null,
    turnaroundWeeks: '5–6',
    workflow: 'Direct or Atelier Review',
    features: [
      'Everything in Lumière',
      'Largest creator ensemble with L4 headliners',
      'Film library curated by angle & format',
      'Weekly performance dashboard access',
      'Ad-authorization options available'
    ],
    note: 'Alternatively, choose 6 L3 bonus films for 106 films in total.',
    altOption: { label: 'L3 bonus variant', videos: 106, detail: '100 core + 6 L3 bonus films' },
    popular: false,
    accent: '#9b7fe8'
  },
  {
    id: 'atelier',
    name: 'Haute Couture',
    legacyName: 'Atelier',
    badge: 'Sur Mesure · 100+ films',
    videos: null,
    headline: 'Your maison. Your composition.',
    sub: 'A creator program cut to your measure.',
    description:
      'Shape the AI persona ensemble, ad formats and campaign scope around your products, audience and next TikTok Shop opportunity.',
    breakdown: 'Tailored creator mix, with L5+ options',
    creators: 'Scoped to your brief',
    priceFrom: null, baseCost: null,
    currency: 'USD',
    perVideo: null,
    turnaroundWeeks: 'Scoped',
    workflow: 'Couture',
    features: [
      'Tailored creator tiers incl. L5+ headliners',
      'Content and campaign scope cut to your brief',
      'Custom usage & paid-media rights',
      'Dedicated strategist & production director',
      'Optional brand-owned account operations'
    ],
    note: 'Creator availability, deliverables and usage terms confirmed in your proposal.',
    altOption: null,
    popular: false,
    accent: '#5ec4b0'
  }
];

export const calendar = [
  { id: 'bfcm', month: 'NOVEMBER 2026', day: '27', title: 'Black Friday & Cyber Monday', theme: 'Answer purchase questions during the promotion with approved demos and gift-selection stories.', official: true, tag: 'Peak event' },
  { id: 'haul', month: 'DECEMBER 2026', day: '12', title: 'Holiday Haul', theme: 'Give creators time to receive samples, try products and film hauls, unboxings and demonstrations.', official: true, tag: 'Peak event' },
  { id: 'resolutions', month: 'JANUARY 2027', day: '01', title: 'New Year’s Resolutions', theme: 'Show useful everyday routines — fitness, skincare, organization and self-improvement.', official: false, tag: 'Planning theme' },
  { id: 'gifting', month: 'FEBRUARY 2027', day: '14', title: 'Gifting & Discovery', theme: 'Help shoppers find a personal gift with thoughtful, story-led recommendations.', official: false, tag: 'Planning theme' },
  { id: 'spring', month: 'MARCH 2027', day: '20', title: 'Spring Glow-Up', theme: 'Demonstrate seasonal product use — refresh routines, wardrobes and spaces.', official: false, tag: 'Planning theme' },
  { id: 'mothers', month: 'APRIL 2027', day: '25', title: 'Mother’s Day Preparation', theme: 'Prepare thoughtful gifting content ahead of the spring gifting peak.', official: false, tag: 'Planning theme' }
];

export const stats = [
  { value: 100, suffix: '%', label: 'AI-generated ad creative' },
  { value: 5, suffix: '', label: 'Directing presets for every ad format' },
  { value: 6, suffix: '', label: 'Mastered deliverables per film' },
  { value: 82, suffix: '/100', label: 'QC gate on every render' }
];

export const caseStudies = [
  {
    id: 'velvet-bloom',
    brand: 'Velvet Bloom',
    category: 'Fragrance & gifting',
    title: 'More creators. More product stories.',
    metrics: [
      { value: 436, label: 'affiliate films' },
      { value: 258, label: 'publishing creators' },
      { value: '+97.8%', label: 'affiliate GMV growth, month over month' }
    ],
    period: 'July 2026',
    summary:
      'A wide affiliate program paired with concurrent shop activity turned a fragrance launch into a sustained gifting story across hundreds of creators.',
    accent: '#c9788f'
  },
  {
    id: 'derma-pure',
    brand: 'DermaPure',
    category: 'Skincare',
    title: 'One product story. A closer look.',
    metrics: [
      { value: '5.2M+', label: 'recorded views · one creator film' },
      { value: 3834, label: 'video-attributed items sold' },
      { value: 'May 4', label: 'single film publish date, 2026' }
    ],
    period: 'May 2026',
    summary:
      'One demonstration film — a clear routine, an honest before/after — carried a single product story further than a month of paid placements.',
    accent: '#5ec4b0'
  }
];

export const testimonials = [
  {
    quote: 'The films felt like they belonged to our brand, not to an agency. Our holiday GMV doubled and the content still converts months later.',
    name: 'Camille R.', role: 'Founder, fragrance maison', tier: 'Lumière client', rating: 5
  },
  {
    quote: 'Casting was the difference. Every creator already understood our customer — the demos answered the exact questions shoppers were asking.',
    name: 'Daniel K.', role: 'Head of Growth, skincare brand', tier: 'Aurore client', rating: 5
  },
  {
    quote: 'From brief to published films in four weeks, with a weekly readout that actually changed our offer strategy. Rare discipline in this space.',
    name: 'Priya S.', role: 'CMO, home essentials', tier: 'Haute Couture client', rating: 5
  }
];

export const conciergeServices = [
  { icon: '◆', title: 'Private strategy salon', body: 'A 30-minute concierge call with a senior strategist — angles, casting direction and a realistic production window.' },
  { icon: '✦', title: 'Casting dossier', body: 'A curated shortlist of creators matched to your product, audience and price point, with commerce track records.' },
  { icon: '❖', title: 'Rights & usage counsel', body: 'Organic, editing, paid media and ad authorization — clarified before you commit, written into your proposal.' },
  { icon: '◈', title: 'Saison planning', body: 'Your next three shopping moments mapped to production windows, so content lands while demand peaks.' }
];

export const contentAngles = [
  { id: 'style', kicker: 'Fashion & everyday styling', title: 'Style it.', body: 'See the fit, the details and the ways to wear it.', icon: 'hanger' },
  { id: 'personal', kicker: 'Fragrance & gifting', title: 'Make it personal.', body: 'Bring a personal perspective to the next gift on their list.', icon: 'gift' },
  { id: 'demo', kicker: 'Home & everyday essentials', title: 'Show it working.', body: 'Turn a product feature into a useful everyday demonstration.', icon: 'play' }
];

export const workflowSteps = [
  { step: 1, title: 'Brief & casting', body: 'We align on products, audience, content angles and creator availability before work begins.', days: 'Days 1–3' },
  { step: 2, title: 'Samples & experience', body: 'Products ship to creators. Real hands-on use before a single frame is filmed.', days: 'Days 4–10' },
  { step: 3, title: 'Production', body: 'Creators film shoppable stories in their own voice — hauls, demos, gift guides.', days: 'Days 11–21' },
  { step: 4, title: 'Review & publish', body: 'Maison Direct publishes from the roster; Atelier Review adds casting review and one revision round.', days: 'Days 22–28' },
  { step: 5, title: 'Learn & refine', body: 'Watch audience questions and response, then feed learnings into the next moment.', days: 'Ongoing' }
];

export const faqs = [
  { q: 'Is the content really 100% AI-generated?', a: 'Yes. Every film is synthesized by AI video engines — no human creators, sets or cameras. You brief the product and offer; the engine directs, renders, voices, captions and masters the ad.' },
  { q: 'How is the video generated?', a: 'Every film is synthesized by leading AI video models and directed by our studio’s engine: a structured prompt, a directing preset, then a render that must pass six quality gates. No human creators, sets or cameras are involved.' },
  { q: 'Do I need any technical knowledge or AI tools?', a: 'No. You submit a brief in your client Salon — product, offer, audience and the hook you want to test. We handle directing, rendering, quality control, captions and delivery.' },
  { q: 'How fast is turnaround?', a: 'Local renders take minutes per clip depending on your GPU; cloud models typically return in under a minute. The queue runs jobs in parallel and auto-retries any render that fails quality control.' },
  { q: 'What do I receive per film?', a: 'Six mastered deliverables: a 4K HDR master, a captioned 1080p social cut, a clean 1080p ad version, a 720p preview, a 3-second hook-cut A/B variant, and a hero thumbnail — in 9:16, 4:5, 1:1 or 16:9.' },
  { q: 'Can I run these as paid ads?', a: 'Yes. Ad authorization and paid-media usage are scoped into your proposal. Clean (no-caption) versions are provided specifically for paid placements.' },
  { q: 'Does a collection guarantee views or sales?', a: 'The collection defines deliverables and service scope. Views and sales depend on your product, offer, audience and campaign execution. Historical case results are illustrative, not forecasts.' }
];

export const creatorTiers = [
  { tier: 'L1–L2', role: 'Emerging voices', desc: 'Authentic micro-creators building loyal niche audiences. Ideal for bonus volume and breadth.' },
  { tier: 'L3', role: 'Proven sellers', desc: 'Consistent GMV drivers with polished production and reliable conversion history.' },
  { tier: 'L4', role: 'Category standouts', desc: 'Top performers in their vertical with strong live-selling and video commerce records.' },
  { tier: 'L5+', role: 'Headliners', desc: 'Marquee creators for couture programs — scoped individually in Haute Couture proposals.' }
];

export const services = [
  {
    num: '01', title: 'AI TikTok & Reels Ads',
    body: 'Scroll-stopping 9:16 ads generated end-to-end by AI — hook, scene, voiceover, captions and music, tuned for the feed.',
    image: '/assets/posters/wide-film-05.jpg', link: 'Explore AI reels'
  },
  {
    num: '02', title: 'AI UGC-Style Creative',
    body: 'Creator-style films that feel like a friend’s recommendation, synthesized by AI personas. Real-feeling routines, zero casting wait.',
    image: '/assets/posters/wide-film-08.jpg', link: 'Explore AI UGC'
  },
  {
    num: '03', title: 'Product Demo Ads',
    body: 'Show it working. AI-generated unboxings, how-tos and demos that answer purchase questions before shoppers ask them.',
    image: '/assets/posters/wide-film-02.jpg', link: 'Explore demo ads'
  },
  {
    num: '04', title: 'Ad Variants at Scale',
    body: 'Performance-ready variants for paid media — dozens of hooks, cuts and angles rendered in parallel, with usage rights done properly.',
    image: '/assets/posters/wide-film-03.jpg', link: 'Explore variants'
  }
];

export const processSteps = [
  {
    num: '01', title: 'Brief',
    body: 'Tell us the product, offer, audience and the hook you want to test.',
    points: ['Product & brand inputs', 'Audience & persona', 'Must-show beats', 'CTA & platform']
  },
  {
    num: '02', title: 'Prompt & Preset',
    body: 'Our engine compiles your brief into a directing preset and a structured prompt.',
    points: ['5 directing presets', 'Hook & CTA libraries', 'Identity-lock prompts', 'Negative-prompt safety']
  },
  {
    num: '03', title: 'AI Render',
    body: 'Our engine renders the film in parallel across premium AI video models.',
    points: ['Premium AI video models', 'Parallel rendering queue', 'Hook-driven variants', 'Consistent brand look']
  },
  {
    num: '04', title: 'QC & Deliver',
    body: 'Six weighted quality gates, auto-retry, then mastered deliverables ready to post.',
    points: ['82/100 QC threshold', 'Auto-retry refinement', '4K master + social cuts', 'Captions & thumbnail']
  }
];

export const growthStats = [
  { value: 100, suffix: '%', label: 'AI-generated — no casting, no sets' },
  { value: 5, suffix: '', label: 'Directing presets for every ad format' },
  { value: 6, suffix: '', label: 'Deliverables per film, mastered' },
  { value: 82, suffix: '/100', label: 'Quality gate every render must pass' }
];

export const testimonialsFull = [
  {
    quote: 'Best decision for our paid ads.',
    body: 'The UGC creatives outperformed our studio shoots by a huge margin. Lower CPC and higher ROAS than ever before.',
    name: 'Alice Evelyn', role: 'Performance Marketer', avatar: '/assets/avatar-1.png', rating: 5
  },
  {
    quote: 'The films felt like they belonged to our brand.',
    body: 'Our holiday GMV doubled and the content still converts months later. Casting was the difference — every creator already understood our customer.',
    name: 'Camille Roux', role: 'Founder, fragrance brand', avatar: '/assets/avatar-2.png', rating: 5
  },
  {
    quote: 'From brief to published films in four weeks.',
    body: 'A weekly readout that actually changed our offer strategy. Rare discipline in this space — and the demos answered the exact questions shoppers were asking.',
    name: 'Priya Shah', role: 'CMO, home essentials', avatar: '/assets/avatar-3.png', rating: 5
  }
];

export function seedAll() {
  return { packages, calendar, stats, caseStudies, testimonials, conciergeServices, contentAngles, workflowSteps, faqs, creatorTiers, services, processSteps, growthStats, testimonialsFull };
}
