// Spike for ccx chat: can one `claude -p` process per pane give us a Claude-chat-like UI?
// Usage: node spike/chat/probe.ts <1|2|3|4|5>
// Each run writes raw events to spike/chat/out/<label>.jsonl. Uses Haiku and tiny prompts.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { findProfile } from '../../src/profiles.ts';
import { claudeEnv } from '../../src/env.ts';

const CLAUDE = '/opt/homebrew/bin/claude';
const HERE = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(HERE, 'out');
const WORK = path.join(HERE, 'work'); // pane folders live here
fs.mkdirSync(OUT, { recursive: true });

type Ev = Record<string, any>;

class Chat {
  proc: ChildProcessWithoutNullStreams;
  t0 = Date.now();
  events: { t: number; e: Ev }[] = [];
  waiters: { pred: (e: Ev) => boolean; resolve: (e: Ev) => void }[] = [];
  log: fs.WriteStream;
  exited: Promise<number | null>;

  label: string;

  constructor(label: string, profile: string, cwd: string, extra: string[] = []) {
    this.label = label;
    const p = findProfile(profile);
    if (!p) throw new Error(`no profile ${profile}`);
    fs.mkdirSync(cwd, { recursive: true });
    const args = [
      '-p', '--model', 'haiku',
      '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--include-partial-messages', '--replay-user-messages', '--verbose',
      '--permission-prompts', 'host',
      ...extra,
    ];
    this.log = fs.createWriteStream(path.join(OUT, `${label}.jsonl`));
    this.proc = spawn(CLAUDE, args, { cwd, env: claudeEnv(p) });
    this.proc.stderr.on('data', (d) => this.log.write(JSON.stringify({ stderr: String(d) }) + '\n'));
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let e: Ev;
      try { e = JSON.parse(line); } catch { e = { raw: line }; }
      const t = Date.now() - this.t0;
      this.events.push({ t, e });
      this.log.write(JSON.stringify({ t, ...e }) + '\n');
      for (const w of [...this.waiters]) if (w.pred(e)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(e); }
    });
    this.exited = new Promise((r) => this.proc.on('exit', (code) => r(code)));
  }

  write(obj: Ev) { this.proc.stdin.write(JSON.stringify(obj) + '\n'); }
  say(text: string) { this.write({ type: 'user', message: { role: 'user', content: text } }); }
  until(pred: (e: Ev) => boolean, ms = 90_000): Promise<Ev> {
    const hit = this.events.find((x) => pred(x.e));
    if (hit) return Promise.resolve(hit.e);
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); reject(new Error(`${this.label}: timeout`)); } }, ms);
    });
  }
  nextResult(after = this.events.length) {
    return this.until((e) => e.type === 'result' && this.events.findIndex((x) => x.e === e) >= after);
  }
  async close() { this.proc.stdin.end(); const c = await Promise.race([this.exited, new Promise((r) => setTimeout(() => r('still running'), 15_000))]); this.log.end(); return c; }
}

const isDelta = (e: Ev) => e.type === 'stream_event' && e.event?.type === 'content_block_delta' && e.event?.delta?.type === 'text_delta';
const text = (c: Chat, from = 0) => c.events.slice(from).filter((x) => isDelta(x.e)).map((x) => x.e.event.delta.text).join('');
const init = (c: Chat) => c.events.find((x) => x.e.type === 'system' && x.e.subtype === 'init')?.e;
const usage = (r: Ev) => r?.usage && {
  input: r.usage.input_tokens, cache_create: r.usage.cache_creation_input_tokens,
  cache_read: r.usage.cache_read_input_tokens, output: r.usage.output_tokens,
};
const quota = (c: Chat) => {
  const w = c.events.find((x) => x.e.type === 'rate_limit_event')?.e.rate_limit_info?.unifiedWindows;
  return w && { five_hour: w.five_hour?.utilization, seven_day: w.seven_day?.utilization };
};
const types = (c: Chat) => {
  const m = new Map<string, number>();
  for (const { e } of c.events) { const k = e.type === 'stream_event' ? `stream_event/${e.event?.type}` : e.subtype ? `${e.type}/${e.subtype}` : e.type; m.set(k, (m.get(k) ?? 0) + 1); }
  return Object.fromEntries(m);
};

async function step1() {
  const c = new Chat('1-stream', 'binecs17', path.join(WORK, 's1'));
  c.say('Count from 1 to 40, one number per line, nothing else.');
  const r = await c.nextResult(0);
  const deltas = c.events.filter((x) => isDelta(x.e));
  console.log({ event_types: types(c), text_deltas: deltas.length,
    first_delta_ms: deltas[0]?.t, last_delta_ms: deltas.at(-1)?.t, result_ms: c.events.find((x) => x.e === r)?.t,
    sample_deltas: deltas.slice(0, 5).map((x) => [x.t, x.e.event.delta.text]), usage: usage(r), is_error: r.is_error });
  console.log('exit:', await c.close());
}

async function step2() {
  const a = new Chat('2-binecs17', 'binecs17', path.join(WORK, 's2-a'));
  const b = new Chat('2-work', 'work', path.join(WORK, 's2-b'));
  a.say('Reply with exactly: pane A'); b.say('Reply with exactly: pane B');
  const [ra, rb] = await Promise.all([a.nextResult(0), b.nextResult(0)]);
  for (const [c, r] of [[a, ra], [b, rb]] as const) {
    const i = init(c);
    const first = c.events.find((x) => isDelta(x.e))?.t;
    console.log(c.label, { init_keys: Object.keys(i ?? {}), cwd: i?.cwd, model: i?.model, apiKeySource: i?.apiKeySource,
      session_id: i?.session_id, first_delta_ms: first, text: text(c), quota: quota(c), usage: usage(r), is_error: r.is_error });
  }
  console.log('overlap: A ran', a.events[0]?.t, '→', a.events.at(-1)?.t, 'ms; B', b.events[0]?.t, '→', b.events.at(-1)?.t, 'ms (same start)');
  console.log('exit:', await a.close(), await b.close());
}

