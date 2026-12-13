import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { claudeEnv } from '../env.ts';
import { findProfile, getDefault, listProfiles, readAccount } from '../profiles.ts';
import { ChatProc } from './proc.ts';
import { readHistory } from './history.ts';
import type { ChatEvent } from './normalize.ts';
import { readChats, recentFolders, writeChats } from './store.ts';
import type { ChatMeta } from './store.ts';
import { json } from './server.ts';
import type { Api } from './server.ts';

// Events kept per chat so a reload or a second tab can redraw it. Text deltas are merged.
const MAX_EVENTS = 4000;

interface Live {
  proc?: ChatProc;
  events: ChatEvent[];
  busy: boolean;
}

export interface ChatsOpts {
  model?: string; // e.g. CCX_CHAT_MODEL=haiku for cheap end-to-end runs
}

export function expandFolder(input: string): string {
  const s = input.trim();
  return path.resolve(s === '~' ? os.homedir() : s.startsWith('~/') ? path.join(os.homedir(), s.slice(2)) : s);
}

export class Chats {
  private metas: ChatMeta[] = readChats();
  private live = new Map<string, Live>();
  private clients = new Set<http.ServerResponse>();
  private opts: ChatsOpts;

  constructor(opts: ChatsOpts = {}) {
    this.opts = opts;
  }

  private save(): void {
    writeChats(this.metas);
  }

  private meta(id: string): ChatMeta {
    const m = this.metas.find((c) => c.id === id);
    if (!m) throw Object.assign(new Error('chat not found'), { status: 404 });
    return m;
  }

  private liveOf(id: string): Live {
    let l = this.live.get(id);
    if (!l) this.live.set(id, (l = { events: [], busy: false }));
    return l;
  }

  private broadcast(chatId: string, ev: ChatEvent): void {
    const data = `data: ${JSON.stringify({ chatId, ev })}\n\n`;
    for (const c of this.clients) c.write(data);
  }

  private push(chatId: string, ev: ChatEvent): void {
    const l = this.liveOf(chatId);
    const last = l.events.at(-1);
    if (last && (ev.type === 'text' || ev.type === 'thinking') && last.type === ev.type) last.text += ev.text;
    else l.events.push({ ...ev });
    if (l.events.length > MAX_EVENTS) l.events.splice(0, l.events.length - MAX_EVENTS);
    this.broadcast(chatId, ev);
  }

  private setBusy(chatId: string, busy: boolean): void {
    const l = this.liveOf(chatId);
    if (l.busy === busy) return;
    l.busy = busy;
    this.push(chatId, { type: 'status', busy });
  }

  private onEvent(chatId: string, ev: ChatEvent): void {
    const m = this.metas.find((c) => c.id === chatId);
    if (ev.type === 'init' && m && m.sessionId !== ev.sessionId) {
      m.sessionId = ev.sessionId;
      this.save();
    }
    this.push(chatId, ev);
    if (ev.type === 'result') this.setBusy(chatId, false);
    if (ev.type === 'exit') {
      this.liveOf(chatId).proc = undefined;
      this.setBusy(chatId, false);
    }
  }

  private ensureProc(m: ChatMeta): ChatProc {
    const l = this.liveOf(m.id);
    if (l.proc && !l.proc.exited) return l.proc;
    const p = findProfile(m.profile);
    if (!p) throw new Error(`profile "${m.profile}" không còn tồn tại`);
    l.proc = new ChatProc({ cwd: m.folder, env: claudeEnv(p), resume: m.sessionId, model: this.opts.model, onEvent: (e) => this.onEvent(m.id, e) });
    return l.proc;
  }

  state() {
    const profiles = listProfiles().map((p) => ({ name: p.name, email: readAccount(p).email ?? null, isMain: p.isMain }));
    const chats = this.metas.map((m) => ({ ...m, live: !!this.live.get(m.id)?.proc, busy: !!this.live.get(m.id)?.busy }));
    return { profiles, defaultProfile: getDefault(), chats, recentFolders: recentFolders(this.metas) };
  }

