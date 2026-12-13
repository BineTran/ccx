import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { paths, tildify } from './paths.ts';
import {
  MAIN,
  SHARED_ITEMS,
  activeProfile,
  findProfile,
  getDefault,
  isValidName,
  linkShared,
  linkState,
  listProfiles,
  loadRegistry,
  mergeIntoShared,
  profileDir,
  profileForConfigDir,
  duplicateOf,
  saveIdentity,
  sameAccountGroups,
  projectSlug,
  readAccount,
  registerProfile,
  setDefault,
  suggest,
  tabProfile,
  unregisterProfile,
  writeFileAtomic,
} from './profiles.ts';
import type { MergeResult, Profile, SameAccount } from './profiles.ts';
import { KeychainDenied, MAIN_SERVICE, deleteService, listServices, planLabel, readOAuth, readRaw, writeRaw } from './keychain.ts';
import type { RawLogin } from './keychain.ts';
import { fetchIdentity, refreshIdentityOf } from './account.ts';
import { claudeEnv, insideDesktop, strippedDesktopVars } from './env.ts';
import { CACHE_TTL, autoPick, autoSkipReason, cachedUsage, collect, forgetUsage, readCache, refreshToken } from './usage.ts';
import type { Usage } from './usage.ts';
import { runningSessions } from './procs.ts';
import { lang, t } from './i18n.ts';
import { BROWSER_VALUES, loginEnv, parseBrowserFlag, pickLoginBrowser, writeOpener } from './browser.ts';
import type { BrowserChoice } from './browser.ts';
import { bindFolder, editorStatus, editors, install, readBindings, removeBindingsFor, resolveFolder, uninstall, wrapperPath, wrapperUpToDate, writeWrapper } from './vscode.ts';
import type { ChangeResult } from './vscode.ts';
import { cxGithub, fixGithubShims, githubDoctor, printGithubSection, printGithubStatus } from './commands-github.ts';
import { gh, loadGhAccounts } from './github.ts';
import { mcpDoctorLine } from './commands-mcp.ts';
import {
  FAIL,
  OK,
  WARN,
  bold,
  cyan,
  dim,
  fmtClock,
  fmtDur,
  green,
  pad,
  pct,
  red,
  runningLine,
  setColor,
  statusline,
  swiftbar,
  usageTable,
  yellow,
} from './format.ts';

export class CliError extends Error {}

const print = (...lines: string[]) => console.log(lines.join('\n'));
const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZSH_SCRIPT = path.join(PKG_ROOT, 'shell', 'ccx.zsh');
const VSCODE_WRAPPER = path.join(PKG_ROOT, 'shell', 'ccx-vscode-wrapper.sh');
const OPENER = path.join(PKG_ROOT, 'shell', 'ccx-open-private.sh');
// Executable used by SwiftBar menu items and background refreshes: the dev wrapper sets CCX_SELF,
// an npm install runs the bin symlink directly.
const CCX_BIN = process.env.CCX_SELF || path.resolve(process.argv[1]);

function requireProfile(name: string | undefined): Profile {
  if (!name) throw new CliError(t('Thiếu tên profile.', 'Missing profile name.'));
  const p = findProfile(name);
  if (p) return p;
  const names = listProfiles().map((x) => x.name);
  const hint = suggest(name, names);
  throw new CliError(
    t(`Không có profile "${name}".`, `No profile named "${name}".`) +
      (hint ? t(` Ý bạn là ${bold(hint)}?`, ` Did you mean ${bold(hint)}?`) : '') +
      '\n' +
      dim(t(`  Profile hiện có: ${names.join(', ')}`, `  Profiles: ${names.join(', ')}`)),
  );
}

function emailOf(p: Profile): string {
  return readAccount(p).email ?? '—';
}

async function confirm(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

async function withSpinner<T>(label: string, work: Promise<T>): Promise<T> {
  if (!process.stdout.isTTY) return work;
  let i = 0;
  const timer = setInterval(() => process.stdout.write(`\r${cyan(FRAMES[i++ % FRAMES.length])} ${label}`), 80);
  try {
    return await work;
  } finally {
    clearInterval(timer);
    process.stdout.write('\r\x1b[2K');
  }
}

function printMerge(name: string, item: string, res: MergeResult): void {
  const shared = cyan(tildify(path.join(paths().claude, item)));
  print(
    `  ${OK()} ` +
      t(`Gộp vào ${shared}: ${res.moved} file chuyển, ${res.same} file trùng y hệt`, `Merged into ${shared}: ${res.moved} moved, ${res.same} identical`),
  );
  if (res.conflicts.length) {
    const n = res.conflicts.length;
    print(`  ${WARN()} ` + t(`${n} file trùng tên, khác nội dung — giữ cả hai:`, `${n} files differ from the shared copy — kept both:`));
    for (const c of res.conflicts) print(dim(`      ${c.from}`), dim('        → ') + yellow(path.basename(c.to)));
    const log = path.join(paths().ccx, `merge-${name}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.log`);
    fs.appendFileSync(log, res.conflicts.map((c) => `${c.from} -> ${c.to}\n`).join(''));
    const files = yellow(`*.from-${name}.*`);
    print(
      '  ' +
        t(
          `Việc của bạn: xem các file ${files}, gộp tay vào bản gốc, thêm dòng vào MEMORY.md nếu cần.`,
          `To do: review the ${files} files, merge them into the originals by hand, add lines to MEMORY.md if needed.`,
        ),
      dim(t(`  Danh sách lưu ở ${tildify(log)}`, `  List saved to ${tildify(log)}`)),
    );
  }
  print(`  ${OK()} ${item} → ${tildify(path.join(paths().claude, item))}`);
}

// Moves real (unshared) items of a profile into ~/.claude and links them.
function absorbReal(name: string, dir: string, items: string[]): void {
  for (const item of items) {
    const where = cyan(tildify(path.join(dir, item)));
    const isDir = fs.statSync(path.join(dir, item)).isDirectory();
    const msg =
      item === 'projects'
        ? t(`${where} là thư mục thật → memory đang bị tách`, `${where} is a real directory → memory is not shared`)
        : t(`${where} là ${isDir ? 'thư mục' : 'file'} thật → không dùng chung`, `${where} is a real ${isDir ? 'directory' : 'file'} → not shared`);
    print(`${WARN()} ${msg}`);
    printMerge(name, item, mergeIntoShared(name, dir, item));
  }
}

// ---------- list ----------

function loginCell(p: Profile): { plan: string; text: string } {
  const notLogged = { plan: '—', text: red(t('chưa đăng nhập', 'not logged in')) };
  if (!p.service) return notLogged;
  try {
    const o = readOAuth(p.service);
    if (!o) return notLogged;
    const now = Date.now();
    if (o.expiresAt > now) {
      const left = fmtDur(o.expiresAt - now);
      return { plan: planLabel(o), text: green('ok') + dim(t(` · token còn ${left}`, ` · token valid for ${left}`)) };
    }
    if (o.refreshTokenExpiresAt && o.refreshTokenExpiresAt <= now) return { plan: planLabel(o), text: red(t('cần đăng nhập lại', 'login expired')) };
    const ago = fmtDur(now - o.expiresAt);
    return { plan: planLabel(o), text: yellow('stale') + dim(t(` · token hết hạn ${ago} trước`, ` · token expired ${ago} ago`)) };
  } catch {
    return { plan: '—', text: red(t('không đọc được Keychain', 'cannot read Keychain')) };
  }
}

export async function cmdList(): Promise<number> {
  const profiles = listProfiles();
  await Promise.all(profiles.map(refreshIdentityOf));
  const def = getDefault();
  const tab = tabProfile();
  const rows = profiles.map((p) => ({ p, email: emailOf(p), ...loginCell(p) }));
  const groups = sameAccountGroups(rows.map((r) => ({ name: r.p.name, email: r.email, uuid: readAccount(r.p).uuid })));
  const nameW = Math.max(9, ...profiles.map((p) => p.name.length + 2));
  const emailW = Math.max(9, ...rows.map((r) => r.email.length + 2));
  print('   ' + dim(pad('PROFILE', nameW) + pad('ACCOUNT', emailW) + pad('PLAN', 9) + 'LOGIN'));
  for (const r of rows) {
    const mk = (r.p.name === def ? yellow('★') : ' ') + (r.p.name === tab ? cyan('●') : ' ');
    const others = groups.find((g) => g.names.includes(r.p.name))?.names.filter((n) => n !== r.p.name) ?? [];
    const dup = others.length ? yellow(t(` · trùng ${others.join(', ')}`, ` · same as ${others.join(', ')}`)) : '';
    print(`${mk} ${pad(bold(r.p.name), nameW)}${pad(r.email, emailW)}${pad(r.plan, 9)}${r.text}${dup}`);
  }
  print('');
  for (const g of groups) printSameAccount(g);
  if (profiles.length === 1) {
    print(t('Mới có 1 account. Thêm account:  ', 'Only 1 account so far. Add one:  ') + cyan(t('ccx add <tên>', 'ccx add <name>')) + dim(t('   vd: ccx add work', '   e.g. ccx add work')));
  }
  print(dim(t('★ mặc định (ccx use)   ● profile của tab này (cx)', '★ default (ccx use)   ● this tab (cx)')));
  if (insideDesktop() && process.env.CLAUDE_CODE_USER_EMAIL) {
    const email = process.env.CLAUDE_CODE_USER_EMAIL;
    const same = rows.find((r) => r.email === email)?.p.name;
    const eq = same ? ` = ${same}` : '';
    print(dim(t(`Desktop app (Code tab): ${email}${eq} · đổi account trong app`, `Desktop app (Code tab): ${email}${eq} · switch account inside the app`)));
  } else {
    print(dim(t('Desktop app (Code tab): dùng login riêng của app · đổi account trong app', 'Desktop app (Code tab): uses its own login · switch account inside the app')));
  }
  printGithubSection({ heading: true });
  return 0;
}

function printSameAccount(g: SameAccount): void {
  print(
    `${WARN()} ` +
      t(`${g.names.map((n) => bold(n)).join(', ')} cùng một account (${g.email}) → chung quota 5 giờ / 7 ngày, đổi qua lại không có thêm quota.`, `${g.names.map((n) => bold(n)).join(', ')} are the same account (${g.email}) → one shared 5-hour / 7-day quota; switching between them gains nothing.`),
    dim(t(`  Bỏ bớt: ccx remove ${g.names[g.names.length - 1]} · hoặc gắn account khác: ccx login ${g.names[g.names.length - 1]} --email <email khác>`, `  Drop one: ccx remove ${g.names[g.names.length - 1]} · or use another account: ccx login ${g.names[g.names.length - 1]} --email <other email>`)),
  );
}

// ---------- add / remove ----------

function nextSteps(name: string): void {
  print(
    '',
    t('Dùng ngay trong tab này:  ', 'Use it in this tab:   ') + cyan(`cx ${name}`),
    t('Đặt làm mặc định:         ', 'Make it the default:  ') + cyan(`ccx use ${name}`),
  );
}

function isLoggedIn(p: Profile): boolean {
  try {
    return !!(p.service && readOAuth(p.service));
  } catch {
    return false;
  }
}

interface LoginResult {
  ok: boolean;
  service: string | null;
  email?: string;
  // Set when the account chosen in the browser already belongs to this profile; the login was not kept.
  duplicateOf?: string;
}

function readOauthAccount(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).oauthAccount;
  } catch {
    return undefined;
  }
}