async function step3() {
  for (const decision of ['allow', 'deny'] as const) {
    const dir = path.join(WORK, `s3-${decision}`);
    fs.rmSync(dir, { recursive: true, force: true });
    const c = new Chat(`3-perm-${decision}`, 'binecs17', dir, ['--permission-mode', 'default', '--permission-prompt-tool', 'stdio']);
    c.say(`Use the Bash tool to run exactly: touch probe-${decision}.txt  Then reply "done" or "blocked".`);
    const req = await c.until((e) => e.type === 'control_request' || (e.type === 'result'), 60_000);
    console.log(`[${decision}] first control/result event:`, JSON.stringify(req).slice(0, 600));
    if (req.type === 'control_request') {
      const input = req.request?.input;
      c.write({ type: 'control_response', response: { subtype: 'success', request_id: req.request_id,
        response: decision === 'allow' ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'User denied in spike' } } });
    }
    const r = await c.nextResult(0).catch((e) => ({ error: String(e) }) as Ev);
    console.log(`[${decision}] file exists:`, fs.existsSync(path.join(dir, `probe-${decision}.txt`)), 'text:', JSON.stringify(text(c)), 'result:', r.subtype ?? r.error, 'denials:', JSON.stringify(r.permission_denials ?? null));
    console.log('event types:', types(c));
    console.log('exit:', await c.close());
  }
}

async function step4() {
  const dir = path.join(WORK, 's4');
  const id = randomUUID();
  const a = new Chat('4-create-binecs17', 'binecs17', dir, ['--session-id', id]);
  a.say('Remember this code word: PELICAN-42. Also note: the user likes tea. Reply only: noted.');
  const ra = await a.nextResult(0);
  console.log('create on binecs17:', { session: init(a)?.session_id, text: text(a), usage: usage(ra) });
  console.log('exit:', await a.close());

  for (const [label, prof] of [['4-resume-same-binecs17', 'binecs17'], ['4-resume-cross-work', 'work']] as const) {
    const c = new Chat(label, prof, dir, ['--resume', id]);
    c.say('What was the code word, and what drink does the user like? Reply in one line.');
    const r = await c.nextResult(0);
    const sys = c.events.filter((x) => x.e.type === 'system').map((x) => x.e.subtype);
    console.log(label, { requested: id, init_session: init(c)?.session_id, result_session: r.session_id, system_events: sys,
      text: text(c), usage: usage(r), is_error: r.is_error });
    console.log('exit:', await c.close());
  }
}

async function step5() {
  // 5a: interrupt via control_request, then keep chatting in the same process.
  const c = new Chat('5a-interrupt', 'binecs17', path.join(WORK, 's5'));
  c.say('Count from 1 to 300, one number per line, nothing else.');
  let n = 0;
  await c.until((e) => isDelta(e) && ++n >= 6);
  const tInt = Date.now() - c.t0;
  c.write({ type: 'control_request', request_id: 'int-1', request: { subtype: 'interrupt' } });
  const r1 = await c.nextResult(0).catch((e) => ({ error: String(e) }) as Ev);
  const ack = c.events.find((x) => x.e.type === 'control_response');
  console.log('5a', { interrupt_sent_ms: tInt, ack: ack && JSON.stringify(ack.e).slice(0, 300), result: r1.subtype ?? r1.error,
    result_ms: c.events.find((x) => x.e === r1)?.t, text_len_before_stop: text(c).length, tail: JSON.stringify(text(c).slice(-20)) });
  const from = c.events.length;
  c.say('Reply with exactly: still here');
  const r2 = await c.nextResult(from).catch((e) => ({ error: String(e) }) as Ev);
  console.log('5a after interrupt:', { text: JSON.stringify(text(c, from)), result: r2.subtype ?? r2.error, same_session: r2.session_id === r1.session_id });
  console.log('exit:', await c.close());

  // 5b: SIGINT the process mid-stream, then resume the session in a new process.
  const d = new Chat('5b-sigint', 'binecs17', path.join(WORK, 's5'));
  d.say('Count from 1 to 300, one number per line, nothing else.');
  n = 0;
  await d.until((e) => isDelta(e) && ++n >= 6);
  const sid = init(d)?.session_id;
  d.proc.kill('SIGINT');
  const code = await Promise.race([d.exited, new Promise((r) => setTimeout(() => r('no exit in 10s'), 10_000))]);
  d.log.end();
  console.log('5b', { exit: code, session: sid, last_types: d.events.slice(-3).map((x) => x.e.type) });
  const e = new Chat('5b-resume', 'binecs17', path.join(WORK, 's5'), ['--resume', sid]);
  e.say('What were you doing just before this message? One line.');
  const r3 = await e.nextResult(0).catch((x) => ({ error: String(x) }) as Ev);
  console.log('5b resume:', { text: JSON.stringify(text(e)), result: r3.subtype ?? r3.error, session: r3.session_id });
  console.log('exit:', await e.close());
}

const steps: Record<string, () => Promise<void>> = { 1: step1, 2: step2, 3: step3, 4: step4, 5: step5 };
const s = process.argv[2];
if (!steps[s]) { console.error('usage: node spike/chat/probe.ts <1-5>'); process.exit(2); }
steps[s]().then(() => process.exit(0), (err) => { console.error('FAILED:', err); process.exit(1); });
