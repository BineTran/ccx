// Turns raw `claude -p --output-format stream-json` events into the few the UI draws.
// Pure: one raw event in, zero or more UI events out. Unknown events are dropped.

// Slash commands claude reports in init for a folder: all names, which are skills, which work only in a terminal.
export interface SlashCommands { commands: string[]; skills: string[]; terminal: string[] }

export type ChatEvent =
  | { type: 'init'; sessionId: string; model?: string; cwd?: string; profile?: string; slash?: SlashCommands } // profile: added by ccx; slash: kept by ccx, not sent to the UI
  | { type: 'user'; text: string; images?: string[] } // images: data URLs of pasted images
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; content: string; isError: boolean }
  | { type: 'permission'; requestId: string; tool: string; input: unknown; description?: string; rule?: string } // rule: ccx, what "always allow" would save
  | { type: 'permission_answered'; requestId: string; allow: boolean; rule?: string; auto?: boolean } // rule saved / auto-allowed by it
  | { type: 'result'; ok: boolean; interrupted: boolean; error?: string; costUsd?: number; durationMs?: number }
  | { type: 'quota'; fiveHour?: number; sevenDay?: number; resetsAt?: number }
  | { type: 'switch'; from: string; to: string; pct?: number; reason?: 'threshold' | 'pin' } // ccx: chat continues on another account
  | { type: 'effort'; effort: string | null } // ccx: next turn runs with this --effort (null = model default)
  | { type: 'model'; model: string } // ccx: next turn runs on this model, same session
  | { type: 'mode'; mode: string } // permission mode now in force: default | plan | acceptEdits (claude's status/init, or ccx)
  | { type: 'quota_warn'; profile: string; pct: number; noTarget?: boolean } // ccx: at threshold, not moved
  | { type: 'notice'; text: string }
  | { type: 'status'; busy: boolean }
  | { type: 'exit'; code: number | null; stderr?: string };

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('');
  return '';
}

const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
function slashOf(e: any): SlashCommands | undefined {
  if (!Array.isArray(e.slash_commands)) return undefined;
  return { commands: names(e.slash_commands), skills: names(e.skills), terminal: names(e.terminal_slash_commands) };
}

export function normalize(e: any): ChatEvent[] {
  if (!e || typeof e !== 'object') return [];
  switch (e.type) {
    case 'system':
      if (e.subtype === 'init' && e.session_id)
        return [{ type: 'init', sessionId: e.session_id, model: e.model, cwd: e.cwd, slash: slashOf(e) }, ...(e.permissionMode ? [{ type: 'mode' as const, mode: e.permissionMode }] : [])];
      if (e.subtype === 'status' && typeof e.permissionMode === 'string') return [{ type: 'mode', mode: e.permissionMode }];
      if (e.subtype === 'informational' && typeof e.content === 'string') return [{ type: 'notice', text: e.content }];
      return [];
    case 'stream_event': {
      const ev = e.event;
      if (e.parent_tool_use_id) return []; // sub-agent output stays inside its tool block
      if (ev?.type === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta' && ev.delta.text) return [{ type: 'text', text: ev.delta.text }];
        if (ev.delta?.type === 'thinking_delta' && ev.delta.thinking) return [{ type: 'thinking', text: ev.delta.thinking }];
      }
      return [];
    }
    case 'assistant': {
      // Text already streamed as deltas; take tool calls from the complete message (full input).
      // A local slash command (/context, /cost…) answers with one "<synthetic>" message and no deltas: take its text.
      if (e.parent_tool_use_id) return [];
      const blocks = Array.isArray(e.message?.content) ? e.message.content : [];
      if (e.message?.model === '<synthetic>')
        return blocks.filter((b: any) => b?.type === 'text' && b.text).map((b: any) => ({ type: 'text', text: b.text }));
      return blocks.filter((b: any) => b?.type === 'tool_use').map((b: any) => ({ type: 'tool_use', id: b.id, name: b.name, input: b.input }));
    }
    case 'user': {
      if (e.parent_tool_use_id) return [];
      const blocks = Array.isArray(e.message?.content) ? e.message.content : [];
      return blocks
        .filter((b: any) => b?.type === 'tool_result')
        .map((b: any) => ({ type: 'tool_result', id: b.tool_use_id, content: toolResultText(b.content), isError: !!b.is_error }));
    }
    case 'control_request':
      if (e.request?.subtype === 'can_use_tool')
        return [{ type: 'permission', requestId: e.request_id, tool: e.request.tool_name, input: e.request.input, description: e.request.description }];
      return [];
    case 'rate_limit_event': {
      const w = e.rate_limit_info?.unifiedWindows;
      if (!w) return [];
      return [{ type: 'quota', fiveHour: w.five_hour?.utilization, sevenDay: w.seven_day?.utilization, resetsAt: w.five_hour?.resetsAt }];
    }
    case 'result': {
      const interrupted = e.terminal_reason === 'aborted_streaming' || e.terminal_reason === 'aborted_tools';
      const ok = !e.is_error;
      const error = ok || interrupted ? undefined : (Array.isArray(e.errors) && e.errors.length ? e.errors.join('\n') : String(e.result ?? e.subtype));
      return [{ type: 'result', ok, interrupted, error, costUsd: e.total_cost_usd, durationMs: e.duration_ms }];
    }
    default:
      return [];
  }
}