function writeOauthAccount(file: string, value: unknown): void {
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (value === undefined) delete cfg.oauthAccount;
    else cfg.oauthAccount = value;
    writeFileAtomic(file, JSON.stringify(cfg, null, 2) + '\n');
  } catch {}
}

// Reads --browser (or CCX_BROWSER) and validates it before anything is created.
function loginBrowser(args: string[]): { choice: BrowserChoice; rest: string[] } {
  const { browser, rest } = parseBrowserFlag(args);
  try {
    return { choice: pickLoginBrowser(browser ?? process.env.CCX_BROWSER), rest };
  } catch {
    throw new CliError(t(`--browser chỉ nhận: ${BROWSER_VALUES.join(', ')}`, `--browser accepts: ${BROWSER_VALUES.join(', ')}`));
  }
}

function printLoginIntro(p: Profile, choice: BrowserChoice): void {
  const who = bold(p.name);
  const swap = dim(t('  Đổi trình duyệt: --browser chrome|edge|firefox|default|none', '  Other browser: --browser chrome|edge|firefox|default|none'));
  if (choice.kind === 'chromium' || choice.kind === 'firefox') {
    print(
      `${cyan('→')} ` + t(`Mở cửa sổ ${choice.window} của ${choice.name} để đăng nhập account cho profile ${who}…`, `Opening a ${choice.name} ${choice.window} window to log in the account for profile ${who}…`),
      dim(
        t(
          `  Đăng nhập claude.ai bằng account bạn muốn gắn cho ${p.name} (cửa sổ ẩn danh không dính account đang mở ở trình duyệt thường).`,
          `  Sign in to claude.ai with the account you want for ${p.name} (a private window ignores the account signed in in your usual browser).`,
        ),
      ),
      swap,
    );
  } else if (choice.kind === 'none') {
    if (choice.name) print(`${WARN()} ` + t(`Không tìm thấy ${choice.name} trong /Applications.`, `${choice.name} not found in /Applications.`));
    print(
      `${cyan('→')} ` +
        t(`Không tự mở trình duyệt. Mở link bên dưới trong một cửa sổ ẩn danh để đăng nhập account cho profile ${who}.`, `Not opening a browser. Open the link below in a private window to log in the account for profile ${who}.`),
      swap,
    );
  } else {
    print(
      `${cyan('→')} ` + t(`Mở trình duyệt mặc định để đăng nhập account cho profile ${who}…`, `Opening your default browser to log in the account for profile ${who}…`),
      dim(t('  Trình duyệt dùng account đang đăng nhập trên claude.ai; account khác thì đăng xuất trên web trước.', '  The browser uses the account signed in on claude.ai; sign out on the web first for another account.')),
    );
  }
  print(dim(t('  (output bên dưới là của Claude Code)', '  (output below comes from Claude Code)')));
}

// Runs `claude auth login` for a profile. For non-main profiles the Keychain entry it creates is found
// by comparing the Keychain before and after, then recorded in the registry.
async function runLogin(p: Profile, extra: string[], choice: BrowserChoice): Promise<LoginResult> {
  printLoginIntro(p, choice);
  if (choice.kind !== 'default') writeOpener(OPENER);
  const before = p.isMain ? null : new Set(listServices());
  // What to put back if the new login turns out to be an account another profile already has.
  let oldRaw: RawLogin | null = null;
  try {
    oldRaw = p.service ? readRaw(p.service) : null;
  } catch {}
  const oldAccount = readOauthAccount(p.configFile);
  const r = spawnSync('claude', ['auth', 'login', ...extra], { stdio: 'inherit', env: { ...claudeEnv(p), ...loginEnv(choice) } });
  let service = p.service;
  if (before) {
    const fresh = listServices().filter((s) => !before.has(s));
    if (fresh.length > 1) print(`${WARN()} ` + t(`Có ${fresh.length} Keychain entry mới, dùng ${fresh[0]}`, `${fresh.length} new Keychain entries, using ${fresh[0]}`));
    service = fresh[0] ?? p.service;
    registerProfile(p.name, service ?? null);
  }
  const ok = r.status === 0 && isLoggedIn({ ...p, service });
  if (!ok) return { ok: false, service };
  forgetUsage(p.name);

  const o = readOAuth(service!);
  const id = o ? await fetchIdentity(o.accessToken) : null;
  if (id && o) {
    const others = listProfiles().filter((x) => x.name !== p.name);
    await Promise.all(others.map(refreshIdentityOf));
    const dup = duplicateOf({ email: id.email, uuid: id.uuid }, others.map((x) => ({ name: x.name, ...readAccount(x) })));
    if (dup) {
      if (oldRaw && service) writeRaw(service, oldRaw);
      else if (service) deleteService(service);
      writeOauthAccount(p.configFile, oldAccount);
      if (!oldRaw && before) registerProfile(p.name, p.service);
      return { ok: false, service: oldRaw ? service : p.service, email: id.email, duplicateOf: dup };
    }
    saveIdentity(p.name, { ...id, tokenExpiresAt: o.expiresAt });
  }
  return { ok: true, service, email: id?.email ?? emailOf(p) };
}

function printLoggedIn(p: Profile, res: LoginResult): void {
  let plan = '—';
  try {
    plan = planLabel(readOAuth(res.service!));
  } catch {}
  print(
    `${OK()} ${t('Đăng nhập         ', 'Logged in         ')} ${res.email ?? '—'} ${dim(`(${plan})`)}`,
    `${OK()} ${t('Keychain          ', 'Keychain          ')} ${dim(res.service ?? '—')}`,
  );
}

// Not an error: the login is simply not kept, and the profile stays as it was.
function printDuplicate(p: Profile, res: LoginResult, previous?: string): void {
  print(
    `${cyan('ℹ')} ` + t(`Account ${bold(res.email ?? '—')} đã có ở profile ${bold(res.duplicateOf!)} → không gắn vào ${bold(p.name)}.`, `Account ${bold(res.email ?? '—')} is already in profile ${bold(res.duplicateOf!)} → not attached to ${bold(p.name)}.`),
    previous ? dim(t(`  ${p.name} giữ nguyên login cũ (${previous}).`, `  ${p.name} keeps its previous login (${previous}).`)) : dim(t(`  ${p.name} chưa có login.`, `  ${p.name} has no login.`)),
    dim(t(`  Dùng account đó: cx ${res.duplicateOf} · account khác cho ${p.name}: chọn account khác trên claude.ai rồi ccx login ${p.name}`, `  Use that account: cx ${res.duplicateOf} · another account for ${p.name}: pick a different one on claude.ai, then ccx login ${p.name}`)),
  );
}