  create(body: any): ChatMeta {
    const folder = expandFolder(String(body?.folder ?? ''));
    if (!body?.folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error(`thư mục không tồn tại: ${folder}`);
    const profile = String(body?.profile ?? getDefault());
    if (!findProfile(profile)) throw new Error(`không có profile "${profile}"`);
    const now = new Date().toISOString();
    const m: ChatMeta = { id: randomUUID(), title: '', folder, profile, pinned: !!body?.pinned, createdAt: now, updatedAt: now };
    this.metas.push(m);
    this.save();
    return m;
  }

  send(id: string, text: string): void {
    if (!text.trim()) throw new Error('tin nhắn trống');
    const m = this.meta(id);
    const proc = this.ensureProc(m);
    if (!m.title) m.title = text.trim().replace(/\s+/g, ' ').slice(0, 60);
    m.updatedAt = new Date().toISOString();
    this.save();
    this.push(id, { type: 'user', text });
    this.setBusy(id, true);
    proc.send(text);
  }

  interrupt(id: string): void {
    this.meta(id);
    this.live.get(id)?.proc?.interrupt();
  }

  answer(id: string, requestId: string, allow: boolean): boolean {
    this.meta(id);
    const ok = !!this.live.get(id)?.proc?.answer(requestId, allow);
    if (ok) this.push(id, { type: 'permission_answered', requestId, allow });
    return ok;
  }

  // A pane shows this chat: a chat from an earlier run starts from its transcript.
  open(id: string): void {
    const m = this.meta(id);
    const l = this.liveOf(id);
    if (!l.events.length && m.sessionId) l.events.push(...readHistory(m.folder, m.sessionId));
    const data = `data: ${JSON.stringify({ chatId: id, snapshot: l.events, busy: l.busy })}\n\n`;
    for (const c of this.clients) c.write(data);
  }

  // Stop the process; the chat stays in the index (L2 reopens it with --resume).
  close(id: string): void {
    this.meta(id);
    this.live.get(id)?.proc?.close();
  }

  subscribe(res: http.ServerResponse): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    for (const [chatId, l] of this.live) res.write(`data: ${JSON.stringify({ chatId, snapshot: l.events, busy: l.busy })}\n\n`);
    this.clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    ping.unref();
    res.on('close', () => {
      clearInterval(ping);
      this.clients.delete(res);
    });
  }

  shutdown(): void {
    for (const l of this.live.values()) l.proc?.close(true);
    for (const c of this.clients) c.end();
  }

  api: Api = (req, res) => {
    const m = req.path.match(/^\/api\/chats\/([\w-]+)(?:\/(messages|interrupt|permission|open))?$/);
    if (req.method === 'GET' && req.path === '/api/state') return json(res, 200, this.state());
    if (req.method === 'GET' && req.path === '/api/events') return this.subscribe(res);
    if (req.method === 'POST' && req.path === '/api/chats') return json(res, 201, this.create(req.body));
    if (!m) return;
    const [, id, action] = m;
    try {
      if (req.method === 'POST' && action === 'messages') return (this.send(id, String(req.body?.text ?? '')), json(res, 202, { ok: true }));
      if (req.method === 'POST' && action === 'open') return (this.open(id), json(res, 200, { ok: true }));
      if (req.method === 'POST' && action === 'interrupt') return (this.interrupt(id), json(res, 202, { ok: true }));
      if (req.method === 'POST' && action === 'permission') {
        const ok = this.answer(id, String(req.body?.requestId), req.body?.allow === true);
        return json(res, ok ? 200 : 409, { ok });
      }
      if (req.method === 'DELETE' && !action) return (this.close(id), json(res, 200, { ok: true }));
    } catch (e: any) {
      return json(res, e?.status ?? 400, { error: String(e?.message ?? e) });
    }
  };
}
