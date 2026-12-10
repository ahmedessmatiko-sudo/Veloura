// VELOURA email integration — live adapters (Resend / Postmark / SendGrid) with a
// demo outbox fallback. Zero dependencies: plain fetch against provider REST APIs.
// Every attempt (demo or live) is recorded in data/outbox.json so the Maison Desk
// can audit delivery. Set one provider key to go live; preference: Resend → Postmark → SendGrid.
import { updateCollection, uid } from '../store.js';

const FROM = process.env.VELOURA_EMAIL_FROM || 'VELOURA Maison <concierge@veloura.maison>';

export function emailStatus() {
  const resend = Boolean(process.env.RESEND_API_KEY);
  const postmark = Boolean(process.env.POSTMARK_SERVER_TOKEN);
  const sendgrid = Boolean(process.env.SENDGRID_API_KEY);
  const provider = resend ? 'resend' : postmark ? 'postmark' : sendgrid ? 'sendgrid' : 'outbox';
  return { live: resend || postmark || sendgrid, provider, from: FROM };
}

async function deliver(provider, { to, subject, html, text }) {
  if (provider === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], subject, html, text })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.message || `Resend ${res.status}`);
    return data.id;
  }
  if (provider === 'postmark') {
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: { 'X-Postmark-Server-Token': process.env.POSTMARK_SERVER_TOKEN, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ From: FROM, To: to, Subject: subject, HtmlBody: html, TextBody: text, MessageStream: 'outbound' })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.Message || `Postmark ${res.status}`);
    return data.MessageID;
  }
  if (provider === 'sendgrid') {
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: FROM.replace(/^.*<|>.*$/g, '').trim() || FROM, name: 'VELOURA Maison' },
        subject,
        content: [{ type: 'text/plain', value: text || '' }, { type: 'text/html', value: html || '' }]
      })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.errors?.[0]?.message || `SendGrid ${res.status}`);
    }
    return res.headers.get('x-message-id');
  }
  throw new Error('No live email provider configured');
}