export async function cmdAdd(args: string[]): Promise<number> {
  const name = args[0];
  if (!name) throw new CliError(t('Cách dùng: ccx add <tên> [--email <email>]', 'Usage: ccx add <name> [--email <email>]'));
  if (name === MAIN) throw new CliError(t('"main" là ~/.claude có sẵn, không cần thêm. Đăng nhập lại: ccx login main', '"main" is your existing ~/.claude; nothing to add. To log in again: ccx login main'));
  if (!isValidName(name)) throw new CliError(t('Tên chỉ gồm chữ, số, "-" hoặc "_" (tối đa 32 ký tự).', 'Names may contain letters, digits, "-" or "_" (max 32 characters).'));

  const { choice, rest } = loginBrowser(args.slice(1));
  const dir = profileDir(name);
  const existed = fs.existsSync(dir);
  const prev = loadRegistry().profiles[name];
  const profile: Profile = { name, dir, configFile: path.join(dir, '.claude.json'), service: prev?.service ?? null, isMain: false };

  // `add` is for new accounts; an existing logged-in profile is changed with login/logout instead.
  if (prev && isLoggedIn(profile)) {
    throw new CliError(
      t(`Profile ${bold(name)} đã có và đang đăng nhập (${emailOf(profile)}).`, `Profile ${bold(name)} already exists and is logged in (${emailOf(profile)}).`) +
        '\n' +
        t(`  Đăng nhập lại / đổi account: ${cyan(`ccx login ${name}`)}`, `  Log in again / switch account: ${cyan(`ccx login ${name}`)}`) +
        '\n' +
        t(`  Thêm một account khác: dùng tên khác, vd ${cyan(`ccx add ${name}2`)}`, `  Add another account: pick another name, e.g. ${cyan(`ccx add ${name}2`)}`),
    );
  }

  fs.mkdirSync(dir, { recursive: true });
  const verb = existed ? t('Dùng lại thư mục', 'Reusing folder ') : t('Tạo profile     ', 'Created profile');
  print(`${OK()} ${verb}   ${cyan(tildify(dir))}`);
  const linked = linkShared(dir);
  absorbReal(name, dir, linked.real);
  const after = linkShared(dir);
  print(
    `${OK()} ` + t(`Liên kết dùng chung từ ${cyan('~/.claude')}`, `Linked shared items from ${cyan('~/.claude')}`),
    dim('    ' + after.linked.map((i) => (i.includes('.') ? i : i + '/')).join('  ')),
  );

  const res = await runLogin(profile, rest, choice);
  if (res.duplicateOf) {
    printDuplicate(profile, res);
    if (!existed) {
      fs.rmSync(dir, { recursive: true, force: true });
      unregisterProfile(name);
      print(dim(t(`  Profile ${name} không được tạo.`, `  Profile ${name} was not created.`)));
    }
    return 0;
  }
  if (!res.ok) {
    print(
      `${FAIL()} ` + t('Đăng nhập bị huỷ hoặc không thành công', 'Login was cancelled or failed'),
      t(`  Profile ${bold(name)} vẫn được giữ, chưa có login.`, `  Profile ${bold(name)} is kept, without a login.`),
      t('  Thử lại:  ', '  Retry:   ') + cyan(`ccx login ${name}`),
      t('  Bỏ:       ', '  Remove:  ') + cyan(`ccx remove ${name}`),
    );
    return 1;
  }
  printLoggedIn(profile, res);
  print(`${OK()} ${t('Memory dùng chung ', 'Shared memory     ')} ${dim('projects/ → ~/.claude/projects')}`);
  nextSteps(name);
  return 0;
}

export async function cmdLogin(args: string[]): Promise<number> {
  const p = requireProfile(args[0]);
  const { choice, rest } = loginBrowser(args.slice(1));
  if (!p.isMain) {
    fs.mkdirSync(p.dir, { recursive: true });
    linkShared(p.dir);
  }
  const before = isLoggedIn(p) ? { loggedIn: true, email: emailOf(p) } : { loggedIn: false, email: undefined };
  if (before.loggedIn) {
    print(dim(t(`Profile ${p.name} đang đăng nhập ${before.email ?? '—'} — đăng nhập lại sẽ thay login này.`, `Profile ${p.name} is logged in as ${before.email ?? '—'} — logging in again replaces it.`)));
  }
  const res = await runLogin(p, rest, choice);
  if (res.duplicateOf) {
    printDuplicate(p, res, before.loggedIn ? emailOf(p) : undefined);
    return 0;
  }
  if (!res.ok) {
    print(
      `${FAIL()} ` + t('Đăng nhập bị huỷ hoặc không thành công', 'Login was cancelled or failed'),
      before.loggedIn ? dim(t(`  Login cũ (${before.email}) vẫn giữ nguyên.`, `  The previous login (${before.email}) is unchanged.`)) : '',
    );
    return 1;
  }
  printLoggedIn(p, res);
  if (before.email && res.email && before.email !== res.email) {
    print(`${WARN()} ` + t(`Profile ${bold(p.name)} đã đổi account: ${before.email} → ${res.email}`, `Profile ${bold(p.name)} switched account: ${before.email} → ${res.email}`));
  }
  return 0;
}

export function cmdLogout(args: string[]): number {
  const p = requireProfile(args[0]);
  if (!p.service || !isLoggedIn(p)) {
    print(dim(t(`Profile ${p.name} chưa đăng nhập, không cần đăng xuất.`, `Profile ${p.name} is not logged in; nothing to do.`)));
    return 0;
  }
  const email = emailOf(p);
  const running = runningSessions()[p.name] ?? 0;
  const r = spawnSync('claude', ['auth', 'logout'], { env: claudeEnv(p), encoding: 'utf8' });
  // Fall back to deleting the entry ourselves if Claude Code left it behind.
  if (isLoggedIn(p)) deleteService(p.service);
  if (isLoggedIn(p)) {
    throw new CliError(t(`Không đăng xuất được ${p.name}: `, `Could not log out ${p.name}: `) + ((r.stderr ?? '').trim() || `exit ${r.status}`));
  }
  forgetUsage(p.name);
  print(`${OK()} ` + t(`Đã đăng xuất ${bold(p.name)} (${email})`, `Logged out ${bold(p.name)} (${email})`));
  if (running) {
    print(
      `${WARN()} ` +
        t(`${running} session claude đang chạy bằng account này sẽ lỗi đăng nhập — thoát rồi mở lại sau khi đăng nhập.`, `${running} running claude session(s) on this account will hit login errors — restart them after logging in.`),
    );
  }
  if (p.isMain) {
    print(dim(t('  main là ~/.claude: tab chưa ghim, VS Code và mọi chỗ dùng mặc định main cần đăng nhập lại. Desktop app không bị ảnh hưởng.', '  main is ~/.claude: unpinned tabs, VS Code and anything on the main default need a new login. The desktop app is not affected.')));
  }
  print(t('Đăng nhập lại: ', 'Log in again: ') + cyan(`ccx login ${p.name}`) + dim(t('  (giữ nguyên profile, memory, settings)', '  (profile, memory and settings are kept)')));
  return 0;
}

export async function cmdRemove(args: string[]): Promise<number> {
  const p = requireProfile(args[0]);
  if (p.isMain) throw new CliError(t('Không xoá được "main" (chính là ~/.claude). Đăng xuất: ccx logout main', 'Cannot remove "main" (it is ~/.claude). To log out: ccx logout main'));
  const yes = args.includes('--yes');
  const reals = SHARED_ITEMS.filter((i) => linkState(p.dir, i) === 'real');
  if (reals.length) {
    const fix = cyan('ccx doctor --fix');
    throw new CliError(
      t(
        `${p.name} có ${reals.join(', ')} là file/thư mục thật (chưa dùng chung). Chạy ${fix} trước để không mất memory.`,
        `${p.name} has ${reals.join(', ')} as real files/directories (not shared). Run ${fix} first so no memory is lost.`,
      ),
    );
  }
  const running = runningSessions()[p.name] ?? 0;
  const bound = [...readBindings()].filter(([, n]) => n === p.name).length;
  print(
    t(`Xoá profile ${bold(p.name)} (${emailOf(p)})?`, `Remove profile ${bold(p.name)} (${emailOf(p)})?`),
    t(`  • Xoá ${cyan(tildify(p.dir))}`, `  • Delete ${cyan(tildify(p.dir))}`) +
      dim(t('  (symlink + .claude.json riêng + lịch sử prompt riêng)', '  (symlinks + its own .claude.json and prompt history)')),
    ...(p.service ? [t(`  • Xoá login trong Keychain ${dim(p.service)}`, `  • Delete the Keychain login ${dim(p.service)}`)] : []),
    ...(bound ? [t(`  • Bỏ gắn ${bound} thư mục VS Code đang dùng ${p.name}`, `  • Unbind ${bound} VS Code folder(s) using ${p.name}`)] : []),
    t(`  • ${green('KHÔNG')} đụng memory, projects, settings, skills dùng chung`, `  • Does ${green('NOT')} touch shared memory, projects, settings, skills`),
    ...(running
      ? [`  ${WARN()} ` + t(`${running} session claude đang chạy với profile này — sẽ mất login khi token hết hạn`, `${running} claude session(s) running with this profile — they lose the login when the token expires`)]
      : []),
  );
  if (!yes) {
    if (!process.stdin.isTTY) throw new CliError(t('Cần xác nhận: chạy trong terminal hoặc thêm --yes.', 'Confirmation needed: run in a terminal or pass --yes.'));
    const answer = await confirm(t(`Gõ "${p.name}" để xác nhận: `, `Type "${p.name}" to confirm: `));
    if (answer !== p.name) {
      print(t('Huỷ, không xoá gì.', 'Cancelled, nothing removed.'));
      return 1;
    }
  }
  fs.rmSync(p.dir, { recursive: true, force: true });
  if (p.service) deleteService(p.service);
  unregisterProfile(p.name);
  removeBindingsFor(p.name);
  forgetUsage(p.name);
  if (getDefault() === p.name || !findProfile(getDefault())) setDefault(MAIN);
  print(`${OK()} ` + t(`Đã xoá profile ${p.name}. Mặc định: ${bold(getDefault())}.`, `Removed profile ${p.name}. Default: ${bold(getDefault())}.`));
  return 0;
}

// Lines in the user's dotfiles that still mention ccx, so they can remove them by hand.
function leftovers(): string[] {
  const out: string[] = [];
  const scan = (file: string, test: (line: string) => boolean) => {
    try {
      fs.readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (test(line)) out.push(`${tildify(file)}:${i + 1}  ${line.trim()}`);
        });
    } catch {}
  };
  scan(path.join(paths().home, '.zshrc'), (l) => /ccx|CCX_/.test(l));
  scan(path.join(paths().home, '.config', 'starship.toml'), (l) => /CCX_SHOW/.test(l));
  scan(path.join(paths().claude, 'settings.json'), (l) => /ccx statusline/.test(l));
  return out;
}

