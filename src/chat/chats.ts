import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { claudeEnv } from '../env.ts';
import { findProfile, getDefault, listProfiles, readAccount } from '../profiles.ts';
import { ChatProc } from './proc.ts';
import type { ChatImage } from './proc.ts';
import { readHistory } from './history.ts';
import { scanSessions } from './sessions.ts';
import { nextAccount } from './switch.ts';
import { autoPick, collect } from '../usage.ts';
import type { Usage } from '../usage.ts';
import type { ChatEvent, SlashCommands } from './normalize.ts';
import { gitBranch, readChats, readCommands, readSettings, recentFolders, writeChats, writeCommands, writeSettings } from './store.ts';
import type { ChatMeta } from './store.ts';
import { json } from './server.ts';
import type { Api } from './server.ts';

// Events kept per chat so a reload or a second tab can redraw it. Text deltas are merged.
const MAX_EVENTS = 4000;

interface Live {
  proc?: ChatProc;
  events: ChatEvent[];
  busy: boolean;
  fiveHour?: number; // percent, from the last quota event of this chat's process
}

export interface ChatsOpts {
  model?: string; // e.g. CCX_CHAT_MODEL=haiku for cheap end-to-end runs
  switchAt?: number; // 5-hour percent at which an unpinned chat moves to another account (default 90)
  usage?: () => Promise<Usage[]>; // tests inject this; default asks the usage endpoint (60s cache)
}

