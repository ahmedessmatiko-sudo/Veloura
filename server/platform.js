// VELOURA platform v3→v6 — client accounts, quotes, projects, messages, invoices,
// activity, notifications, password lifecycle, email + Stripe integrations, realtime.
// Mounted by index.js. Zero dependencies; shares store + config.
import crypto from 'node:crypto';
import { config } from './config.js';
import { seedAll } from './content.js';
import { readCollection, writeCollection, updateCollection, uid } from './store.js';
import { notify, notifyAdmin, notifyClient, listNotifications, markRead, unreadCount } from './notify.js';
import { broadcast, broadcastClient, clientChannel } from './realtime.js';
import { sendEmail, templates, emailStatus } from './integrations/email.js';
import { createCheckoutSession, paymentsStatus } from './integrations/payments.js';
import { getSettings, patchSettings } from './settings.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const clean = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const portalUrl = (req) => `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host || `${config.host}:${config.port}`}/dashboard`;

// ---------- client sessions (persisted so restarts keep clients signed in) ----------
const clientSessions = new Map(
  readCollection('clientSessions')
    .filter((s) => s && s.token && s.expires > Date.now())
    .map((s) => [s.token, s])
);
const CLIENT_TTL = 1000 * 60 * 60 * 24 * 7;
const persistClientSessions = () => writeCollection('clientSessions', [...clientSessions.values()].filter((s) => s.expires > Date.now()));

function hashPassword(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 32).toString('hex');
}
export function makeClientRecord(email, password, extra = {}) {
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    id: uid('cl_'), email, salt,
    passHash: hashPassword(password, salt),
    createdAt: new Date().toISOString(),
    ...extra
  };
}
export function verifyClient(client, password) {
  if (!client) return false;
  const h = hashPassword(password, client.salt);
  return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(client.passHash));
}
export function clientLogin(email, password) {
  const clients = readCollection('clients');
  const client = clients.find((c) => c.email === email);
  if (!verifyClient(client, password)) return null;
  const token = crypto.randomBytes(32).toString('hex');
  clientSessions.set(token, { token, clientId: client.id, expires: Date.now() + CLIENT_TTL });
  persistClientSessions();
  return { token, client: publicClient(client) };
}
export function clientFromToken(token) {
  const s = clientSessions.get(token);
  if (!s) return null;
  if (Date.now() > s.expires) { clientSessions.delete(token); persistClientSessions(); return null; }
  return readCollection('clients').find((c) => c.id === s.clientId) || null;
}
export function clientLogout(token) { clientSessions.delete(token); persistClientSessions(); }
export function publicClient(c) {
  const { salt, passHash, ...rest } = c;
  return rest;
}

// ---------- activity log (persisted + pushed live to the desk) ----------
export async function logActivity(kind, text, meta = {}) {
  const entry = { id: uid('act_'), kind, text, meta, at: new Date().toISOString() };
  await updateCollection('activity', (list) => {
    list.unshift(entry);
    if (list.length > 500) list.length = 500;
  });
  broadcast('admin', 'activity', entry);
}

// ---------- quote engine (internal costs never leave admin routes) ----------
export function computeQuote(pkg, opts = {}) {
  const useAlt = Boolean(opts.altVariant) && pkg.altOption;
  const videos = pkg.videos == null
    ? Math.max(100, Math.min(1000, Number(opts.customVideos) || 100))
    : useAlt ? pkg.altOption.videos : pkg.videos;
  const base = pkg.baseCost ?? Math.round(videos * 210);
  const items = [{ label: `${pkg.name} · ${videos} creator films`, amount: base }];
  if (opts.standardWorkflow && ['glow', 'aurora'].includes(pkg.id)) items.push({ label: 'Atelier Review (casting review + 1 revision round)', amount: 1500 });
  if (opts.adRights) items.push({ label: 'Paid-media / ad authorization (90 days)', amount: Math.round(base * 0.2) });
  if (opts.rush) items.push({ label: 'Priority production window', amount: Math.round(base * 0.15) });
  let total = items.reduce((s, i) => s + i.amount, 0);
  const discount = Math.max(0, Math.min(50, Number(opts.discountPercent) || 0));
  if (discount) {
    const cut = Math.round(total * discount / 100);
    items.push({ label: `Courtesy adjustment (−${discount}%)`, amount: -cut });
    total -= cut;
  }
  return { videos, items, total, currency: 'USD' };
}

export function publicQuote(q) {
  // clients see their own quote amounts (that's the point of a quote) but not internal notes
  const { internalNotes, ...rest } = q;
  return rest;
}

export const QUOTE_STATUSES = ['draft', 'sent', 'accepted', 'declined', 'expired'];
export const PROJECT_STATUSES = ['kickoff', 'casting', 'production', 'review', 'delivered', 'closed'];
export const INVOICE_STATUSES = ['due', 'paid', 'overdue', 'void'];

export function defaultMilestones() {
  return [
    { key: 'brief', label: 'Brief & casting aligned', done: false, at: null },
    { key: 'samples', label: 'Samples shipped to creators', done: false, at: null },
    { key: 'filming', label: 'Filming in progress', done: false, at: null },
    { key: 'review', label: 'Review & revisions', done: false, at: null },
    { key: 'delivery', label: 'Final films delivered', done: false, at: null }
  ];
}