export async function cmdUninstall(args: string[]): Promise<number> {
  const yes = args.includes('--yes');
  const logoutMain = args.includes('--logout-main');
  const logoutGithub = args.includes('--logout-github');
  const ghAccounts = Object.values(loadGhAccounts());
  const profiles = listProfiles().filter((p) => !p.isMain);
  const installed = editors().filter((e) => editorStatus(e).state === 'installed');
  const running = runningSessions();
  const main = findProfile(MAIN)!;

  print(bold(t('Gỡ toàn bộ ccx khỏi máy này?', 'Remove ccx completely from this Mac?')));
  for (const p of profiles) {
    print(t(`  • Xoá profile ${bold(p.name)} (${emailOf(p)}) và login trong Keychain`, `  • Delete profile ${bold(p.name)} (${emailOf(p)}) and its Keychain login`) + (running[p.name] ? yellow(t(` — ${running[p.name]} session đang chạy`, ` — ${running[p.name]} session(s) running`)) : ''));
  }
  if (installed.length) print(t(`  • Gỡ wrapper khỏi settings của ${installed.map((e) => e.name).join(', ')}`, `  • Remove the wrapper from ${installed.map((e) => e.name).join(', ')} settings`));
  print(t(`  • Xoá ${cyan('~/.ccx')} (mặc định, thư mục VS Code đã gắn, cache usage, bản sao lưu settings)`, `  • Delete ${cyan('~/.ccx')} (default, VS Code folder bindings, usage cache, settings backups)`));
  if (ghAccounts.length) {
    print(
      logoutGithub
        ? t(`  • Xoá ${ghAccounts.length} GitHub account và đăng xuất khỏi gh: ${ghAccounts.map((a) => a.login).join(', ')}`, `  • Remove ${ghAccounts.length} GitHub account(s) and log them out of gh: ${ghAccounts.map((a) => a.login).join(', ')}`)
        : t(`  • Xoá ${ghAccounts.length} GitHub account và shim git/gh (gh vẫn giữ login; --logout-github để đăng xuất)`, `  • Remove ${ghAccounts.length} GitHub account(s) and the git/gh shims (gh keeps the logins; --logout-github to log out)`),
    );
  }
  if (logoutMain) print(t(`  • Đăng xuất ${bold('main')} (${emailOf(main)})`, `  • Log out ${bold('main')} (${emailOf(main)})`));
  print(
    t(`  • ${green('KHÔNG')} đụng ~/.claude: account main${logoutMain ? '' : ' (vẫn đăng nhập)'}, memory, settings, lịch sử session`, `  • Does ${green('NOT')} touch ~/.claude: account main${logoutMain ? '' : ' (stays logged in)'}, memory, settings, session history`),
    dim(t('  Memory còn riêng trong profile nào sẽ được gộp vào ~/.claude trước khi xoá.', '  Memory still kept inside a profile is merged into ~/.claude before deleting.')),
  );
  if (!yes) {
    if (!process.stdin.isTTY) throw new CliError(t('Cần xác nhận: chạy trong terminal hoặc thêm --yes.', 'Confirmation needed: run in a terminal or pass --yes.'));
    const answer = await confirm(t('Gõ "uninstall" để xác nhận: ', 'Type "uninstall" to confirm: '));
    if (answer !== 'uninstall') {
      print(t('Huỷ, không xoá gì.', 'Cancelled, nothing removed.'));
      return 1;
    }
  }

  for (const p of profiles) {
    if (fs.existsSync(p.dir)) {
      const res = linkShared(p.dir);
      absorbReal(p.name, p.dir, res.real);
      fs.rmSync(p.dir, { recursive: true, force: true });
    }
    if (p.service) deleteService(p.service);
    print(`${OK()} ` + t(`Đã xoá profile ${p.name}`, `Removed profile ${p.name}`));
  }
  for (const e of editors()) {
    const r = uninstall(e);
    if (r.action === 'removed' || r.action === 'skipped-unreadable') printChange(r);
  }
  if (logoutMain && isLoggedIn(main)) {
    spawnSync('claude', ['auth', 'logout'], { env: claudeEnv(main), encoding: 'utf8' });
    if (isLoggedIn(main)) deleteService(main.service!);
    print(`${OK()} ` + t(`Đã đăng xuất main (${emailOf(main)})`, `Logged out main (${emailOf(main)})`));
  }
  if (logoutGithub) {
    for (const a of ghAccounts) {
      const r = gh(['auth', 'logout', '--hostname', a.host, '--user', a.login]);
      print(r.status === 0 ? `${OK()} ` + t(`Đã đăng xuất GitHub ${a.login}`, `Logged out of GitHub ${a.login}`) : `${FAIL()} ${a.login}: ${r.stderr.trim()}`);
    }
  }
  fs.rmSync(paths().ccx, { recursive: true, force: true });
  print(`${OK()} ` + t('Đã xoá ~/.ccx', 'Deleted ~/.ccx'));

  const rest = leftovers();
  print('', t('Còn lại bạn tự làm:', 'Left for you to do:'));
  if (rest.length) {
    print(t('  • Xoá các dòng sau:', '  • Delete these lines:'));
    for (const l of rest) print(dim(`      ${l}`));
  }
  print(
    t('  • Xoá plugin SwiftBar ccx.30s.sh nếu đã cài', '  • Delete the SwiftBar plugin ccx.30s.sh if you installed it'),
    t('  • Gỡ lệnh: ', '  • Remove the command: ') + cyan('npm uninstall -g claude-tabs'),
  );
  return 0;
}

// ---------- use / run / tab ----------

export async function cmdUse(args: string[]): Promise<number> {
  const prev = getDefault();
  let target: Profile;
  if (args[0] === '--auto') {
    const list = await collect(listProfiles());
    const pick = autoPick(list);
    print('  ' + dim(pad('', 9) + pad(t('5 GIỜ', '5 HOURS'), 9) + pad(t('7 NGÀY', '7 DAYS'), 9)));
    for (const u of list) {
      const five = u.fiveHour ? pct(u.fiveHour.pct) : dim('   —');
      const seven = u.sevenDay ? pct(u.sevenDay.pct) : dim('   —');
      const note = u === pick ? green(t('← chọn: 5 giờ còn nhiều nhất', '← picked: most 5-hour room left')) : dim(autoSkipReason(u) ?? '');
      print(`  ${pad(u === pick ? bold(u.name) : u.name, 9)}${pad(five, 9)}${pad(seven, 9)}${note}`);
    }
    print('');
    if (!pick) {
      throw new CliError(
        t(
          'Không có account nào dùng được lúc này (tất cả bị khoá, stale hoặc gần chạm 7 ngày).',
          'No usable account right now (all locked, stale or close to the 7-day limit).',
        ),
      );
    }
    target = requireProfile(pick.name);
  } else {
    target = requireProfile(args[0]);
  }

  if (target.name === prev) {
    print(`${OK()} ` + t(`${bold(prev)} đã là mặc định.`, `${bold(prev)} is already the default.`));
  } else {
    setDefault(target.name);
    print(`${OK()} ` + t('Mặc định: ', 'Default: ') + `${bold(prev)} → ${bold(target.name)}` + dim(` (${emailOf(target)})`));
  }
  print(dim(t('  Áp dụng: tab chưa ghim + terminal mới, ở lần gọi claude tiếp theo', '  Applies to: unpinned tabs + new terminals, on the next claude run')));
  const tab = tabProfile();
  if (tab) print(dim(t(`  Tab này đang ghim ${tab} (cx) nên vẫn dùng ${tab}. Bỏ ghim: cx -`, `  This tab is pinned to ${tab} (cx) and keeps using it. Unpin: cx -`)));
  print(dim(t('  Tab đã ghim bằng cx và session claude đang chạy giữ nguyên account.', '  Tabs pinned with cx and running claude sessions keep their account.')));
  if (editors().some((e) => editorStatus(e).state === 'installed')) {
    print(dim(t('  VS Code: session mới cũng đổi theo, trừ thư mục đã gắn bằng ccx vscode use.', '  VS Code: new sessions follow too, except folders bound with ccx vscode use.')));
  }
  return 0;
}

export function cmdRun(args: string[]): number {
  const p = requireProfile(args[0]);
  const rest = args.slice(1);
  if (rest[0] === '--') rest.shift();
  const stripped = strippedDesktopVars();
  if (stripped.length) {
    console.error(`${WARN()} ` + t('Đang ở trong session Claude desktop — đã bỏ env của desktop trước khi chạy:', 'Inside a Claude desktop session — removed the desktop env before running:'));
    console.error(dim('    ' + stripped.join('  ')));
  }
  const tab = tabProfile();
  const pinned = tab && tab !== p.name ? t(`, tab vẫn ghim ${tab}`, `, tab stays pinned to ${tab}`) : '';
  console.error(dim(`→ ${p.name} (${emailOf(p)}) · ` + t('chạy một lần', 'one-off run') + pinned));
  const child = spawnSync('claude', rest, { stdio: 'inherit', env: claudeEnv(p) });
  if (child.error) throw new CliError(t(`Không chạy được claude: ${child.error.message}`, `Cannot run claude: ${child.error.message}`));
  return child.status ?? 1;
}

