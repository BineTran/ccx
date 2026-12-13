import { tildify } from './paths.ts';
import { listProfiles } from './profiles.ts';
import { addServers, planMcpSync, readMcp, removeServer } from './mcp.ts';
import type { McpPlan, McpState } from './mcp.ts';
import { runningSessions } from './procs.ts';
import { t } from './i18n.ts';
import { OK, WARN, bold, cyan, dim, green, pad, yellow } from './format.ts';

const print = (...lines: string[]) => console.log(lines.join('\n'));

export class McpError extends Error {}

function states(): McpState[] {
  return listProfiles().map((p) => readMcp({ name: p.name, file: p.configFile }));
}

// Used by `ccx doctor`: one line, only when something is off.
export function mcpDoctorLine(): string | undefined {
  const plan = planMcpSync(states());
  const parts: string[] = [];
  if (plan.adds.length) parts.push(t(`${plan.adds.length} profile thiếu MCP server`, `${plan.adds.length} profile(s) miss MCP servers`));
  if (plan.conflicts.length) parts.push(t(`${plan.conflicts.length} server khác cấu hình giữa các profile`, `${plan.conflicts.length} server(s) configured differently across profiles`));
  return parts.length ? `${WARN()} MCP: ${parts.join(' · ')}` + dim(' · ccx mcp') : undefined;
}

function printTable(list: McpState[], plan: McpPlan): void {
  const servers = [...new Set(list.flatMap((s) => Object.keys(s.servers)))].sort();
  const clash = new Set(plan.conflicts.map((c) => c.server));
  if (!servers.length) {
    print(dim(t('Chưa profile nào có MCP server scope user.', 'No profile has a user-scope MCP server yet.')));
  } else {
    const w = Math.max(8, ...servers.map((s) => s.length)) + 2;
    print(bold(pad('server', w)) + list.map((s) => bold(pad(s.name, 10))).join(''));
    for (const server of servers) {
      const cells = list.map((s) => {
        if (!(server in s.servers)) return pad(dim('·'), 10);
        return pad(clash.has(server) ? yellow('≠') : green('✓'), 10);
      });
      print(pad(cyan(server), w) + cells.join(''));
    }
    print(dim(t('✓ có · · thiếu · ≠ cấu hình khác nhau (sync bỏ qua)', '✓ present · · missing · ≠ configured differently (sync skips it)')));
  }
  for (const s of list) {
    if (!s.readable) print(`${WARN()} ${s.name}: ` + t(`không đọc được ${tildify(s.file)}`, `cannot read ${tildify(s.file)}`));
    for (const [dir, names] of Object.entries(s.local)) {
      print(dim(t(`– ${s.name}: ${names.join(', ')} là scope local của ${tildify(dir)}, không đồng bộ`, `– ${s.name}: ${names.join(', ')} is local scope of ${tildify(dir)}, not synced`)));
    }
  }
}

function printConflicts(plan: McpPlan): void {
  for (const c of plan.conflicts) {
    print(
      `${WARN()} ${cyan(c.server)}: ` +
        t(`cấu hình khác nhau ở ${c.profiles.join(', ')} — không đồng bộ.`, `configured differently in ${c.profiles.join(', ')} — not synced.`) +
        dim(t(` Giữ một bản: ccx mcp rm ${c.server} rồi thêm lại ở một profile.`, ` Keep one: ccx mcp rm ${c.server}, then add it again in one profile.`)),
    );
  }
}

function cmdStatus(): number {
  const list = states();
  const plan = planMcpSync(list);
  printTable(list, plan);
  printConflicts(plan);
  if (plan.adds.length) {
    print('', t('ccx mcp sync sẽ thêm:', 'ccx mcp sync would add:'));
    for (const a of plan.adds) print(`  ${a.name}: ${a.servers.map((s) => cyan(s)).join(', ')}`);
  } else if (list.some((s) => Object.keys(s.servers).length)) {
    print(`${OK()} ` + t('Mọi profile đã cùng bộ MCP server.', 'Every profile has the same MCP servers.'));
  }
  return 0;
}

function restartHint(names: string[]): void {
  const running = runningSessions();
  const busy = names.filter((n) => running[n]);
  if (busy.length) {
    print(dim(t(`Session đang chạy (${busy.join(', ')}) cần mở lại để thấy thay đổi.`, `Running sessions (${busy.join(', ')}) must be restarted to see the change.`)));
  }
}

function cmdSync(): number {
  const list = states();
  const plan = planMcpSync(list);
  printConflicts(plan);
  if (!plan.adds.length) {
    print(`${OK()} ` + t('Không có gì để đồng bộ.', 'Nothing to sync.'));
    return plan.conflicts.length ? 1 : 0;
  }
  const byName = new Map(list.map((s) => [s.name, s]));
  for (const a of plan.adds) {
    const pick = Object.fromEntries(a.servers.map((k) => [k, plan.merged[k]]));
    addServers(byName.get(a.name)!.file, pick);
    print(`${OK()} ${a.name}: + ${a.servers.map((s) => cyan(s)).join(', ')}`);
  }
  print(dim(t('MCP cần đăng nhập (OAuth) có thể phải /mcp → Authenticate một lần trong từng profile.', 'OAuth MCP servers may need /mcp → Authenticate once in each profile.')));
  restartHint(plan.adds.map((a) => a.name));
  return plan.conflicts.length ? 1 : 0;
}

function cmdRm(server: string | undefined): number {
  if (!server) throw new McpError(t('Thiếu tên server. Dùng: ccx mcp rm <server>', 'Missing server name. Usage: ccx mcp rm <server>'));
  const removed = states().filter((s) => removeServer(s.file, server)).map((s) => s.name);
  if (!removed.length) {
    print(`${WARN()} ` + t(`Không profile nào có ${server} (scope user).`, `No profile has ${server} (user scope).`));
    return 1;
  }
  print(`${OK()} ` + t(`Đã xoá ${cyan(server)} khỏi: ${removed.join(', ')}`, `Removed ${cyan(server)} from: ${removed.join(', ')}`));
  restartHint(removed);
  return 0;
}

export function cmdMcp([sub = 'status', ...args]: string[]): number {
  switch (sub) {
    case 'status':
      return cmdStatus();
    case 'sync':
      return cmdSync();
    case 'rm':
    case 'remove':
      return cmdRm(args[0]);
    default:
      throw new McpError(
        t(`Không có lệnh "ccx mcp ${sub}". Dùng: ccx mcp [status] | sync | rm <server>`, `Unknown command "ccx mcp ${sub}". Usage: ccx mcp [status] | sync | rm <server>`)
      );
  }
}
