// VELOURA — central configuration.
// Everything tunable lives here or in environment variables.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

export const config = {
  root,
  publicDir: path.join(root, 'public'),
  dataDir: process.env.VELOURA_DATA_DIR || process.env.LUMINA_DATA_DIR || path.join(root, 'data'),
  port: Number(process.env.PORT || 8081),
  host: process.env.HOST || '127.0.0.1',
  brand: {
    name: 'VELOURA',
    fullName: 'Veloura Creator Maison',
    shortName: 'Veloura',
    tagline: '100% AI-generated ads that sell.',
    domain: 'veloura.maison',
    email: 'concierge@veloura.maison'
  },
  admin: {
    // Demo credentials — override via env in production.
    user: process.env.VELOURA_ADMIN_USER || 'admin',
    password: process.env.VELOURA_ADMIN_PASSWORD || 'veloura-admin-2026',
    sessionTtlMs: 1000 * 60 * 60 * 8
  },
  security: {
    rateLimitWindowMs: 60_000,
    rateLimitMax: Number(process.env.VELOURA_RATE_MAX || 120),   // requests / window / ip (API)
    loginRateLimitMax: Number(process.env.VELOURA_LOGIN_RATE_MAX || 10), // per role, per IP, per window
    leadRateLimitMax: Number(process.env.VELOURA_LEAD_RATE_MAX || 5), // submissions / window / ip
    maxBodyBytes: 256 * 1024,
    honeypotField: 'company_fax' // bots fill this; humans never see it
  },
  leads: {
    statuses: ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'],
    budgets: ['< $5,000', '$5,000 – $10,000', '$10,000 – $50,000', '$50,000 – $100,000', '$100,000+'],
    timelines: ['Still planning', 'Within a month', 'In 1–3 months', 'For a specific launch']
  },
  booking: {
    // Concierge call slots: weekdays, two windows per day (UTC hours).
    slotHoursUtc: [14, 16],
    daysAhead: 14,
    durationMin: 30
  }
};
