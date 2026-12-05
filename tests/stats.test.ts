import { describe, expect, it } from "vitest";
import {
  EMPTY_PROFILE_STATS,
  type ProfileAuthResponse,
  type ProfileMeResponse,
} from "../src/shared/profile";
import {
  computeNextProfileStats,
  validateRecordMatchRequest,
  type LeaderboardResponse,
  type RecordMatchResponse,
} from "../src/shared/stats";
import { app, type WorkerBindings } from "../src/worker/index";
import type { ProfileDbRow } from "../src/worker/profiles";
import type { LeaderboardDbRow } from "../src/worker/stats";

function createStatsMockDb(): D1Database {
  const rows = new Map<string, ProfileDbRow>();

  function runStmt(sql: string, params: unknown[]) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    return {
      first: async <T>(): Promise<T | null> => {
        if (normalized.startsWith("SELECT id FROM profiles WHERE username_lower = ?")) {
          for (const row of rows.values()) {
            if (row.username_lower === String(params[0])) return { id: row.id } as T;
          }
          return null;
        }
        if (normalized.includes("WHERE p.session_token_hash = ?")) {
          for (const row of rows.values()) {
            if (row.session_token_hash === String(params[0])) return { ...row } as T;
          }
          return null;
        }
        return null;
      },
      all: async <T>(): Promise<{ results: T[] }> => {
        if (normalized.includes("INNER JOIN profile_stats s")) {
          const allRows: LeaderboardDbRow[] = [];
          for (const row of rows.values()) {
            allRows.push({
              profile_id: row.id,
              username: row.username,
              customization_json: row.customization_json,
              cpu_wins: row.cpu_wins ?? 0,
              cpu_losses: row.cpu_losses ?? 0,
              cpu_ring_outs: row.cpu_ring_outs ?? 0,
              online_wins: row.online_wins ?? 0,
              online_losses: row.online_losses ?? 0,
              online_ring_outs: row.online_ring_outs ?? 0,
              current_streak: row.current_streak ?? 0,
              best_streak: row.best_streak ?? 0,
            });
          }
          return { results: allRows as T[] };
        }
        return { results: [] };
      },
      run: async () => {
        if (normalized.startsWith("INSERT INTO profiles")) {
          const [id, username, usernameLower, tokenHash, pinHash, customizationJson, createdAt] =
            params as [string, string, string, string, string | null, string, string, string];
          rows.set(id, {
            id,
            username,
            username_lower: usernameLower,
            session_token_hash: tokenHash,
            pin_hash: pinHash,
            customization_json: customizationJson,
            created_at: createdAt,
            cpu_wins: 0,
            cpu_losses: 0,
            cpu_ring_outs: 0,
            online_wins: 0,
            online_losses: 0,
            online_ring_outs: 0,
            current_streak: 0,
            best_streak: 0,
          });
        } else if (normalized.startsWith("INSERT INTO profile_stats ( profile_id, cpu_wins")) {
          const [
            profileId,
            cpuWins,
            cpuLosses,
            cpuRingOuts,
            onlineWins,
            onlineLosses,
            onlineRingOuts,
            currentStreak,
            bestStreak,
          ] = params as [
            string,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
          ];
          const row = rows.get(profileId);
          if (row) {
            row.cpu_wins = cpuWins;
            row.cpu_losses = cpuLosses;
            row.cpu_ring_outs = cpuRingOuts;
            row.online_wins = onlineWins;
            row.online_losses = onlineLosses;
            row.online_ring_outs = onlineRingOuts;
            row.current_streak = currentStreak;
            row.best_streak = bestStreak;
          }
        }
        return { success: true };
      },
    };
  }

  return {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          return stmt;
        },
        first<T>() {
          return runStmt(sql, bound).first<T>();
        },
        all<T>() {
          return runStmt(sql, bound).all<T>();
        },
        run() {
          return runStmt(sql, bound).run();
        },
      };
      return stmt as unknown as D1PreparedStatement;
    },
    async batch(statements: D1PreparedStatement[]) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  } as unknown as D1Database;
}

