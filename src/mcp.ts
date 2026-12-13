import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { writeFileAtomic } from './profiles.ts';

// Claude Code keeps user-scope MCP servers (`claude mcp add -s user`) under the top-level `mcpServers`
// key of <CLAUDE_CONFIG_DIR>/.claude.json. That file also holds the login identity, so it cannot be a
// shared symlink; ccx syncs only this one key and leaves everything else in the file as it is.

export type Servers = Record<string, unknown>;

export interface McpSide {
  name: string; // profile name
  file: string; // its .claude.json
}

export interface McpState extends McpSide {
  servers: Servers;
  local: Record<string, string[]>; // project path → local-scope server names (never synced)
  readable: boolean;
}

export interface McpPlan {
  merged: Servers; // every server name that has one config across all profiles
  adds: { name: string; servers: string[] }[]; // per profile: what sync would add
  conflicts: { server: string; profiles: string[] }[]; // same name, different config → left alone
}

function readJson(file: string): any | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

export function readMcp(side: McpSide): McpState {
  const json = readJson(side.file);
  const servers: Servers = json && typeof json.mcpServers === 'object' && json.mcpServers ? json.mcpServers : {};
  const local: Record<string, string[]> = {};
  for (const [dir, proj] of Object.entries<any>(json?.projects ?? {})) {
    const names = Object.keys(proj?.mcpServers ?? {});
    if (names.length) local[dir] = names;
  }
  return { ...side, servers, local, readable: json !== undefined };
}

// Union by server name. A name whose config differs between profiles is a conflict: nothing is copied
// for it, so a sync never overwrites a server someone configured on purpose.
export function planMcpSync(states: McpState[]): McpPlan {
  const seen = new Map<string, { config: unknown; profiles: string[]; clash: boolean }>();
  for (const s of states) {
    for (const [server, config] of Object.entries(s.servers)) {
      const cur = seen.get(server);
      if (!cur) seen.set(server, { config, profiles: [s.name], clash: false });
      else {
        cur.profiles.push(s.name);
        if (!isDeepStrictEqual(cur.config, config)) cur.clash = true;
      }
    }
  }
  const merged: Servers = {};
  const conflicts: McpPlan['conflicts'] = [];
  for (const [server, v] of [...seen].sort(([a], [b]) => a.localeCompare(b))) {
    if (v.clash) conflicts.push({ server, profiles: v.profiles });
    else merged[server] = v.config;
  }
  const adds = states
    .filter((s) => s.readable)
    .map((s) => ({ name: s.name, servers: Object.keys(merged).filter((k) => !(k in s.servers)) }))
    .filter((a) => a.servers.length);
  return { merged, adds, conflicts };
}

// Re-reads the file right before writing so a change Claude Code made meanwhile is kept.
export function addServers(file: string, servers: Servers): void {
  const json = readJson(file);
  if (!json) throw new Error(`cannot read ${file}`);
  json.mcpServers = { ...(json.mcpServers ?? {}), ...servers };
  writeFileAtomic(file, JSON.stringify(json, null, 2));
}

export function removeServer(file: string, server: string): boolean {
  const json = readJson(file);
  if (!json?.mcpServers || !(server in json.mcpServers)) return false;
  delete json.mcpServers[server];
  writeFileAtomic(file, JSON.stringify(json, null, 2));
  return true;
}
