import { Hono } from "hono";
import { resolveWrestlerVisuals } from "../shared/customization";
import {
  EMPTY_PROFILE_STATS,
  parseCustomizationJson,
  type ProfileStats,
} from "../shared/profile";
import {
  computeNextProfileStats,
  computeWinRate,
  parseLeaderboardMode,
  validateRecordMatchRequest,
  type LeaderboardEntry,
  type LeaderboardMode,
  type LeaderboardResponse,
  type RecordMatchRequest,
  type RecordMatchResponse,
  type StatsErrorResponse,
} from "../shared/stats";
import type { AppEnv } from "./index";
import { authenticateRequest, mapRowToProfile } from "./profiles";

interface ProfileStatsRow {
  cpu_wins: number;
  cpu_losses: number;
  cpu_ring_outs: number;
  online_wins: number;
  online_losses: number;
  online_ring_outs: number;
  current_streak: number;
  best_streak: number;
}

/**
 * Authoritative D1 helper to record a completed match for a verified `profileId`.
 * Shared by POST /api/stats/match (CPU) and SumoRoom Durable Object (Online 2P).
 */
export async function recordProfileMatchStat(
  db: D1Database,
  profileId: string,
  result: RecordMatchRequest,
  existingStats?: ProfileStats,
): Promise<ProfileStats> {
  let current = existingStats;
  if (!current) {
    const row = await db
      .prepare(
        `SELECT
           cpu_wins, cpu_losses, cpu_ring_outs,
           online_wins, online_losses, online_ring_outs,
           current_streak, best_streak
         FROM profile_stats
         WHERE profile_id = ?`,
      )
      .bind(profileId)
      .first<ProfileStatsRow>();

    current = row
      ? {
          cpuWins: row.cpu_wins ?? 0,
          cpuLosses: row.cpu_losses ?? 0,
          cpuRingOuts: row.cpu_ring_outs ?? 0,
          onlineWins: row.online_wins ?? 0,
          onlineLosses: row.online_losses ?? 0,
          onlineRingOuts: row.online_ring_outs ?? 0,
          currentStreak: row.current_streak ?? 0,
          bestStreak: row.best_streak ?? 0,
        }
      : { ...EMPTY_PROFILE_STATS };
  }

  const nextStats = computeNextProfileStats(current, result);
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO profile_stats (
         profile_id, cpu_wins, cpu_losses, cpu_ring_outs,
         online_wins, online_losses, online_ring_outs,
         current_streak, best_streak, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(profile_id) DO UPDATE SET
         cpu_wins = excluded.cpu_wins,
         cpu_losses = excluded.cpu_losses,
         cpu_ring_outs = excluded.cpu_ring_outs,
         online_wins = excluded.online_wins,
         online_losses = excluded.online_losses,
         online_ring_outs = excluded.online_ring_outs,
         current_streak = excluded.current_streak,
         best_streak = excluded.best_streak,
         updated_at = excluded.updated_at`,
    )
    .bind(
      profileId,
      nextStats.cpuWins,
      nextStats.cpuLosses,
      nextStats.cpuRingOuts,
      nextStats.onlineWins,
      nextStats.onlineLosses,
      nextStats.onlineRingOuts,
      nextStats.currentStreak,
      nextStats.bestStreak,
      nowIso,
    )
    .run();

  return nextStats;
}

const MAX_LEADERBOARD_ENTRIES = 25;

export interface LeaderboardDbRow {
  profile_id: string;
  username: string;
  customization_json: string;
  cpu_wins: number;
  cpu_losses: number;
  cpu_ring_outs: number;
  online_wins: number;
  online_losses: number;
  online_ring_outs: number;
  current_streak: number;
  best_streak: number;
}

function errorJson(
  code: StatsErrorResponse["code"],
  error: string,
): StatsErrorResponse {
  return { ok: false, code, error };
}

function mapLeaderboardRows(
  rows: readonly LeaderboardDbRow[],
  mode: LeaderboardMode,
): LeaderboardEntry[] {
  const mapped = rows
    .map((row) => {
      const wins =
        mode === "cpu"
          ? row.cpu_wins
          : mode === "online"
            ? row.online_wins
            : row.cpu_wins + row.online_wins;
      const losses =
        mode === "cpu"
          ? row.cpu_losses
          : mode === "online"
            ? row.online_losses
            : row.cpu_losses + row.online_losses;
      const ringOuts =
        mode === "cpu"
          ? row.cpu_ring_outs
          : mode === "online"
            ? row.online_ring_outs
            : row.cpu_ring_outs + row.online_ring_outs;

      const visuals = resolveWrestlerVisuals(
        parseCustomizationJson(row.customization_json),
      );

      return {
        profileId: row.profile_id,
        username: row.username,
        mawashiColor: visuals.mawashiColor,
        wins,
        losses,
        ringOuts,
        winRate: computeWinRate(wins, losses),
        currentStreak: row.current_streak,
        bestStreak: row.best_streak,
      };
    })
    .filter((entry) => entry.wins + entry.losses > 0)
    .sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.bestStreak !== a.bestStreak) return b.bestStreak - a.bestStreak;
      if (b.ringOuts !== a.ringOuts) return b.ringOuts - a.ringOuts;
      return a.username.localeCompare(b.username);
    })
    .slice(0, MAX_LEADERBOARD_ENTRIES);

  return mapped.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));
}

export function createStatsRouter(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.post("/stats/match", async (c) => {
    const db = c.env?.DB;
    if (!db) {
      return c.json(errorJson("db_unconfigured", "Database is not configured."), 503);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(errorJson("invalid_body", "Request body must be valid JSON."), 400);
    }

    const validation = validateRecordMatchRequest(rawBody);
    if (!validation.ok) {
      return c.json(errorJson("invalid_body", validation.error), 400);
    }

    try {
      const row = await authenticateRequest(db, c.req.header("Authorization"));
      if (!row) {
        return c.json(
          errorJson("unauthorized", "Sign in to record match results."),
          401,
        );
      }

      const currentProfile = mapRowToProfile(row);
      const nextStats = await recordProfileMatchStat(
        db,
        row.id,
        validation.value,
        currentProfile.stats,
      );

      const payload: RecordMatchResponse = {
        ok: true,
        stats: nextStats,
      };
      return c.json(payload, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database error";
      console.error(JSON.stringify({ event: "stats_match_error", message }));
      return c.json(errorJson("db_error", "Could not save match stats right now."), 500);
    }
  });

  router.get("/leaderboard", async (c) => {
    const db = c.env?.DB;
    if (!db) {
      return c.json(errorJson("db_unconfigured", "Database is not configured."), 503);
    }

    const mode = parseLeaderboardMode(c.req.query("mode"));

    const whereClause =
      mode === "cpu"
        ? "(s.cpu_wins + s.cpu_losses) > 0"
        : mode === "online"
          ? "(s.online_wins + s.online_losses) > 0"
          : "(s.cpu_wins + s.cpu_losses + s.online_wins + s.online_losses) > 0";

    const orderClause =
      mode === "cpu"
        ? "s.cpu_wins DESC, s.best_streak DESC, s.cpu_ring_outs DESC"
        : mode === "online"
          ? "s.online_wins DESC, s.best_streak DESC, s.online_ring_outs DESC"
          : "(s.cpu_wins + s.online_wins) DESC, s.best_streak DESC, (s.cpu_ring_outs + s.online_ring_outs) DESC";

    try {
      const queryResult = await db
        .prepare(
          `SELECT
             p.id AS profile_id,
             p.username,
             p.customization_json,
             s.cpu_wins,
             s.cpu_losses,
             s.cpu_ring_outs,
             s.online_wins,
             s.online_losses,
             s.online_ring_outs,
             s.current_streak,
             s.best_streak
           FROM profiles p
           INNER JOIN profile_stats s ON s.profile_id = p.id
           WHERE ${whereClause}
           ORDER BY ${orderClause}
           LIMIT 50`,
        )
        .all<LeaderboardDbRow>();

      const entries = mapLeaderboardRows(queryResult.results ?? [], mode);
      const payload: LeaderboardResponse = {
        ok: true,
        mode,
        entries,
      };
      return c.json(payload, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database error";
      console.error(JSON.stringify({ event: "leaderboard_error", message }));
      return c.json(
        errorJson("db_error", "Could not load leaderboard right now."),
        500,
      );
    }
  });

  return router;
}
