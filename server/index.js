// VELOURA — zero-dependency Node HTTP server.
// Serves the static frontend and a JSON API with validation, rate limiting,
// honeypot spam protection, admin sessions and lead management.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { seedAll } from './content.js';
import { readCollection, writeCollection, updateCollection, uid } from './store.js';
import { handlePlatform, logActivity, settleInvoice } from './platform.js';
import { handleAiRoutes } from './ai/routes.js';
import { ensureWorker } from './ai/engine.js';
import { subscribe } from './realtime.js';
import { clientFromToken } from './platform.js';
import { notifyAdmin, notifyClient } from './notify.js';
import { sendEmail, templates } from './integrations/email.js';
import { verifyWebhookSignature } from './integrations/payments.js';
import { getSettings } from './settings.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.avif': 'image/avif',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8'
};

// Persist admin sessions so a server restart doesn't invalidate an open tab.
const sessions = new Map(
  readCollection('adminSessions')
    .filter((s) => s && s.token && s.expires > Date.now())
    .map((s) => [s.token, s])
);
const persistSessions = () => writeCollection('adminSessions', [...sessions.values()].filter((s) => s.expires > Date.now()));
const rateBuckets = new Map(); // ip -> { count, reset }
const leadBuckets = new Map();

// ---------- helpers ----------
function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
}

function rateLimit(bucketMap, ip, max) {
  const now = Date.now();
  let b = bucketMap.get(ip);
  if (!b || now > b.reset) {
    b = { count: 0, reset: now + config.security.rateLimitWindowMs };
    bucketMap.set(ip, b);
  }
  b.count += 1;
  return b.count <= max;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > config.security.maxBodyBytes) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// Raw body reader — Stripe webhook signatures are computed over the exact bytes.
