// One-click start: runs Veloura, opens a public Cloudflare address for it, and writes
// ENGINE-CONNECT.txt with the two values to paste into Colab / Kaggle secrets.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSettings } from '../server/settings.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Load .env (simple KEY=VALUE lines). A public address must never use the demo admin password,
// so a strong one is generated once and kept in .env.
const envFile = path.join(root, '.env');
if (!fs.existsSync(envFile) || !/^VELOURA_ADMIN_PASSWORD=.+/m.test(fs.readFileSync(envFile, 'utf8'))) {
  fs.appendFileSync(envFile, 'VELOURA_ADMIN_PASSWORD=' + (await import('node:crypto')).randomBytes(9).toString('base64url') + '\r\n');
}
for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const port = process.env.PORT || 8081;
const server = spawn(process.execPath, ['server/index.js'], { cwd: root, stdio: 'inherit', env: process.env });
const exe = path.join(root, 'tools', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
if (!fs.existsSync(exe)) { console.log('\n(No tools/cloudflared — Veloura runs locally only.)'); }
else {
  const tun = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { cwd: root });
  let shown = false;
  const watch = (buf) => {
    const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (!m || shown) return;
    shown = true;
    const token = process.env.VELOURA_ENGINE_TOKEN || getSettings().engineToken;
    const text = [
      'VELOURA — connect the free AI notebook',
      '',
      'Add these two secrets in Colab (key icon on the left) or Kaggle (Add-ons > Secrets):',
      '',
      'VELOURA_URL          ' + m[0],
      'VELOURA_ENGINE_TOKEN ' + token,
      '',
      'Admin console login: ' + (process.env.VELOURA_ADMIN_USER || 'admin') + ' / ' + process.env.VELOURA_ADMIN_PASSWORD,
      '',
      'The VELOURA_URL changes each time you start Veloura. Update that secret, then run the notebook again.'
    ].join('\r\n');
    fs.writeFileSync(path.join(root, 'ENGINE-CONNECT.txt'), text);
    console.log('\n' + '='.repeat(70) + '\n' + text + '\n' + '='.repeat(70) + '\n');
  };
  tun.stdout.on('data', watch); tun.stderr.on('data', watch);
  const stop = () => { tun.kill(); server.kill(); process.exit(0); };
  process.on('SIGINT', stop); server.on('exit', stop);
}