export function cmdTab(args: string[]): number {
  const p = requireProfile(args[0]);
  const cmd = `cx ${p.name}`;
  const iterm = process.env.TERM_PROGRAM === 'iTerm.app' || (fs.existsSync('/Applications/iTerm.app') && process.env.TERM_PROGRAM !== 'Apple_Terminal');
  const script = iterm
    ? `tell application "iTerm2"
  activate
  if (count of windows) = 0 then
    create window with default profile
  else
    tell current window to create tab with default profile
  end if
  tell current session of current window to write text "${cmd}"
end tell`
    : `tell application "Terminal"
  activate
  do script "${cmd}"
end tell`;
  const r = spawnSync('osascript', ['-e', script], { encoding: 'utf8' });
  if (r.status !== 0) throw new CliError(t(`Không mở được terminal: ${(r.stderr ?? '').trim()}`, `Cannot open a terminal: ${(r.stderr ?? '').trim()}`));
  const where = iterm ? t('Mở tab mới trong iTerm2', 'Opened a new iTerm2 tab') : t('Mở cửa sổ Terminal mới', 'Opened a new Terminal window');
  print(`${OK()} ${where} ` + t(`với profile ${bold(p.name)}`, `with profile ${bold(p.name)}`));
  return 0;
}

// ---------- usage / refresh / statusline ----------

function usageJson(list: Usage[], running: Record<string, number>): object {
  return {
    updatedAt: new Date().toISOString(),
    default: getDefault(),
    profiles: list.map((u) => {
      const p = findProfile(u.name)!;
      return {
        name: u.name,
        email: readAccount(p).email ?? null,
        plan: u.plan,
        state: u.state,
        running: running[u.name] ?? 0,
        fiveHour: u.fiveHour ?? null,
        sevenDay: u.sevenDay ?? null,
        opus7d: u.opus7d ?? null,
        sonnet7d: u.sonnet7d ?? null,
        fetchedAt: u.fetchedAt ? new Date(u.fetchedAt).toISOString() : null,
        tokenExpiresAt: u.tokenExpiresAt ? new Date(u.tokenExpiresAt).toISOString() : null,
        error: u.error ?? null,
      };
    }),
  };
}

async function refreshStale(list: Usage[], quiet: boolean): Promise<boolean> {
  const stale = list.filter((u) => u.state === 'stale');
  if (!stale.length) return false;
  if (!quiet) print(dim(t('Làm mới token stale bằng chính Claude Code (claude -p, Haiku):', 'Refreshing stale tokens through Claude Code itself (claude -p, Haiku):')));
  for (const u of stale) {
    const p = findProfile(u.name)!;
    const ok = await withSpinner(`${pad(u.name, 7)}${t('làm mới token…', 'refreshing token…')}`, refreshToken(p));
    if (quiet) continue;
    const o = ok ? readOAuth(p.service!) : null;
    print(
      ok && o
        ? `${OK()} ${pad(u.name, 7)}` + t(`token mới, hết hạn ${fmtClock(o.expiresAt)}`, `new token, expires ${fmtClock(o.expiresAt)}`)
        : `${FAIL()} ${pad(u.name, 7)}` + t(`không làm mới được — thử ${cyan(`ccx add ${u.name}`)}`, `could not refresh — try ${cyan(`ccx add ${u.name}`)}`),
    );
  }
  return true;
}

export async function cmdUsage(args: string[]): Promise<number> {
  const json = args.includes('--json');
  const bar = args.includes('--swiftbar');
  const quiet = args.includes('--quiet') || json || bar;
  const profiles = listProfiles();
  let list = await collect(profiles);
  if (args.includes('--refresh') && (await refreshStale(list, quiet))) {
    list = await collect(profiles);
    if (!quiet) print('');
  }
  if (args.includes('--quiet') && !json && !bar) return 0;
  const running = runningSessions();
  if (json) {
    print(JSON.stringify(usageJson(list, running), null, 2));
    return 0;
  }
  if (bar) {
    setColor(false);
    print(swiftbar(list, getDefault(), running, CCX_BIN));
    return 0;
  }

  const def = getDefault();
  print(usageTable(list, { def, tab: tabProfile() }), '', runningLine(running));
  const stale = list.filter((u) => u.state === 'stale');
  if (stale.length) {
    const cmds = cyan('ccx usage --refresh') + dim(t('  hoặc  ', '  or  ')) + cyan(`ccx refresh ${stale[0].name}`);
    print(
      `${WARN()} ` + t(`${stale.length} profile stale. Làm mới: `, `${stale.length} stale profile(s). Refresh: `) + cmds,
      dim(t('  (gửi 1 prompt Haiku rất ngắn để Claude Code tự làm mới token, tốn rất ít usage)', '  (sends one tiny Haiku prompt so Claude Code refreshes the token; costs very little usage)')),
    );
  }
  const cur = list.find((u) => u.name === activeProfile());
  const alt = autoPick(list);
  if (cur?.state === 'locked') {
    const hint = alt ? t(' Gợi ý: ', ' Try: ') + cyan('ccx use --auto') + dim(` → ${alt.name}`) : '';
    print(`${red('!')} ` + t(`${bold(cur.name)} đang bị khoá.`, `${bold(cur.name)} is locked.`) + hint);
  }
  if (list.some((u) => u.state === 'na' || u.state === 'denied')) print(dim(t('Chi tiết: ', 'Details: ')) + cyan('ccx doctor'));
  print(dim(t(`Cập nhật ${fmtClock(Date.now())} · cache ${CACHE_TTL / 1000}s`, `Updated ${fmtClock(Date.now())} · cache ${CACHE_TTL / 1000}s`)));
  return 0;
}

export async function cmdRefresh(args: string[]): Promise<number> {
  const p = requireProfile(args[0]);
  const notLogged = t(`Profile ${p.name} chưa đăng nhập. Chạy ${cyan(`ccx add ${p.name}`)}.`, `Profile ${p.name} is not logged in. Run ${cyan(`ccx add ${p.name}`)}.`);
  if (!p.service) throw new CliError(notLogged);
  const o = readOAuth(p.service);
  if (!o) throw new CliError(notLogged);
  if (o.expiresAt > Date.now() && !args.includes('--force')) {
    const left = fmtDur(o.expiresAt - Date.now());
    print(
      `${OK()} ` +
        t(`${p.name}: token còn ${left}, không cần làm mới `, `${p.name}: token valid for ${left}, no refresh needed `) +
        dim(t('(--force để làm mới vẫn)', '(--force to refresh anyway)')),
    );
    return 0;
  }
  const ok = await withSpinner(`${p.name}  ${t('làm mới token (claude -p, Haiku)…', 'refreshing token (claude -p, Haiku)…')}`, refreshToken(p));
  const after = ok ? readOAuth(p.service) : null;
  if (!after || after.expiresAt <= Date.now()) {
    throw new CliError(t(`Không làm mới được token của ${p.name}. Thử ${cyan(`ccx add ${p.name}`)}.`, `Could not refresh the token for ${p.name}. Try ${cyan(`ccx add ${p.name}`)}.`));
  }
  print(`${OK()} ` + t(`${p.name}: token mới, hết hạn ${fmtClock(after.expiresAt)}`, `${p.name}: new token, expires ${fmtClock(after.expiresAt)}`));
  await collect([p], { maxAge: 0 });
  return 0;
}

// Updates the cache in a detached process so the statusline never waits on the network.
function refreshCacheInBackground(): void {
  const lock = paths().usageLock;
  try {
    if (Date.now() - fs.statSync(lock).mtimeMs < 30_000) return;
  } catch {}
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, String(process.pid));
    const env = { ...process.env };
    delete env.CLAUDE_CONFIG_DIR;
    spawn(CCX_BIN, ['usage', '--quiet'], { detached: true, stdio: 'ignore', env }).unref();
  } catch {}
}

export function cmdStatusline(): number {
  setColor(true);
  if (insideDesktop() && !process.env.CLAUDE_CONFIG_DIR) return 0;
  const name = profileForConfigDir(process.env.CLAUDE_CONFIG_DIR) ?? '?';
  const cache = readCache();
  const entry = cache[name];
  const now = Date.now();
  if (!entry || now - entry.fetchedAt > CACHE_TTL) refreshCacheInBackground();
  const usable = Object.entries(cache).map(([n, c]) => cachedUsage(n, c));
  let u = entry ? cachedUsage(name, entry) : undefined;
  // Older than 15 minutes means the background refresh can't reach this account (token expired).
  if (u && entry && now - entry.fetchedAt > 15 * 60_000) u = { ...u, state: 'stale', last: entry };
  print(statusline(u, name, autoPick(usable.filter((x) => now - (x.fetchedAt ?? 0) < 15 * 60_000))));
  return 0;
}

// ---------- shell helpers used by `cx` ----------

export function cmdCx(args: string[]): number {
  const [action, name] = args;
  if (action === 'github') return cxGithub(args.slice(1));
  const def = getDefault();
  if (action === 'status') {
    const pinned = process.env.CCX_PROFILE;
    const p = pinned ? findProfile(pinned) : undefined;
    if (p) {
      print(
        `${cyan('●')} ` + t(`Tab này ghim ${bold(p.name)}`, `This tab is pinned to ${bold(p.name)}`) + dim(` (${emailOf(p)})`),
        dim(t(`  Mặc định toàn máy: ${def} · bỏ ghim: cx -`, `  Machine default: ${def} · unpin: cx -`)),
      );
    } else {
      print(
        t(`Tab này chưa ghim → dùng mặc định ${bold(def)}`, `This tab is not pinned → uses the default ${bold(def)}`) + dim(' (ccx use)'),
        dim(t('Ghim cho tab: cx <tên>', 'Pin this tab: cx <name>')),
      );
    }
    printGithubStatus();
    return 0;
  }
  if (action === 'unpin') {
    print(t(`Bỏ ghim. Tab này theo mặc định: ${bold(def)}`, `Unpinned. This tab follows the default: ${bold(def)}`));
    return 0;
  }
  const p = requireProfile(name);
  print(`${cyan('●')} ` + t(`Tab này dùng ${bold(p.name)}`, `This tab uses ${bold(p.name)}`) + dim(` (${emailOf(p)}) · ` + t('chỉ tab này', 'this tab only')));
  return 0;
}