function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > config.security.maxBodyBytes) { reject(Object.assign(new Error('Payload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const clean = (v, max = 500) => String(v ?? '').trim().slice(0, max);

function validateLead(body) {
  const errors = {};
  const lead = {
    fullName: clean(body.fullName, 120),
    email: clean(body.email, 160).toLowerCase(),
    phone: clean(body.phone, 40),
    brand: clean(body.brand, 120),
    website: clean(body.website, 240),
    packageId: clean(body.packageId, 40),
    timeline: clean(body.timeline, 60),
    budget: clean(body.budget, 60),
    goals: clean(body.goals, 2000),
    marketingAccount: Boolean(body.marketingAccount),
    variant: clean(body.variant, 40)
  };
  if (lead.fullName.length < 2) errors.fullName = 'Please enter your full name.';
  if (!EMAIL_RE.test(lead.email)) errors.email = 'Please enter a valid work email.';
  if (!lead.brand) errors.brand = 'Please enter your brand name.';
  const ids = seedAll().packages.map((p) => p.id).concat(['help-me-choose', '']);
  if (!ids.includes(lead.packageId)) errors.packageId = 'Unknown package selection.';
  if (lead.timeline && !config.leads.timelines.includes(lead.timeline)) errors.timeline = 'Unknown timeline option.';
  if (lead.budget && !config.leads.budgets.includes(lead.budget)) errors.budget = 'Unknown budget range.';
  if (lead.website && !/^https?:\/\/|^[\w-]+\.[\w.-]+/.test(lead.website)) errors.website = 'Please enter a valid URL or shop link.';
  return { lead, errors };
}

function getSession(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (Date.now() > s.expires) {
    sessions.delete(token);
    persistSessions();
    return null;
  }
  return s;
}

function publicLead(l) {
  const { notes, ...rest } = l;
  return rest;
}

// ---------- API routes ----------
async function handleApi(req, res, url) {
  const ip = clientIp(req);
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method;
  const login = method === 'POST' && (p === '/api/client/login' || p === '/api/admin/login');
  const bucket = login ? ip + ':' + p : ip;
  const limit = login ? config.security.loginRateLimitMax : config.security.rateLimitMax;
  if (!rateLimit(rateBuckets, bucket, limit)) {
    const seconds = Math.max(1, Math.ceil((rateBuckets.get(bucket).reset - Date.now()) / 1000));
    res.setHeader('Retry-After', String(seconds));
    const message = login ? 'Too many sign-in attempts.' : 'Too many requests.';
    return json(res, 429, { error: message + ' Try again in ' + seconds + ' seconds.' });
  }
  const content = seedAll();

  // Realtime SSE stream — auth via ?token= (EventSource cannot set headers).
  if (method === 'GET' && p === '/api/events') {
    const token = clean(url.searchParams.get('token'), 80);
    const admin = token ? sessions.get(token) : null;
    const adminOk = admin && admin.expires > Date.now();
    const client = !adminOk && token ? clientFromToken(token) : null;
    if (!adminOk && !client) return json(res, 401, { error: 'Authentication required' });
    subscribe(adminOk ? 'admin' : `client:${client.email}`, req, res);
    return;
  }

  // Stripe webhook — verified over raw bytes, settles the referenced invoice.
  if (method === 'POST' && p === '/api/webhooks/stripe') {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) return json(res, 503, { error: 'Webhook secret not configured' });
    const raw = await readRawBody(req);
    let event;
    try {
      event = verifyWebhookSignature(raw, req.headers['stripe-signature'], secret);
    } catch (e) {
      return json(res, 400, { error: `Webhook verification failed: ${e.message}` });
    }
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data?.object || {};
      const invoiceId = session.metadata?.invoiceId || session.client_reference_id;
      if (invoiceId) {
        const settled = await settleInvoice(invoiceId, 'stripe');
        if (settled) console.log(`[veloura] Stripe settled invoice ${invoiceId}`);
      }
    }
    return json(res, 200, { received: true });
  }

  // AI engine routes (before platform so /api/ai/* is handled first)
  const aiHandled = await handleAiRoutes(req, res, url, {
    json, readBody,
    adminSession: getSession(req)
  });
  if (aiHandled) return;

  // Platform routes (client accounts, quotes, projects, messages, invoices, v6 integrations)
  const platformHandled = await handlePlatform(req, res, url, {
    json, readBody,
    adminSession: p.startsWith('/api/admin/') ? getSession(req) : null,
    lookupAdmin: (t) => { const s = sessions.get(t); return s && s.expires > Date.now() ? s : null; },
    rateLimitOk: () => rateLimit(leadBuckets, ip, config.security.leadRateLimitMax)
  });
  if (platformHandled) return;

  // Public content
  if (method === 'GET' && p === '/api/health') {
    return json(res, 200, { ok: true, service: config.brand.name, time: new Date().toISOString() });
  }
  // Public content — strip internal cost fields before serving
  const publicPackages = content.packages.map(({ baseCost, ...rest }) => rest);
  const publicContent = { ...content, packages: publicPackages };
  if (method === 'GET' && p === '/api/content') {
    return json(res, 200, { brand: config.brand, ...publicContent, budgets: config.leads.budgets, timelines: config.leads.timelines });
  }
  if (method === 'GET' && p === '/api/packages') {
    return json(res, 200, { packages: publicPackages });
  }
  if (method === 'GET' && p.startsWith('/api/packages/')) {
    const pkg = publicPackages.find((x) => x.id === p.split('/')[3]);
    return pkg ? json(res, 200, pkg) : json(res, 404, { error: 'Package not found' });
  }

  // Composition summary — NO prices. Returns scope only; pricing comes via a personal quote.
  if (method === 'POST' && p === '/api/estimate') {
    const body = await readBody(req);
    const pkg = content.packages.find((x) => x.id === clean(body.packageId, 40));
    if (!pkg) return json(res, 400, { error: 'Unknown packageId' });
    const useAlt = Boolean(body.altVariant) && pkg.altOption;
    const videos = pkg.videos == null ? Math.max(100, Math.min(1000, Number(body.customVideos) || 100)) : useAlt ? pkg.altOption.videos : pkg.videos;
    const addons = [];
    if (body.standardWorkflow && ['glow', 'aurora'].includes(pkg.id)) addons.push({ label: 'Atelier Review (casting review + 1 revision round)' });
    if (body.adRights) addons.push({ label: 'Paid-media / ad authorization (90 days)' });
    if (body.rush) addons.push({ label: 'Priority production window' });
    if (body.marketingAccount) addons.push({ label: 'Brand-owned account operations (scoped separately)' });
    return json(res, 200, {
      packageId: pkg.id, packageName: pkg.name, videos,
      workflow: body.standardWorkflow && ['glow', 'aurora'].includes(pkg.id) ? 'Atelier Review' : pkg.workflow,
      addons,
      turnaroundWeeks: pkg.turnaroundWeeks,
      pricing: 'quote',
      disclaimer: 'Pricing is tailored to your brief. Request a quote and our concierge will send a personal proposal within one business day.'
    });
  }

  // ROI projection — relative multiples only (no spend/revenue figures shown publicly)
  if (method === 'POST' && p === '/api/roi') {
    const body = await readBody(req);
    const pkg = content.packages.find((x) => x.id === clean(body.packageId, 40));
    if (!pkg) return json(res, 400, { error: 'Unknown packageId' });
    const videos = pkg.videos ?? Math.max(100, Math.min(1000, Number(body.customVideos) || 100));
    const aov = Math.max(5, Math.min(2000, Number(body.aov) || 45));
    const viewsPerVideo = Math.max(500, Math.min(500000, Number(body.viewsPerVideo) || 8000));
    const cvr = Math.max(0.1, Math.min(10, Number(body.cvr) || 1.2)) / 100;
    const scenarios = {};
    for (const [name, mult] of [['conservative', 0.5], ['expected', 1], ['strong', 1.8]]) {
      const views = Math.round(videos * viewsPerVideo * mult);
      const orders = Math.round(views * cvr);
      scenarios[name] = { views, orders };
    }
    return json(res, 200, {
      packageId: pkg.id, packageName: pkg.name, videos,
      inputs: { aov, viewsPerVideo, cvrPercent: cvr * 100 },
      scenarios,
      disclaimer: 'Illustrative reach & order scenarios, not a forecast or guarantee. Your quote includes a tailored commercial model.'
    });
  }

  // Concierge booking — available slots
  if (method === 'GET' && p === '/api/slots') {
    const bookings = readCollection('bookings');
    const taken = new Set(bookings.filter((b) => b.status !== 'cancelled').map((b) => b.slot));
    const slots = [];
    const now = new Date();
    for (let d = 1; d <= config.booking.daysAhead && slots.length < 40; d++) {
      const day = new Date(now.getTime() + d * 864e5);
      const dow = day.getUTCDay();
      if (dow === 0 || dow === 6) continue; // weekdays only
      for (const h of config.booking.slotHoursUtc) {
        const slot = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h));
        const iso = slot.toISOString();
        if (!taken.has(iso)) slots.push({ slot: iso, durationMin: config.booking.durationMin });
      }
    }
    return json(res, 200, { slots, timezone: 'UTC', durationMin: config.booking.durationMin });
  }

  // Concierge booking — reserve a slot (requires an existing lead reference)
  if (method === 'POST' && p === '/api/bookings') {
    if (!rateLimit(leadBuckets, ip, config.security.leadRateLimitMax)) {
      return json(res, 429, { error: 'Too many submissions. Please try again shortly.' });
    }
    const body = await readBody(req);
    const leadId = clean(body.leadId, 60);
    const email = clean(body.email, 160).toLowerCase();
    const slotIso = clean(body.slot, 40);
    const leads = readCollection('leads');
    const lead = leads.find((l) => l.id === leadId && l.email === email);
    if (!lead) return json(res, 404, { error: 'No consultation found for that reference and email. Submit a brief first.' });
    const slotDate = new Date(slotIso);
    if (Number.isNaN(slotDate.getTime()) || slotDate.getTime() < Date.now() + 3600e3) {
      return json(res, 422, { error: 'Please choose a valid future slot.' });
    }
    let conflict = false, record = null;
    await updateCollection('bookings', (bookings) => {
      if (bookings.some((b) => b.slot === slotDate.toISOString() && b.status !== 'cancelled')) { conflict = true; return; }
      record = {
        id: uid('bk_'), leadId, email, brand: lead.brand,
        slot: slotDate.toISOString(), durationMin: config.booking.durationMin,
        topic: clean(body.topic, 300), status: 'confirmed',
        createdAt: new Date().toISOString()
      };
      bookings.push(record);
    });
    if (conflict) return json(res, 409, { error: 'That slot was just taken — please pick another.' });
    await updateCollection('leads', (ls) => {
      const l = ls.find((x) => x.id === leadId);
      if (l) { l.bookingId = record.id; l.updatedAt = new Date().toISOString(); }
    });
    await notifyAdmin('booking', 'Salon reserved', `${lead.brand} booked ${record.slot}`, { id: record.id });
    if (getSettings().emailNotifications) {
      const tpl = templates.bookingConfirmed(record, '/dashboard');
      await sendEmail({ to: email, ...tpl, kind: 'booking_confirmed', meta: { bookingId: record.id } });
    }
    return json(res, 201, { ok: true, id: record.id, slot: record.slot, message: 'Your private strategy salon is reserved.' });
  }

  // Newsletter — the Saison Letter
  if (method === 'POST' && p === '/api/newsletter') {
    const body = await readBody(req);
    if (clean(body[config.security.honeypotField])) return json(res, 200, { ok: true });
    const email = clean(body.email, 160).toLowerCase();
    if (!EMAIL_RE.test(email)) return json(res, 422, { error: 'Please enter a valid email.' });
    let dup = false;
    await updateCollection('newsletter', (list) => {
      if (list.some((x) => x.email === email)) { dup = true; return; }
      list.push({ email, at: new Date().toISOString() });
    });
    return json(res, dup ? 200 : 201, { ok: true, message: dup ? 'You’re already on the list.' : 'Welcome to the Saison Letter.' });
  }

  // Lead capture
  if (method === 'POST' && p === '/api/leads') {
    if (!rateLimit(leadBuckets, ip, config.security.leadRateLimitMax)) {
      return json(res, 429, { error: 'Too many submissions. Please try again shortly.' });
    }
    const body = await readBody(req);
    if (clean(body[config.security.honeypotField])) {
      return json(res, 200, { ok: true, id: 'ignored' }); // silently drop bots
    }
    const { lead, errors } = validateLead(body);
    if (Object.keys(errors).length) return json(res, 422, { error: 'Validation failed', fields: errors });
    // Lead scoring 0–100: budget weight + urgency + completeness + package fit
    let score = 0;
    const budgetIdx = config.leads.budgets.indexOf(lead.budget);
    if (budgetIdx >= 0) score += [8, 16, 26, 34, 40][budgetIdx];
    score += { 'Still planning': 4, 'Within a month': 20, 'In 1–3 months': 14, 'For a specific launch': 18 }[lead.timeline] || 0;
    if (lead.goals.length > 40) score += 12; else if (lead.goals.length > 0) score += 6;
    if (lead.website) score += 8;
    if (lead.phone) score += 6;
    if (['glow', 'aurora', 'atelier'].includes(lead.packageId)) score += 14; else if (lead.packageId === 'spark') score += 8;
    if (lead.marketingAccount) score += 6;
    score = Math.min(100, score);
    const record = {
      id: uid('lead_'),
      ...lead,
      score,
      priority: score >= 70 ? 'haute' : score >= 45 ? 'signature' : 'standard',
      status: 'new',
      notes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      source: clean(body.source, 60) || 'website',
      ip: ip.slice(0, 64)
    };
    await updateCollection('leads', (leads) => leads.unshift(record));
    await notifyAdmin('lead', 'New consultation brief', `${lead.brand} — ${lead.fullName} (${record.priority}, score ${score})`, { id: record.id, email: lead.email });
    return json(res, 201, { ok: true, id: record.id, message: 'Merci — our concierge will reach out within one business day.' });
  }

  // Lead status lookup by id + email (client interface, no auth needed)
  if (method === 'GET' && p === '/api/leads/lookup') {
    const id = clean(url.searchParams.get('id'), 60);
    const email = clean(url.searchParams.get('email'), 160).toLowerCase();
    const leads = readCollection('leads');
    const lead = leads.find((l) => l.id === id && l.email === email);
    if (!lead) return json(res, 404, { error: 'No consultation found for that reference and email.' });
    const pkg = content.packages.find((x) => x.id === lead.packageId);
    const booking = lead.bookingId ? readCollection('bookings').find((b) => b.id === lead.bookingId) : null;
    return json(res, 200, {
      id: lead.id, status: lead.status, createdAt: lead.createdAt, updatedAt: lead.updatedAt,
      brand: lead.brand, packageInterest: pkg ? pkg.name : 'Help me choose',
      timeline: lead.timeline, budget: lead.budget,
      booking: booking ? { id: booking.id, slot: booking.slot, durationMin: booking.durationMin, status: booking.status } : null,
      nextSteps: {
        new: 'Your brief is in queue. A strategist will review it and reach out within one business day.',
        contacted: 'We’ve reached out — check your inbox, or reserve a private strategy salon below.',
        qualified: 'We’re preparing your creator ensemble and recommended workflow.',
        proposal: 'Your proposal is being finalized. Expect pricing, rights and schedule details shortly.',
        won: 'Bienvenue! Your production kickoff details are on the way.',
        lost: 'This consultation is closed. You can submit a new brief anytime.'
      }[lead.status]
    });
  }

  // Admin auth
  if (method === 'POST' && p === '/api/admin/login') {
    const body = await readBody(req);
    const u = clean(body.user, 80);
    const pw = clean(body.password, 120);
    const okUser = crypto.timingSafeEqual(Buffer.from(u.padEnd(80)), Buffer.from(config.admin.user.padEnd(80)));
    const okPw = crypto.timingSafeEqual(Buffer.from(pw.padEnd(120)), Buffer.from(config.admin.password.padEnd(120)));
    if (!(okUser && okPw)) return json(res, 401, { error: 'Invalid credentials' });
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { token, user: u, expires: Date.now() + config.admin.sessionTtlMs });
    await persistSessions();
    return json(res, 200, { token, expiresInMs: config.admin.sessionTtlMs });
  }
  if (method === 'POST' && p === '/api/admin/logout') {
    const auth = req.headers.authorization || '';
    sessions.delete(auth.slice(7));
    await persistSessions();
    return json(res, 200, { ok: true });
  }

  // Admin-only routes
  if (p.startsWith('/api/admin/')) {
    const session = getSession(req);
    if (!session) return json(res, 401, { error: 'Authentication required' });

    if (method === 'GET' && p === '/api/admin/leads') {
      const leads = readCollection('leads');
      const status = url.searchParams.get('status');
      const priority = url.searchParams.get('priority');
      const q = clean(url.searchParams.get('q'), 120).toLowerCase();
      let filtered = leads;
      if (status && config.leads.statuses.includes(status)) filtered = filtered.filter((l) => l.status === status);
      if (priority && ['haute', 'signature', 'standard'].includes(priority)) filtered = filtered.filter((l) => l.priority === priority);
      if (q) filtered = filtered.filter((l) => [l.fullName, l.email, l.brand, l.goals].join(' ').toLowerCase().includes(q));
      const sort = url.searchParams.get('sort');
      if (sort === 'score') filtered = [...filtered].sort((a, b) => (b.score || 0) - (a.score || 0));
      return json(res, 200, { total: filtered.length, leads: filtered.map(publicLead) });
    }
    if (method === 'GET' && p === '/api/admin/bookings') {
      const bookings = readCollection('bookings').sort((a, b) => a.slot.localeCompare(b.slot));
      return json(res, 200, { total: bookings.length, bookings });
    }
    if (method === 'GET' && p === '/api/admin/newsletter') {
      const list = readCollection('newsletter');
      return json(res, 200, { total: list.length, subscribers: list });
    }
    if (method === 'GET' && p === '/api/admin/stats') {
      const leads = readCollection('leads');
      const byStatus = Object.fromEntries(config.leads.statuses.map((s) => [s, leads.filter((l) => l.status === s).length]));
      const byPackage = {};
      for (const l of leads) byPackage[l.packageId || 'unspecified'] = (byPackage[l.packageId || 'unspecified'] || 0) + 1;
      const last7 = leads.filter((l) => Date.now() - new Date(l.createdAt).getTime() < 7 * 864e5).length;
      const haute = leads.filter((l) => l.priority === 'haute').length;
      const bookings = readCollection('bookings').filter((b) => b.status !== 'cancelled').length;
      const newsletter = readCollection('newsletter').length;
      const avgScore = leads.length ? Math.round(leads.reduce((s, l) => s + (l.score || 0), 0) / leads.length) : 0;
      return json(res, 200, { total: leads.length, last7Days: last7, byStatus, byPackage, statuses: config.leads.statuses, hautePriority: haute, bookings, newsletter, avgScore });
    }
    const leadMatch = p.match(/^\/api\/admin\/leads\/([\w-]+)$/);
    if (leadMatch) {
      const id = leadMatch[1];
      if (method === 'PATCH') {
        const body = await readBody(req);
        const result = await updateCollection('leads', (leads) => {
          const lead = leads.find((l) => l.id === id);
          if (!lead) return null;
          if (body.status) {
            if (!config.leads.statuses.includes(body.status)) return { invalid: 'status' };
            lead.status = body.status;
          }
          if (body.note) lead.notes.push({ at: new Date().toISOString(), by: session.user, text: clean(body.note, 1000) });
          lead.updatedAt = new Date().toISOString();
          return lead;
        });
        if (result === null) return json(res, 404, { error: 'Lead not found' });
        if (result?.invalid) return json(res, 422, { error: `Invalid ${result.invalid}` });
        return json(res, 200, result);
      }
      if (method === 'DELETE') {
        let found = false;
        await updateCollection('leads', (leads) => {
          const i = leads.findIndex((l) => l.id === id);
          if (i >= 0) { leads.splice(i, 1); found = true; }
        });
        return found ? json(res, 200, { ok: true }) : json(res, 404, { error: 'Lead not found' });
      }
      if (method === 'GET') {
        const lead = readCollection('leads').find((l) => l.id === id);
        return lead ? json(res, 200, lead) : json(res, 404, { error: 'Lead not found' });
      }
    }
    if (method === 'GET' && p === '/api/admin/export') {
      const leads = readCollection('leads');
      const header = ['id', 'createdAt', 'fullName', 'email', 'phone', 'brand', 'website', 'packageId', 'timeline', 'budget', 'status', 'score', 'priority', 'goals'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [header.join(','), ...leads.map((l) => header.map((h) => esc(l[h])).join(','))].join('\n');
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="veloura-leads.csv"' });
      return res.end(csv);
    }
  }

  return json(res, 404, { error: 'Not found' });
}