export const MODELS = ['opus', 'sonnet', 'haiku'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const MODES = ['default', 'plan', 'acceptEdits'];
const effortErr = () => new Error(`effort phải là default | ${EFFORTS.join(' | ')}`);

const busyErr = () => Object.assign(new Error('chat đang chạy, dừng lượt này trước'), { status: 409 });

// "Always allow" rule for a permission request: Bash → its first two words ("git commit"), other
// tools → the tool name. A Bash command that chains or redirects (; & | ` $( > <) gets no rule, so it
// is always asked: "git commit && rm -rf ~" must not ride on "git commit".
export function ruleOf(tool: string, input: unknown): string | undefined {
  if (tool !== 'Bash') return tool;
  const cmd = String((input as any)?.command ?? '').trim();
  if (!cmd || /[;&|`<>\n]|\$\(/.test(cmd)) return undefined;
  return 'Bash: ' + cmd.split(/\s+/).slice(0, 2).join(' ');
}

// In plan mode Claude writes its plan to <config dir>/plans/*.md and asks first; the CLI does not ask, so ccx
// allows those writes itself. Only Write/Edit whose file resolves inside that folder.
export function isPlanFile(tool: string, input: unknown, configDir: string): boolean {
  if (tool !== 'Write' && tool !== 'Edit') return false;
  const f = (input as any)?.file_path;
  if (typeof f !== 'string' || !path.isAbsolute(f)) return false;
  const dir = path.join(configDir, 'plans') + path.sep;
  return path.resolve(f).startsWith(dir) && f.endsWith('.md');
}

// ccx's own slash commands, handled before anything reaches claude: /plan [text], /model x, /effort x.
// Other "/…" text goes to claude as typed (skills, /context, /compact…).
export function ccxCommand(text: string): { cmd: 'plan' | 'model' | 'effort'; arg: string } | undefined {
  const m = text.trim().match(/^\/(plan|model|effort)(?:\s+([\s\S]*))?$/);
  return m ? { cmd: m[1] as 'plan' | 'model' | 'effort', arg: (m[2] ?? '').trim() } : undefined;
}

// Commands that need claude's terminal UI; in ccx they would do nothing useful, so ccx answers with a notice.
// Seen in claude's init (terminal_slash_commands); claude's own list for the folder is added once known.
// Pasted images (POST messages `images`): the types and sizes the Claude API takes (5 MB base64 each).
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MAX_IMAGES = 5;
const MAX_IMAGE_B64 = 5 * 1024 * 1024;
export function parseImages(raw: unknown): ChatImage[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('images phải là mảng');
  if (raw.length > MAX_IMAGES) throw new Error(`tối đa ${MAX_IMAGES} ảnh mỗi tin nhắn`);
  return raw.map((i: any) => {
    if (!IMAGE_TYPES.includes(i?.mediaType)) throw new Error(`ảnh phải là ${IMAGE_TYPES.join(', ')}`);
    if (typeof i.data !== 'string' || !i.data || !/^[A-Za-z0-9+/]+=*$/.test(i.data)) throw new Error('ảnh phải là base64');
    if (i.data.length > MAX_IMAGE_B64) throw new Error('ảnh quá 5 MB');
    return { mediaType: i.mediaType, data: i.data };
  });
}

export const TERMINAL_ONLY = ['doctor', 'color', 'focus', 'reload-plugins', 'send-to-project'];

export function expandFolder(input: string): string {
  const s = input.trim();
  return path.resolve(s === '~' ? os.homedir() : s.startsWith('~/') ? path.join(os.homedir(), s.slice(2)) : s);
}

export class Chats {
  private metas: ChatMeta[] = readChats();
  private live = new Map<string, Live>();
  private clients = new Set<http.ServerResponse>();
  private opts: ChatsOpts;

  // Latest 5-hour percent seen in any chat stream, per profile: fresher than the usage endpoint.
  private streamQuota = new Map<string, { pct: number; at: number }>();

  constructor(opts: ChatsOpts = {}) {
    this.opts = opts;
  }

  // CCX_CHAT_SWITCH_AT (opts) wins over the saved setting, so E2E runs never touch the user's choice.
  get switchAt(): number {
    return this.opts.switchAt ?? readSettings().switchAt ?? 90;
  }

  setSwitchAt(v: unknown): number {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('ngưỡng phải là số nguyên 1–100');
    if (this.opts.switchAt !== undefined) throw new Error('ngưỡng đang bị CCX_CHAT_SWITCH_AT cố định');
    writeSettings({ ...readSettings(), switchAt: n });
    return n;
  }

  // Usage per profile, with the stream's numbers laid over the endpoint's where they are newer.
  async usage(): Promise<Usage[]> {
    const list = await (this.opts.usage ?? (() => collect(listProfiles())))();
    return list.map((u) => {
      const q = this.streamQuota.get(u.name);
      if (!q || (u.fetchedAt ?? 0) > q.at) return u;
      return { ...u, fiveHour: { pct: q.pct, resetsAt: u.fiveHour?.resetsAt ?? null, locked: u.fiveHour?.locked ?? null } };
    });
  }

  private slash = readCommands();

  // For the composer's "/" menu: claude's list for the folder (last chat there); [] until one has started.
  commands(folder: string): SlashCommands & { ccx: string[] } {
    const f = folder.trim() ? expandFolder(folder) : '';
    const s = this.slash[f];
    return { commands: s?.commands ?? [], skills: s?.skills ?? [], terminal: this.terminalOnly(f), ccx: ['plan', 'model', 'effort'] };
  }

  private terminalOnly(folder: string): string[] {
    return [...new Set([...TERMINAL_ONLY, ...(this.slash[folder]?.terminal ?? [])])];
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
    if (ev.type === 'quota' && ev.fiveHour !== undefined && m) {
      const pct = Math.round(ev.fiveHour * 100);
      this.liveOf(chatId).fiveHour = pct;
      this.streamQuota.set(m.profile, { pct, at: Date.now() });
    }
    if (ev.type === 'init' && m) {
      const { slash, ...init } = ev;
      if (slash && JSON.stringify(slash) !== JSON.stringify(this.slash[m.folder])) {
        this.slash[m.folder] = slash;
        writeCommands(this.slash);
      }
      return this.push(chatId, { ...init, profile: m.profile });
    }
    // Claude changes mode itself too (an approved plan goes back to default): keep the chat's saved mode in step.
    if (ev.type === 'mode' && m && (m.mode ?? 'default') !== ev.mode) {
      if (ev.mode === 'default') delete m.mode;
      else m.mode = ev.mode;
      this.save();
    }
    if (ev.type === 'permission') {
      const p = m && findProfile(m.profile);
      if (p && isPlanFile(ev.tool, ev.input, p.dir) && this.liveOf(chatId).proc?.answer(ev.requestId, true)) {
        this.push(chatId, ev);
        return this.push(chatId, { type: 'permission_answered', requestId: ev.requestId, allow: true, rule: 'plan file', auto: true });
      }
      const rule = ruleOf(ev.tool, ev.input);
      this.push(chatId, rule ? { ...ev, rule } : ev);
      if (rule && m?.allow?.includes(rule) && this.liveOf(chatId).proc?.answer(ev.requestId, true))
        this.push(chatId, { type: 'permission_answered', requestId: ev.requestId, allow: true, rule, auto: true });
      return;
    }
    this.push(chatId, ev);
    if (ev.type === 'result') {
      this.setBusy(chatId, false);
      void this.afterTurn(chatId).catch(() => {});
    }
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
    // A process stopped for a switch can exit after its successor started; its exit must not clear the successor.
    const proc: ChatProc = new ChatProc({
      cwd: m.folder, env: claudeEnv(p), resume: m.sessionId, model: m.model ?? this.opts.model, effort: m.effort, mode: m.mode,
      onEvent: (e) => { if (e.type !== 'exit' || !l.proc || l.proc === proc) this.onEvent(m.id, e); },
    });
    l.proc = proc;
    return proc;
  }

  // Quota check after each turn: an unpinned chat at the threshold continues on another account with
  // --resume (same session); a pinned one gets a warning instead.
  async afterTurn(chatId: string): Promise<void> {
    const m = this.meta(chatId);
    const l = this.liveOf(chatId);
    const pct = l.fiveHour;
    if (pct === undefined || pct < this.switchAt) return;
    if (m.pinned) return this.push(chatId, { type: 'quota_warn', profile: m.profile, pct });
    const to = nextAccount(m, pct, this.switchAt, await this.usage());
    if (!to) return this.push(chatId, { type: 'quota_warn', profile: m.profile, pct, noTarget: true });
    if (l.busy) return; // user already sent the next message on the old account; check again after it
    const from = m.profile;
    this.stopProc(chatId);
    m.profile = to;
    this.save();
    this.push(chatId, { type: 'switch', from, to, pct, reason: 'threshold' });
  }

  // Pinned chat → automatic account choice from now on.
  unpin(id: string): void {
    const m = this.meta(id);
    m.pinned = false;
    this.save();
    void this.afterTurn(id).catch(() => {});
  }

  // Next turn runs on another model; the process restarts with --resume, so the session stays.
  setModel(id: string, model: unknown): void {
    const m = this.meta(id);
    if (!MODELS.includes(String(model))) throw new Error(`model phải là ${MODELS.join(' | ')}`);
    if (this.liveOf(id).busy) throw busyErr();
    if (m.model === model) return;
    this.stopProc(id);
    m.model = String(model);
    this.save();
    this.push(id, { type: 'model', model: m.model });
  }

  // Same as setModel for --effort; null / "default" goes back to the model's default.
  setEffort(id: string, effort: unknown): void {
    const m = this.meta(id);
    const v = effort === null || effort === undefined || effort === 'default' ? undefined : String(effort);
    if (v !== undefined && !EFFORTS.includes(v)) throw effortErr();
    if (this.liveOf(id).busy) throw busyErr();
    if (m.effort === v) return;
    this.stopProc(id);
    if (v) m.effort = v;
    else delete m.effort;
    this.save();
    this.push(id, { type: 'effort', effort: v ?? null });
  }

  // Permission mode: saved on the chat (next spawn uses it) and sent to a running process at once, even mid-turn.
  setMode(id: string, mode: unknown): void {
    const m = this.meta(id);
    const v = String(mode ?? '');
    if (!MODES.includes(v)) throw new Error(`mode phải là ${MODES.join(' | ')}`);
    if (v === 'default') delete m.mode;
    else m.mode = v;
    this.save();
    this.live.get(id)?.proc?.setMode(v);
    this.push(id, { type: 'mode', mode: v });
  }

  // "auto" = unpin; a profile name pins the chat to it (moving there now, same session).
  setProfile(id: string, profile: unknown): void {
    const m = this.meta(id);
    const name = String(profile ?? '');
    if (name === 'auto') return this.unpin(id);
    if (!findProfile(name)) throw new Error(`không có profile "${name}"`);
    if (this.liveOf(id).busy) throw busyErr();
    const from = m.profile;
    m.pinned = true;
    if (from !== name) {
      this.stopProc(id);
      m.profile = name;
    }
    this.save();
    if (from !== name) this.push(id, { type: 'switch', from, to: name, reason: 'pin' });
  }

  setTitle(id: string, title: unknown): string {
    const m = this.meta(id);
    const t = String(title ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!t) throw new Error('tên chat trống');
    m.title = t;
    this.save();
    return t;
  }

  private stopProc(id: string): void {
    const l = this.liveOf(id);
    void l.proc?.close();
    l.proc = undefined;
    l.fiveHour = undefined;
  }

  state() {
    const profiles = listProfiles().map((p) => ({ name: p.name, email: readAccount(p).email ?? null, isMain: p.isMain }));
    // branch: current git branch of the chat's folder, read once per folder (added field).
    const branches = new Map<string, string | undefined>();
    const branchOf = (f: string) => { if (!branches.has(f)) branches.set(f, gitBranch(f)); return branches.get(f); };
    const chats = this.metas.map((m) => ({ ...m, live: !!this.live.get(m.id)?.proc, busy: !!this.live.get(m.id)?.busy, branch: branchOf(m.folder) }));
    // cwd: where `ccx chat` was started, the default folder for a new chat (added field).
    return { profiles, defaultProfile: getDefault(), chats, recentFolders: recentFolders(this.metas), cwd: process.cwd() };
  }

  // profile "auto" (or none) = autoPick now and allow switching later; a named profile pins the chat.
  async create(body: any): Promise<ChatMeta> {
    const folder = expandFolder(String(body?.folder ?? ''));
    if (!body?.folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error(`thư mục không tồn tại: ${folder}`);
    const auto = !body?.profile || body.profile === 'auto';
    if (body?.model !== undefined && !MODELS.includes(String(body.model))) throw new Error(`model phải là ${MODELS.join(' | ')}`);
    const effort = body?.effort === undefined || body.effort === null || body.effort === 'default' ? undefined : String(body.effort);
    if (effort !== undefined && !EFFORTS.includes(effort)) throw effortErr();
    const profile = auto ? (autoPick(await this.usage())?.name ?? getDefault()) : String(body.profile);
    if (!findProfile(profile)) throw new Error(`không có profile "${profile}"`);
    const now = new Date().toISOString();
    const m: ChatMeta = { id: randomUUID(), title: '', folder, profile, pinned: !auto, ...(body?.model ? { model: String(body.model) } : {}), ...(effort ? { effort } : {}), createdAt: now, updatedAt: now };
    this.metas.push(m);
    this.save();
    return m;
  }

  // Claude Code sessions not yet in ccx chat (terminal, IDE, desktop runs).
  // profile: the ccx profile whose account ran the session (from its session-owner line), when known.
  sessions() {
    const byUuid = new Map(listProfiles().flatMap((p) => { const u = readAccount(p).uuid; return u ? [[u, p.name] as const] : []; }));
    return scanSessions(new Set(this.metas.flatMap((m) => (m.sessionId ? [m.sessionId] : []))))
      .map(({ owner, ...s }) => ({ ...s, ...(owner && byUuid.has(owner) ? { profile: byUuid.get(owner)! } : {}) }));
  }

  // Brings an outside session into ccx chat: Auto profile, its transcript as history, --resume on send.
  // Same session twice gives the same chat.
  async importSession(sessionId: unknown): Promise<{ chat: ChatMeta; created: boolean }> {
    const sid = String(sessionId ?? '');
    const have = this.metas.find((m) => m.sessionId === sid);
    if (have) return { chat: have, created: false };
    const s = this.sessions().find((x) => x.sessionId === sid);
    if (!s) throw new Error(`no Claude Code session "${sid}" (or its folder is gone)`);
    // Starts on the account that ran it, unless that one is at the switch threshold; still Auto afterwards.
    const usage = await this.usage();
    const own = s.profile ? usage.find((u) => u.name === s.profile) : undefined;
    const profile = s.profile && (own?.fiveHour?.pct ?? 0) < this.switchAt ? s.profile : autoPick(usage)?.name ?? getDefault();
    const m: ChatMeta = { id: randomUUID(), title: s.title, folder: s.folder, profile, pinned: false, sessionId: sid, createdAt: s.updatedAt, updatedAt: s.updatedAt };
    this.metas.push(m);
    this.save();
    return { chat: m, created: true };
  }

  send(id: string, text: string, images: ChatImage[] = []): void {
    if (!text.trim() && !images.length) throw new Error('tin nhắn trống');
    const c = images.length ? undefined : ccxCommand(text); // with images the text is a prompt, not a command
    if (c?.cmd === 'plan') {
      this.setMode(id, c.arg || this.meta(id).mode !== 'plan' ? 'plan' : 'default'); // bare /plan toggles
      if (!c.arg) return;
      text = c.arg;
    } else if (c) {
      const cur = c.cmd === 'model' ? this.meta(id).model : this.meta(id).effort;
      if (!c.arg) return this.push(id, { type: 'notice', text: `/${c.cmd} ${cur ?? 'default'} · options: ${(c.cmd === 'model' ? MODELS : ['default', ...EFFORTS]).join(', ')}` });
      return c.cmd === 'model' ? this.setModel(id, c.arg) : this.setEffort(id, c.arg);
    }
    const m = this.meta(id);
    const name = images.length ? undefined : text.trim().match(/^\/([\w:-]+)(?:\s|$)/)?.[1];
    if (name && this.terminalOnly(m.folder).includes(name))
      return this.push(id, { type: 'notice', text: `/${name} chỉ chạy trong terminal claude, không dùng được trong ccx chat` });
    const proc = this.ensureProc(m);
    if (!m.title) m.title = text.trim().replace(/\s+/g, ' ').slice(0, 60) || 'Image';
    m.updatedAt = new Date().toISOString();
    this.save();
    this.push(id, images.length ? { type: 'user', text, images: images.map((i) => `data:${i.mediaType};base64,${i.data}`) } : { type: 'user', text });
    this.setBusy(id, true);
    proc.send(text, images);
  }

  interrupt(id: string): void {
    this.meta(id);
    this.live.get(id)?.proc?.interrupt();
  }

  // ExitPlanMode: mode = the mode to continue in after approving; message = feedback when the plan is sent back.
  answer(id: string, requestId: string, allow: boolean, always = false, o: { mode?: unknown; message?: unknown } = {}): boolean {
    const m = this.meta(id);
    const mode = o.mode === undefined || o.mode === null ? undefined : String(o.mode);
    if (mode !== undefined && !MODES.includes(mode)) throw new Error(`mode phải là ${MODES.join(' | ')}`);
    const message = typeof o.message === 'string' && o.message.trim() ? o.message.trim().slice(0, 4000) : undefined;
    const ok = !!this.live.get(id)?.proc?.answer(requestId, allow, { mode: allow ? mode : undefined, message });
    if (!ok) return false;
    // "Always allow" saves the rule the permission event carried; later matching requests are answered by onEvent.
    const req = this.liveOf(id).events.find((e) => e.type === 'permission' && e.requestId === requestId);
    const rule = allow && always && req?.type === 'permission' ? req.rule : undefined;
    if (rule && !m.allow?.includes(rule)) {
      m.allow = [...(m.allow ?? []), rule];
      this.save();
    }
    this.push(id, rule ? { type: 'permission_answered', requestId, allow, rule } : { type: 'permission_answered', requestId, allow });
    return true;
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

  // Ends every claude process; resolves once all are gone (at most ~3s, then SIGTERM did it).
  shutdown(): Promise<void> {
    for (const c of this.clients) c.end();
    return Promise.all([...this.live.values()].map((l) => l.proc?.close(true))).then(() => {});
  }

  api: Api = async (req, res) => {
    const m = req.path.match(/^\/api\/chats\/([\w-]+)(?:\/(messages|interrupt|permission|open|unpin|model|effort|mode|profile|title))?$/);
    if (req.method === 'GET' && req.path === '/api/state') return json(res, 200, this.state());
    if (req.method === 'GET' && req.path === '/api/usage') {
      const list = await this.usage();
      return json(res, 200, { switchAt: this.switchAt, switchAtFixed: this.opts.switchAt !== undefined, usage: list.map((u) => ({ name: u.name, state: u.state, fiveHour: u.fiveHour?.pct, sevenDay: u.sevenDay?.pct, resetsAt: u.fiveHour?.resetsAt ?? null })) });
    }
    if (req.method === 'POST' && req.path === '/api/settings') {
      try {
        return json(res, 200, { switchAt: this.setSwitchAt(req.body?.switchAt) });
      } catch (e: any) {
        return json(res, 400, { error: String(e?.message ?? e) });
      }
    }
    if (req.method === 'GET' && req.path === '/api/events') return this.subscribe(res);
    if (req.method === 'POST' && req.path === '/api/chats') return json(res, 201, await this.create(req.body));
    if (req.method === 'GET' && req.path === '/api/commands') return json(res, 200, this.commands(req.query.get('folder') ?? ''));
    if (req.method === 'GET' && req.path === '/api/sessions') return json(res, 200, { sessions: this.sessions() });
    if (req.method === 'POST' && req.path === '/api/chats/import') {
      try {
        const r = await this.importSession(req.body?.sessionId);
        return json(res, r.created ? 201 : 200, r.chat);
      } catch (e: any) {
        return json(res, 400, { error: String(e?.message ?? e) });
      }
    }
    if (!m) return;
    const [, id, action] = m;
    try {
      if (req.method === 'POST' && action === 'messages') return (this.send(id, String(req.body?.text ?? ''), parseImages(req.body?.images)), json(res, 202, { ok: true }));
      if (req.method === 'POST' && action === 'unpin') return (this.unpin(id), json(res, 200, { ok: true }));
      if (req.method === 'POST' && action === 'model') return (this.setModel(id, req.body?.model), json(res, 200, { ok: true }));
      if (req.method === 'POST' && action === 'effort') return (this.setEffort(id, req.body?.effort), json(res, 200, { ok: true }));
      if (req.method === 'POST' && action === 'mode') return (this.setMode(id, req.body?.mode), json(res, 200, { ok: true }));
      if (req.method === 'POST' && action === 'profile') return (this.setProfile(id, req.body?.profile), json(res, 200, { ok: true }));
      if (req.method === 'POST' && action === 'title') return json(res, 200, { title: this.setTitle(id, req.body?.title) });
      if (req.method === 'POST' && action === 'open') return (this.open(id), json(res, 200, { ok: true }));
      if (req.method === 'POST' && action === 'interrupt') return (this.interrupt(id), json(res, 202, { ok: true }));
      if (req.method === 'POST' && action === 'permission') {
        const ok = this.answer(id, String(req.body?.requestId), req.body?.allow === true, req.body?.always === true, { mode: req.body?.mode, message: req.body?.message });
        return json(res, ok ? 200 : 409, { ok });
      }
      if (req.method === 'DELETE' && !action) return (this.close(id), json(res, 200, { ok: true }));
    } catch (e: any) {
      return json(res, e?.status ?? 400, { error: String(e?.message ?? e) });
    }
  };
}
