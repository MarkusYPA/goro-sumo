import { describe, expect, it } from "vitest";
import { RING_RADIUS, START_OFFSET } from "../src/shared/constants";
import {
  MATCH_OPPONENT_ID,
  MATCH_PLAYER_ID,
  applyMatchPull,
  applyMatchThrow,
  canAcceptMatchInput,
  createMatchState,
  getCountdownCue,
  resetMatch,
  stepMatch,
  type MatchState,
} from "../src/shared/match";
import { findBody } from "../src/shared/physics";

function advanceSeconds(match: MatchState, seconds: number): void {
  const dt = match.world.config.fixedDt;
  const ticks = Math.ceil(seconds / dt);
  for (let i = 0; i < ticks; i++) {
    stepMatch(match, dt);
  }
}

describe("Best-of-3 match state machine", () => {
  it("locks inputs during 3-2-1 countdown and unlocks on HAKKEYOI!", () => {
    const match = createMatchState({
      countdownSeconds: 2.25,
      goBannerSeconds: 0.6,
    });

    expect(match.phase).toBe("countdown");
    expect(canAcceptMatchInput(match)).toBe(false);
    expect(getCountdownCue(match)).toBe("3");

    // Pulls and throws are rejected during countdown
    const pullBlocked = applyMatchPull(match, {
      bodyId: MATCH_PLAYER_ID,
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 100, y: 0 },
    });
    expect(pullBlocked).toBeNull();
    expect(
      applyMatchThrow(match, {
        throwerId: MATCH_PLAYER_ID,
        targetId: MATCH_OPPONENT_ID,
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: 100, y: 0 },
      }),
    ).toBeNull();

    // Advance into "2" and "1"
    advanceSeconds(match, 0.8);
    expect(match.phase).toBe("countdown");
    expect(getCountdownCue(match)).toBe("2");

    advanceSeconds(match, 0.8);
    expect(match.phase).toBe("countdown");
    expect(getCountdownCue(match)).toBe("1");

    // Finish countdown -> enters playing with "HAKKEYOI!" banner
    advanceSeconds(match, 0.7);
    expect(match.phase).toBe("playing");
    expect(canAcceptMatchInput(match)).toBe(true);
    expect(getCountdownCue(match)).toBe("HAKKEYOI!");

    // Pull now succeeds
    const pullApplied = applyMatchPull(match, {
      bodyId: MATCH_PLAYER_ID,
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 100, y: 0 },
    });
    expect(pullApplied?.applied).toBe(true);

    // Go banner clears after goBannerSeconds
    advanceSeconds(match, 0.65);
    expect(getCountdownCue(match)).toBeNull();
  });

  it("scores round wins, resets positions between rounds, and finishes Best-of-3", () => {
    const match = createMatchState({
      roundsToWin: 2,
      countdownSeconds: 0.3,
      roundOverSeconds: 0.4,
    });

    // Finish Round 1 countdown
    advanceSeconds(match, 0.35);
    expect(match.phase).toBe("playing");

    // Push CPU out of ring in Round 1
    const cpuR1 = findBody(match.world, MATCH_OPPONENT_ID)!;
    cpuR1.x = RING_RADIUS + 12;
    const r1Step = stepMatch(match);

    expect(r1Step.phaseChanged).toBe(true);
    expect(r1Step.roundFinished).toEqual({
      roundNumber: 1,
      outcome: "p1_win",
      winnerId: MATCH_PLAYER_ID,
      loserId: MATCH_OPPONENT_ID,
    });
    expect(match.phase).toBe("round_over");
    expect(match.scores).toEqual({ p1: 1, p2: 0 });
    expect(canAcceptMatchInput(match)).toBe(false);

    // Intermission expires -> Round 2 starts fresh on shikiri-sen marks
    advanceSeconds(match, 0.45);
    expect(match.phase).toBe("countdown");
    expect(match.roundNumber).toBe(2);
    const p1R2 = findBody(match.world, MATCH_PLAYER_ID)!;
    const cpuR2 = findBody(match.world, MATCH_OPPONENT_ID)!;
    expect(p1R2.x).toBe(-START_OFFSET);
    expect(cpuR2.x).toBe(START_OFFSET);
    expect(p1R2.stamina).toBe(1);
    expect(cpuR2.outOfRing).toBe(false);

    // Round 2: CPU wins to tie 1-1
    advanceSeconds(match, 0.35);
    findBody(match.world, MATCH_PLAYER_ID)!.x = -(RING_RADIUS + 15);
    stepMatch(match);
    expect(match.scores).toEqual({ p1: 1, p2: 1 });
    expect(match.phase).toBe("round_over");

    // Round 3 (decider): Player wins 2-1 -> match_over
    advanceSeconds(match, 0.45);
    expect(match.roundNumber).toBe(3);
    advanceSeconds(match, 0.35);
    findBody(match.world, MATCH_OPPONENT_ID)!.y = RING_RADIUS + 20;
    const finalStep = stepMatch(match);

    expect(finalStep.matchFinished).toBe(true);
    expect(match.phase).toBe("match_over");
    expect(match.matchWinnerId).toBe(MATCH_PLAYER_ID);
    expect(match.scores).toEqual({ p1: 2, p2: 1 });
    expect(match.history).toHaveLength(3);
    expect(canAcceptMatchInput(match)).toBe(false);

    // Rematch cleanly resets everything to Round 1 countdown
    resetMatch(match);
    expect(match.phase).toBe("countdown");
    expect(match.roundNumber).toBe(1);
    expect(match.roundsPlayed).toBe(0);
    expect(match.scores).toEqual({ p1: 0, p2: 0 });
    expect(match.matchWinnerId).toBeNull();
    expect(match.history).toHaveLength(0);
  });

  it("treats simultaneous double ring-out as a draw and replays the round", () => {
    const match = createMatchState({
      roundsToWin: 2,
      countdownSeconds: 0,
      roundOverSeconds: 0.25,
    });

    expect(match.phase).toBe("playing");

    const p1 = findBody(match.world, MATCH_PLAYER_ID)!;
    const p2 = findBody(match.world, MATCH_OPPONENT_ID)!;
    p1.x = -(RING_RADIUS + 10);
    p2.x = RING_RADIUS + 10;

    const drawStep = stepMatch(match);
    expect(drawStep.roundFinished).toEqual({
      roundNumber: 1,
      outcome: "draw",
      winnerId: null,
      loserId: null,
    });
    expect(match.scores).toEqual({ p1: 0, p2: 0 });
    expect(match.roundsPlayed).toBe(1);
    expect(match.phase).toBe("round_over");

    // After intermission, replays Round 1 with scores still 0-0
    advanceSeconds(match, 0.3);
    expect(match.phase).toBe("playing");
    expect(match.roundNumber).toBe(1);
    expect(match.scores).toEqual({ p1: 0, p2: 0 });
  });

  it("allows close-range throws during playing phase", () => {
    const match = createMatchState({ countdownSeconds: 0 });
    const p1 = findBody(match.world, MATCH_PLAYER_ID)!;
    const p2 = findBody(match.world, MATCH_OPPONENT_ID)!;
    // Move within throw reach
    p1.x = -38;
    p2.x = 38;

    const res = applyMatchThrow(match, {
      throwerId: MATCH_PLAYER_ID,
      targetId: MATCH_OPPONENT_ID,
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 120, y: 0 },
    });
    expect(res?.applied).toBe(true);
    expect(p2.vx).toBeGreaterThan(200);
    expect(p1.vx).toBeLessThan(0);
  });
});
