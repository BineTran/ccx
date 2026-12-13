import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';

// Local web server for `ccx chat`. It can spawn `claude` with tool permissions, so every /api call
// needs the per-run token, and requests must name this server in Host (blocks DNS rebinding) and,
// when the browser sends one, come from an allowed Origin (blocks other sites).

export type Api = (req: ApiRequest, res: http.ServerResponse) => Promise<void> | void;

export interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
}

export interface ServerOpts {
  uiDir: string;
  api: Api;
  port?: number;
  token?: string;
  // Extra browser origins allowed to call /api, e.g. the Vite dev server.
  origins?: string[];
}

export interface ChatServer {
  port: number;
  token: string;
  url: string;
  close(): Promise<void>;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const MAX_BODY = 30_000_000; // pasted images: up to 5 × 5 MB base64 per message

export function json(res: http.ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function sameToken(given: string | null | undefined, token: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Status to refuse the request with, or 0 when it may go on. Pure so tests can call it directly.
export function guard(
  req: { method?: string; url?: string; headers: http.IncomingHttpHeaders },
  port: number,
  token: string,
  origins: string[] = [],
): number {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(String(req.headers.host ?? ''))) return 403;
  const origin = req.headers.origin;
  const allowed = [...hosts.map((h) => `http://${h}`), ...origins];
  if (origin && !allowed.includes(origin)) return 403;
  const url = new URL(req.url ?? '/', 'http://x');
  if (!url.pathname.startsWith('/api/')) return 0;
  const given = (req.headers['x-ccx-token'] as string | undefined) ?? url.searchParams.get('t');
  return sameToken(given, token) ? 0 : 401;
}

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve(undefined);
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(uiDir: string, pathname: string, res: http.ServerResponse): void {
  const root = path.resolve(uiDir);
  let file = path.resolve(root, '.' + decodeURIComponent(pathname));
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(404).end();
    return;
  }
  // Client-side routes and "/" fall back to the app shell.
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ccx chat: UI chưa được build (thiếu dist/ui). Chạy: npm run build');
    return;
  }
  const hashed = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  fs.createReadStream(file).pipe(res);
}

export function startServer(opts: ServerOpts): Promise<ChatServer> {
  const token = opts.token ?? randomBytes(24).toString('base64url');
  let port = 0;
  const server = http.createServer(async (req, res) => {
    const status = guard(req, port, token, opts.origins);
    if (status) {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(status === 401 ? 'ccx chat: thiếu hoặc sai token. Mở bằng link mà `ccx chat` in ra.' : 'ccx chat: bị từ chối.');
      return;
    }
    const url = new URL(req.url ?? '/', 'http://x');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
      return serveStatic(opts.uiDir, url.pathname, res);
    }
    try {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
      await opts.api({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, body }, res);
      if (!res.headersSent) json(res, 404, { error: 'not found' });
    } catch (e: any) {
      if (!res.headersSent) json(res, 400, { error: String(e?.message ?? e) });
      else res.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => {
      port = (server.address() as AddressInfo).port;
      resolve({
        port,
        token,
        url: `http://127.0.0.1:${port}/#t=${token}`,
        close: () =>
          new Promise<void>((r) => {
            server.closeAllConnections();
            server.close(() => r());
          }),
      });
    });
  });
}
