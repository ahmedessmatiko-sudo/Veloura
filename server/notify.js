// VELOURA in-app notifications — persisted per recipient, pushed live over SSE.
// Recipient is 'admin' (the desk) or a client email.
import { readCollection, updateCollection, uid } from './store.js';
import { broadcast, clientChannel } from './realtime.js';

export async function notify(to, kind, title, body, meta = {}) {
  const n = { id: uid('nt_'), to, kind, title, body, meta, read: false, at: new Date().toISOString() };
  await updateCollection('notifications', (l) => { l.unshift(n); if (l.length > 500) l.length = 500; });
  broadcast(to === 'admin' ? 'admin' : clientChannel(to), 'notification', n);
  return n;
}

export const notifyAdmin = (kind, title, body, meta) => notify('admin', kind, title, body, meta);
export const notifyClient = (email, kind, title, body, meta) => notify(email, kind, title, body, meta);

export function listNotifications(to, limit = 50) {
  return readCollection('notifications').filter((n) => n.to === to).slice(0, limit);
}

export async function markRead(to, ids = null) {
  let count = 0;
  await updateCollection('notifications', (l) => {
    for (const n of l) {
      if (n.to === to && !n.read && (!ids || ids.includes(n.id))) { n.read = true; count++; }
    }
  });
  return count;
}

export function unreadCount(to) {
  return readCollection('notifications').filter((n) => n.to === to && !n.read).length;
}
