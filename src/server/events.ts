// Live sync: Server-Sent Events. Each change bumps the bracket's version and tells every open
// screen, which then re-fetches its (permission-filtered) view of the bracket.
import type { FastifyReply, FastifyRequest } from 'fastify';

type Listener = (version: number) => void;
const channels = new Map<string, Set<Listener>>();

export function publish(bracketId: string, version: number) {
  for (const l of channels.get(bracketId) ?? []) l(version);
  for (const l of channels.get('*') ?? []) l(version);
}

export function subscribe(bracketId: string, l: Listener) {
  if (!channels.has(bracketId)) channels.set(bracketId, new Set());
  channels.get(bracketId)!.add(l);
  return () => {
    channels.get(bracketId)?.delete(l);
    if (!channels.get(bracketId)?.size) channels.delete(bracketId);
  };
}

export function listenerCount(bracketId: string) {
  return channels.get(bracketId)?.size ?? 0;
}

export function streamEvents(req: FastifyRequest, reply: FastifyReply, bracketId: string, version: number) {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no', // tell nginx (Nginx Proxy Manager) not to buffer
  });
  res.write('retry: 3000\n\n');
  res.write(`event: version\ndata: ${JSON.stringify({ version })}\n\n`);
  const send = (v: number) => res.write(`event: version\ndata: ${JSON.stringify({ version: v })}\n\n`);
  const off = subscribe(bracketId, send);
  // Comments every 20s keep proxies from closing an idle connection.
  const ping = setInterval(() => res.write(': ping\n\n'), 20000);
  const close = () => {
    clearInterval(ping);
    off();
  };
  req.raw.on('close', close);
  res.on('error', close);
}
