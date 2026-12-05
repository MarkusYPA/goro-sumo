import { DurableObject } from "cloudflare:workers";
import {
  MatchmakerRegistry,
  parseMaxOnlineRooms,
  type AllocateRoomResult,
  type MatchmakerStatus,
  type RoomSlotRecord,
  type RoomVisibility,
} from "../shared/matchmaker";
import type { WorkerBindings } from "./index";

interface ActiveRoomSqlRow {
  [key: string]: SqlStorageValue;
  code: string;
  visibility: string;
  player_count: number;
  created_at: number;
  updated_at: number;
}

/**
 * Lightweight SQLite-backed Durable Object coordinating Quick Match pairing,
 * Private 4-letter Ring creation, and the global concurrent rooms soft cap.
 */
export class Matchmaker extends DurableObject<WorkerBindings> {
  private registry!: MatchmakerRegistry;

  constructor(ctx: DurableObjectState, env: WorkerBindings) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS active_rooms (
          code TEXT PRIMARY KEY,
          visibility TEXT NOT NULL,
          player_count INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);

      const rows = this.ctx.storage.sql
        .exec<ActiveRoomSqlRow>(
          "SELECT code, visibility, player_count, created_at, updated_at FROM active_rooms",
        )
        .toArray();

      const initialRooms: RoomSlotRecord[] = rows.map((r) => ({
        code: r.code,
        visibility: r.visibility === "public" ? "public" : ("private" as RoomVisibility),
        playerCount: Number(r.player_count),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      }));

      this.registry = new MatchmakerRegistry({
        maxRooms: parseMaxOnlineRooms(env?.MAX_ONLINE_ROOMS),
        initialRooms,
      });
    });
  }

  async quickMatch(): Promise<AllocateRoomResult> {
    const { result, upserted, expired } = this.registry.allocateQuickMatch(Date.now());
    this.persistMutations(expired, upserted);
    return result;
  }

  async createPrivateRoom(): Promise<AllocateRoomResult> {
    const { result, upserted, expired } = this.registry.allocatePrivateRoom(Date.now());
    this.persistMutations(expired, upserted);
    return result;
  }

  async reportRoomState(code: string, playerCount: number): Promise<void> {
    const { upserted, deletedCode, expired } = this.registry.reportRoomState(
      code,
      playerCount,
      Date.now(),
    );
    const toDelete = deletedCode ? [...expired, deletedCode] : expired;
    this.persistMutations(toDelete, upserted);
  }

  async getStatus(): Promise<MatchmakerStatus> {
    const now = Date.now();
    const expired = this.registry.pruneExpired(now);
    this.persistMutations(expired);
    return this.registry.getStatus(now);
  }

  private persistMutations(
    deletedCodes: readonly string[],
    upserted?: RoomSlotRecord,
  ): void {
    for (let i = 0; i < deletedCodes.length; i++) {
      this.ctx.storage.sql.exec(
        "DELETE FROM active_rooms WHERE code = ?",
        deletedCodes[i],
      );
    }

    if (upserted) {
      this.ctx.storage.sql.exec(
        `INSERT INTO active_rooms (code, visibility, player_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET
           visibility = excluded.visibility,
           player_count = excluded.player_count,
           updated_at = excluded.updated_at`,
        upserted.code,
        upserted.visibility,
        upserted.playerCount,
        upserted.createdAt,
        upserted.updatedAt,
      );
    }
  }
}
