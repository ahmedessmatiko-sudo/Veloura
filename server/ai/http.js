// Shared zero-dep HTTP for provider calls: IPv4-pinned (undici happy-eyeballs can hang on
// networks with blackholed IPv6) + retry with backoff for tunnel/mobile blips.
import http from 'node:http';
import https from 'node:https';

export function rawRequest(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(u, { method: opts.method || 'GET', headers: opts.headers || {}, family: 4, timeout: opts.timeoutMs || 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers })));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('socket timeout')));
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

export async function fetchRetry(url, opts = {}, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await rawRequest(url, opts); }
    catch (e) { last = e; if (i < tries - 1) await new Promise((r) => setTimeout(r, 700 * (i + 1))); }
  }
  throw last;
}
