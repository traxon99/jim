import { type CoopState, type ShareSnapshot, parseCoopState, parseShareSnapshot } from "@jim/core";

// Co-op live workouts (issue #976): a group as /api/coop/[code] returns it.

export interface CoopMember {
  userId: string;
  username: string | null;
  avatar: string | null;
  isHost: boolean;
  isMe: boolean;
  joinedAt: string;
  left: boolean;
  /** Only a member sees the others' states. */
  state: CoopState | null;
  stateAt: string | null;
}

export interface CoopCheerEvent {
  id: string;
  fromId: string;
  emoji: string;
  at: string;
}

export interface CoopView {
  code: string;
  name: string;
  snapshot: ShareSnapshot;
  createdAt: string;
  hostId: string;
  isMember: boolean;
  members: CoopMember[];
  /** Cheers sent to you in the last few minutes. */
  cheers: CoopCheerEvent[];
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** get_coop()'s jsonb, shaped; null when it isn't a group. */
export function parseCoopView(raw: unknown): CoopView | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const code = str(value.code);
  const name = str(value.name);
  const hostId = str(value.hostId);
  const snapshot = parseShareSnapshot(value.snapshot);
  if (!code || !name || !hostId || !snapshot) return null;
  const members: CoopMember[] = [];
  for (const item of Array.isArray(value.members) ? value.members : []) {
    const member = item as Record<string, unknown>;
    const userId = str(member.userId);
    if (!userId) continue;
    members.push({
      userId,
      username: str(member.username),
      avatar: str(member.avatar),
      isHost: member.isHost === true,
      isMe: member.isMe === true,
      joinedAt: new Date(str(member.joinedAt) ?? 0).toISOString(),
      left: member.left === true,
      state: parseCoopState(member.state),
      stateAt: member.stateAt ? new Date(String(member.stateAt)).toISOString() : null,
    });
  }
  const cheers: CoopCheerEvent[] = [];
  for (const item of Array.isArray(value.cheers) ? value.cheers : []) {
    const cheer = item as Record<string, unknown>;
    const id = str(cheer.id);
    const fromId = str(cheer.fromId);
    const emoji = str(cheer.emoji);
    if (id && fromId && emoji && cheer.at) {
      cheers.push({ id, fromId, emoji, at: new Date(String(cheer.at)).toISOString() });
    }
  }
  return {
    code,
    name,
    snapshot,
    createdAt: new Date(str(value.createdAt) ?? 0).toISOString(),
    hostId,
    isMember: value.isMember === true,
    members,
    cheers,
  };
}
