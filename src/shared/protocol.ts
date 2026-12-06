import { sanitizeCustomization, type WrestlerCustomization } from "./customization";
import type { MatchPhase, RoundResult } from "./match";
import type { Body, CollisionEvent, Vec2 } from "./physics";

export const ROOM_CODE_LENGTH = 4;
/** Readable uppercase alphabet omitting visually ambiguous I and O. */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const ROOM_CODE_PATTERN = /^[A-Z]{4}$/;

export type RoomSeat = "p1" | "p2";
export type RoomStatus = "waiting" | "playing" | "opponent_left";

export interface RoomPlayerInfo {
  seat: RoomSeat;
  displayName: string;
  customization: WrestlerCustomization;
  connected: boolean;
  wantsRematch: boolean;
  isAuthenticated: boolean;
}

export interface SerializedBody {
  id: string;
  kind: Body["kind"];
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angularVelocity: number;
  radius: number;
  stamina: number;
  dashCooldown: number;
  throwCooldown: number;
  thrownTimer: number;
  outOfRing: boolean;
}

export type RoomFxEvent =
  | {
      kind: "dash";
      bodyId: string;
      strength: number;
      leverFraction: number;
      deltaVx: number;
      deltaVy: number;
      deltaAngularVelocity: number;
    }
  | {
      kind: "throw";
      throwerId: string;
      targetId: string;
      strength: number;
      leverFraction: number;
      slipped: boolean;
      targetDeltaVx: number;
      targetDeltaVy: number;
      targetDeltaAngularVelocity: number;
      throwerDeltaVx: number;
      throwerDeltaVy: number;
    }
  | { kind: "collision"; event: CollisionEvent }
  | { kind: "ring_out"; bodyId: string };

export type ClientMessage =
  | {
      type: "join";
      displayName?: string;
      customization?: Partial<WrestlerCustomization>;
      token?: string;
    }
  | {
      type: "pull";
      anchorOffset: Vec2;
      pullVector: Vec2;
    }
  | {
      type: "throw";
      targetId: string;
      anchorOffset: Vec2;
      pullVector: Vec2;
      slipped?: boolean;
    }
  | { type: "rematch" }
  | { type: "ping"; clientTime: number };

export type ServerMessage =
  | {
      type: "welcome";
      roomCode: string;
      seat: RoomSeat;
      status: RoomStatus;
      players: Partial<Record<RoomSeat, RoomPlayerInfo>>;
    }
  | {
      type: "room_status";
      status: RoomStatus;
      players: Partial<Record<RoomSeat, RoomPlayerInfo>>;
      reason?: string;
    }
  | {
      type: "state";
      tick: number;
      serverTime: number;
      status: RoomStatus;
      phase: MatchPhase | "warmup";
      roundNumber: number;
      roundsToWin: number;
      scores: { p1: number; p2: number };
      countdownCue: string | null;
      lastRoundResult: RoundResult | null;
      matchWinnerId: string | null;
      bodies: SerializedBody[];
    }
  | {
      type: "events";
      events: RoomFxEvent[];
    }
  | {
      type: "pong";
      clientTime: number;
      serverTime: number;
    }
  | {
      type: "error";
      code: "room_full" | "invalid_message" | "idle_timeout";
      message: string;
    };

/**
 * Normalize and validate a 4-letter room code, returning null if invalid.
 */
export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase();
  return ROOM_CODE_PATTERN.test(cleaned) ? cleaned : null;
}

/**
 * Generate a random 4-letter room code using the non-ambiguous uppercase alphabet.
 */
export function generateRoomCode(rng: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const idx = Math.floor(rng() * ROOM_CODE_ALPHABET.length) % ROOM_CODE_ALPHABET.length;
    code += ROOM_CODE_ALPHABET[idx];
  }
  return code;
}

/**
 * Sanitize a guest or signed-in display name for safe broadcast inside a room.
 */
export function sanitizeRoomDisplayName(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (trimmed.length < 1) return fallback;
  return trimmed.slice(0, 16);
}

function isFiniteVec2(raw: unknown): raw is Vec2 {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.x === "number" &&
    typeof obj.y === "number" &&
    Number.isFinite(obj.x) &&
    Number.isFinite(obj.y)
  );
}

/**
 * Strictly parse and validate a raw JSON WebSocket frame sent by a client.
 */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > 4096) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const msg = parsed as Record<string, unknown>;
  switch (msg.type) {
    case "join": {
      const displayName =
        typeof msg.displayName === "string" ? msg.displayName.slice(0, 32) : undefined;
      const customization =
        msg.customization && typeof msg.customization === "object"
          ? sanitizeCustomization(msg.customization)
          : undefined;
      const token =
        typeof msg.token === "string" && /^[0-9a-f]{32,128}$/i.test(msg.token)
          ? msg.token
          : undefined;
      return {
        type: "join",
        ...(displayName !== undefined ? { displayName } : {}),
        ...(customization !== undefined ? { customization } : {}),
        ...(token !== undefined ? { token } : {}),
      };
    }

    case "pull": {
      if (!isFiniteVec2(msg.anchorOffset) || !isFiniteVec2(msg.pullVector)) {
        return null;
      }
      return {
        type: "pull",
        anchorOffset: { x: msg.anchorOffset.x, y: msg.anchorOffset.y },
        pullVector: { x: msg.pullVector.x, y: msg.pullVector.y },
      };
    }

    case "throw": {
      if (
        typeof msg.targetId !== "string" ||
        msg.targetId.length < 1 ||
        msg.targetId.length > 32 ||
        !isFiniteVec2(msg.anchorOffset) ||
        !isFiniteVec2(msg.pullVector)
      ) {
        return null;
      }
      return {
        type: "throw",
        targetId: msg.targetId,
        anchorOffset: { x: msg.anchorOffset.x, y: msg.anchorOffset.y },
        pullVector: { x: msg.pullVector.x, y: msg.pullVector.y },
        ...(msg.slipped === true ? { slipped: true } : {}),
      };
    }

    case "rematch":
      return { type: "rematch" };

    case "ping": {
      if (typeof msg.clientTime !== "number" || !Number.isFinite(msg.clientTime)) {
        return null;
      }
      return { type: "ping", clientTime: msg.clientTime };
    }

    default:
      return null;
  }
}
