// VELOURA AI engine — premium creative presets & prompt compiler.
// Presets encode the maison's directing style: hooks, pacing, lighting, lensing.

export const stylePresets = {
  'ugc-selfie': {
    label: 'UGC Selfie Story',
    desc: 'Handheld front-camera authenticity. Natural light, direct address, jump cuts.',
    look: 'natural window light, soft skin tones, slight handheld sway, phone-camera depth of field',
    camera: 'front-facing handheld, eye level, subtle drift',
    pacing: 'hook in first 1.2s, 3 jump cuts, 24–30s total',
    audio: 'clear voice-forward mix, room tone, no music bed under speech',
    negative: 'studio lighting, gimbal smoothness, cinematic bars, over-saturation, plastic skin'
  },
  'cinematic-product': {
    label: 'Cinematic Product Film',
    desc: 'Macro hero shots, controlled motion, warm film grade. Premium ad feel.',
    look: 'warm key with soft falloff, deep shadows, gentle haze, film grain 1.5%',
    camera: 'slider push-in, 50mm macro details, slow orbit, rack focus',
    pacing: '3-act micro-structure: reveal → detail → payoff, 15–20s',
    audio: 'minimal ambient score, tactile foley (cap twist, fabric, pour)',
    negative: 'shaky cam, selfie framing, harsh HDR, text overlays baked in'
  },
  'haul-unboxing': {
    label: 'Haul / Unboxing',
    desc: 'Table-top energy, tactile reveals, genuine reactions.',
    look: 'bright diffuse daylight, clean surface, true-to-life color',
    camera: 'overhead + 45° table angle, quick reframes on each reveal',
    pacing: 'item-per-beat rhythm, reaction inserts, 30–45s',
    audio: 'crisp packaging foley, upbeat but low music bed',
    negative: 'dark moody grade, slow motion everywhere, sterile studio void'
  },
  'demo-tutorial': {
    label: 'Demo / How-To',
    desc: 'Clear step-by-step demonstration that answers purchase questions.',
    look: 'even soft light, high clarity, neutral-warm balance',
    camera: 'locked-off medium + insert close-ups per step',
    pacing: 'problem → steps → result, on-screen step beats, 30–60s',
    audio: 'voice-over clarity priority, subtle UI ticks',
    negative: 'dramatic angles, lens flares, fast MTV cutting'
  },
  'gift-guide': {
    label: 'Gift Guide Story',
    desc: 'Curated picks with personal reasoning — gifting-season native.',
    look: 'cozy warm practicals, shallow depth, festive but tasteful set dressing',
    camera: 'medium direct address intercut with product beauty inserts',
    pacing: 'pick → why → who-for triplet per item, 30–45s',
    audio: 'warm conversational VO, soft seasonal bed',
    negative: 'cold blue grade, cluttered frame, aggressive zooms'
  }
};

export const hookLibrary = [
  'POV: you finally found the one that actually works',
  'I was today years old when I learned this exists',
  'Stop scrolling if you\'re still gift-shopping',
  'Three reasons this sold out twice',
  'The honest review nobody asked for (but everyone needs)',
  'Watch this before you buy anything else',
  'My most-asked-about product, finally explained',
  'This is your sign to upgrade your routine'
];

export const ctaLibrary = [
  'Tap the orange cart — it\'s linked right here',
  'Grab it on TikTok Shop before the season rush',
  'Link\'s below — your future self says thanks',
  'Add to cart now, thank yourself later'
];

// Compile a full generation brief into a provider-ready prompt package.
export function compilePrompt(brief, preset) {
  const p = stylePresets[preset] || stylePresets['ugc-selfie'];
  const lines = [];
  lines.push(`SUBJECT: ${brief.product || 'the featured product'}${brief.brand ? ` by ${brief.brand}` : ''}.`);
  if (brief.audience) lines.push(`AUDIENCE: ${brief.audience}.`);
  lines.push(`CREATOR: ${brief.creatorPersona || 'a relatable U.S. creator in their late 20s, warm and credible'}.`);
  lines.push(`SCENE: ${brief.scene || 'a lived-in, naturally lit home setting relevant to the product'}.`);
  lines.push(`STYLE: ${p.label} — ${p.look}.`);
  lines.push(`CAMERA: ${p.camera}.`);
  lines.push(`PACING: ${p.pacing}.`);
  if (brief.hook) lines.push(`HOOK (first frame energy): "${brief.hook}".`);
  if (brief.keyPoints?.length) lines.push(`MUST-SHOW BEATS: ${brief.keyPoints.join('; ')}.`);
  if (brief.cta) lines.push(`CTA: "${brief.cta}" — spoken naturally, never salesy.`);
  lines.push(`AUDIO: ${p.audio}. Loudness target -14 LUFS.`);
  lines.push(`QUALITY: photoreal, consistent subject identity across all frames, physically plausible motion, no morphing artifacts, no warped hands or text.`);
  lines.push(`AVOID: ${p.negative}; watermarks; logos other than the product's own; distorted typography.`);
  return {
    positive: lines.join('\n'),
    negative: p.negative + '; watermarks; warped hands; morphing; flicker; duplicated limbs; garbled text',
    presetLabel: p.label,
    structure: { hook: brief.hook || null, beats: brief.keyPoints || [], cta: brief.cta || null }
  };
}

// Small/open models (LTX-Video 2B etc.) follow ONE flowing descriptive paragraph far better
// than structured director instructions. Compile a prose prompt for those engines.
export function compileProsePrompt(brief, preset) {
  const p = stylePresets[preset] || stylePresets['ugc-selfie'];
  const subject = `${brief.product || 'the featured product'}${brief.brand ? ` by ${brief.brand}` : ''}`;
  const scene = brief.scene || 'a lived-in, naturally lit home setting relevant to the product';
  const persona = brief.creatorPersona ? `${brief.creatorPersona} presents it. ` : '';
  const beats = brief.keyPoints?.length ? `The shot shows ${brief.keyPoints.join(', then ')}. ` : '';
  const positive = `${persona}A photoreal vertical video of ${subject} in ${scene}. ${beats}` +
    `The look is ${p.look}. The camera uses ${p.camera}. ` +
    `Motion is smooth and physically plausible, the product stays identical in every frame, ` +
    `lighting stays consistent, colors are true to life, fine surface detail is visible, shallow depth of field, ` +
    `real-life footage style, high definition, no text or captions in frame.`;
  return {
    positive,
    negative: 'blurry, low quality, distorted, deformed, warped hands, morphing, flicker, watermark, text, captions, logo overlay, duplicated limbs, cartoon, illustration',
    presetLabel: p.label,
    structure: { hook: brief.hook || null, beats: brief.keyPoints || [], cta: brief.cta || null }
  };
}

// Deterministic pseudo-random from string seed (stable demo QC scores per job+attempt)
export function seededRandom(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
}
