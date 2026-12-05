import type { BotDifficulty } from "./bot";
import type { ProfileStats } from "./profile";

export type MatchResultMode = "cpu" | "online";
export type LeaderboardMode = "all" | "cpu" | "online";

export interface RecordMatchRequest {
  mode: MatchResultMode;
  won: boolean;
  ringOuts: number;
  difficulty?: BotDifficulty;
}

export interface RecordMatchResponse {
  ok: true;
  stats: ProfileStats;
}

export interface LeaderboardEntry {
  rank: number;
  profileId: string;
  username: string;
  mawashiColor: string;
  wins: number;
  losses: number;
  ringOuts: number;
  winRate: number;
  currentStreak: number;
  bestStreak: number;
}

export interface LeaderboardResponse {
  ok: true;
  mode: LeaderboardMode;
  entries: LeaderboardEntry[];
}

export interface StatsErrorResponse {
  ok: false;
  error: string;
  code: "invalid_body" | "unauthorized" | "db_unconfigured" | "db_error";
}

export type RecordMatchValidationResult =
  | { ok: true; value: RecordMatchRequest }
  | { ok: false; error: string };

const MAX_RING_OUTS_PER_MATCH = 10;

export function parseLeaderboardMode(raw: string | undefined): LeaderboardMode {
  if (raw === "cpu" || raw === "online" || raw === "all") return raw;
  return "all";
}

/**
 * Validate a match completion payload submitted to POST /api/stats/match.
 */
export function validateRecordMatchRequest(raw: unknown): RecordMatchValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const input = raw as Record<string, unknown>;
  if (input.mode !== "cpu" && input.mode !== "online") {
    return { ok: false, error: "Mode must be 'cpu' or 'online'." };
  }

  if (typeof input.won !== "boolean") {
    return { ok: false, error: "'won' must be a boolean." };
  }

  if (
    typeof input.ringOuts !== "number" ||
    !Number.isInteger(input.ringOuts) ||
    input.ringOuts < 0 ||
    input.ringOuts > MAX_RING_OUTS_PER_MATCH
  ) {
    return {
      ok: false,
      error: `'ringOuts' must be an integer between 0 and ${MAX_RING_OUTS_PER_MATCH}.`,
    };
  }

  let difficulty: BotDifficulty | undefined;
  if (input.difficulty !== undefined) {
    if (
      input.difficulty !== "easy" &&
      input.difficulty !== "medium" &&
      input.difficulty !== "hard"
    ) {
      return { ok: false, error: "Difficulty must be 'easy', 'medium', or 'hard'." };
    }
    difficulty = input.difficulty;
  }

  return {
    ok: true,
    value: {
      mode: input.mode,
      won: input.won,
      ringOuts: input.ringOuts,
      ...(difficulty ? { difficulty } : {}),
    },
  };
}

/**
 * Pure deterministic calculation of updated win/loss, ring-out, and streak stats.
 */
export function computeNextProfileStats(
  current: ProfileStats,
  result: RecordMatchRequest,
): ProfileStats {
  const next: ProfileStats = { ...current };

  if (result.mode === "cpu") {
    if (result.won) next.cpuWins += 1;
    else next.cpuLosses += 1;
    next.cpuRingOuts += result.ringOuts;
  } else {
    if (result.won) next.onlineWins += 1;
    else next.onlineLosses += 1;
    next.onlineRingOuts += result.ringOuts;
  }

  if (result.won) {
    next.currentStreak += 1;
    if (next.currentStreak > next.bestStreak) {
      next.bestStreak = next.currentStreak;
    }
  } else {
    next.currentStreak = 0;
  }

  return next;
}

export function computeWinRate(wins: number, losses: number): number {
  const total = wins + losses;
  if (total <= 0) return 0;
  return Math.round((wins / total) * 100);
}
