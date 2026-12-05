import { generateRoomCode, normalizeRoomCode } from "./protocol";

export const DEFAULT_MAX_ONLINE_ROOMS = 20;
export const DEFAULT_ROOM_TTL_MS = 120_000; // 2 minutes

export type RoomVisibility = "public" | "private";

export interface RoomSlotRecord {
  code: string;
  visibility: RoomVisibility;
  playerCount: number;
  createdAt: number;
  updatedAt: number;
}

export type AllocateRoomResult =
  | {
      ok: true;
      code: string;
      visibility: RoomVisibility;
      matched: boolean;
      activeRooms: number;
      maxRooms: number;
    }
  | {
      ok: false;
      code: "rooms_full";
      error: string;
      activeRooms: number;
      maxRooms: number;
    };

export interface MatchmakerStatus {
  ok: true;
  activeRooms: number;
  maxRooms: number;
  openPublicRooms: number;
}

export interface MultiplayerErrorResponse {
  ok: false;
  code: "rooms_full" | "unconfigured" | "error";
  error: string;
  activeRooms?: number;
  maxRooms?: number;
}

export function parseMaxOnlineRooms(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_MAX_ONLINE_ROOMS;
  }
  return Math.min(parsed, 500);
}

/**
 * Pure, deterministic room registry shared between the Matchmaker Durable Object
 * and Vitest unit tests (zero DOM or Cloudflare dependencies).
 */
export class MatchmakerRegistry {
  public readonly maxRooms: number;
  public readonly roomTtlMs: number;
  private readonly rooms = new Map<string, RoomSlotRecord>();

  constructor(options: {
    maxRooms?: number;
    roomTtlMs?: number;
    initialRooms?: readonly RoomSlotRecord[];
  } = {}) {
    this.maxRooms = Math.max(1, options.maxRooms ?? DEFAULT_MAX_ONLINE_ROOMS);
    this.roomTtlMs = Math.max(1000, options.roomTtlMs ?? DEFAULT_ROOM_TTL_MS);
    if (options.initialRooms) {
      for (const room of options.initialRooms) {
        this.rooms.set(room.code, { ...room });
      }
    }
  }

  public listRooms(): RoomSlotRecord[] {
    return Array.from(this.rooms.values()).map((r) => ({ ...r }));
  }

  /**
   * Prune expired rooms and return their deleted codes (for SQL persistence).
   */
  public pruneExpired(now: number): string[] {
    const expired: string[] = [];
    for (const [code, room] of this.rooms) {
      if (now - room.updatedAt >= this.roomTtlMs) {
        expired.push(code);
        this.rooms.delete(code);
      }
    }
    return expired;
  }

  public getStatus(now: number): MatchmakerStatus {
    this.pruneExpired(now);
    let openPublicRooms = 0;
    for (const room of this.rooms.values()) {
      if (room.visibility === "public" && room.playerCount < 2) {
        openPublicRooms += 1;
      }
    }
    return {
      ok: true,
      activeRooms: this.rooms.size,
      maxRooms: this.maxRooms,
      openPublicRooms,
    };
  }

  /**
   * Pair a player into the oldest open public room, or allocate a new public room if under cap.
   */
  public allocateQuickMatch(
    now: number,
    rng: () => number = Math.random,
  ): { result: AllocateRoomResult; upserted?: RoomSlotRecord; expired: string[] } {
    const expired = this.pruneExpired(now);

    let oldestOpen: RoomSlotRecord | null = null;
    for (const room of this.rooms.values()) {
      if (room.visibility === "public" && room.playerCount === 1) {
        if (!oldestOpen || room.createdAt < oldestOpen.createdAt) {
          oldestOpen = room;
        }
      }
    }

    if (oldestOpen) {
      oldestOpen.playerCount = 2;
      oldestOpen.updatedAt = now;
      return {
        expired,
        upserted: { ...oldestOpen },
        result: {
          ok: true,
          code: oldestOpen.code,
          visibility: "public",
          matched: true,
          activeRooms: this.rooms.size,
          maxRooms: this.maxRooms,
        },
      };
    }

    if (this.rooms.size >= this.maxRooms) {
      return {
        expired,
        result: {
          ok: false,
          code: "rooms_full",
          error: `All ${this.maxRooms} online rings are currently full — try again shortly or fight the CPU!`,
          activeRooms: this.rooms.size,
          maxRooms: this.maxRooms,
        },
      };
    }

    const code = this.generateUniqueCode(rng);
    const created: RoomSlotRecord = {
      code,
      visibility: "public",
      playerCount: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.rooms.set(code, created);

    return {
      expired,
      upserted: { ...created },
      result: {
        ok: true,
        code,
        visibility: "public",
        matched: false,
        activeRooms: this.rooms.size,
        maxRooms: this.maxRooms,
      },
    };
  }

  /**
   * Allocate a private 4-letter ring excluded from Quick Match pairing, respecting the global cap.
   */
  public allocatePrivateRoom(
    now: number,
    rng: () => number = Math.random,
  ): { result: AllocateRoomResult; upserted?: RoomSlotRecord; expired: string[] } {
    const expired = this.pruneExpired(now);

    if (this.rooms.size >= this.maxRooms) {
      return {
        expired,
        result: {
          ok: false,
          code: "rooms_full",
          error: `All ${this.maxRooms} online rings are currently full — try again shortly or fight the CPU!`,
          activeRooms: this.rooms.size,
          maxRooms: this.maxRooms,
        },
      };
    }

    const code = this.generateUniqueCode(rng);
    const created: RoomSlotRecord = {
      code,
      visibility: "private",
      playerCount: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.rooms.set(code, created);

    return {
      expired,
      upserted: { ...created },
      result: {
        ok: true,
        code,
        visibility: "private",
        matched: false,
        activeRooms: this.rooms.size,
        maxRooms: this.maxRooms,
      },
    };
  }

  /**
   * Synchronize actual room occupancy reported by `SumoRoom`.
   */
  public reportRoomState(
    rawCode: string,
    playerCount: number,
    now: number,
  ): { upserted?: RoomSlotRecord; deletedCode?: string; expired: string[] } {
    const expired = this.pruneExpired(now);
    const code = normalizeRoomCode(rawCode);
    if (!code) return { expired };

    if (playerCount <= 0) {
      const existed = this.rooms.delete(code);
      return {
        expired,
        ...(existed ? { deletedCode: code } : {}),
      };
    }

    const clampedCount = Math.min(2, Math.max(1, Math.floor(playerCount)));
    const existing = this.rooms.get(code);
    if (existing) {
      existing.playerCount = clampedCount;
      existing.updatedAt = now;
      return { expired, upserted: { ...existing } };
    }

    if (this.rooms.size < this.maxRooms) {
      const created: RoomSlotRecord = {
        code,
        visibility: "private",
        playerCount: clampedCount,
        createdAt: now,
        updatedAt: now,
      };
      this.rooms.set(code, created);
      return { expired, upserted: { ...created } };
    }

    return { expired };
  }

  private generateUniqueCode(rng: () => number): string {
    for (let attempt = 0; attempt < 64; attempt++) {
      const candidate = generateRoomCode(rng);
      if (!this.rooms.has(candidate)) {
        return candidate;
      }
    }
    return generateRoomCode(rng);
  }
}
