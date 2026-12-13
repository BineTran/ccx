import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { paths, tildify } from './paths.ts';
import { isValidName, suggest } from './profiles.ts';
import { t } from './i18n.ts';
import { loginEnv, parseBrowserFlag, pickLoginBrowser, writeOpener } from './browser.ts';
import {
  DEFAULT_HOST,
  SHELL_DIR,
  bindGhFolder,
  getGhDefault,
  gh,
  ghLogins,
  ghOrgs,
  ghTabAccount,
  ghToken,
  ghUser,
  ghVersion,
  installShims,
  loadGhAccounts,
  noreplyEmail,
  normalizeOwners,
  readGhBindings,
  realBin,
  removeGhBindingsFor,
  removeShims,
  resolveGh,
  saveGhAccounts,
  setGhDefault,
  shimPath,
  shimsUpToDate,
  versionAtLeast,
} from './github.ts';
import type { GhAccount, GhResolved } from './github.ts';
import { FAIL, OK, WARN, bold, cyan, dim, green, pad, red, yellow } from './format.ts';

export class GithubError extends Error {}

const print = (...lines: string[]) => console.log(lines.join('\n'));
const MIN_GH = '2.40.0';

function requireAccount(name: string | undefined): [string, GhAccount] {
  const all = loadGhAccounts();
  if (!name) throw new GithubError(t('Thiếu tên GitHub account.', 'Missing GitHub account name.'));
  if (all[name]) return [name, all[name]];
  const names = Object.keys(all);
  const hint = suggest(name, names);
  throw new GithubError(
    t(`Không có GitHub account "${name}".`, `No GitHub account named "${name}".`) +
      (hint ? t(` Ý bạn là ${bold(hint)}?`, ` Did you mean ${bold(hint)}?`) : '') +
      '\n' +
      dim(names.length ? t(`  GitHub account hiện có: ${names.join(', ')}`, `  GitHub accounts: ${names.join(', ')}`) : t('  Chưa có. Thêm: ccx github add <tên>', '  None yet. Add one: ccx github add <name>')),
  );
}