// ---------- memory ----------

function memoryFiles(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md');
  } catch {
    return [];
  }
}

export function cmdMemory(): number {
  const cwd = process.cwd();
  const slug = projectSlug(cwd);
  const memDir = path.join(paths().claude, 'projects', slug, 'memory');
  const files = memoryFiles(memDir);
  let indexLines = 0;
  try {
    indexLines = fs.readFileSync(path.join(memDir, 'MEMORY.md'), 'utf8').split('\n').filter((l) => l.trim()).length;
  } catch {}
  const stats = fs.existsSync(memDir)
    ? t(`  (${files.length} file · MEMORY.md ${indexLines} dòng)`, `  (${files.length} files · MEMORY.md ${indexLines} lines)`)
    : t('  (chưa có memory cho thư mục này)', '  (no memory for this folder yet)');
  print(
    dim(t('Thư mục       ', 'Folder        ')) + tildify(cwd),
    dim('Memory        ') + cyan(tildify(memDir) + '/') + dim(stats),
    dim('CLAUDE.md     ') + cyan(tildify(path.join(paths().claude, 'CLAUDE.md'))),
    '',
  );
  const row = (name: string, where: string, status: string) => print('  ' + pad(bold(name), 10) + pad(where, 34) + status);
  let split = false;
  for (const p of listProfiles()) {
    if (p.isMain) {
      row(p.name, '~/.claude', green(t('✓ gốc', '✓ source')));
      continue;
    }
    const st = linkState(p.dir, 'projects');
    if (st === 'ok') row(p.name, 'projects → ~/.claude/projects', green(t('✓ chung', '✓ shared')));
    else if (st === 'real') {
      split = true;
      const own = memoryFiles(path.join(p.dir, 'projects', slug, 'memory')).length;
      const extra = own ? dim(t(` · ${own} file chỉ ${p.name} thấy`, ` · ${own} files only ${p.name} sees`)) : '';
      row(p.name, t('projects/ (thư mục thật)', 'projects/ (real directory)'), red(t('✗ bị tách', '✗ split')) + extra);
    } else {
      split = true;
      row(p.name, t('projects (chưa liên kết)', 'projects (not linked)'), red(t('✗ chưa dùng chung', '✗ not shared')));
    }
  }
  row('desktop', '~/.claude (Code tab)', green(t('✓ chung', '✓ shared')));
  print('');
  print(
    split
      ? t('Gộp lại: ', 'Merge: ') + cyan('ccx doctor --fix')
      : dim(t('Memory account nào ghi thì account khác thấy ở session sau.', 'Memory written by one account is visible to the others in their next session.')),
  );
  return 0;
}

// ---------- doctor ----------

export async function cmdDoctor(args: string[]): Promise<number> {
  const fix = args.includes('--fix');
  const prune = args.includes('--prune-keychain');
  let errors = 0;
  const bad = (msg: string) => {
    errors++;
    print(`${FAIL()} ${msg}`);
  };

  try {
    readOAuth(MAIN_SERVICE);
    print(`${OK()} ` + t('macOS · Keychain đọc được', 'macOS · Keychain readable'));
  } catch (e) {
    bad(t('macOS từ chối đọc Keychain: ', 'macOS denied Keychain access: ') + (e instanceof KeychainDenied ? e.message : String(e)));
  }

  const which = spawnSync('which', ['claude'], { encoding: 'utf8' }).stdout?.trim();
  const ver = spawnSync('claude', ['--version'], { encoding: 'utf8' }).stdout?.trim().split(' ')[0];
  if (which) print(`${OK()} claude ${ver ?? '?'} ${dim(`(${which})`)}`);
  else bad(t('Không tìm thấy lệnh claude trong PATH', 'claude command not found in PATH'));

  const lb = pickLoginBrowser(process.env.CCX_BROWSER);
  if (lb.kind === 'chromium' || lb.kind === 'firefox') print(`${OK()} ` + t(`Đăng nhập mở trong: ${lb.name} (${lb.window})`, `Logins open in: ${lb.name} (${lb.window})`));
  else if (lb.kind === 'default') print(dim(t('– Đăng nhập mở trong trình duyệt mặc định (CCX_BROWSER=default)', '– Logins open in the default browser (CCX_BROWSER=default)')));
  else print(`${WARN()} ` + t('Không có trình duyệt mở được cửa sổ ẩn danh (Chrome, Edge, Brave, Firefox) — đăng nhập sẽ chỉ in link', 'No browser that can open a private window (Chrome, Edge, Brave, Firefox) — logins will only print the link'));

  let zshrc = '';
  try {
    zshrc = fs.readFileSync(path.join(paths().home, '.zshrc'), 'utf8');
  } catch {}
  if (zshrc.includes('ccx.zsh') || zshrc.includes('ccx init zsh')) {
    print(`${OK()} ` + t(`Hàm zsh ${cyan('claude()')} / ${cyan('cx')} đã nạp`, `zsh functions ${cyan('claude()')} / ${cyan('cx')} loaded`) + dim(' (~/.zshrc)'));
  } else {
    print(`${WARN()} ` + t('Chưa nạp hàm zsh. Thêm vào ~/.zshrc: ', 'zsh functions not loaded. Add to ~/.zshrc: ') + cyan('eval "$(ccx init zsh)"'));
  }

  const profiles = listProfiles().filter((p) => !p.isMain);
  let linkIssues = 0;
  for (const p of profiles) {
    if (!fs.existsSync(p.dir)) {
      bad(t(`${p.name}: thư mục ${tildify(p.dir)} không tồn tại`, `${p.name}: folder ${tildify(p.dir)} does not exist`));
      continue;
    }
    for (const item of SHARED_ITEMS) {
      const st = linkState(p.dir, item);
      if (st === 'missing' || st === 'wrong') {
        linkIssues++;
        const what = st === 'missing' ? t('chưa có', 'missing') : t('trỏ sai', 'points elsewhere');
        bad(`${p.name}: ${cyan(item)} → ~/.claude/${item} ${red(what)}` + dim(t('  · --fix: tạo lại symlink', '  · --fix: recreate the symlink')));
      } else if (st === 'real') {
        linkIssues++;
        const what =
          item === 'projects'
            ? t('là thư mục thật → memory bị tách', 'is a real directory → memory is split')
            : t('là file/thư mục thật → không dùng chung', 'is a real file/directory → not shared');
        bad(`${p.name}: ${cyan(item)} ${what}` + dim(t('  · --fix: gộp vào ~/.claude', '  · --fix: merge into ~/.claude')));
      }
    }
    if (fix) {
      const res = linkShared(p.dir);
      absorbReal(p.name, p.dir, res.real);
      linkShared(p.dir);
    }
    let logged = false;
    try {
      logged = !!(p.service && readOAuth(p.service));
    } catch {}
    if (!logged) print(`${WARN()} ${p.name}: ` + t('chưa đăng nhập', 'not logged in') + dim(` · ccx add ${p.name}`));
  }
  if (profiles.length && !linkIssues) {
    print(`${OK()} ` + t(`${profiles.length + 1} profile · symlink đủ, memory dùng chung`, `${profiles.length + 1} profiles · symlinks complete, memory shared`));
  }
  if (fix && linkIssues) print(`${OK()} ` + t('Đã sửa symlink và gộp phần bị tách', 'Fixed symlinks and merged split items'));
  const mcp = mcpDoctorLine();
  if (mcp) print(mcp);
  await Promise.all(listProfiles().map(refreshIdentityOf));
  for (const g of sameAccountGroups(listProfiles().map((p) => ({ name: p.name, ...readAccount(p) })))) printSameAccount(g);
  for (const p of listProfiles()) {
    const file = (readOauthAccount(p.configFile) as any)?.emailAddress;
    const real = readAccount(p).email;
    if (file && real && file.toLowerCase() !== real.toLowerCase()) {
      print(`${cyan('ℹ')} ` + t(`${p.name}: ${tildify(p.configFile)} ghi ${file} nhưng login thật là ${real} (desktop app ghi đè) — ccx dùng ${real}.`, `${p.name}: ${tildify(p.configFile)} says ${file} but the login is really ${real} (the desktop app overwrites it) — ccx uses ${real}.`));
    }
  }

  const memDir = path.join(paths().claude, 'projects', projectSlug(process.cwd()), 'memory');
  try {
    const index = fs.readFileSync(path.join(memDir, 'MEMORY.md'), 'utf8');
    const missing = memoryFiles(memDir).filter((f) => !index.includes(f));
    if (missing.length) {
      print(
        `${WARN()} ` + t(`${missing.length} file memory không có dòng trong MEMORY.md `, `${missing.length} memory files have no line in MEMORY.md `) + dim(`(${projectSlug(process.cwd())}):`),
      );
      print(dim(`    ${missing.join(' · ')}  · ` + t('Claude sẽ không thấy chúng trong index', 'Claude will not see them in the index')));
    }
  } catch {}

  const owned = new Set(listProfiles().map((p) => p.service).filter(Boolean));
  const orphans = listServices().filter((s) => !owned.has(s));
  if (orphans.length) {
    print(`${WARN()} ` + t(`${orphans.length} Keychain entry không thuộc profile nào (login cũ):`, `${orphans.length} Keychain entries belong to no profile (old logins):`));
    for (const s of orphans) {
      let info = '';
      try {
        const o = readOAuth(s);
        if (o) {
          const date = new Date(o.expiresAt).toLocaleDateString(lang() === 'vi' ? 'vi-VN' : 'en-GB');
          info = pad(planLabel(o), 6) + dim(o.expiresAt < Date.now() ? t(`hết hạn ${date}`, `expired ${date}`) : t('còn hạn', 'valid'));
        }
      } catch {}
      print(`    ${pad(dim(s), 35)}${info}`);
    }
    if (prune) {
      for (const s of orphans) {
        if (!process.stdin.isTTY) throw new CliError(t('--prune-keychain cần chạy trong terminal để xác nhận từng entry.', '--prune-keychain needs a terminal to confirm each entry.'));
        const answer = await confirm(t(`  Xoá ${s}? (y/N) `, `  Delete ${s}? (y/N) `));
        if (answer.toLowerCase() === 'y') {
          print(deleteService(s) ? `  ${OK()} ` + t(`Đã xoá ${s}`, `Deleted ${s}`) : `  ${FAIL()} ` + t(`Không xoá được ${s}`, `Could not delete ${s}`));
        }
      }
    } else {
      print(dim(t('    Xoá: ccx doctor --prune-keychain (hỏi từng cái)', '    Delete: ccx doctor --prune-keychain (asks for each)')));
    }
  }

  const def = findProfile(getDefault())!;
  const [u] = await collect([def], { maxAge: 0 });
  if (u.state === 'ok' || u.state === 'locked') print(`${OK()} ` + t('Usage endpoint trả 200', 'Usage endpoint returned 200') + dim(` (${def.name})`));
  else if (u.state === 'na') bad(`Usage endpoint: ${u.error}`);
  else print(`${WARN()} ` + t(`Không kiểm được usage endpoint: ${def.name} ${u.state}`, `Could not check the usage endpoint: ${def.name} ${u.state}`));

  const eds = editors().map(editorStatus);
  const installed = eds.filter((e) => e.state === 'installed');
  if (installed.length) {
    if (wrapperUpToDate(VSCODE_WRAPPER)) print(`${OK()} VS Code wrapper ` + dim(`(${installed.map((e) => e.name).join(', ')})`));
    else bad(t('VS Code wrapper cũ hoặc thiếu ', 'VS Code wrapper outdated or missing ') + dim(tildify(wrapperPath())) + dim(t('  · chạy: ccx vscode install', '  · run: ccx vscode install')));
  } else if (eds.length) {
    print(dim(t('– VS Code chưa dùng ccx (tuỳ chọn) · ccx vscode install', '– VS Code not using ccx (optional) · ccx vscode install')));
  }

  try {
    const settings = JSON.parse(fs.readFileSync(path.join(paths().claude, 'settings.json'), 'utf8'));
    const cmd: string = settings.statusLine?.command ?? '';
    if (cmd.includes('ccx')) print(`${OK()} ` + t('Statusline đã cấu hình', 'Statusline configured') + dim(' (~/.claude/settings.json)'));
    else {
      const other = cmd ? t(' · đang dùng statusline khác', ' · another statusline is set') : '';
      print(dim(t('– Statusline chưa gọi ccx (tuỳ chọn)', '– Statusline does not call ccx (optional)') + other));
    }
  } catch {}

  const pluginDir = spawnSync('defaults', ['read', 'com.ameba.SwiftBar', 'PluginDirectory'], { encoding: 'utf8' }).stdout?.trim();
  if (pluginDir && fs.existsSync(path.join(pluginDir, 'ccx.30s.sh'))) print(`${OK()} SwiftBar plugin ${dim(`(${tildify(path.join(pluginDir, 'ccx.30s.sh'))})`)}`);
  else print(dim(t('– SwiftBar plugin chưa cài (tuỳ chọn)', '– SwiftBar plugin not installed (optional)')));

  if (fix) fixGithubShims();
  errors += githubDoctor();

  if (errors && !fix) print('', t(`Sửa tự động các lỗi ${FAIL()}: `, `Fix the ${FAIL()} items automatically: `) + cyan('ccx doctor --fix'));
  return errors && !fix ? 1 : 0;
}