const stripHtml = (html) => String(html || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Record + deliver. Never throws to callers — failures land in the outbox as 'failed'.
export async function sendEmail({ to, subject, html, text, kind = 'general', meta = {} }) {
  const status = emailStatus();
  const record = {
    id: uid('em_'), to, subject, kind, meta,
    html: String(html || '').slice(0, 20000), text: String(text || '').slice(0, 4000),
    at: new Date().toISOString(), provider: status.provider, status: 'queued'
  };
  const save = async () => updateCollection('outbox', (l) => { l.unshift(record); if (l.length > 300) l.length = 300; });
  if (!status.live) {
    record.status = 'demo';
    record.preview = (text || stripHtml(html)).slice(0, 400);
    await save();
    return { ok: true, demo: true, id: record.id };
  }
  try {
    const providerId = await deliver(status.provider, { to, subject, html, text: text || stripHtml(html) });
    record.status = 'sent';
    record.providerId = providerId || null;
    await save();
    return { ok: true, id: record.id, providerId };
  } catch (e) {
    record.status = 'failed';
    record.error = String(e.message || e);
    await save();
    return { ok: false, id: record.id, error: record.error };
  }
}

/* ---------------- branded templates (inline styles for email clients) ---------------- */
const shell = (title, bodyHtml, cta) => `<!doctype html><html><body style="margin:0;background:#f5f5e7;font-family:Georgia,'Times New Roman',serif;color:#0e110b;">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px;">
    <div style="font-family:Arial Black,Arial,sans-serif;font-size:22px;letter-spacing:2px;text-transform:uppercase;">✦ VELOURA</div>
    <div style="height:3px;width:64px;background:#fc3300;margin:14px 0 26px;"></div>
    <h1 style="font-family:Arial Black,Arial,sans-serif;font-size:26px;line-height:1.15;text-transform:uppercase;margin:0 0 18px;">${title}</h1>
    <div style="font-size:15px;line-height:1.65;">${bodyHtml}</div>
    ${cta ? `<div style="margin:28px 0;"><a href="${cta.href}" style="display:inline-block;background:#fc3300;color:#f5f5e7;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold;font-size:14px;letter-spacing:1px;text-transform:uppercase;padding:14px 26px;border-radius:999px;">${cta.label} →</a></div>` : ''}
    <div style="margin-top:34px;padding-top:18px;border-top:1px solid #0e110b22;font-size:12px;color:#0e110b99;font-family:Arial,sans-serif;">
      VELOURA Creator Maison · concierge@veloura.maison<br/>You receive this because you have an account or an active brief with us.
    </div>
  </div>
</body></html>`;

const money = (n) => '$' + Number(n || 0).toLocaleString('en-US');

export const templates = {
  welcome: (client, portalUrl) => ({
    subject: 'Welcome to the Maison — your Salon is ready',
    html: shell('Bienvenue, ' + (client.fullName || client.brand), `<p>Your client Salon is open. Track proposals, productions, invoices and films in one place.</p><p><strong>Brand:</strong> ${client.brand || '—'}</p>`, { href: portalUrl, label: 'Enter your Salon' }),
    text: `Welcome to VELOURA. Your client Salon: ${portalUrl}`
  }),
  quoteSent: (quote, portalUrl, tempPassword) => ({
    subject: `Your VELOURA proposal is ready — ${quote.packageName}`,
    html: shell('A proposal awaits your review', `<p>${quote.brand}, your tailored proposal for <strong>${quote.packageName}</strong> (${quote.videos} creator films) is ready in your Salon.</p><p style="font-size:22px;font-family:Arial Black,Arial,sans-serif;">${money(quote.total)} <span style="font-size:13px;font-family:Arial,sans-serif;color:#0e110b99;">USD · valid ${quote.validDays} days</span></p>${tempPassword ? `<p style="background:#0e110b;color:#f5f5e7;padding:14px 16px;border-radius:12px;font-family:Arial,sans-serif;font-size:13px;">Your account was created for you.<br/>Email: <strong>${quote.clientEmail}</strong><br/>Temporary password: <strong>${tempPassword}</strong><br/>Please change it after signing in.</p>` : ''}`, { href: portalUrl, label: 'Review & respond' }),
    text: `Your VELOURA proposal (${quote.packageName}, ${money(quote.total)}) is ready: ${portalUrl}${tempPassword ? ` — temporary password: ${tempPassword}` : ''}`
  }),
  quoteAccepted: (quote, project, portalUrl) => ({
    subject: 'Production confirmed — kickoff details inside',
    html: shell('Accepted. Let’s make something.', `<p>Your acceptance of the <strong>${quote.packageName}</strong> proposal is confirmed. A production project has been opened with five milestones, and a 50% deposit invoice is now due.</p><p><strong>Project:</strong> ${project.id}<br/><strong>Deposit:</strong> ${money(Math.round(quote.total * 0.5))}</p>`, { href: portalUrl, label: 'Open your project' }),
    text: `Proposal accepted. Project ${project.id} opened; deposit ${money(Math.round(quote.total * 0.5))} due. ${portalUrl}`
  }),
  invoiceIssued: (invoice, portalUrl) => ({
    subject: `Invoice ${invoice.id} — ${money(invoice.amount)} due`,
    html: shell('A new invoice is in your Salon', `<p><strong>${invoice.label}</strong><br/>Amount: <strong>${money(invoice.amount)}</strong> ${invoice.currency}<br/>Due: ${new Date(invoice.dueAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</p>`, { href: portalUrl, label: 'View & pay' }),
    text: `Invoice ${invoice.id}: ${money(invoice.amount)} due ${invoice.dueAt}. ${portalUrl}`
  }),
  invoicePaid: (invoice, portalUrl) => ({
    subject: `Payment received — ${invoice.id}`,
    html: shell('Merci — payment received', `<p>We’ve recorded your payment of <strong>${money(invoice.amount)}</strong> for “${invoice.label}”. A receipt is available in your Salon.</p>`, { href: portalUrl, label: 'View receipt' }),
    text: `Payment of ${money(invoice.amount)} received for ${invoice.id}. ${portalUrl}`
  }),
  messageReply: (brand, portalUrl) => ({
    subject: 'The Maison replied to your message',
    html: shell('A reply from your concierge', `<p>${brand}, the team has responded in your Salon inbox.</p>`, { href: portalUrl, label: 'Read the reply' }),
    text: `The VELOURA team replied to your message. ${portalUrl}`
  }),
  bookingConfirmed: (booking, portalUrl) => ({
    subject: 'Your strategy salon is reserved',
    html: shell('Salon confirmed', `<p>Your private strategy salon is reserved for <strong>${new Date(booking.slot).toUTCString()}</strong> (${booking.durationMin} minutes).</p>`, { href: portalUrl, label: 'View booking' }),
    text: `Strategy salon reserved: ${booking.slot} (${booking.durationMin} min). ${portalUrl}`
  }),
  passwordReset: (resetUrl) => ({
    subject: 'Reset your VELOURA password',
    html: shell('Reset your password', `<p>Use the link below within one hour to choose a new password. If you didn’t request this, ignore this email.</p>`, { href: resetUrl, label: 'Choose a new password' }),
    text: `Reset your VELOURA password (valid 1 hour): ${resetUrl}`
  }),
  filmDelivered: (job, portalUrl) => ({
    subject: `Your AI film is ready — ${job.brief.product}`,
    html: shell('A film has cleared QC', `<p>“${job.brief.product}” passed quality control (${job.qc?.overall ?? '—'}/100) and six deliverables are ready in your Salon.</p>`, { href: portalUrl, label: 'Watch & download' }),
    text: `AI film "${job.brief.product}" delivered (QC ${job.qc?.overall}/100). ${portalUrl}`
  })
};
