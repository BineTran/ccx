import type { Usage, Win } from './usage.ts';
import { lockingWindow } from './usage.ts';
import { lang, t } from './i18n.ts';

let color = (!!process.stdout.isTTY && !process.env.NO_COLOR) || !!process.env.FORCE_COLOR;

export function setColor(on: boolean): void {
  color = on;
}

const sgr = (code: string) => (s: string | number) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const green = sgr('32');
export const yellow = sgr('33');
export const red = sgr('31');
export const cyan = sgr('36');
export const magenta = sgr('35');
export const dim = sgr('90');
export const bold = sgr('1');
export const inverse = sgr('41;97');

export const OK = () => green('✓');
export const FAIL = () => red('✗');
export const WARN = () => yellow('!');

const ANSI = /\x1b\[[0-9;]*m/g;
export const visibleLength = (s: string) => s.replace(ANSI, '').length;
export const pad = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - visibleLength(s)));
export const lpad = (s: string, n: number) => ' '.repeat(Math.max(0, n - visibleLength(s))) + s;

export const level = (p: number) => (p >= 85 ? red : p >= 60 ? yellow : green);

export function bar(p: number, width = 10): string {
  const full = Math.max(0, Math.min(width, Math.round((p / 100) * width)));
  return level(p)('█'.repeat(full)) + dim('░'.repeat(width - full));
}

export const pct = (p: number) => level(p)(lpad(`${p}%`, 4));

