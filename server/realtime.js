// VELOURA realtime — Server-Sent Events hub (zero dependencies).
// Channels: 'admin' and 'client:<email>'. Mounted at GET /api/events?token=…
// EventSource cannot set headers, so auth rides in the query string.
const channels = new Map(); // channel -> Set<ServerResponse>
let heartbeat = null;

export function clientChannel(email) {
  return `client:${String(email || '').toLowerCase()}`;
}

export function subscribe(channel, req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 3000\n\n');
  res.write(`event: hello\ndata: ${JSON.stringify({ channel, at: new Date().toISOString() })}\n\n`);
  let set = channels.get(channel);
  if (!set) { set = new Set(); channels.set(channel, set); }
  set.add(res);
  if (!heartbeat) {
    heartbeat = setInterval(() => {
      for (const s of channels.values()) for (const r of s) { try { r.write(': ping\n\n'); } catch { /* gone */ } }
    }, 25000);
    heartbeat.unref?.();
  }
  req.on('close', () => {
    set.delete(res);
    if (!set.size) channels.delete(channel);
  });
}

export function broadcast(channel, event, data) {
  const set = channels.get(channel);
  if (!set || !set.size) return 0;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  let sent = 0;
  for (const r of set) {
    try { r.write(payload); sent++; } catch { set.delete(r); }
  }
  return sent;
}

// Notify a client on their own channel and mirror to the desk.
export function broadcastClient(email, event, data) {
  broadcast(clientChannel(email), event, data);
}

export function realtimeStats() {
  return {
    channels: [...channels.entries()].map(([channel, set]) => ({ channel, listeners: set.size })),
    totalListeners: [...channels.values()].reduce((s, set) => s + set.size, 0)
  };
}