export function cmdInit(args: string[]): number {
  const shell = args[0];
  if (shell === 'zsh') {
    process.stdout.write(fs.readFileSync(ZSH_SCRIPT, 'utf8'));
    return 0;
  }
  if (shell === 'swiftbar') {
    print(path.join(PKG_ROOT, 'swiftbar', 'ccx.30s.sh'));
    return 0;
  }
  throw new CliError(
    t('Cách dùng:', 'Usage:') +
      '\n' +
      `  ${cyan('ccx init zsh')}       ` +
      t('in hàm zsh; thêm vào ~/.zshrc: eval "$(ccx init zsh)"', 'prints the zsh functions; add to ~/.zshrc: eval "$(ccx init zsh)"') +
      '\n' +
      `  ${cyan('ccx init swiftbar')}  ` +
      t('in đường dẫn plugin SwiftBar để symlink vào thư mục plugin', 'prints the SwiftBar plugin path to symlink into your plugin folder'),
  );
}

export function cmdHelp(): number {
  const line = (cmd: string, vi: string, en: string) => `  ${pad(cyan(cmd), 34)}${t(vi, en)}`;
  print(
    `${bold('ccx')} — ` + t('nhiều account Claude Code trên một máy', 'many Claude Code accounts on one Mac'),
    '',
    line('ccx list', 'liệt kê profile (★ mặc định, ● tab này)', 'list profiles (★ default, ● this tab)'),
    line(t('ccx add <tên>', 'ccx add <name>'), 'thêm account: tạo profile, dùng chung memory, đăng nhập', 'add an account: create profile, share memory, log in'),
    line(t('ccx login <tên>', 'ccx login <name>'), 'đăng nhập lại / đổi account cho profile', 'log a profile in again / switch its account'),
    line('  add/login --browser <x>', 'mở trang đăng nhập ở: auto (ẩn danh), chrome, edge, brave, firefox, default, none', 'where the sign-in page opens: auto (private), chrome, edge, brave, firefox, default, none'),
    line(t('ccx logout <tên>', 'ccx logout <name>'), 'đăng xuất, giữ profile', 'log out, keep the profile'),
    line(t('ccx remove <tên>', 'ccx remove <name>'), 'xoá profile (không đụng memory dùng chung)', 'remove a profile (shared memory untouched)'),
    line('ccx uninstall [--logout-main]', 'gỡ toàn bộ ccx: mọi profile, login, ~/.ccx', 'remove ccx completely: all profiles, logins, ~/.ccx'),
    line(t('ccx use <tên> | --auto', 'ccx use <name> | --auto'), 'đổi account mặc định', 'switch the default account'),
    line(t('cx <tên> | cx | cx -', 'cx <name> | cx | cx -'), 'ghim account cho tab hiện tại / xem / bỏ ghim (hàm zsh)', 'pin an account to this tab / show / unpin (zsh function)'),
    line(t('ccx tab <tên>', 'ccx tab <name>'), 'mở tab/cửa sổ terminal mới đã ghim account', 'open a new terminal tab/window pinned to an account'),
    line(t('ccx run <tên> -- <args>', 'ccx run <name> -- <args>'), 'chạy claude một lần với account khác', 'run claude once with another account'),
    line('ccx usage [--refresh|--json]', 'usage 5 giờ / 7 ngày của mọi account', '5-hour / 7-day usage of every account'),
    line(t('ccx refresh <tên>', 'ccx refresh <name>'), 'làm mới token hết hạn (1 prompt Haiku)', 'refresh an expired token (one Haiku prompt)'),
    line('ccx memory', 'memory của thư mục này và profile nào dùng chung', "this folder's memory and which profiles share it"),
    line('ccx chat [--port N] [--no-open]', 'giao diện chat web nhiều account (localhost)', 'multi-account chat web UI (localhost)'),
    line('ccx mcp [sync | rm <server>]', 'MCP server (scope user) của từng profile / đồng bộ / xoá ở mọi profile', 'user-scope MCP servers per profile / sync them / remove everywhere'),
    line('ccx doctor [--fix|--prune-keychain]', 'kiểm tra và sửa cấu hình', 'check and repair the setup'),
    line('ccx statusline', 'một dòng cho statusLine của Claude Code', 'one line for the Claude Code statusLine'),
    line(t('ccx vscode install | use <tên> | status', 'ccx vscode install | use <name> | status'), 'đổi account cho extension Claude Code trong VS Code', 'switch accounts for the Claude Code VS Code extension'),
    line('ccx init zsh | swiftbar', 'cài hàm zsh (eval "$(ccx init zsh)") / plugin menu bar', 'zsh functions (eval "$(ccx init zsh)") / menu bar plugin'),
    '',
    bold(t('Platform', 'Platforms')) + dim(t('  — lệnh không ghi platform là lệnh Claude', '  — a command without a platform is a Claude command')),
    line(t('ccx claude <lệnh>', 'ccx claude <command>'), 'giống ccx <lệnh> ở trên', 'same as ccx <command> above'),
    line(t('ccx github <lệnh>', 'ccx github <command>'), 'nhiều GitHub account cho gh/git · xem: ccx github help', 'many GitHub accounts for gh/git · see: ccx github help'),
    line(t('cx github <tên> | -', 'cx github <name> | -'), 'ghim GitHub account cho tab này / bỏ ghim', 'pin a GitHub account to this tab / unpin'),
    '',
    dim(t('Ngôn ngữ: theo LANG (vi…) hoặc CCX_LANG=vi|en', 'Language: follows LANG (vi… = Vietnamese) or CCX_LANG=vi|en')),
  );
  return 0;
}