function requireGh(): string {
  const v = ghVersion();
  if (!v) throw new GithubError(t('Cần GitHub CLI (gh). Cài: brew install gh', 'GitHub CLI (gh) is required. Install: brew install gh'));
  if (!versionAtLeast(v, MIN_GH)) throw new GithubError(t(`gh ${v} quá cũ, cần ≥ ${MIN_GH} (nhiều account). Cập nhật: brew upgrade gh`, `gh ${v} is too old, ${MIN_GH}+ is needed (multiple accounts). Update: brew upgrade gh`));
  return v;
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export function describeGh(r: GhResolved | undefined, dir: string): string {
  if (!r) return dim(t('không account nào → git/gh chạy như bình thường', 'no account → git/gh run as usual'));
  const who = bold(r.name) + dim(` (${r.login})`);
  switch (r.source) {
    case 'tab':
      return who + dim(t(' · ghim cho tab này (cx github)', ' · pinned to this tab (cx github)'));
    case 'folder': {
      const own = r.folder === fs.realpathSync(dir);
      return who + dim(own ? t(' · gắn cho thư mục này', ' · bound to this folder') : t(` · gắn cho ${tildify(r.folder!)}`, ` · bound to ${tildify(r.folder!)}`));
    }
    case 'remote':
      return who + dim(t(` · repo của ${r.owner} (remote origin)`, ` · repo owned by ${r.owner} (remote origin)`));
    default:
      return who + dim(t(' · mặc định toàn máy (ccx github use)', ' · machine default (ccx github use)'));
  }
}

// Shim missing or not first on PATH → git/gh typed in this shell would bypass the account.
function shimWarning(): string | undefined {
  if (!fs.existsSync(shimPath('git'))) return undefined;
  const first = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  if (first === shimPath('git')) return undefined;
  return t(
    `git trong PATH hiện tại là ${first || '—'}, chưa phải shim của ccx. Mở tab terminal mới (cần eval "$(ccx init zsh)" trong ~/.zshrc).`,
    `git on the current PATH is ${first || '—'}, not the ccx shim. Open a new terminal tab (needs eval "$(ccx init zsh)" in ~/.zshrc).`,
  );
}

// ---------- list ----------

// Section printed by `ccx list` and `ccx github list`; nothing when no GitHub account exists.
export function printGithubSection(opts: { heading: boolean }): boolean {
  const all = loadGhAccounts();
  const names = Object.keys(all).sort();
  if (!names.length) return false;
  const def = getGhDefault();
  const tab = ghTabAccount();
  const here = resolveGh(process.cwd());
  if (opts.heading) print('', bold('GitHub') + dim('  (ccx github …)'));
  const nameW = Math.max(6, ...names.map((n) => n.length + 2));
  const loginW = Math.max(7, ...names.map((n) => all[n].login.length + 2));
  const emailW = Math.max(14, ...names.map((n) => all[n].authorEmail.length + 2));
  print('   ' + dim(pad('NAME', nameW) + pad('LOGIN', loginW) + pad('COMMIT EMAIL', emailW) + pad('TOKEN', 8) + 'OWNERS'));
  for (const n of names) {
    const a = all[n];
    const mk = (n === def ? yellow('★') : ' ') + (n === tab ? cyan('●') : ' ');
    const token = ghToken(a.login, a.host) ? green('ok') : red(t('thiếu', 'missing'));
    print(`${mk} ${pad(bold(n), nameW)}${pad(a.login, loginW)}${pad(a.authorEmail, emailW)}${pad(token, 8)}${dim(a.owners.join(', '))}`);
  }
  print(t('Ở đây: ', 'Here: ') + describeGh(here, process.cwd()));
  print(dim(t('★ mặc định (ccx github use)   ● tab này (cx github)', '★ default (ccx github use)   ● this tab (cx github)')));
  const warn = shimWarning();
  if (warn) print(`${WARN()} ${warn}`);
  return true;
}

function cmdGhList(): number {
  if (!printGithubSection({ heading: false })) {
    print(t('Chưa có GitHub account nào. Thêm: ', 'No GitHub account yet. Add one: ') + cyan(t('ccx github add <tên>', 'ccx github add <name>')));
  }
  const all = loadGhAccounts();
  const binds = [...readGhBindings()];
  if (binds.length) {
    print('', dim(t('Thư mục đã gắn (ccx github bind):', 'Bound folders (ccx github bind):')));
    for (const [dir, n] of binds) print(`  ${pad(tildify(dir), 40)} → ${bold(n)}${all[n] ? '' : red(t('  (account không còn)', '  (account gone)'))}`);
  }
  const known = new Set(Object.values(all).map((a) => a.login.toLowerCase()));
  const extra = ghLogins().logins.filter((l) => !known.has(l.toLowerCase()));
  if (extra.length) {
    print(dim(t(`gh đã đăng nhập nhưng chưa có trong ccx: ${extra.join(', ')} · thêm: ccx github add <tên> --login ${extra[0]}`, `Logged in to gh but not in ccx: ${extra.join(', ')} · add: ccx github add <name> --login ${extra[0]}`)));
  }
  return 0;
}

// ---------- add / remove ----------

async function pickLogin(args: string[], registered: Set<string>): Promise<string> {
  const before = ghLogins();
  const wanted = flag(args, '--login');
  if (wanted) {
    const hit = before.logins.find((l) => l.toLowerCase() === wanted.toLowerCase());
    if (!hit) throw new GithubError(t(`gh chưa đăng nhập ${wanted}. Bỏ --login để đăng nhập mới.`, `gh is not logged in as ${wanted}. Drop --login to log in.`));
    return hit;
  }
  if (!process.stdin.isTTY) throw new GithubError(t('Đăng nhập GitHub cần terminal (hoặc dùng --login <user> đã có trong gh).', 'GitHub login needs a terminal (or pass --login <user> already in gh).'));

  const free = before.logins.filter((l) => !registered.has(l.toLowerCase()));
  if (free.length) {
    print(t('gh đã đăng nhập sẵn:', 'Already logged in to gh:'));
    free.forEach((l, i) => print(`  ${cyan(String(i + 1))}  ${l}`));
    const answer = await ask(t(`Dùng account nào? (1-${free.length}, Enter = đăng nhập account mới) `, `Which one? (1-${free.length}, Enter = log in a new account) `));
    const i = Number(answer);
    if (Number.isInteger(i) && i >= 1 && i <= free.length) return free[i - 1];
  }

  const { browser } = parseBrowserFlag(args);
  const choice = pickLoginBrowser(browser ?? process.env.CCX_BROWSER);
  writeOpener(path.join(SHELL_DIR, 'ccx-open-private.sh'));
  print(dim(t(`Mở trang đăng nhập GitHub (${choice.name}). Đăng nhập đúng account muốn thêm.`, `Opening the GitHub sign-in page (${choice.name}). Sign in with the account to add.`)));
  const bin = realBin('gh')!;
  const env = { ...process.env, ...loginEnv(choice) };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const r = spawnSync(bin, ['auth', 'login', '--hostname', DEFAULT_HOST, '--git-protocol', 'https', '--web'], { stdio: 'inherit', env });
  const after = ghLogins();
  if (r.status !== 0 || !after.active) throw new GithubError(t('Đăng nhập GitHub không thành công.', 'GitHub login did not complete.'));
  const added = after.logins.find((l) => !before.logins.includes(l)) ?? after.active;
  // gh makes the new login active; give the machine its previous active account back.
  if (before.active && before.active !== added) gh(['auth', 'switch', '--hostname', DEFAULT_HOST, '--user', before.active]);
  return added;
}

async function cmdGhAdd(args: string[]): Promise<number> {
  const name = args[0];
  if (!name || name.startsWith('-')) throw new GithubError(t('Cách dùng: ccx github add <tên> [--login <user>] [--email <e>] [--author <tên>] [--ssh-key <file>]', 'Usage: ccx github add <name> [--login <user>] [--email <e>] [--author <name>] [--ssh-key <file>]'));
  if (!isValidName(name)) throw new GithubError(t('Tên chỉ gồm chữ, số, - và _ (tối đa 32 ký tự).', 'Names use letters, digits, - and _ (up to 32 characters).'));
  const all = loadGhAccounts();
  if (all[name]) throw new GithubError(t(`GitHub account "${name}" đã có. Xoá trước: ccx github remove ${name}`, `GitHub account "${name}" already exists. Remove it first: ccx github remove ${name}`));
  const sshKey = flag(args, '--ssh-key');
  if (sshKey && !fs.existsSync(sshKey)) throw new GithubError(t(`Không thấy SSH key: ${sshKey}`, `SSH key not found: ${sshKey}`));
  requireGh();

  const registered = new Set(Object.values(all).map((a) => a.login.toLowerCase()));
  const login = await pickLogin(args.slice(1), registered);
  const dup = Object.entries(all).find(([, a]) => a.login.toLowerCase() === login.toLowerCase());
  if (dup) throw new GithubError(t(`${login} đã là GitHub account ${bold(dup[0])} trong ccx.`, `${login} is already the ccx GitHub account ${bold(dup[0])}.`));

  const token = ghToken(login);
  const user = token ? ghUser(token) : undefined;
  if (!token || !user) throw new GithubError(t(`Không lấy được thông tin ${login} từ GitHub (gh auth token / gh api user).`, `Could not read ${login} from GitHub (gh auth token / gh api user).`));
  const orgs = ghOrgs(token);
  const account: GhAccount = {
    login: user.login,
    host: DEFAULT_HOST,
    authorName: flag(args, '--author') ?? user.name ?? user.login,
    authorEmail: flag(args, '--email') ?? user.email ?? noreplyEmail(user),
    sshKey: sshKey ? path.resolve(sshKey) : undefined,
    owners: normalizeOwners([user.login, ...orgs]),
    createdAt: new Date().toISOString(),
  };
  saveGhAccounts({ ...all, [name]: account });
  installShims();

  print(
    `${OK()} ` + t(`Đã thêm GitHub account ${bold(name)} → ${account.login}`, `Added GitHub account ${bold(name)} → ${account.login}`),
    dim(t(`  Commit: ${account.authorName} <${account.authorEmail}>`, `  Commits: ${account.authorName} <${account.authorEmail}>`) + (account.sshKey ? ` · SSH ${tildify(account.sshKey)}` : '')),
    dim(t(`  Tự dùng cho repo của: ${account.owners.join(', ')}`, `  Used automatically for repos owned by: ${account.owners.join(', ')}`)),
    '',
    t('Muốn dùng ở chỗ khác thì chọn 1 trong các cách sau (không bắt buộc):', 'To use it elsewhere, pick any one (optional):'),
    `  ${pad(cyan(`ccx github use ${name}`), 34)}` + t('mặc định toàn máy', 'machine default'),
    `  ${pad(cyan(`ccx github bind ${name}`), 34)}` + t('cho thư mục hiện tại', 'for the current folder'),
    `  ${pad(cyan(`cx github ${name}`), 34)}` + t('cho tab terminal này', 'for this terminal tab'),
  );
  const warn = shimWarning();
  if (warn) print('', `${WARN()} ${warn}`);
  return 0;
}

function cmdGhRemove(args: string[]): number {
  const [name, a] = requireAccount(args[0]);
  const all = loadGhAccounts();
  delete all[name];
  saveGhAccounts(all);
  const unbound = removeGhBindingsFor(name);
  if (getGhDefault() === undefined) setGhDefault(null);
  print(`${OK()} ` + t(`Đã xoá GitHub account ${bold(name)} (${a.login})`, `Removed GitHub account ${bold(name)} (${a.login})`) + (unbound ? dim(t(` · bỏ gắn ${unbound} thư mục`, ` · unbound ${unbound} folder(s)`)) : ''));
  if (args.includes('--logout')) {
    const r = gh(['auth', 'logout', '--hostname', a.host, '--user', a.login]);
    print(r.status === 0 ? `${OK()} ` + t(`Đã đăng xuất ${a.login} khỏi gh`, `Logged ${a.login} out of gh`) : `${FAIL()} ${r.stderr.trim()}`);
  } else {
    print(dim(t(`  ${a.login} vẫn đăng nhập trong gh. Đăng xuất luôn: thêm --logout`, `  ${a.login} stays logged in to gh. To log out too: add --logout`)));
  }
  if (!Object.keys(all).length) {
    removeShims();
    fs.rmSync(paths().github, { recursive: true, force: true });
    print(dim(t('  Hết GitHub account → đã gỡ shim git/gh, git/gh chạy như trước khi dùng ccx.', '  No GitHub accounts left → removed the git/gh shims; git/gh run as before ccx.')));
  }
  return 0;
}

// ---------- use / bind / owners / which ----------

function cmdGhUse(args: string[]): number {
  const target = args[0];
  if (!target) throw new GithubError(t('Cách dùng: ccx github use <tên> | -', 'Usage: ccx github use <name> | -'));
  if (target === '-') {
    setGhDefault(null);
    print(`${OK()} ` + t('Bỏ mặc định GitHub. Nơi không khớp cách nào khác: git/gh chạy như bình thường.', 'GitHub default cleared. Where nothing else matches, git/gh run as usual.'));
    return 0;
  }
  const [name, a] = requireAccount(target);
  setGhDefault(name);
  print(`${OK()} ` + t(`Mặc định GitHub: ${bold(name)}`, `GitHub default: ${bold(name)}`) + dim(` (${a.login})`));
  print(dim(t('  Áp dụng ngay cho lệnh git/gh tiếp theo, trừ tab đã ghim, thư mục đã gắn và repo của owner khác.', '  Applies to the next git/gh call, except pinned tabs, bound folders and repos of other owners.')));
  return 0;
}

function cmdGhBind(args: string[]): number {
  const target = args[0];
  const dir = flag(args, '--dir') ? path.resolve(flag(args, '--dir')!) : process.cwd();
  if (!target) throw new GithubError(t('Cách dùng: ccx github bind <tên> | - [--dir <thư mục>]', 'Usage: ccx github bind <name> | - [--dir <folder>]'));
  if (!fs.existsSync(dir)) throw new GithubError(t(`Thư mục không tồn tại: ${dir}`, `Folder does not exist: ${dir}`));
  const shown = tildify(fs.realpathSync(dir));
  if (target === '-') {
    bindGhFolder(dir, null);
    print(`${OK()} ` + t(`Bỏ gắn ${shown}. Ở đây dùng: `, `Unbound ${shown}. Here uses: `) + describeGh(resolveGh(dir), dir));
    return 0;
  }
  const [name, a] = requireAccount(target);
  bindGhFolder(dir, name);
  print(`${OK()} ` + t(`git/gh trong ${cyan(shown)} dùng `, `git/gh in ${cyan(shown)} use `) + bold(name) + dim(` (${a.login}) · ` + t('kể cả thư mục con', 'subfolders included')));
  return 0;
}

function cmdGhOwners(args: string[]): number {
  const [name, a] = requireAccount(args[0]);
  const changes = args.slice(1);
  if (changes.length) {
    let owners = [...a.owners];
    for (const c of changes) {
      if (c.startsWith('-')) owners = owners.filter((o) => o !== c.slice(1).toLowerCase());
      else owners.push(c.replace(/^\+/, ''));
    }
    const all = loadGhAccounts();
    all[name] = { ...a, owners: normalizeOwners(owners) };
    saveGhAccounts(all);
    a.owners = all[name].owners;
  }
  print(t(`${bold(name)} tự dùng cho repo của: `, `${bold(name)} is used automatically for repos owned by: `) + (a.owners.join(', ') || dim('—')));
  const clash = Object.entries(loadGhAccounts()).filter(([n, o]) => n !== name && o.owners.some((x) => a.owners.includes(x)));
  for (const [n, o] of clash) {
    const shared = o.owners.filter((x) => a.owners.includes(x));
    print(`${WARN()} ` + t(`${shared.join(', ')} cũng thuộc ${bold(n)} → repo của owner này không tự chọn được; dùng ccx github bind hoặc mặc định.`, `${shared.join(', ')} also belongs to ${bold(n)} → repos of that owner are not picked automatically; use ccx github bind or the default.`));
  }
  print(dim(t('  Sửa: ccx github owners <tên> +org -org', '  Edit: ccx github owners <name> +org -org')));
  return 0;
}

function cmdGhWhich(args: string[]): number {
  const dir = path.resolve(args[0] ?? process.cwd());
  if (!fs.existsSync(dir)) throw new GithubError(t(`Thư mục không tồn tại: ${dir}`, `Folder does not exist: ${dir}`));
  print(tildify(dir) + ' → ' + describeGh(resolveGh(dir), dir));
  return 0;
}

function cmdGhInstall(): number {
  if (!Object.keys(loadGhAccounts()).length) throw new GithubError(t('Chưa có GitHub account. Thêm: ccx github add <tên>', 'No GitHub account yet. Add one: ccx github add <name>'));
  installShims();
  print(`${OK()} ` + t(`Đã cài shim git/gh vào ${tildify(paths().bin)}`, `Installed the git/gh shims in ${tildify(paths().bin)}`));
  const warn = shimWarning();
  if (warn) print(`${WARN()} ${warn}`);
  return 0;
}

// Checks printed by `ccx doctor` when at least one GitHub account exists. Returns the number of errors.
export function githubDoctor(): number {
  const all = loadGhAccounts();
  if (!Object.keys(all).length) return 0;
  let errors = 0;
  const v = ghVersion();
  if (!v) {
    errors++;
    print(`${FAIL()} ` + t('GitHub: không tìm thấy gh', 'GitHub: gh not found'));
  } else if (!versionAtLeast(v, MIN_GH)) {
    errors++;
    print(`${FAIL()} ` + t(`GitHub: gh ${v} cần ≥ ${MIN_GH}`, `GitHub: gh ${v} needs ${MIN_GH}+`));
  } else print(`${OK()} gh ${v}`);
  if (shimsUpToDate()) print(`${OK()} ` + t('Shim git/gh ', 'git/gh shims ') + dim(`(${tildify(paths().bin)})`));
  else {
    errors++;
    print(`${FAIL()} ` + t('Shim git/gh cũ hoặc thiếu', 'git/gh shims outdated or missing') + dim(t('  · --fix hoặc ccx github install', '  · --fix or ccx github install')));
  }
  const warn = shimWarning();
  if (warn) print(`${WARN()} ${warn}`);
  for (const [n, a] of Object.entries(all)) {
    if (!ghToken(a.login, a.host)) {
      errors++;
      print(`${FAIL()} ` + t(`GitHub ${n}: gh không còn login ${a.login}`, `GitHub ${n}: gh has no login for ${a.login}`) + dim(`  · gh auth login`));
    }
  }
  return errors;
}

export function fixGithubShims(): void {
  if (Object.keys(loadGhAccounts()).length && !shimsUpToDate()) installShims();
}

// `cx github <name>` / `cx github -` / `cx` status, called through `ccx _cx github ...`.
export function cxGithub(args: string[]): number {
  const [action, name] = args;
  if (action === 'pin') {
    const [n, a] = requireAccount(name);
    print(`${cyan('●')} ` + t(`Tab này dùng GitHub ${bold(n)}`, `This tab uses GitHub ${bold(n)}`) + dim(` (${a.login}) · ` + t('chỉ tab này', 'this tab only')));
    return 0;
  }
  if (action === 'unpin') {
    print(t('Bỏ ghim GitHub. Tab này dùng: ', 'GitHub unpinned. This tab uses: ') + describeGh(resolveGh(process.cwd(), { ...process.env, CCX_GITHUB: '' }), process.cwd()));
    return 0;
  }
  printGithubStatus();
  return 0;
}

export function printGithubStatus(): void {
  if (!Object.keys(loadGhAccounts()).length) return;
  print(t('GitHub ở đây: ', 'GitHub here: ') + describeGh(resolveGh(process.cwd()), process.cwd()), dim(t('Ghim GitHub cho tab: cx github <tên> · bỏ: cx github -', 'Pin GitHub to this tab: cx github <name> · unpin: cx github -')));
}

function cmdGhHelp(): number {
  const line = (cmd: string, vi: string, en: string) => `  ${pad(cyan(cmd), 40)}${t(vi, en)}`;
  print(
    `${bold('ccx github')} — ` + t('nhiều GitHub account (gh, git push/pull, commit author, MCP)', 'many GitHub accounts (gh, git push/pull, commit author, MCP)'),
    '',
    line('ccx github list', 'liệt kê GitHub account', 'list GitHub accounts'),
    line(t('ccx github add <tên> [--login <user>]', 'ccx github add <name> [--login <user>]'), 'thêm account (đăng nhập gh, hoặc dùng login có sẵn)', 'add an account (gh login, or reuse an existing one)'),
    line('  --email --author --ssh-key', 'tác giả commit / SSH key riêng', 'commit author / own SSH key'),
    line(t('ccx github remove <tên> [--logout]', 'ccx github remove <name> [--logout]'), 'xoá khỏi ccx (--logout: đăng xuất gh luôn)', 'remove from ccx (--logout: log out of gh too)'),
    '',
    dim(t('  Chọn account — 4 cách độc lập, dùng cách nào cũng được (trùng nhau thì cách trên thắng):', '  Pick an account — 4 independent ways, use any (when several match, the higher one wins):')),
    line(t('cx github <tên> | -', 'cx github <name> | -'), 'ghim cho tab terminal này / bỏ ghim', 'pin to this terminal tab / unpin'),
    line(t('ccx github bind <tên> | - [--dir d]', 'ccx github bind <name> | - [--dir d]'), 'gắn cho thư mục (kể cả thư mục con)', 'bind to a folder (subfolders included)'),
    line(t('ccx github owners <tên> [+org -org]', 'ccx github owners <name> [+org -org]'), 'tự chọn theo owner của remote origin', 'picked automatically by the remote origin owner'),
    line(t('ccx github use <tên> | -', 'ccx github use <name> | -'), 'mặc định toàn máy', 'machine default'),
    '',
    line('ccx github which [dir]', 'account dùng ở thư mục này và vì sao', 'which account a folder uses and why'),
    line('ccx github install', 'cài lại shim git/gh vào ~/.ccx/bin', 'reinstall the git/gh shims in ~/.ccx/bin'),
    line('ccx uninstall --logout-github', 'khi gỡ ccx, logout luôn các login gh của ccx', 'when removing ccx, also log out its gh logins'),
  );
  return 0;
}

export async function cmdGithub(args: string[]): Promise<number> {
  const [sub = 'list', ...rest] = args;
  switch (sub) {
    case 'list':
    case 'ls':
      return cmdGhList();
    case 'add':
      return cmdGhAdd(rest);
    case 'remove':
    case 'rm':
      return cmdGhRemove(rest);
    case 'use':
      return cmdGhUse(rest);
    case 'bind':
      return cmdGhBind(rest);
    case 'owners':
      return cmdGhOwners(rest);
    case 'which':
      return cmdGhWhich(rest);
    case 'install':
      return cmdGhInstall();
    case 'help':
    case '--help':
    case '-h':
      return cmdGhHelp();
    default:
      throw new GithubError(t(`Không có lệnh "ccx github ${sub}". Xem: ccx github help`, `Unknown command "ccx github ${sub}". See: ccx github help`));
  }
}
