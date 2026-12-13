import { autoPick } from '../usage.ts';
import type { Usage } from '../usage.ts';

// After a turn: should this chat continue on another account? Pinned chats never move. The target is
// chosen by autoPick (same rule as `ccx` auto) among the other accounts still under the threshold.
// Returns the profile name to move to, or undefined to stay.
export function nextAccount(
  chat: { profile: string; pinned: boolean },
  fiveHourPct: number | undefined,
  threshold: number,
  usages: Usage[],
): string | undefined {
  if (chat.pinned || fiveHourPct === undefined || fiveHourPct < threshold) return undefined;
  const others = usages.filter((u) => u.name !== chat.profile && (u.fiveHour?.pct ?? 0) < threshold);
  return autoPick(others)?.name;
}