// ---------- VS Code ----------

function describeResolved(dir: string): string {
  const r = resolveFolder(dir);
  const p = findProfile(r.name);
  const who = bold(r.name) + dim(` (${p ? emailOf(p) : '—'})`);
  if (r.source === 'folder') {
    const own = r.folder === fs.realpathSync(dir);
    const where = own ? t('gắn cho thư mục này', 'bound to this folder') : t(`gắn cho ${tildify(r.folder!)}`, `bound to ${tildify(r.folder!)}`);
    return who + dim(` · ${where}`);
  }
  return who + dim(r.source === 'default' ? t(' · theo mặc định (ccx use)', ' · machine default (ccx use)') : t(' · mặc định', ' · default'));
}

function printChange(r: ChangeResult): void {
  const name = pad(r.editor.name, 16);
  const bak = r.backup ? dim(t(`  (sao lưu: ${tildify(r.backup)})`, `  (backup: ${tildify(r.backup)})`)) : '';
  switch (r.action) {
    case 'set':
      return print(`${OK()} ${name}` + t(`đã đặt ${cyan('claudeCode.claudeProcessWrapper')}`, `set ${cyan('claudeCode.claudeProcessWrapper')}`) + bak);
    case 'unchanged':
      return print(`${OK()} ${name}` + t('đã cài sẵn', 'already installed'));
    case 'removed':
      return print(`${OK()} ${name}` + t(`đã gỡ ${cyan('claudeCode.claudeProcessWrapper')}`, `removed ${cyan('claudeCode.claudeProcessWrapper')}`) + bak);
    case 'not-set':
      return print(dim(`– ${name}` + t('chưa cài', 'not installed')));
    case 'skipped-other':
      return print(
        `${WARN()} ${name}` +
          t(`đang dùng wrapper khác (${r.value}) — bỏ qua`, `uses another wrapper (${r.value}) — skipped`) +
          dim(t('  · --force để thay', '  · --force to replace')),
      );
    case 'skipped-unreadable':
      return print(
        `${WARN()} ${name}` +
          t('settings.json có comment hoặc không phải JSON chuẩn — tự thêm dòng:', 'settings.json has comments or is not plain JSON — add this line yourself:'),
        dim(`    "claudeCode.claudeProcessWrapper": "${wrapperPath()}"`),
      );
  }
}

// ccx's own spike leftovers: keep the original settings backup, drop the log and test wrapper.
function cleanSpike(): void {
  const spike = path.join(paths().ccx, 'spike');
  if (!fs.existsSync(spike)) return;
  const orig = path.join(spike, 'vscode-settings.backup.json');
  if (fs.existsSync(orig)) {
    fs.mkdirSync(path.join(paths().ccx, 'backups'), { recursive: true });
    fs.renameSync(orig, path.join(paths().ccx, 'backups', 'vscode-Code-settings-before-spike.json'));
  }
  fs.rmSync(spike, { recursive: true, force: true });
}

export function cmdVscode(args: string[]): number {
  const [sub, ...rest] = args;
  const eds = editors();
  const noEditor = t(
    'Không tìm thấy VS Code (hay Cursor, Windsurf, VSCodium) trong ~/Library/Application Support.',
    'No VS Code (or Cursor, Windsurf, VSCodium) found in ~/Library/Application Support.',
  );

  if (sub === 'install') {
    const all = rest.includes('--all');
    const targets = eds.filter((e) => all || e.hasExtension);
    if (!targets.length) {
      throw new CliError(
        eds.length
          ? t(
              `Chưa editor nào cài extension Claude Code (${eds.map((e) => e.name).join(', ')}). Thêm --all để cài vẫn.`,
              `No editor has the Claude Code extension (${eds.map((e) => e.name).join(', ')}). Pass --all to install anyway.`,
            )
          : noEditor,
      );
    }
    writeWrapper(VSCODE_WRAPPER);
    print(`${OK()} ${pad('Wrapper', 16)}${cyan(tildify(wrapperPath()))}`);
    for (const e of targets) printChange(install(e, rest.includes('--force')));
    for (const e of eds.filter((x) => !targets.includes(x))) {
      print(dim(`– ${pad(e.name, 16)}` + t('không có extension Claude Code — bỏ qua (--all để cài vẫn)', 'no Claude Code extension — skipped (--all to install anyway)')));
    }
    cleanSpike();
    print(
      '',
      t('Session Claude mới trong VS Code ở thư mục này sẽ dùng: ', 'New Claude sessions in VS Code for this folder will use: ') + describeResolved(process.cwd()),
      dim(t('Chưa thấy đổi thì chạy "Developer: Reload Window" trong VS Code. Session đang mở giữ account cũ.', 'If nothing changes, run "Developer: Reload Window" in VS Code. Open sessions keep their account.')),
      dim(t('Gắn account cho một project: cd vào project rồi ccx vscode use <tên>', 'Bind an account to a project: cd into it, then ccx vscode use <name>')),
    );
    return 0;
  }

  if (sub === 'uninstall') {
    if (!eds.length) throw new CliError(noEditor);
    for (const e of eds) printChange(uninstall(e));
    if (!editors().some((e) => editorStatus(e).state === 'installed')) fs.rmSync(wrapperPath(), { force: true });
    print(dim(t('Thư mục đã gắn vẫn được giữ trong ~/.ccx/vscode-folders.', 'Folder bindings are kept in ~/.ccx/vscode-folders.')));
    return 0;
  }

  if (sub === 'use') {
    const name = rest[0];
    const dirIdx = rest.indexOf('--dir');
    const dir = dirIdx >= 0 && rest[dirIdx + 1] ? path.resolve(rest[dirIdx + 1]) : process.cwd();
    if (!fs.existsSync(dir)) throw new CliError(t(`Thư mục không tồn tại: ${dir}`, `Folder does not exist: ${dir}`));
    if (!name) throw new CliError(t('Cách dùng: ccx vscode use <tên> | - [--dir <thư mục>]', 'Usage: ccx vscode use <name> | - [--dir <folder>]'));
    if (name === '-') {
      bindFolder(dir, null);
      print(`${OK()} ` + t(`Bỏ gắn ${tildify(fs.realpathSync(dir))}. VS Code ở đây dùng: `, `Unbound ${tildify(fs.realpathSync(dir))}. VS Code here uses: `) + describeResolved(dir));
    } else {
      const p = requireProfile(name);
      bindFolder(dir, p.name);
      print(`${OK()} ` + t(`VS Code ở ${cyan(tildify(fs.realpathSync(dir)))} dùng `, `VS Code in ${cyan(tildify(fs.realpathSync(dir)))} uses `) + bold(p.name) + dim(` (${emailOf(p)})`));
      print(dim(t('  Áp dụng cho session Claude mở sau, kể cả thư mục con.', '  Applies to Claude sessions opened from now on, subfolders included.')));
    }
    if (!eds.some((e) => editorStatus(e).state === 'installed')) {
      print(`${WARN()} ` + t('VS Code chưa dùng wrapper của ccx. Chạy: ', 'VS Code is not using the ccx wrapper yet. Run: ') + cyan('ccx vscode install'));
    }
    return 0;
  }

  if (sub === 'status' || sub === undefined) {
    print(t('Thư mục ', 'Folder ') + tildify(process.cwd()) + t(' → VS Code dùng ', ' → VS Code uses ') + describeResolved(process.cwd()), '');
    if (!eds.length) print(dim(noEditor));
    for (const e of eds.map(editorStatus)) {
      const name = pad(e.name, 16);
      if (e.state === 'installed') print(`${OK()} ${name}` + t('đã cài wrapper', 'wrapper installed'));
      else if (e.state === 'absent' && !e.hasExtension) print(dim(`– ${name}` + t('không có extension Claude Code', 'no Claude Code extension')));
      else if (e.state === 'absent') print(dim(`– ${name}` + t('chưa cài · ccx vscode install', 'not installed · ccx vscode install')));
      else if (e.state === 'other') print(`${WARN()} ${name}` + t(`đang dùng wrapper khác: ${e.value}`, `uses another wrapper: ${e.value}`));
      else print(`${WARN()} ${name}` + t('settings.json không đọc được dạng JSON', 'settings.json is not plain JSON'));
    }
    if (eds.some((e) => editorStatus(e).state === 'installed') && !wrapperUpToDate(VSCODE_WRAPPER)) {
      print(`${WARN()} ` + t('Wrapper cũ hoặc thiếu. Chạy: ', 'Wrapper outdated or missing. Run: ') + cyan('ccx vscode install'));
    }
    const binds = [...readBindings()];
    if (binds.length) {
      print('', dim(t('Thư mục đã gắn:', 'Bound folders:')));
      for (const [dir, name] of binds) print(`  ${pad(tildify(dir), 40)} → ${bold(name)}${findProfile(name) ? '' : red(t('  (profile không còn)', '  (profile gone)'))}`);
    }
    print('', dim(t('Chỉ áp dụng cho session Claude mở sau khi đổi.', 'Only affects Claude sessions opened after a change.')));
    return 0;
  }

  throw new CliError(t('Cách dùng: ccx vscode install [--force] [--all] | uninstall | use <tên>|- [--dir <thư mục>] | status', 'Usage: ccx vscode install [--force] [--all] | uninstall | use <name>|- [--dir <folder>] | status'));
}
