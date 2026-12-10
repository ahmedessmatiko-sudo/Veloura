// Tiny JSON-file persistence layer with atomic writes and in-process locking.
// Zero dependencies; swap for Postgres/SQLite by re-implementing this module.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const locks = new Map();

function ensureDir() {
  fs.mkdirSync(config.dataDir, { recursive: true });
}

export function readCollection(name, fallback = []) {
  ensureDir();
  const file = path.join(config.dataDir, `${name}.json`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return structuredClone(fallback);
  }
}

export async function writeCollection(name, value) {
  ensureDir();
  const file = path.join(config.dataDir, `${name}.json`);
  const prev = locks.get(name) || Promise.resolve();
  const next = prev.then(() => {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    fs.renameSync(tmp, file);
  });
  locks.set(name, next.catch(() => {}));
  return next;
}

export async function updateCollection(name, fn, fallback = []) {
  const data = readCollection(name, fallback);
  const result = await fn(data);
  await writeCollection(name, data);
  return result;
}

export function uid(prefix = '') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}${Date.now().toString(36)}${rand}`;
}