describe("stats validation and streak calculation", () => {
  it("validates match result payloads cleanly", () => {
    expect(
      validateRecordMatchRequest({
        mode: "cpu",
        won: true,
        ringOuts: 2,
        difficulty: "hard",
      }),
    ).toEqual({
      ok: true,
      value: { mode: "cpu", won: true, ringOuts: 2, difficulty: "hard" },
    });

    expect(validateRecordMatchRequest({ mode: "dojo", won: true, ringOuts: 2 }).ok).toBe(false);
    expect(validateRecordMatchRequest({ mode: "cpu", won: "yes", ringOuts: 2 }).ok).toBe(false);
    expect(validateRecordMatchRequest({ mode: "cpu", won: true, ringOuts: -1 }).ok).toBe(false);
    expect(validateRecordMatchRequest({ mode: "cpu", won: true, ringOuts: 99 }).ok).toBe(false);
  });

  it("splits CPU/online stats and maintains currentStreak & bestStreak", () => {
    let s = { ...EMPTY_PROFILE_STATS };
    s = computeNextProfileStats(s, { mode: "cpu", won: true, ringOuts: 2 });
    s = computeNextProfileStats(s, { mode: "online", won: true, ringOuts: 2 });
    expect(s.cpuWins).toBe(1);
    expect(s.onlineWins).toBe(1);
    expect(s.currentStreak).toBe(2);
    expect(s.bestStreak).toBe(2);

    // Loss resets currentStreak but preserves bestStreak
    s = computeNextProfileStats(s, { mode: "cpu", won: false, ringOuts: 1 });
    expect(s.cpuLosses).toBe(1);
    expect(s.cpuRingOuts).toBe(3);
    expect(s.currentStreak).toBe(0);
    expect(s.bestStreak).toBe(2);
  });
});

describe("Worker /api/stats/match and /api/leaderboard endpoints", () => {
  it("records authenticated match results, rejects unauthenticated requests, and ranks leaderboard modes", async () => {
    const db = createStatsMockDb();
    const env = { APP_ENV: "preview", DB: db } as WorkerBindings;

    // Register two players + one idle player (0 matches)
    const regA = (await (
      await app.request(
        "/api/profile/register",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: "KotoDash",
            password: "pass1",
            customization: { mawashiId: "gold" },
          }),
        },
        env,
      )
    ).json()) as ProfileAuthResponse;

    const regB = (await (
      await app.request(
        "/api/profile/register",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: "MochiBoss",
            password: "pass2",
            customization: { mawashiId: "emerald" },
          }),
        },
        env,
      )
    ).json()) as ProfileAuthResponse;

    await app.request(
      "/api/profile/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "ZeroGames", password: "pass3" }),
      },
      env,
    );

    // Unauthenticated POST -> 401
    const unauth = await app.request(
      "/api/stats/match",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "cpu", won: true, ringOuts: 2 }),
      },
      env,
    );
    expect(unauth.status).toBe(401);

    // KotoDash wins 2 CPU matches
    for (let i = 0; i < 2; i++) {
      const res = await app.request(
        "/api/stats/match",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${regA.token}`,
          },
          body: JSON.stringify({ mode: "cpu", won: true, ringOuts: 2, difficulty: "medium" }),
        },
        env,
      );
      expect(res.status).toBe(200);
    }

    // MochiBoss wins 1 CPU match + 1 Online match, then loses 1 CPU match
    await app.request(
      "/api/stats/match",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${regB.token}`,
        },
        body: JSON.stringify({ mode: "cpu", won: true, ringOuts: 2 }),
      },
      env,
    );
    await app.request(
      "/api/stats/match",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${regB.token}`,
        },
        body: JSON.stringify({ mode: "online", won: true, ringOuts: 2 }),
      },
      env,
    );
    const lossRes = await app.request(
      "/api/stats/match",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${regB.token}`,
        },
        body: JSON.stringify({ mode: "cpu", won: false, ringOuts: 1 }),
      },
      env,
    );
    const lossBody = (await lossRes.json()) as RecordMatchResponse;
    expect(lossBody.stats.currentStreak).toBe(0);
    expect(lossBody.stats.bestStreak).toBe(2);

    // /me reflects persisted stats
    const meRes = await app.request(
      "/api/profile/me",
      { headers: { Authorization: `Bearer ${regA.token}` } },
      env,
    );
    const meBody = (await meRes.json()) as ProfileMeResponse;
    expect(meBody.profile.stats.cpuWins).toBe(2);
    expect(meBody.profile.stats.cpuRingOuts).toBe(4);

    // Overall leaderboard: both have 2 wins, KotoDash has 100% win rate > MochiBoss 67%, ZeroGames excluded
    const allLb = (await (
      await app.request("/api/leaderboard?mode=all", {}, env)
    ).json()) as LeaderboardResponse;
    expect(allLb.entries).toHaveLength(2);
    expect(allLb.entries[0].username).toBe("KotoDash");
    expect(allLb.entries[0].winRate).toBe(100);
    expect(allLb.entries[0].mawashiColor).toBe("#d97706");
    expect(allLb.entries[1].username).toBe("MochiBoss");
    expect(allLb.entries[1].winRate).toBe(67);

    // Online leaderboard: only MochiBoss has played an online match
    const onlineLb = (await (
      await app.request("/api/leaderboard?mode=online", {}, env)
    ).json()) as LeaderboardResponse;
    expect(onlineLb.entries).toHaveLength(1);
    expect(onlineLb.entries[0].username).toBe("MochiBoss");
    expect(onlineLb.entries[0].wins).toBe(1);
  });
});