// ---------- insight helpers (deterministic demo metrics) ----------
const PRESET_IDS = ['ugc-selfie', 'cinematic-product', 'haul-unboxing', 'demo-tutorial', 'gift-guide'];
function hashNum(str) {
  let h = 2166136261;
  for (const ch of String(str)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function filmMetrics(job) {
  const seed = hashNum((job.id || '') + (job.brief?.product || ''));
  const qc = job.qc?.overall || 84;
  const views = 8000 + (seed % 92000) + qc * 120;
  const engagement = +(3 + (seed % 90) / 10).toFixed(1);
  const orders = Math.round(views * (engagement / 100) * 0.06);
  return { views, engagement, orders, revenue: orders * (28 + (seed % 90)) };
}
function csv(rows) {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
function monthKey(iso) { return String(iso || '').slice(0, 7); }
function lastMonths(n) {
  const out = [];
  const d = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    out.push(m.toISOString().slice(0, 7));
  }
  return out;
}

// Settle an invoice (demo marker or confirmed Stripe webhook) — shared side effects.
export async function settleInvoice(invoiceId, method = 'demo', req = null) {
  let inv = null;
  await updateCollection('invoices', (list) => {
    const x = list.find((i) => i.id === invoiceId);
    if (x && ['due', 'overdue'].includes(x.status)) {
      x.status = 'paid'; x.paidAt = new Date().toISOString(); x.method = method;
      inv = x;
    }
  });
  if (!inv) return null;
  await logActivity('invoice', `Invoice ${inv.id} paid by ${inv.brand} (${method})`, { id: inv.id });
  await notifyAdmin('invoice', 'Payment received', `${inv.brand} paid ${inv.label} — $${Number(inv.amount).toLocaleString('en-US')}`, { id: inv.id });
  broadcast('admin', 'invoice', inv);
  broadcastClient(inv.clientEmail, 'invoice', inv);
  const settings = getSettings();
  if (settings.emailNotifications && settings.invoiceAutoEmail) {
    const tpl = templates.invoicePaid(inv, req ? portalUrl(req) : '/dashboard');
    await sendEmail({ to: inv.clientEmail, ...tpl, kind: 'invoice_paid', meta: { invoiceId: inv.id } });
  }
  return inv;
}

// ---------- route handler ----------
// ctx: { json, readBody, rateLimitOk, adminSession }
export async function handlePlatform(req, res, url, ctx) {
  const { json, readBody } = ctx;
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method;
  const content = seedAll();
  const bearer = (req.headers.authorization || '').startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;

  // ===== public quote request (from marketing "Get a Quote") =====
  if (method === 'POST' && p === '/api/quote-request') {
    const body = await readBody(req);
    if (clean(body[config.security.honeypotField])) return json(res, 200, { ok: true, id: 'ignored' }), true;
    const email = clean(body.email, 160).toLowerCase();
    const fullName = clean(body.fullName, 120);
    const brand = clean(body.brand, 120);
    const pkg = content.packages.find((x) => x.id === clean(body.packageId, 40));
    const errors = {};
    if (fullName.length < 2) errors.fullName = 'Please enter your full name.';
    if (!EMAIL_RE.test(email)) errors.email = 'Please enter a valid work email.';
    if (!brand) errors.brand = 'Please enter your brand name.';
    if (!pkg) errors.packageId = 'Please choose a collection.';
    if (Object.keys(errors).length) return json(res, 422, { error: 'Validation failed', fields: errors }), true;
    const record = {
      id: uid('qr_'), fullName, email, brand,
      phone: clean(body.phone, 40), website: clean(body.website, 240),
      packageId: pkg.id, altVariant: Boolean(body.altVariant),
      standardWorkflow: Boolean(body.standardWorkflow), adRights: Boolean(body.adRights),
      rush: Boolean(body.rush), marketingAccount: Boolean(body.marketingAccount),
      goals: clean(body.goals, 2000), timeline: clean(body.timeline, 60), budget: clean(body.budget, 60),
      status: 'new', createdAt: new Date().toISOString()
    };
    await updateCollection('quoteRequests', (list) => list.unshift(record));
    await logActivity('quote_request', `Quote requested: ${brand} → ${pkg.name}`, { id: record.id });
    await notifyAdmin('quote_request', 'New quote request', `${brand} requested ${pkg.name}`, { id: record.id, email });
    return json(res, 201, { ok: true, id: record.id, message: 'Quote request received — a personal proposal is on its way within one business day.' }), true;
  }

  // ===== password lifecycle (public) =====
  if (method === 'POST' && p === '/api/client/forgot-password') {
    if (ctx.rateLimitOk && !ctx.rateLimitOk()) return json(res, 429, { error: 'Too many attempts. Please try again shortly.' }), true;
    const body = await readBody(req);
    const email = clean(body.email, 160).toLowerCase();
    // Always answer ok — never reveal whether an account exists.
    if (EMAIL_RE.test(email)) {
      const client = readCollection('clients').find((c) => c.email === email);
      if (client) {
        const token = crypto.randomBytes(24).toString('hex');
        await updateCollection('clients', (list) => {
          const c = list.find((x) => x.id === client.id);
          c.resetToken = token; c.resetExpires = Date.now() + 3600e3;
        });
        const base = portalUrl(req);
        const tpl = templates.passwordReset(`${base}#reset=${token}`);
        if (getSettings().emailNotifications) await sendEmail({ to: email, ...tpl, kind: 'password_reset', meta: { clientId: client.id } });
      }
    }
    return json(res, 200, { ok: true, message: 'If that email has an account, a reset link is on its way (valid one hour).' }), true;
  }
  if (method === 'POST' && p === '/api/client/reset-password') {
    if (ctx.rateLimitOk && !ctx.rateLimitOk()) return json(res, 429, { error: 'Too many attempts. Please try again shortly.' }), true;
    const body = await readBody(req);
    const token = clean(body.token, 80);
    const password = String(body.password ?? '');
    if (password.length < 8) return json(res, 422, { error: 'Password must be at least 8 characters.' }), true;
    let done = false;
    await updateCollection('clients', (list) => {
      const c = list.find((x) => x.resetToken && x.resetToken === token && x.resetExpires > Date.now());
      if (!c) return;
      c.salt = crypto.randomBytes(16).toString('hex');
      c.passHash = hashPassword(password, c.salt);
      delete c.resetToken; delete c.resetExpires;
      done = true;
    });
    if (!done) return json(res, 400, { error: 'Reset link is invalid or has expired. Request a new one.' }), true;
    return json(res, 200, { ok: true, message: 'Password updated — sign in with your new password.' }), true;
  }

  // ===== printable invoice (client or admin bearer via ?token=) =====
  const printMatch = p.match(/^\/api\/invoices\/([\w-]+)\/print$/);
  if (printMatch && method === 'GET') {
    const token = clean(url.searchParams.get('token'), 80) || bearer;
    const client = token ? clientFromToken(token) : null;
    const admin = ctx.adminSession || (token ? ctx.lookupAdmin?.(token) : null);
    const inv = readCollection('invoices').find((x) => x.id === printMatch[1]);
    if (!inv) return json(res, 404, { error: 'Invoice not found' }), true;
    if (!admin && (!client || client.email !== inv.clientEmail)) return json(res, 401, { error: 'Authentication required' }), true;
    const project = readCollection('projects').find((x) => x.id === inv.projectId);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt = (n) => '$' + Number(n || 0).toLocaleString('en-US');
    const date = (iso) => iso ? new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '—';
    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>VELOURA · ${esc(inv.id)}</title>
<style>
  @page { margin: 18mm; }
  body { font-family: Georgia, 'Times New Roman', serif; color: #0e110b; background: #f5f5e7; margin: 0; }
  .sheet { max-width: 720px; margin: 24px auto; background: #fffdf5; border: 1px solid #0e110b22; border-radius: 18px; padding: 40px; }
  .brand { font-family: 'Arial Black', Arial, sans-serif; font-size: 24px; letter-spacing: 3px; text-transform: uppercase; }
  .rule { height: 3px; width: 72px; background: #fc3300; margin: 14px 0 28px; }
  h1 { font-family: 'Arial Black', Arial, sans-serif; text-transform: uppercase; font-size: 30px; margin: 0 0 6px; }
  .meta { display: flex; justify-content: space-between; gap: 24px; flex-wrap: wrap; margin: 24px 0; font-size: 14px; }
  .meta div { line-height: 1.7; }
  .label { font-family: Arial, sans-serif; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: #0e110b88; }
  table { width: 100%; border-collapse: collapse; margin: 18px 0; }
  th { font-family: Arial, sans-serif; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; text-align: left; border-bottom: 2px solid #0e110b; padding: 10px 8px; }
  td { padding: 14px 8px; border-bottom: 1px solid #0e110b22; font-size: 15px; }
  .total { font-family: 'Arial Black', Arial, sans-serif; font-size: 26px; text-align: right; margin-top: 12px; }
  .pill { display: inline-block; font-family: Arial, sans-serif; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; padding: 6px 14px; border-radius: 999px; background: ${inv.status === 'paid' ? '#d8f27a' : '#fc3300'}; color: ${inv.status === 'paid' ? '#0e110b' : '#f5f5e7'}; }
  .foot { margin-top: 34px; font-size: 12px; color: #0e110b99; font-family: Arial, sans-serif; line-height: 1.7; }
  .print-btn { position: fixed; top: 16px; right: 16px; background: #fc3300; color: #f5f5e7; border: 0; font-family: Arial, sans-serif; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; padding: 12px 22px; border-radius: 999px; cursor: pointer; }
  @media print { .print-btn { display: none; } body { background: #fff; } .sheet { border: 0; margin: 0; max-width: none; } }
</style></head><body>
<button class="print-btn" onclick="window.print()">Print / Save PDF</button>
<div class="sheet">
  <div class="brand">✦ VELOURA</div><div class="rule"></div>
  <h1>Invoice</h1>
  <div class="label">${esc(inv.id)} · <span class="pill">${esc(inv.status)}</span></div>
  <div class="meta">
    <div><div class="label">Billed to</div><strong>${esc(inv.brand)}</strong><br/>${esc(inv.clientEmail)}</div>
    <div><div class="label">Issued</div>${date(inv.createdAt)}<br/><div class="label" style="margin-top:8px">Due</div>${date(inv.dueAt)}${inv.paidAt ? `<br/><div class="label" style="margin-top:8px">Paid</div>${date(inv.paidAt)}` : ''}</div>
    <div><div class="label">Project</div>${esc(project ? project.id : inv.projectId || '—')}<br/>${esc(project ? project.packageName : '')}</div>
  </div>
  <table><thead><tr><th>Description</th><th style="text-align:right">Amount</th></tr></thead>
  <tbody><tr><td>${esc(inv.label)}</td><td style="text-align:right">${fmt(inv.amount)}</td></tr></tbody></table>
  <div class="total">Total ${fmt(inv.amount)} <span style="font-size:13px;font-family:Arial,sans-serif">${esc(inv.currency || 'USD')}</span></div>
  <div class="foot">VELOURA Creator Maison · concierge@veloura.maison<br/>${inv.status === 'paid' ? 'Payment recorded' + (inv.method === 'demo' ? ' (demo marker — no gateway charge).' : inv.method === 'stripe' ? ' via Stripe Checkout.' : '.') : 'Payment due by the date above. Pay securely from your client Salon.'}</div>
</div></body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(html), true;
  }

  // ===== client auth =====
  if (method === 'POST' && p === '/api/client/register') {
    const body = await readBody(req);
    const email = clean(body.email, 160).toLowerCase();
    const password = String(body.password ?? '');
    const fullName = clean(body.fullName, 120);
    const brand = clean(body.brand, 120);
    if (!EMAIL_RE.test(email)) return json(res, 422, { error: 'Please enter a valid email.' }), true;
    if (password.length < 8) return json(res, 422, { error: 'Password must be at least 8 characters.' }), true;
    if (fullName.length < 2 || !brand) return json(res, 422, { error: 'Name and brand are required.' }), true;
    let dup = false, client = null;
    await updateCollection('clients', (list) => {
      if (list.some((c) => c.email === email)) { dup = true; return; }
      client = makeClientRecord(email, password, { fullName, brand });
      list.push(client);
    });
    if (dup) return json(res, 409, { error: 'An account with this email already exists — sign in instead.' }), true;
    await logActivity('client', `New client account: ${brand} (${email})`, { id: client.id });
    await notifyAdmin('client', 'New client account', `${brand} (${email}) joined the Salon`, { id: client.id, email });
    const settings = getSettings();
    if (settings.emailNotifications && settings.welcomeAutoEmail) {
      const tpl = templates.welcome(client, portalUrl(req));
      await sendEmail({ to: email, ...tpl, kind: 'welcome', meta: { clientId: client.id } });
    }
    const login = clientLogin(email, password);
    return json(res, 201, { ok: true, token: login.token, client: login.client }), true;
  }
  if (method === 'POST' && p === '/api/client/login') {
    const body = await readBody(req);
    const email = clean(body.email, 160).toLowerCase();
    const out = clientLogin(email, String(body.password ?? ''));
    if (!out) return json(res, 401, { error: 'Invalid email or password.' }), true;
    return json(res, 200, out), true;
  }
  if (method === 'POST' && p === '/api/client/logout') {
    if (bearer) clientLogout(bearer);
    return json(res, 200, { ok: true }), true;
  }

  // ===== client-scoped routes =====
  if (p.startsWith('/api/client/')) {
    const client = bearer ? clientFromToken(bearer) : null;
    if (!client) return json(res, 401, { error: 'Client authentication required' }), true;
    const email = client.email;

    if (method === 'GET' && p === '/api/client/me') {
      return json(res, 200, publicClient(client)), true;
    }
    if (method === 'PATCH' && p === '/api/client/me') {
      const body = await readBody(req);
      await updateCollection('clients', (list) => {
        const c = list.find((x) => x.id === client.id);
        if (body.fullName) c.fullName = clean(body.fullName, 120);
        if (body.brand) c.brand = clean(body.brand, 120);
        if (body.phone) c.phone = clean(body.phone, 40);
        if (body.website) c.website = clean(body.website, 240);
      });
      return json(res, 200, { ok: true }), true;
    }

    // notifications
    if (method === 'GET' && p === '/api/client/notifications') {
      return json(res, 200, { notifications: listNotifications(email), unread: unreadCount(email) }), true;
    }
    if (method === 'POST' && p === '/api/client/notifications/read') {
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? body.ids.slice(0, 200).map((x) => clean(x, 40)) : null;
      const count = await markRead(email, ids);
      return json(res, 200, { ok: true, marked: count, unread: unreadCount(email) }), true;
    }

    // change password (authenticated)
    if (method === 'POST' && p === '/api/client/password') {
      const body = await readBody(req);
      const current = String(body.current ?? '');
      const next = String(body.next ?? '');
      if (!verifyClient(client, current)) return json(res, 401, { error: 'Current password is incorrect.' }), true;
      if (next.length < 8) return json(res, 422, { error: 'New password must be at least 8 characters.' }), true;
      await updateCollection('clients', (list) => {
        const c = list.find((x) => x.id === client.id);
        c.salt = crypto.randomBytes(16).toString('hex');
        c.passHash = hashPassword(next, c.salt);
      });
      await notifyClient(email, 'security', 'Password changed', 'Your Salon password was updated successfully.');
      return json(res, 200, { ok: true, message: 'Password updated.' }), true;
    }

    // client performance insights — modeled metrics over this client's own films
    if (method === 'GET' && p === '/api/client/insights') {
      const jobs = readCollection('aiJobs').filter((j) => j.owner?.type === 'client' && j.owner.email === email);
      const delivered = jobs.filter((j) => j.status === 'delivered');
      const films = delivered.map((j) => {
        const video = j.deliverables?.find((d) => /\.mp4(\?|$)/.test(d.url || ''))?.url || null;
        return {
          id: j.id, product: j.brief?.product, brand: j.brief?.brand, preset: j.brief?.preset,
          aspect: j.brief?.aspect, qc: j.qc?.overall || null, video, createdAt: j.createdAt,
          metrics: filmMetrics(j)
        };
      }).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      const totals = films.reduce((acc, f) => {
        acc.views += f.metrics.views; acc.orders += f.metrics.orders;
        acc.revenue += f.metrics.revenue; acc.engagement += f.metrics.engagement;
        return acc;
      }, { views: 0, orders: 0, revenue: 0, engagement: 0 });
      const invoices = readCollection('invoices').filter((i) => i.clientEmail === email);
      return json(res, 200, {
        films,
        totals: {
          ...totals,
          engagement: films.length ? +(totals.engagement / films.length).toFixed(1) : 0,
          avgQc: films.length ? Math.round(films.reduce((s, f) => s + (f.qc || 0), 0) / films.length) : 0,
          spent: invoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount, 0),
          outstanding: invoices.filter((i) => ['due', 'overdue'].includes(i.status)).reduce((s, i) => s + i.amount, 0)
        },
        pipeline: ['queued', 'running', 'qc_failed', 'delivered'].map((status) => ({
          status, count: jobs.filter((j) => j.status === status).length
        }))
      }), true;
    }

    // client creative briefs → land in the admin Briefs queue
    if (method === 'GET' && p === '/api/client/briefs') {
      const briefs = readCollection('briefs').filter((b) => b.clientEmail === email)
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return json(res, 200, { briefs }), true;
    }
    if (method === 'POST' && p === '/api/client/briefs') {
      const body = await readBody(req);
      const product = clean(body.product, 160);
      const preset = clean(body.preset, 40);
      const errors = {};
      if (product.length < 2) errors.product = 'Tell us what you want to film.';
      if (!PRESET_IDS.includes(preset)) errors.preset = 'Choose a valid directing style.';
      if (Object.keys(errors).length) return json(res, 400, { errors }), true;
      const brief = {
        id: uid('br_'), clientEmail: email, clientName: client.fullName || client.brand || email,
        brand: clean(body.brand, 120) || client.brand || '', product,
        preset, aspect: clean(body.aspect, 20) || 'tiktok',
        goals: clean(body.goals, 1200), priority: ['standard', 'rush'].includes(body.priority) ? body.priority : 'standard',
        status: 'new', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      };
      await updateCollection('briefs', (list) => { list.unshift(brief); });
      await logActivity('brief', `Brief submitted: ${product} — ${email}`, { id: brief.id });
      return json(res, 201, { brief }), true;
    }
    const briefCancel = p.match(/^\/api\/client\/briefs\/([\w-]+)\/cancel$/);
    if (method === 'POST' && briefCancel) {
      const out = await updateCollection('briefs', (list) => {
        const b = list.find((x) => x.id === briefCancel[1] && x.clientEmail === email);
        if (!b || b.status !== 'new') return null;
        b.status = 'cancelled'; b.updatedAt = new Date().toISOString();
        return b;
      });
      if (out) return json(res, 200, { brief: out }), true;
      return json(res, 404, { error: 'Brief not found or already in progress' }), true;
    }
    if (method === 'GET' && p === '/api/client/overview') {
      const quotes = readCollection('quotes').filter((q) => q.clientEmail === email).map(publicQuote);
      const projects = readCollection('projects').filter((x) => x.clientEmail === email);
      const invoices = readCollection('invoices').filter((x) => x.clientEmail === email);
      const bookings = readCollection('bookings').filter((x) => x.email === email && x.status !== 'cancelled');
      const messages = readCollection('messages').filter((m) => m.clientEmail === email);
      const unread = messages.filter((m) => m.from === 'team' && !m.readByClient).length;
      return json(res, 200, {
        client: publicClient(client),
        counts: {
          quotes: quotes.length,
          quotesAwaiting: quotes.filter((q) => q.status === 'sent').length,
          projects: projects.length,
          projectsActive: projects.filter((x) => !['delivered', 'closed'].includes(x.status)).length,
          invoicesDue: invoices.filter((x) => x.status === 'due' || x.status === 'overdue').length,
          bookings: bookings.length, unreadMessages: unread
        },
        latestQuote: quotes.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] || null,
        activeProject: projects.find((x) => !['delivered', 'closed'].includes(x.status)) || null,
        nextBooking: bookings.sort((a, b) => a.slot.localeCompare(b.slot))[0] || null
      }), true;
    }
    if (method === 'GET' && p === '/api/client/quotes') {
      const quotes = readCollection('quotes').filter((q) => q.clientEmail === email && q.status !== 'draft')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(publicQuote);
      return json(res, 200, { quotes }), true;
    }
    const cq = p.match(/^\/api\/client\/quotes\/([\w-]+)(?:\/(accept|decline))?$/);
    if (cq) {
      const quotes = readCollection('quotes');
      const q = quotes.find((x) => x.id === cq[1] && x.clientEmail === email);
      if (!q) return json(res, 404, { error: 'Quote not found' }), true;
      if (method === 'GET') return json(res, 200, publicQuote(q)), true;
      if (method === 'POST' && cq[2]) {
        if (q.status !== 'sent') return json(res, 409, { error: `Quote is ${q.status}, not awaiting response.` }), true;
        const body = await readBody(req);
        const action = cq[2];
        const signature = clean(body.signature, 120);
        await updateCollection('quotes', (list) => {
          const x = list.find((y) => y.id === q.id);
          x.status = action === 'accept' ? 'accepted' : 'declined';
          x.respondedAt = new Date().toISOString();
          if (action === 'accept') { x.acceptedBy = signature || client.fullName || client.email; x.acceptedSignature = signature || null; }
        });
        await logActivity('quote', `Quote ${q.id} ${action === 'accept' ? 'ACCEPTED' : 'declined'} by ${client.brand}`, { id: q.id });
        if (action === 'accept') {
          // auto-create project + deposit invoice
          const pkg = content.packages.find((x) => x.id === q.packageId);
          let project = null, invoice = null;
          await updateCollection('projects', (list) => {
            project = {
              id: uid('pr_'), quoteId: q.id, clientEmail: email, brand: client.brand,
              packageName: pkg ? pkg.name : q.packageId, videos: q.videos,
              status: 'kickoff', milestones: defaultMilestones(),
              deliverables: [], notes: [],
              createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
            };
            list.unshift(project);
          });
          await updateCollection('invoices', (list) => {
            invoice = {
              id: uid('inv_'), projectId: project.id, quoteId: q.id, clientEmail: email, brand: client.brand,
              label: 'Production deposit (50%)', amount: Math.round(q.total * 0.5), currency: 'USD',
              status: 'due', dueAt: new Date(Date.now() + 7 * 864e5).toISOString(),
              createdAt: new Date().toISOString()
            };
            list.unshift(invoice);
          });
          await logActivity('project', `Project kicked off for ${client.brand} (${project.id})`, { id: project.id });
          await notifyAdmin('quote', 'Quote accepted', `${client.brand} accepted ${q.packageName} — project ${project.id} opened`, { id: q.id, projectId: project.id });
          await notifyClient(email, 'project', 'Production confirmed', `Your ${q.packageName} project is open. A 50% deposit invoice is due.`, { projectId: project.id, invoiceId: invoice.id });
          broadcastClient(email, 'project', project);
          const settings = getSettings();
          if (settings.emailNotifications && settings.quoteAutoEmail) {
            const tpl = templates.quoteAccepted(q, project, portalUrl(req));
            await sendEmail({ to: email, ...tpl, kind: 'quote_accepted', meta: { quoteId: q.id, projectId: project.id } });
          }
          if (settings.emailNotifications && settings.invoiceAutoEmail) {
            const tpl = templates.invoiceIssued(invoice, portalUrl(req));
            await sendEmail({ to: email, ...tpl, kind: 'invoice_issued', meta: { invoiceId: invoice.id } });
          }
          return json(res, 200, { ok: true, status: 'accepted', projectId: project.id, invoiceId: invoice.id }), true;
        }
        await notifyAdmin('quote', 'Quote declined', `${client.brand} declined ${q.packageName}`, { id: q.id });
        return json(res, 200, { ok: true, status: 'declined' }), true;
      }
    }
    if (method === 'GET' && p === '/api/client/projects') {
      const projects = readCollection('projects').filter((x) => x.clientEmail === email)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return json(res, 200, { projects }), true;
    }
    const cp = p.match(/^\/api\/client\/projects\/([\w-]+)$/);
    if (cp && method === 'GET') {
      const project = readCollection('projects').find((x) => x.id === cp[1] && x.clientEmail === email);
      if (!project) return json(res, 404, { error: 'Project not found' }), true;
      const invoices = readCollection('invoices').filter((x) => x.projectId === project.id);
      return json(res, 200, { ...project, invoices }), true;
    }
    if (method === 'GET' && p === '/api/client/invoices') {
      const invoices = readCollection('invoices').filter((x) => x.clientEmail === email)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return json(res, 200, { invoices }), true;
    }
    const ci = p.match(/^\/api\/client\/invoices\/([\w-]+)\/pay$/);
    if (ci && method === 'POST') {
      const inv = readCollection('invoices').find((x) => x.id === ci[1] && x.clientEmail === email);
      if (!inv || !['due', 'overdue'].includes(inv.status)) return json(res, 409, { error: 'Invoice not payable.' }), true;
      // Live Stripe: hand the client a hosted Checkout URL; the webhook settles it.
      if (paymentsStatus().live) {
        try {
          const base = portalUrl(req);
          const session = await createCheckoutSession(inv, {
            successUrl: `${base}#paid=${inv.id}`,
            cancelUrl: `${base}#invoices`
          });
          await updateCollection('invoices', (list) => {
            const x = list.find((i) => i.id === inv.id);
            x.stripeSessionId = session.id;
          });
          await logActivity('invoice', `Stripe Checkout opened for ${inv.id} by ${client.brand}`, { id: inv.id });
          return json(res, 200, { ok: true, status: 'checkout', checkoutUrl: session.url }), true;
        } catch (e) {
          return json(res, 502, { error: `Payment provider error: ${e.message}` }), true;
        }
      }
      // Demo mode: clearly-labelled marker, no gateway charge.
      const settled = await settleInvoice(inv.id, 'demo', req);
      if (!settled) return json(res, 409, { error: 'Invoice not payable.' }), true;
      return json(res, 200, { ok: true, status: 'paid', demo: true }), true;
    }
    if (p === '/api/client/messages') {
      if (method === 'GET') {
        const msgs = readCollection('messages').filter((m) => m.clientEmail === email)
          .sort((a, b) => a.at.localeCompare(b.at));
        await updateCollection('messages', (list) => {
          for (const m of list) if (m.clientEmail === email && m.from === 'team') m.readByClient = true;
        });
        return json(res, 200, { messages: msgs }), true;
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const text = clean(body.text, 2000);
        if (!text) return json(res, 422, { error: 'Message cannot be empty.' }), true;
        let msg = null;
        await updateCollection('messages', (list) => {
          msg = { id: uid('msg_'), clientEmail: email, brand: client.brand, from: 'client', text, at: new Date().toISOString(), readByTeam: false, readByClient: true };
          list.push(msg);
        });
        await notifyAdmin('message', 'New client message', `${client.brand}: ${text.slice(0, 90)}`, { clientEmail: email });
        broadcast('admin', 'message', msg);
        return json(res, 201, msg), true;
      }
    }
    if (method === 'GET' && p === '/api/client/bookings') {
      const bookings = readCollection('bookings').filter((b) => b.email === email).sort((a, b) => a.slot.localeCompare(b.slot));
      return json(res, 200, { bookings }), true;
    }
    return json(res, 404, { error: 'Not found' }), true;
  }

  // ===== admin platform routes (ctx.adminSession verified by caller) =====
  if (p.startsWith('/api/admin/')) {
    const session = ctx.adminSession;
    // auth + legacy lead/stats/export routes live in index.js — fall through for those
    const LEGACY = /^\/api\/admin\/(login|logout|leads|stats|export|bookings|newsletter)(\/|$)/;
    if (LEGACY.test(p)) return false;
    if (!session) return json(res, 401, { error: 'Authentication required' }), true;

    // quote requests inbox
    if (method === 'GET' && p === '/api/admin/quote-requests') {
      const list = readCollection('quoteRequests');
      return json(res, 200, { total: list.length, requests: list }), true;
    }
    const qrConvert = p.match(/^\/api\/admin\/quote-requests\/([\w-]+)\/convert$/);
    if (qrConvert && method === 'POST') {
      const reqs = readCollection('quoteRequests');
      const r = reqs.find((x) => x.id === qrConvert[1]);
      if (!r) return json(res, 404, { error: 'Request not found' }), true;
      const pkg = content.packages.find((x) => x.id === r.packageId);
      const calc = computeQuote(pkg, r);
      let quote = null;
      await updateCollection('quotes', (list) => {
        quote = {
          id: uid('q_'), requestId: r.id, clientEmail: r.email, brand: r.brand, contactName: r.fullName,
          packageId: pkg.id, packageName: pkg.name, videos: calc.videos,
          items: calc.items, total: calc.total, currency: 'USD',
          validDays: 14, status: 'draft', internalNotes: [],
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        };
        list.unshift(quote);
      });
      await updateCollection('quoteRequests', (list) => {
        const x = list.find((y) => y.id === r.id);
        x.status = 'converted'; x.quoteId = quote.id;
      });
      await logActivity('quote', `Draft quote ${quote.id} created for ${r.brand}`, { id: quote.id });
      return json(res, 201, quote), true;
    }

    // quotes CRUD
    if (p === '/api/admin/quotes') {
      if (method === 'GET') {
        const status = url.searchParams.get('status');
        let list = readCollection('quotes').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (status && QUOTE_STATUSES.includes(status)) list = list.filter((q) => q.status === status);
        return json(res, 200, { total: list.length, quotes: list }), true;
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const pkg = content.packages.find((x) => x.id === clean(body.packageId, 40));
        const email = clean(body.clientEmail, 160).toLowerCase();
        if (!pkg) return json(res, 422, { error: 'Unknown packageId' }), true;
        if (!EMAIL_RE.test(email)) return json(res, 422, { error: 'Valid clientEmail required' }), true;
        const calc = computeQuote(pkg, body);
        let quote = null;
        await updateCollection('quotes', (list) => {
          quote = {
            id: uid('q_'), clientEmail: email, brand: clean(body.brand, 120) || email,
            contactName: clean(body.contactName, 120),
            packageId: pkg.id, packageName: pkg.name, videos: calc.videos,
            items: calc.items, total: calc.total, currency: 'USD',
            validDays: Math.max(1, Math.min(90, Number(body.validDays) || 14)),
            status: 'draft', internalNotes: [],
            createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
          };
          list.unshift(quote);
        });
        await logActivity('quote', `Quote ${quote.id} drafted for ${quote.brand}`, { id: quote.id });
        return json(res, 201, quote), true;
      }
    }
    const aq = p.match(/^\/api\/admin\/quotes\/([\w-]+)(?:\/(send|note))?$/);
    if (aq) {
      const quotes = readCollection('quotes');
      const q = quotes.find((x) => x.id === aq[1]);
      if (!q) return json(res, 404, { error: 'Quote not found' }), true;
      if (method === 'GET') return json(res, 200, q), true;
      if (method === 'PATCH') {
        const body = await readBody(req);
        const pkg = content.packages.find((x) => x.id === q.packageId);
        await updateCollection('quotes', (list) => {
          const x = list.find((y) => y.id === q.id);
          if (x.status !== 'draft') return;
          const calc = computeQuote(pkg, { ...body, altVariant: body.altVariant ?? false });
          if (body.reprice) { x.items = calc.items; x.total = calc.total; x.videos = calc.videos; }
          if (body.validDays) x.validDays = Math.max(1, Math.min(90, Number(body.validDays)));
          x.updatedAt = new Date().toISOString();
        });
        const updated = readCollection('quotes').find((x) => x.id === q.id);
        if (q.status !== 'draft') return json(res, 409, { error: 'Only draft quotes can be edited.' }), true;
        return json(res, 200, updated), true;
      }
      if (method === 'POST' && aq[2] === 'send') {
        if (q.status !== 'draft') return json(res, 409, { error: `Quote already ${q.status}.` }), true;
        // ensure client account exists (auto-provision with temp password shown once to admin)
        let tempPassword = null;
        await updateCollection('clients', (list) => {
          if (!list.some((c) => c.email === q.clientEmail)) {
            tempPassword = crypto.randomBytes(6).toString('base64url');
            list.push(makeClientRecord(q.clientEmail, tempPassword, { fullName: q.contactName || q.brand, brand: q.brand, provisioned: true }));
          }
        });
        await updateCollection('quotes', (list) => {
          const x = list.find((y) => y.id === q.id);
          x.status = 'sent'; x.sentAt = new Date().toISOString(); x.updatedAt = x.sentAt;
        });
        await logActivity('quote', `Quote ${q.id} sent to ${q.clientEmail}`, { id: q.id });
        await notifyClient(q.clientEmail, 'quote', 'Proposal ready', `Your ${q.packageName} proposal (${q.videos} films) awaits your review.`, { quoteId: q.id });
        broadcastClient(q.clientEmail, 'quote', { id: q.id, status: 'sent' });
        const settings = getSettings();
        let emailResult = null;
        if (settings.emailNotifications && settings.quoteAutoEmail) {
          const tpl = templates.quoteSent(q, portalUrl(req), tempPassword);
          emailResult = await sendEmail({ to: q.clientEmail, ...tpl, kind: 'quote_sent', meta: { quoteId: q.id } });
        }
        return json(res, 200, { ok: true, status: 'sent', tempPassword, email: emailResult }), true;
      }
      if (method === 'POST' && aq[2] === 'note') {
        const body = await readBody(req);
        const text = clean(body.text, 1000);
        if (!text) return json(res, 422, { error: 'Note text required' }), true;
        await updateCollection('quotes', (list) => {
          const x = list.find((y) => y.id === q.id);
          x.internalNotes.push({ at: new Date().toISOString(), by: session.user, text });
        });
        return json(res, 200, { ok: true }), true;
      }
      if (method === 'DELETE') {
        if (q.status !== 'draft') return json(res, 409, { error: 'Only drafts can be deleted.' }), true;
        await updateCollection('quotes', (list) => {
          const i = list.findIndex((y) => y.id === q.id);
          list.splice(i, 1);
        });
        return json(res, 200, { ok: true }), true;
      }
    }

    // projects
    if (method === 'GET' && p === '/api/admin/projects') {
      const list = readCollection('projects').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return json(res, 200, { total: list.length, projects: list }), true;
    }
    const ap = p.match(/^\/api\/admin\/projects\/([\w-]+)(?:\/(milestone|deliverable|note))?$/);
    if (ap) {
      const projects = readCollection('projects');
      const proj = projects.find((x) => x.id === ap[1]);
      if (!proj) return json(res, 404, { error: 'Project not found' }), true;
      if (method === 'GET') {
        const invoices = readCollection('invoices').filter((x) => x.projectId === proj.id);
        return json(res, 200, { ...proj, invoices }), true;
      }
      if (method === 'PATCH' && !ap[2]) {
        const body = await readBody(req);
        if (body.status && !PROJECT_STATUSES.includes(body.status)) return json(res, 422, { error: 'Invalid status' }), true;
        await updateCollection('projects', (list) => {
          const x = list.find((y) => y.id === proj.id);
          if (body.status) x.status = body.status;
          x.updatedAt = new Date().toISOString();
        });
        if (body.status) await logActivity('project', `Project ${proj.id} → ${body.status}`, { id: proj.id });
        return json(res, 200, { ok: true }), true;
      }
      if (method === 'POST' && ap[2] === 'milestone') {
        const body = await readBody(req);
        const key = clean(body.key, 40);
        let ok = false;
        await updateCollection('projects', (list) => {
          const x = list.find((y) => y.id === proj.id);
          const m = x.milestones.find((mm) => mm.key === key);
          if (m) { m.done = Boolean(body.done); m.at = m.done ? new Date().toISOString() : null; ok = true; }
          // auto-advance status from milestones
          const done = x.milestones.filter((mm) => mm.done).length;
          x.status = done >= 5 ? 'delivered' : done >= 4 ? 'review' : done >= 3 ? 'production' : done >= 1 ? 'casting' : 'kickoff';
          x.updatedAt = new Date().toISOString();
        });
        if (!ok) return json(res, 422, { error: 'Unknown milestone key' }), true;
        await logActivity('project', `Milestone "${key}" ${body.done ? 'completed' : 'reopened'} on ${proj.id}`, { id: proj.id });
        if (body.done) {
          await notifyClient(proj.clientEmail, 'project', 'Milestone completed', `"${key}" is done on ${proj.packageName || proj.id}.`, { projectId: proj.id });
        }
        const updatedProj = readCollection('projects').find((x) => x.id === proj.id);
        broadcastClient(proj.clientEmail, 'project', updatedProj);
        return json(res, 200, { ok: true }), true;
      }
      if (method === 'POST' && ap[2] === 'deliverable') {
        const body = await readBody(req);
        const label = clean(body.label, 200);
        const link = clean(body.link, 400);
        if (!label) return json(res, 422, { error: 'Deliverable label required' }), true;
        await updateCollection('projects', (list) => {
          const x = list.find((y) => y.id === proj.id);
          x.deliverables.push({ id: uid('dl_'), label, link, at: new Date().toISOString() });
          x.updatedAt = new Date().toISOString();
        });
        await logActivity('project', `Deliverable added to ${proj.id}: ${label}`, { id: proj.id });
        await notifyClient(proj.clientEmail, 'project', 'New deliverable', label, { projectId: proj.id });
        broadcastClient(proj.clientEmail, 'deliverable', { projectId: proj.id, label, link });
        return json(res, 201, { ok: true }), true;
      }
      if (method === 'POST' && ap[2] === 'note') {
        const body = await readBody(req);
        const text = clean(body.text, 1000);
        if (!text) return json(res, 422, { error: 'Note text required' }), true;
        await updateCollection('projects', (list) => {
          const x = list.find((y) => y.id === proj.id);
          x.notes.push({ at: new Date().toISOString(), by: session.user, text });
        });
        return json(res, 200, { ok: true }), true;
      }
    }

    // invoices (admin)
    if (p === '/api/admin/invoices') {
      if (method === 'GET') {
        const list = readCollection('invoices').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return json(res, 200, { total: list.length, invoices: list }), true;
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const proj = readCollection('projects').find((x) => x.id === clean(body.projectId, 60));
        if (!proj) return json(res, 422, { error: 'Valid projectId required' }), true;
        const amount = Math.round(Number(body.amount));
        if (!(amount > 0)) return json(res, 422, { error: 'Positive amount required' }), true;
        let inv = null;
        await updateCollection('invoices', (list) => {
          inv = {
            id: uid('inv_'), projectId: proj.id, quoteId: proj.quoteId, clientEmail: proj.clientEmail, brand: proj.brand,
            label: clean(body.label, 200) || 'Invoice', amount, currency: 'USD',
            status: 'due', dueAt: clean(body.dueAt, 40) || new Date(Date.now() + 7 * 864e5).toISOString(),
            createdAt: new Date().toISOString()
          };
          list.unshift(inv);
        });
        await logActivity('invoice', `Invoice ${inv.id} issued to ${proj.brand}`, { id: inv.id });
        await notifyClient(inv.clientEmail, 'invoice', 'New invoice', `${inv.label} — $${Number(inv.amount).toLocaleString('en-US')} due ${new Date(inv.dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.`, { invoiceId: inv.id });
        broadcastClient(inv.clientEmail, 'invoice', inv);
        const settings = getSettings();
        if (settings.emailNotifications && settings.invoiceAutoEmail) {
          const tpl = templates.invoiceIssued(inv, portalUrl(req));
          await sendEmail({ to: inv.clientEmail, ...tpl, kind: 'invoice_issued', meta: { invoiceId: inv.id } });
        }
        return json(res, 201, inv), true;
      }
    }
    const ai = p.match(/^\/api\/admin\/invoices\/([\w-]+)$/);
    if (ai && method === 'PATCH') {
      const body = await readBody(req);
      if (body.status && !INVOICE_STATUSES.includes(body.status)) return json(res, 422, { error: 'Invalid status' }), true;
      if (body.status === 'paid') {
        const settled = await settleInvoice(ai[1], 'admin', req);
        return settled ? json(res, 200, { ok: true, invoice: settled }) : json(res, 409, { error: 'Invoice not payable or not found' }), true;
      }
      let found = false, updated = null;
      await updateCollection('invoices', (list) => {
        const inv = list.find((x) => x.id === ai[1]);
        if (!inv) return;
        if (body.status) inv.status = body.status;
        if (inv.status !== 'paid') {
          if (body.label) inv.label = clean(body.label, 200);
          if (body.amount != null) { const a = Math.round(Number(body.amount)); if (a > 0) inv.amount = a; }
          if (body.dueAt && !Number.isNaN(new Date(body.dueAt).getTime())) inv.dueAt = new Date(body.dueAt).toISOString();
        }
        inv.updatedAt = new Date().toISOString();
        found = true; updated = inv;
      });
      if (found) await logActivity('invoice', `Invoice ${ai[1]} updated`, { id: ai[1] });
      return found ? json(res, 200, { ok: true, invoice: updated }) : json(res, 404, { error: 'Invoice not found' }), true;
    }

    // client dossier + profile editing
    const ac = p.match(/^\/api\/admin\/clients\/([\w@.%-]+)$/);
    if (ac) {
      const email = decodeURIComponent(ac[1]).toLowerCase();
      const client = readCollection('clients').find((c) => c.email === email);
      if (!client) return json(res, 404, { error: 'Client not found' }), true;
      if (method === 'GET') {
        const quotes = readCollection('quotes').filter((q) => q.clientEmail === email);
        const projects = readCollection('projects').filter((x) => x.clientEmail === email);
        const invoices = readCollection('invoices').filter((x) => x.clientEmail === email);
        const films = readCollection('aiJobs').filter((j) => j.owner?.email === email);
        const messages = readCollection('messages').filter((m) => m.clientEmail === email);
        return json(res, 200, {
          client: publicClient(client), quotes, projects, invoices, films,
          spend: invoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount, 0),
          unread: messages.filter((m) => m.from === 'client' && !m.readByTeam).length
        }), true;
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        await updateCollection('clients', (list) => {
          const c = list.find((x) => x.id === client.id);
          if (body.fullName) c.fullName = clean(body.fullName, 120);
          if (body.brand) c.brand = clean(body.brand, 120);
          if (body.phone != null) c.phone = clean(body.phone, 40);
          if (body.website != null) c.website = clean(body.website, 240);
        });
        await logActivity('client', `Client profile updated: ${email}`, { id: client.id });
        const fresh = readCollection('clients').find((c) => c.id === client.id);
        return json(res, 200, { ok: true, client: publicClient(fresh) }), true;
      }
    }

    // clients (admin)
    if (method === 'GET' && p === '/api/admin/clients') {
      const list = readCollection('clients').map(publicClient);
      const quotes = readCollection('quotes');
      const projects = readCollection('projects');
      const enriched = list.map((c) => ({
        ...c,
        quotes: quotes.filter((q) => q.clientEmail === c.email).length,
        projects: projects.filter((x) => x.clientEmail === c.email).length
      }));
      return json(res, 200, { total: enriched.length, clients: enriched }), true;
    }

    // messages (admin inbox)
    if (p === '/api/admin/messages') {
      if (method === 'GET') {
        const msgs = readCollection('messages').sort((a, b) => b.at.localeCompare(a.at));
        const threads = {};
        for (const m of msgs) {
          threads[m.clientEmail] = threads[m.clientEmail] || { clientEmail: m.clientEmail, brand: m.brand, last: m.at, unread: 0, count: 0 };
          threads[m.clientEmail].count++;
          if (m.from === 'client' && !m.readByTeam) threads[m.clientEmail].unread++;
        }
        return json(res, 200, { threads: Object.values(threads).sort((a, b) => b.last.localeCompare(a.last)), messages: msgs }), true;
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const email = clean(body.clientEmail, 160).toLowerCase();
        const text = clean(body.text, 2000);
        if (!EMAIL_RE.test(email) || !text) return json(res, 422, { error: 'clientEmail and text required' }), true;
        const client = readCollection('clients').find((c) => c.email === email);
        let msg = null;
        await updateCollection('messages', (list) => {
          msg = { id: uid('msg_'), clientEmail: email, brand: client ? client.brand : email, from: 'team', by: session.user, text, at: new Date().toISOString(), readByTeam: true, readByClient: false };
          list.push(msg);
        });
        await notifyClient(email, 'message', 'The Maison replied', text.slice(0, 120), { clientEmail: email });
        broadcastClient(email, 'message', msg);
        const settings = getSettings();
        if (settings.emailNotifications && settings.messageAutoEmail) {
          const tpl = templates.messageReply(client ? client.brand : email, portalUrl(req));
          await sendEmail({ to: email, ...tpl, kind: 'message_reply', meta: { clientEmail: email } });
        }
        return json(res, 201, msg), true;
      }
    }
    const amThread = p.match(/^\/api\/admin\/messages\/([\w@.%-]+)$/);
    if (amThread && method === 'GET') {
      const email = decodeURIComponent(amThread[1]).toLowerCase();
      const msgs = readCollection('messages').filter((m) => m.clientEmail === email).sort((a, b) => a.at.localeCompare(b.at));
      await updateCollection('messages', (list) => {
        for (const m of list) if (m.clientEmail === email && m.from === 'client') m.readByTeam = true;
      });
      return json(res, 200, { messages: msgs }), true;
    }

    // activity feed
    if (method === 'GET' && p === '/api/admin/activity') {
      const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 50));
      return json(res, 200, { activity: readCollection('activity').slice(0, limit) }), true;
    }

    // platform stats (extends existing /api/admin/stats via separate endpoint)
    if (method === 'GET' && p === '/api/admin/platform-stats') {
      const quotes = readCollection('quotes');
      const projects = readCollection('projects');
      const invoices = readCollection('invoices');
      const revenue = invoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount, 0);
      const pipeline = quotes.filter((q) => q.status === 'sent').reduce((s, q) => s + q.total, 0);
      return json(res, 200, {
        quotes: { total: quotes.length, draft: quotes.filter((q) => q.status === 'draft').length, sent: quotes.filter((q) => q.status === 'sent').length, accepted: quotes.filter((q) => q.status === 'accepted').length },
        projects: { total: projects.length, active: projects.filter((x) => !['delivered', 'closed'].includes(x.status)).length },
        invoices: { due: invoices.filter((i) => ['due', 'overdue'].includes(i.status)).length, paidCount: invoices.filter((i) => i.status === 'paid').length },
        revenuePaid: revenue, pipelineValue: pipeline,
        quoteRequests: readCollection('quoteRequests').filter((r) => r.status === 'new').length,
        clients: readCollection('clients').length,
        unreadMessages: readCollection('messages').filter((m) => m.from === 'client' && !m.readByTeam).length
      }), true;
    }

    // executive intelligence — funnel, revenue trend, win rates, top clients
    if (method === 'GET' && p === '/api/admin/insights') {
      const quotes = readCollection('quotes');
      const projects = readCollection('projects');
      const invoices = readCollection('invoices');
      const leads = readCollection('leads');
      const requests = readCollection('quoteRequests');
      const jobs = readCollection('aiJobs');
      const clients = readCollection('clients');
      const months = lastMonths(6);
      const trend = months.map((m) => ({
        month: m,
        revenue: invoices.filter((i) => i.status === 'paid' && monthKey(i.paidAt) === m).reduce((s, i) => s + i.amount, 0),
        invoiced: invoices.filter((i) => monthKey(i.createdAt) === m).reduce((s, i) => s + i.amount, 0)
      }));
      const responded = quotes.filter((q) => q.sentAt && q.respondedAt);
      const cycleDays = responded.length
        ? Math.round(responded.reduce((s, q) => s + (new Date(q.respondedAt) - new Date(q.sentAt)) / 864e5, 0) / responded.length * 10) / 10
        : 0;
      const spendByClient = clients.map((c) => ({
        email: c.email, brand: c.brand || c.fullName || c.email,
        spend: invoices.filter((i) => i.clientEmail === c.email && i.status === 'paid').reduce((s, i) => s + i.amount, 0),
        projects: projects.filter((x) => x.clientEmail === c.email).length,
        films: jobs.filter((j) => j.owner?.type === 'client' && j.owner.email === c.email).length
      })).sort((a, b) => b.spend - a.spend);
      const deliveredFilms = jobs.filter((j) => j.status === 'delivered');
      const byPreset = {};
      for (const j of deliveredFilms) { const k = j.brief?.preset || 'other'; byPreset[k] = (byPreset[k] || 0) + 1; }
      const paid = invoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount, 0);
      const due = invoices.filter((i) => ['due', 'overdue'].includes(i.status)).reduce((s, i) => s + i.amount, 0);
      return json(res, 200, {
        funnel: [
          { label: 'Quote requests', value: requests.length },
          { label: 'Draft quotes', value: quotes.filter((q) => q.status === 'draft').length },
          { label: 'Quotes sent', value: quotes.filter((q) => ['sent', 'accepted', 'declined'].includes(q.status)).length },
          { label: 'Quotes accepted', value: quotes.filter((q) => ['accepted'].includes(q.status)).length },
          { label: 'Projects opened', value: projects.length },
          { label: 'Films delivered', value: deliveredFilms.length }
        ],
        rates: {
          winRate: quotes.filter((q) => ['sent', 'accepted', 'declined'].includes(q.status)).length
            ? Math.round(quotes.filter((q) => q.status === 'accepted').length / quotes.filter((q) => ['sent', 'accepted', 'declined'].includes(q.status)).length * 100) : 0,
          requestToQuote: requests.length ? Math.round(quotes.length / requests.length * 100) : 0,
          cycleDays,
          collectionRate: paid + due ? Math.round(paid / (paid + due) * 100) : 0
        },
        finance: { paid, due, trend },
        leadsByStatus: leads.reduce((acc, l) => { acc[l.status || 'new'] = (acc[l.status || 'new'] || 0) + 1; return acc; }, {}),
        topClients: spendByClient.slice(0, 6),
        films: { delivered: deliveredFilms.length, avgQc: deliveredFilms.length ? Math.round(deliveredFilms.reduce((s, j) => s + (j.qc?.overall || 0), 0) / deliveredFilms.length) : 0, byPreset },
        briefs: readCollection('briefs').filter((b) => b.status === 'new').length
      }), true;
    }

    // client brief queue
    if (method === 'GET' && p === '/api/admin/briefs') {
      return json(res, 200, { briefs: readCollection('briefs').sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')) }), true;
    }
    const briefStatus = p.match(/^\/api\/admin\/briefs\/([\w-]+)\/status$/);
    if (method === 'POST' && briefStatus) {
      const body = await readBody(req);
      const status = ['reviewing', 'scheduled', 'declined', 'new'].includes(body.status) ? body.status : null;
      if (!status) return json(res, 400, { error: 'Unknown status' }), true;
      const out = await updateCollection('briefs', (list) => {
        const b = list.find((x) => x.id === briefStatus[1]);
        if (!b) return null;
        b.status = status; b.updatedAt = new Date().toISOString();
        if (clean(body.note, 500)) b.note = clean(body.note, 500);
        return b;
      });
      if (out) await logActivity('brief', `Brief ${out.product} → ${status}`, { id: out.id });
      if (out) {
        await notifyClient(out.clientEmail, 'brief', `Brief ${status}`, `"${out.product}" is now ${status}.`, { briefId: out.id });
        broadcastClient(out.clientEmail, 'brief', out);
      }
      if (out) return json(res, 200, { brief: out }), true;
      return json(res, 404, { error: 'Brief not found' }), true;
    }

    // CSV reports
    if (method === 'GET' && p === '/api/admin/reports') {
      const kind = clean(url.searchParams.get('kind'), 20);
      const report = {
        leads: () => [['Name', 'Email', 'Brand', 'Package', 'Status', 'Score', 'Created'], ...readCollection('leads').map((l) => [l.fullName, l.email, l.brand, l.packageId, l.status, l.score, l.createdAt])],
        quotes: () => [['ID', 'Client', 'Brand', 'Status', 'Films', 'Total', 'Created'], ...readCollection('quotes').map((q) => [q.id, q.clientEmail, q.brand, q.status, q.videos, q.total, q.createdAt])],
        invoices: () => [['ID', 'Client', 'Label', 'Amount', 'Status', 'Due', 'Paid'], ...readCollection('invoices').map((i) => [i.id, i.clientEmail, i.label, i.amount, i.status, i.dueAt, i.paidAt])],
        clients: () => [['ID', 'Email', 'Name', 'Brand', 'Created'], ...readCollection('clients').map((c) => [c.id, c.email, c.fullName, c.brand, c.createdAt])],
        films: () => [['ID', 'Product', 'Brand', 'Preset', 'Status', 'QC', 'Created'], ...readCollection('aiJobs').map((j) => [j.id, j.brief?.product, j.brief?.brand, j.brief?.preset, j.status, j.qc?.overall, j.createdAt])],
        briefs: () => [['ID', 'Client', 'Product', 'Preset', 'Priority', 'Status', 'Created'], ...readCollection('briefs').map((b) => [b.id, b.clientEmail, b.product, b.preset, b.priority, b.status, b.createdAt])]
      }[kind];
      if (!report) return json(res, 400, { error: 'Unknown report' }), true;
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="veloura-${kind}.csv"`,
        'Cache-Control': 'no-store'
      });
      return res.end(csv(report())), true;
    }

    // ===== v6: desk notifications, integrations, outbox, settings =====
    if (method === 'GET' && p === '/api/admin/notifications') {
      return json(res, 200, { notifications: listNotifications('admin'), unread: unreadCount('admin') }), true;
    }
    if (method === 'POST' && p === '/api/admin/notifications/read') {
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? body.ids.slice(0, 200).map((x) => clean(x, 40)) : null;
      const count = await markRead('admin', ids);
      return json(res, 200, { ok: true, marked: count, unread: unreadCount('admin') }), true;
    }
    if (method === 'GET' && p === '/api/admin/integrations') {
      const { activeProviders } = await import('./ai/config.js');
      const { realtimeStats } = await import('./realtime.js');
      const providers = activeProviders();
      return json(res, 200, {
        email: emailStatus(),
        payments: paymentsStatus(),
        ai: { live: Object.values(providers).filter((x) => x.live && x.id !== 'demo').map((x) => x.id), demo: providers.demo.live, providers },
        realtime: realtimeStats(),
        settings: getSettings()
      }), true;
    }
    if (method === 'GET' && p === '/api/admin/outbox') {
      const list = readCollection('outbox');
      const kind = clean(url.searchParams.get('kind'), 40);
      const filtered = kind ? list.filter((m) => m.kind === kind) : list;
      return json(res, 200, { total: filtered.length, messages: filtered.slice(0, 200) }), true;
    }
    const resend = p.match(/^\/api\/admin\/outbox\/([\w-]+)\/resend$/);
    if (resend && method === 'POST') {
      const m = readCollection('outbox').find((x) => x.id === resend[1]);
      if (!m) return json(res, 404, { error: 'Message not found' }), true;
      const out = await sendEmail({ to: m.to, subject: m.subject, html: m.html || `<p>${m.preview || ''}</p>`, text: m.preview, kind: m.kind, meta: { ...m.meta, resent: true } });
      return json(res, 200, out), true;
    }
    if (p === '/api/admin/settings') {
      if (method === 'GET') return json(res, 200, { settings: getSettings() }), true;
      if (method === 'PATCH') {
        const body = await readBody(req);
        const next = await patchSettings(body);
        // Endpoint/key/model/routing changes invalidate cached engine health immediately.
        if (body.providerKeys || body.providerUrls || body.providerModels || body.comfyuiUrl || body.comfyuiEnabled || body.mptUrl || body.mptEnabled || body.aiProviderPreference || body.aiDefaultProvider) {
          try { const { invalidateHealth } = await import('./ai/providers.js'); invalidateHealth(); } catch { /* noop */ }
        }
        await logActivity('settings', 'Desk settings updated', {});
        return json(res, 200, { settings: next }), true;
      }
    }

    // auth routes are handled by the legacy layer in index.js — fall through
    if (p === '/api/admin/login' || p === '/api/admin/logout') return false;

    return false; // unknown admin path — let legacy layer 404
  }

  return false;
}
