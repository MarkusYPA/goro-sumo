import { describe, expect, it } from "vitest";
import {
  buildInterpolatedWorld,
  lerpAngle,
  type StateSnapshot,
} from "../src/client/multiplayer";
import { recordProfileMatchStat } from "../src/worker/stats";

function makeSnapshot(overrides: Partial<StateSnapshot> = {}): StateSnapshot {
  return {
    type: "state",
    tick: 10,
    serverTime: 1000,
    status: "playing",
    phase: "playing",
    roundNumber: 1,
    roundsToWin: 2,
    scores: { p1: 0, p2: 0 },
    countdownCue: null,
    lastRoundResult: null,
    matchWinnerId: null,
    bodies: [
      {
        id: "p1",
        kind: "wrestler",
        x: 0,
        y: 0,
        vx: 100,
        vy: 0,
        angle: 0,
        angularVelocity: 0,
        radius: 36,
        stamina: 1,
        dashCooldown: 0,
        throwCooldown: 0,
        thrownTimer: 0,
        outOfRing: false,
      },
    ],
    ...overrides,
  };
}

describe("Online 2P client snapshot interpolation", () => {
  it("wraps angular interpolation along the shortest arc across ±π", () => {
    // From +3.0 rad to -3.0 rad is a short +0.283 rad step across +π, NOT a 6 rad reversal!
    const mid = lerpAngle(3.0, -3.0, 0.5);
    expect(Math.abs(Math.abs(mid) - Math.PI)).toBeLessThan(0.05);

    const quarter = lerpAngle(0, Math.PI / 2, 0.5);
    expect(quarter).toBeCloseTo(Math.PI / 4, 5);
  });

  it("smoothly interpolates nearby body positions and snaps on large round-reset teleports", () => {
    const prev = makeSnapshot({
      tick: 10,
      bodies: [
        {
          id: "p1",
          kind: "wrestler",
          x: 10,
          y: 20,
          vx: 100,
          vy: 0,
          angle: 0,
          angularVelocity: 0,
          radius: 36,
          stamina: 0.6,
          dashCooldown: 0.4,
          throwCooldown: 0,
          thrownTimer: 0,
          outOfRing: false,
        },
      ],
    });
    const curr = makeSnapshot({
      tick: 13,
      bodies: [
        {
          id: "p1",
          kind: "wrestler",
          x: 30,
          y: 40,
          vx: 100,
          vy: 0,
          angle: 1.0,
          angularVelocity: 0,
          radius: 36,
          stamina: 0.6,
          dashCooldown: 0.35,
          throwCooldown: 0,
          thrownTimer: 0,
          outOfRing: false,
        },
      ],
    });

    const halfway = buildInterpolatedWorld(prev, curr, 0.5);
    expect(halfway.bodies[0].x).toBeCloseTo(20, 4);
    expect(halfway.bodies[0].y).toBeCloseTo(30, 4);
    expect(halfway.bodies[0].angle).toBeCloseTo(0.5, 4);

    // Large teleport (> 115 units, e.g., round reset) snaps immediately to curr without streaking
    const teleported = makeSnapshot({
      tick: 14,
      bodies: [{ ...curr.bodies[0], x: -120, y: 0 }],
    });
    const snapped = buildInterpolatedWorld(curr, teleported, 0.25);
    expect(snapped.bodies[0].x).toBe(-120);
  });
});

describe("Server-authoritative D1 online stat recording", () => {
  it("increments online_wins, online_losses, online_ring_outs, and streaks in D1", async () => {
    const store = new Map<
      string,
      {
        cpu_wins: number;
        cpu_losses: number;
        cpu_ring_outs: number;
        online_wins: number;
        online_losses: number;
        online_ring_outs: number;
        current_streak: number;
        best_streak: number;
      }
    >();

    const mockDb = {
      prepare(sql: string) {
        let params: unknown[] = [];
        const stmt = {
          bind(...args: unknown[]) {
            params = args;
            return stmt;
          },
          async first<T>() {
            if (sql.includes("FROM profile_stats")) {
              return (store.get(String(params[0])) ?? null) as T;
            }
            return null as T;
          },
          async run() {
            if (sql.includes("INSERT INTO profile_stats")) {
              const [
                profileId,
                cpu_wins,
                cpu_losses,
                cpu_ring_outs,
                online_wins,
                online_losses,
                online_ring_outs,
                current_streak,
                best_streak,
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
              store.set(profileId, {
                cpu_wins,
                cpu_losses,
                cpu_ring_outs,
                online_wins,
                online_losses,
                online_ring_outs,
                current_streak,
                best_streak,
              });
            }
            return { success: true };
          },
        };
        return stmt as unknown as D1PreparedStatement;
      },
    } as unknown as D1Database;

    const afterWin = await recordProfileMatchStat(mockDb, "prof-1", {
      mode: "online",
      won: true,
      ringOuts: 2,
    });
    expect(afterWin.onlineWins).toBe(1);
    expect(afterWin.onlineRingOuts).toBe(2);
    expect(afterWin.currentStreak).toBe(1);
    expect(afterWin.bestStreak).toBe(1);
    expect(afterWin.cpuWins).toBe(0);

    const afterLoss = await recordProfileMatchStat(mockDb, "prof-1", {
      mode: "online",
      won: false,
      ringOuts: 1,
    });
    expect(afterLoss.onlineWins).toBe(1);
    expect(afterLoss.onlineLosses).toBe(1);
    expect(afterLoss.onlineRingOuts).toBe(3);
    expect(afterLoss.currentStreak).toBe(0);
    expect(afterLoss.bestStreak).toBe(1);
  });
});