// ---------- static ----------
function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/dashboard') pathname = '/dashboard.html';
  if (pathname === '/admin') pathname = '/admin.html';
  const portalAsset = /^\/(?:dashboard\.html$|admin\.html$|css\/|js\/|assets\/videos\/)/.test(pathname);
  const root = portalAsset ? config.publicDir : path.resolve(config.publicDir, '../../VELOURA-site');
  if (!portalAsset && !path.extname(pathname)) pathname = path.posix.join(pathname, 'index.html');
  const filePath = path.resolve(root, '.' + pathname);
  const relative = path.relative(root, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // SPA-ish fallback for unknown non-API paths -> 404 page
      const notFound = path.join(config.publicDir, '404.html');
      if (fs.existsSync(notFound)) {
        res.writeHead(404, { 'Content-Type': MIME['.html'] });
        return fs.createReadStream(notFound).pipe(res);
      }
      res.writeHead(404); return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    // Code assets revalidate every load (stale CSS/JS must never outlive markup);
    // media keeps the hour-long cache.
    const codeAsset = ['.html', '.css', '.js'].includes(ext);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': codeAsset ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Accept-Ranges': 'bytes'
    };
    if (codeAsset) {
      const lastModified = Math.floor(stat.mtimeMs / 1000) * 1000;
      headers['Last-Modified'] = new Date(lastModified).toUTCString();
      const since = Date.parse(req.headers['if-modified-since'] || '');
      if (since >= lastModified) {
        res.writeHead(304, headers);
        return res.end();
      }
    }
    // Byte ranges let <video> elements seek through local demo films.
    const range = req.headers.range;
    if (typeof range === 'string' && /^bytes=\d*-\d*$/.test(range)) {
      const [rawStart, rawEnd] = range.slice(6).split('-');
      const start = rawStart ? Number(rawStart) : 0;
      const end = rawEnd ? Math.min(Number(rawEnd), stat.size - 1) : stat.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= stat.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}` });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    fs.createReadStream(filePath).pipe(res);
  });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
      } else if (req.method === 'GET' || req.method === 'HEAD') {
        serveStatic(req, res, url);
      } else {
        json(res, 405, { error: 'Method not allowed' });
      }
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error('[veloura]', err);
      if (!res.headersSent) json(res, status, { error: err.message || 'Internal error' });
      else res.end();
    }
  });
}

// Start when run directly (not when imported by tests)
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const server = createServer();
  server.listen(config.port, config.host, () => {
    console.log(`✦ ${config.brand.name} running at http://${config.host}:${config.port}`);
    console.log(`  Marketing site : http://${config.host}:${config.port}/`);
    console.log(`  Client portal  : http://${config.host}:${config.port}/dashboard`);
    console.log(`  Admin console  : http://${config.host}:${config.port}/admin`);
    console.log(`  AI engine      : demo renderer active — set RUNWAY_API_KEY / KLING_API_KEY / GOOGLE_AI_API_KEY / LUMA_API_KEY / REPLICATE_API_TOKEN for live providers`);
    // resume any queued/running AI jobs from a previous process
    ensureWorker();
  });
}
