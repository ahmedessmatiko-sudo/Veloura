// VELOURA AI engine — persist finished renders locally.
// Provider URLs are not durable: Alibaba/DashScope OSS links expire (~24h), Google Veo/Gemini
// file URIs require the API key, ComfyUI /view lives behind a short-lived tunnel, and Gemini may
// return inline base64. Every delivered film is downloaded once into public/generated/ so clients
// can stream it (with byte ranges) for as long as the server keeps it.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { providerKey } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const GENERATED_DIR = process.env.VELOURA_GENERATED_DIR || path.join(__dirname, '..', '..', 'public', 'generated');
const MAX_BYTES = 300 * 1024 * 1024;

// Auth needed to fetch the asset itself (not just the API).
function authHeaders(provider, url) {
  if ((provider === 'veo' || provider === 'gemini') && /googleapis\.com/.test(url)) {
    return { 'x-goog-api-key': providerKey(provider) };
  }
  return {};
}

function download(url, headers, redirects = 5) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.get(u, { headers, family: 4, timeout: 120000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        // Never forward API keys to a different host (signed storage URLs need none).
        const sameHost = new URL(next).host === u.host;
        return resolve(download(next, sameHost ? headers : {}, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('asset HTTP ' + res.statusCode)); }
      const chunks = []; let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) { req.destroy(new Error('asset too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ buf: Buffer.concat(chunks), type: String(res.headers['content-type'] || '') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('asset download timeout')));
    req.on('error', reject);
  });
}

function extFor(type, url) {
  if (/webm/i.test(type) || /\.webm(\?|$)/i.test(url)) return '.webm';
  if (/quicktime|\.mov/i.test(type + url)) return '.mov';
  if (/image\/gif|\.gif(\?|$)/i.test(type + url)) return '.gif';
  if (/image\/webp|\.webp(\?|$)/i.test(type + url)) return '.webp';
  return '.mp4';
}

// Returns a local public URL (/generated/<file>) or throws. Local/relative URLs pass through.
export async function persistAsset(jobId, provider, assetUrl, attempt = 1) {
  if (!assetUrl || assetUrl.startsWith('/')) return assetUrl;
  fs.mkdirSync(GENERATED_DIR, { recursive: true });
  let buf, type = '';
  const m = assetUrl.match(/^data:([^;,]+);base64,(.*)$/s);
  if (m) { type = m[1]; buf = Buffer.from(m[2], 'base64'); }
  else ({ buf, type } = await download(assetUrl, authHeaders(provider, assetUrl)));
  if (!buf.length) throw new Error('empty asset');
  const name = `${jobId.replace(/[^\w-]/g, '')}-a${attempt}${extFor(type, assetUrl)}`;
  const tmp = path.join(GENERATED_DIR, name + '.part');
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, path.join(GENERATED_DIR, name));
  return '/generated/' + name;
}

export function removeJobAssets(jobId) {
  const prefix = jobId.replace(/[^\w-]/g, '') + '-';
  try {
    for (const f of fs.readdirSync(GENERATED_DIR)) if (f.startsWith(prefix)) fs.rmSync(path.join(GENERATED_DIR, f), { force: true });
  } catch { /* dir may not exist */ }
}
