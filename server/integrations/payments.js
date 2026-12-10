// VELOURA payments — Stripe Checkout over plain REST (zero dependencies).
// Live when STRIPE_SECRET_KEY is set; otherwise the platform keeps its clearly
// labelled demo payment marker. Webhooks are verified with HMAC-SHA256 per
// Stripe's signed-payload scheme (STRIPE_WEBHOOK_SECRET).
import crypto from 'node:crypto';

export function paymentsStatus() {
  const key = process.env.STRIPE_SECRET_KEY || '';
  return {
    provider: 'stripe',
    live: Boolean(key),
    mode: key.startsWith('sk_live') ? 'live' : key ? 'test' : 'demo',
    webhookConfigured: Boolean(process.env.STRIPE_WEBHOOK_SECRET),
    webhookEndpoint: '/api/webhooks/stripe'
  };
}

// Create a hosted Checkout session for an invoice. Returns null in demo mode.
export async function createCheckoutSession(invoice, { successUrl, cancelUrl }) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('success_url', successUrl);
  params.set('cancel_url', cancelUrl);
  params.set('customer_email', invoice.clientEmail);
  params.set('client_reference_id', invoice.id);
  params.set('metadata[invoiceId]', invoice.id);
  params.set('line_items[0][quantity]', '1');
  params.set('line_items[0][price_data][currency]', String(invoice.currency || 'USD').toLowerCase());
  params.set('line_items[0][price_data][unit_amount]', String(Math.round(Number(invoice.amount) * 100)));
  params.set('line_items[0][price_data][product_data][name]', `VELOURA — ${invoice.label}`);
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Stripe ${res.status}`);
  return { id: data.id, url: data.url };
}

// Verify Stripe-Signature: t=<ts>,v1=<hmac>. Returns the parsed event or throws.
export function verifyWebhookSignature(rawBody, sigHeader, secret, toleranceSec = 300) {
  if (!secret) throw new Error('Webhook secret not configured');
  if (!sigHeader) throw new Error('Missing Stripe-Signature header');
  const parts = sigHeader.split(',').map((p) => p.trim());
  const t = Number((parts.find((p) => p.startsWith('t=')) || '').slice(2));
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) throw new Error('Signature timestamp outside tolerance');
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const ok = sigs.some((s) => {
    try { return s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)); } catch { return false; }
  });
  if (!ok) throw new Error('Invalid webhook signature');
  return JSON.parse(rawBody);
}