const two = (n: number) => String(n).padStart(2, '0');
const WEEKDAYS_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtClock(t: number | string | Date): string {
  const d = new Date(Math.round(new Date(t).getTime() / 60_000) * 60_000);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

// Same day -> "14:20"; tomorrow -> "mai 04:20" / "tmr 04:20"; otherwise "T4 29/10" / "Thu 29 Oct".
export function fmtReset(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '—';
  const d = new Date(Math.round(new Date(iso).getTime() / 60_000) * 60_000);
  if (d.toDateString() === now.toDateString()) return fmtClock(d);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return `${t('mai', 'tmr')} ${fmtClock(d)}`;
  if (lang() === 'en') return `${WEEKDAYS_EN[d.getDay()]} ${d.getDate()} ${MONTHS_EN[d.getMonth()]}`;
  return `${WEEKDAYS_VI[d.getDay()]} ${two(d.getDate())}/${two(d.getMonth() + 1)}`;
}

export function fmtDur(ms: number): string {
  const min = Math.max(0, Math.round(Math.abs(ms) / 60_000));
  const [m, hr, day] = lang() === 'vi' ? ['phút', 'giờ', 'ngày'] : ['min', 'h', 'days'];
  if (min < 60) return `${min} ${m}`;
  const h = Math.floor(min / 60);
  if (h < 3 && min % 60) return `${h} ${hr} ${min % 60} ${m}`;
  if (h < 48) return `${h} ${hr}`;
  return `${Math.round(h / 24)} ${day}`;
}

// ---------- usage table ----------

export interface Marks {
  def: string;
  tab?: string;
}

export function mark(name: string, m: Marks): string {
  return (name === m.def ? yellow('★') : ' ') + (name === m.tab ? cyan('●') : ' ');
}

function winCell(w: Win | undefined, resetWidth: number, now: Date): string {
  if (!w) return pad(dim('  —'), 19 + resetWidth);
  return `${bar(w.pct)} ${pct(w.pct)}${dim('  ↻ ' + pad(fmtReset(w.resetsAt, now), resetWidth))}`;
}

function shortWin(w: Win | undefined): string {
  return w ? `${bar(w.pct, 4)} ${pct(w.pct)}` : dim('  —');
}

export function usageRow(u: Usage, m: Marks, nameW: number, now = new Date()): string {
  const head = mark(u.name, m) + ' ' + pad(bold(u.name), nameW) + pad(dim(u.plan), 9);
  switch (u.state) {
    case 'ok':
      return head + winCell(u.fiveHour, 10, now) + '  ' + winCell(u.sevenDay, 10, now) + '  ' + shortWin(u.opus7d);
    case 'locked': {
      const lw = lockingWindow(u);
      const reset = lw?.win.resetsAt;
      const left = fmtDur(new Date(reset ?? 0).getTime() - now.getTime());
      const when = reset ? dim(t(` · mở lại ${fmtReset(reset, now)} (còn ${left})`, ` · reopens ${fmtReset(reset, now)} (in ${left})`)) : '';
      return head + inverse('LOCKED') + red(t(` hết quota ${lw?.label ?? ''}`, ` ${lw?.label ?? ''} limit reached`)) + when;
    }
    case 'stale': {
      const ago = u.tokenExpiresAt
        ? t(` · token hết hạn ${fmtDur(now.getTime() - u.tokenExpiresAt)} trước`, ` · token expired ${fmtDur(now.getTime() - u.tokenExpiresAt)} ago`)
        : '';
      const nums = `5h ${u.last?.fiveHour?.pct ?? '—'}% · 7d ${u.last?.sevenDay?.pct ?? '—'}%`;
      const last = u.last ? t(` · số cũ lúc ${fmtClock(u.last.fetchedAt)}: ${nums}`, ` · last seen ${fmtClock(u.last.fetchedAt)}: ${nums}`) : '';
      return head + yellow('stale') + dim(ago + last);
    }
    case 'relogin':
      return head + red(t('cần đăng nhập lại', 'login expired')) + dim(` · ccx add ${u.name}`);
    case 'nologin':
      return head + red(t('chưa đăng nhập', 'not logged in')) + dim(` · ccx add ${u.name}`);
    case 'denied':
      return head + red(t('không đọc được Keychain', 'cannot read Keychain'));
    case 'na':
      return head + red('n/a') + dim(` · ${u.error ?? ''}`);
  }
}

export function usageTable(list: Usage[], m: Marks, now = new Date()): string {
  const nameW = Math.max(7, ...list.map((u) => u.name.length + 1));
  const header = dim('   ' + pad('', nameW) + pad('', 9) + pad(t('5 GIỜ', '5 HOURS'), 31) + pad(t('7 NGÀY', '7 DAYS'), 31) + 'OPUS 7D');
  return [header, ...list.map((u) => usageRow(u, m, nameW, now))].join('\n');
}

export function runningLine(counts: Record<string, number>): string {
  const parts = Object.entries(counts).map(([n, c]) => `${n} ×${c}`);
  return parts.length ? dim(t('Đang chạy: ', 'Running: ')) + parts.join(dim(' · ')) : dim(t('Không có session claude nào đang chạy', 'No claude sessions running'));
}

// ---------- statusline ----------

export function statusline(u: Usage | undefined, name: string, alt: Usage | undefined, now = new Date()): string {
  if (!u) return bold(name);
  const sep = dim(' · ');
  switch (u.state) {
    case 'ok': {
      const parts = [bold(name)];
      if (u.fiveHour) parts.push(`5h ${level(u.fiveHour.pct)(u.fiveHour.pct + '%')}`);
      if (u.sevenDay) parts.push(`7d ${level(u.sevenDay.pct)(u.sevenDay.pct + '%')}`);
      if (u.fiveHour?.resetsAt) parts.push(dim(`↻ ${fmtReset(u.fiveHour.resetsAt, now)}`));
      if ((u.fiveHour?.pct ?? 0) >= 85 && alt && alt.name !== name) parts.push(cyan(`ccx use --auto → ${alt.name}`));
      return parts.join(sep);
    }
    case 'locked': {
      const reset = lockingWindow(u)?.win.resetsAt;
      const parts = [bold(name), inverse('LOCKED')];
      if (reset) parts.push(dim(t(`mở lại ${fmtReset(reset, now)}`, `reopens ${fmtReset(reset, now)}`)));
      if (alt && alt.name !== name) parts.push(cyan(`cx ${alt.name}`));
      return parts.join(sep);
    }
    case 'stale':
      return [bold(name), yellow('stale'), ...(u.last?.fiveHour ? [dim(t(`số cũ 5h ${u.last.fiveHour.pct}%`, `last 5h ${u.last.fiveHour.pct}%`))] : []), cyan(`ccx refresh ${name}`)].join(sep);
    default:
      return [bold(name), red(u.state === 'na' ? 'n/a' : u.state)].join(sep);
  }
}

// ---------- SwiftBar ----------

function sbEscape(s: string): string {
  return s.replace(/\|/g, '¦');
}

export function swiftbar(list: Usage[], def: string, running: Record<string, number>, ccxBin: string, now = new Date()): string {
  const cur = list.find((u) => u.name === def);
  const hot = cur && (cur.state === 'locked' || (cur.fiveHour?.pct ?? 0) >= 85);
  const title = !cur ? `◉ ${def}` : cur.state === 'ok' ? `◉ ${def} ${cur.fiveHour?.pct ?? 0}%` : `◉ ${def} ${cur.state === 'locked' ? 'LOCKED' : cur.state}`;
  const run = (args: string[], extra = 'terminal=false refresh=true') =>
    `bash="${ccxBin}" ${args.map((a, i) => `param${i + 1}=${a}`).join(' ')} ${extra}`;
  const best = list
    .filter((u) => u.state === 'ok' && (u.sevenDay?.pct ?? 0) < 90)
    .sort((a, b) => (a.fiveHour?.pct ?? 0) - (b.fiveHour?.pct ?? 0))[0];

  const lines = [`${title} | font=Menlo size=12${hot ? ' color=#ff6b6b' : ''}`, '---'];
  lines.push(t(`Mặc định: ${def} · bấm account để đổi`, `Default: ${def} · click an account to switch`) + ' | size=11 color=gray');
  for (const u of list) {
    const check = u.name === def ? 'checked=true' : '';
    const label = `${u.name.padEnd(8)}${u.plan.padEnd(8)}`;
    if (u.state === 'ok') {
      const f = u.fiveHour?.pct ?? 0;
      const s = u.sevenDay?.pct ?? 0;
      const blocks = '█'.repeat(Math.round(f / 12.5)).padEnd(8, '░');
      lines.push(sbEscape(`${label}5h ${blocks} ${String(f).padStart(3)}%   7d ${String(s).padStart(3)}%`) + ` | font=Menlo size=12 ${check} ${run(['use', u.name])}`);
    } else if (u.state === 'stale') {
      lines.push(sbEscape(`${label}stale — ${t('bấm để làm mới', 'click to refresh')}`) + ` | font=Menlo size=12 color=#b7791f ${check} ${run(['refresh', u.name])}`);
    } else {
      const text = u.state === 'locked' ? `LOCKED · ${t('mở lại', 'reopens')} ${fmtReset(lockingWindow(u)?.win.resetsAt, now)}` : u.state;
      lines.push(sbEscape(`${label}${text}`) + ` | font=Menlo size=12 color=#c53030 ${check} ${run(['use', u.name])}`);
    }
  }
  lines.push('---');
  if (best) lines.push(`Auto pick → ${best.name} | ${run(['use', '--auto'])}`);
  lines.push(t('Mở tab với', 'Open tab with'));
  for (const u of list) lines.push(`--${u.name} | ${run(['tab', u.name], 'terminal=false')}`);
  lines.push(`${t('Làm mới tất cả', 'Refresh all')} | ${run(['usage', '--refresh', '--quiet'])}`);
  lines.push('---');
  lines.push(t('Desktop app: đổi account trong app', 'Desktop app: switch account inside the app') + ' | color=gray');
  lines.push(`ccx doctor… | ${run(['doctor'], 'terminal=true')}`);
  const runs = Object.entries(running).map(([n, c]) => `${n} ×${c}`).join(', ');
  lines.push(t(`Cập nhật ${fmtClock(now)}${runs ? ` · đang chạy: ${runs}` : ''}`, `Updated ${fmtClock(now)}${runs ? ` · running: ${runs}` : ''}`) + ' | size=11 color=gray');
  return lines.join('\n');
}
