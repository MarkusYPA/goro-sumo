import { START_OFFSET } from "./constants";
import {
  applyPull,
  createBody,
  createWorld,
  findBody,
  releaseGrab,
  startGrab,
  stepWorld,
  type GrabStartResult,
  type PhysicsConfig,
  type PullInput,
  type PullResult,
  type StepResult,
  type WorldState,
} from "./physics";

export const MATCH_PLAYER_ID = "player";
export const MATCH_OPPONENT_ID = "cpu";

export type MatchPhase = "countdown" | "playing" | "round_over" | "match_over";
export type RoundOutcome = "p1_win" | "p2_win" | "draw";

export interface MatchConfig {
  /** Number of round wins required to win the match (2 = Best of 3). */
  roundsToWin: number;
  /** Total countdown time in seconds before play begins (divided into 3-2-1). */
  countdownSeconds: number;
  /** How long the "HAKKEYOI!" callout remains active once play starts. */
  goBannerSeconds: number;
  /** Intermission in seconds after a non-final round finishes before next countdown. */
  roundOverSeconds: number;
  /** Optional physics overrides applied to each round's world. */
  physics?: Partial<PhysicsConfig>;
}

export const DEFAULT_MATCH_CONFIG: Readonly<MatchConfig> = Object.freeze({
  roundsToWin: 2,
  countdownSeconds: 2.25,
  goBannerSeconds: 0.65,
  roundOverSeconds: 1.5,
});

export interface MatchParticipants {
  p1Id: string;
  p2Id: string;
}

export interface RoundResult {
  roundNumber: number;
  outcome: RoundOutcome;
  winnerId: string | null;
  loserId: string | null;
}

export interface MatchState {
  config: MatchConfig;
  participants: MatchParticipants;
  phase: MatchPhase;
  /** 1-indexed active round number (replays on a draw without advancing). */
  roundNumber: number;
  /** Total rounds concluded so far (including draws). */
  roundsPlayed: number;
  scores: {
    p1: number;
    p2: number;
  };
  /** Seconds remaining in `countdown` or `round_over`. */
  phaseTimer: number;
  /** Seconds remaining for the live "HAKKEYOI!" callout during `playing`. */
  goBannerTimer: number;
  lastRoundResult: RoundResult | null;
  matchWinnerId: string | null;
  history: RoundResult[];
  world: WorldState;
}

export interface MatchStepResult {
  step: StepResult | null;
  previousPhase: MatchPhase;
  phaseChanged: boolean;
  roundFinished: RoundResult | null;
  matchFinished: boolean;
}

export type MatchGrabStartResult =
  | GrabStartResult
  | { started: false; reason: "match_not_playing" };

/**
 * Create a clean, symmetric 1v1 sumo world with both wrestlers on the shikiri-sen marks.
 */
export function createMatchWorld(
  participants: MatchParticipants = {
    p1Id: MATCH_PLAYER_ID,
    p2Id: MATCH_OPPONENT_ID,
  },
  physics?: Partial<PhysicsConfig>,
): WorldState {
  return createWorld(
    [
      createBody({
        id: participants.p1Id,
        kind: "wrestler",
        x: -START_OFFSET,
        y: 0,
        angle: 0,
      }),
      createBody({
        id: participants.p2Id,
        kind: "wrestler",
        x: START_OFFSET,
        y: 0,
        angle: Math.PI,
      }),
    ],
    physics,
  );
}

/**
 * Create a new Best-of-3 (or custom roundsToWin) match starting at Round 1 countdown.
 */
export function createMatchState(
  config: Partial<MatchConfig> = {},
  participants: MatchParticipants = {
    p1Id: MATCH_PLAYER_ID,
    p2Id: MATCH_OPPONENT_ID,
  },
): MatchState {
  const mergedConfig: MatchConfig = {
    ...DEFAULT_MATCH_CONFIG,
    ...config,
    roundsToWin: Math.max(1, Math.floor(config.roundsToWin ?? DEFAULT_MATCH_CONFIG.roundsToWin)),
    countdownSeconds: Math.max(0, config.countdownSeconds ?? DEFAULT_MATCH_CONFIG.countdownSeconds),
    goBannerSeconds: Math.max(0, config.goBannerSeconds ?? DEFAULT_MATCH_CONFIG.goBannerSeconds),
    roundOverSeconds: Math.max(0, config.roundOverSeconds ?? DEFAULT_MATCH_CONFIG.roundOverSeconds),
  };

  const startsPlaying = mergedConfig.countdownSeconds === 0;

  return {
    config: mergedConfig,
    participants: { ...participants },
    phase: startsPlaying ? "playing" : "countdown",
    roundNumber: 1,
    roundsPlayed: 0,
    scores: { p1: 0, p2: 0 },
    phaseTimer: mergedConfig.countdownSeconds,
    goBannerTimer: startsPlaying ? mergedConfig.goBannerSeconds : 0,
    lastRoundResult: null,
    matchWinnerId: null,
    history: [],
    world: createMatchWorld(participants, mergedConfig.physics),
  };
}

/**
 * Reset an existing match back to Round 1 countdown with fresh scores and world.
 */
export function resetMatch(match: MatchState): void {
  const startsPlaying = match.config.countdownSeconds === 0;
  match.phase = startsPlaying ? "playing" : "countdown";
  match.roundNumber = 1;
  match.roundsPlayed = 0;
  match.scores.p1 = 0;
  match.scores.p2 = 0;
  match.phaseTimer = match.config.countdownSeconds;
  match.goBannerTimer = startsPlaying ? match.config.goBannerSeconds : 0;
  match.lastRoundResult = null;
  match.matchWinnerId = null;
  match.history = [];
  match.world = createMatchWorld(match.participants, match.config.physics);
}

/**
 * Whether player / bot actions are currently allowed (locked during countdown and intermissions).
 */
export function canAcceptMatchInput(match: MatchState): boolean {
  return match.phase === "playing";
}

/**
 * Guarded direct-pull helper that enforces match phase input locking.
 */
export function applyMatchPull(
  match: MatchState,
  input: PullInput,
): PullResult | null {
  if (!canAcceptMatchInput(match)) return null;
  return applyPull(match.world, input);
}

/**
 * Guarded belt-grab helper that enforces match phase input locking.
 */
export function startMatchGrab(
  match: MatchState,
  grabberId: string,
): MatchGrabStartResult {
  if (!canAcceptMatchInput(match)) {
    return { started: false, reason: "match_not_playing" };
  }
  return startGrab(match.world, grabberId);
}

/**
 * Release any active belt grab held by `grabberId`.
 */
export function releaseMatchGrab(match: MatchState, grabberId: string): boolean {
  return releaseGrab(match.world, grabberId);
}

/**
 * Human-readable countdown / go cue for HUD overlays ("3", "2", "1", "HAKKEYOI!", or null).
 */
export function getCountdownCue(match: MatchState): string | null {
  if (match.phase === "countdown") {
    const stepDuration = match.config.countdownSeconds / 3;
    if (stepDuration <= 0) return "HAKKEYOI!";
    const remaining = Math.ceil(match.phaseTimer / stepDuration);
    return String(Math.min(3, Math.max(1, remaining)));
  }

  if (match.phase === "playing" && match.goBannerTimer > 0) {
    return "HAKKEYOI!";
  }

  return null;
}

/**
 * Advance the match state machine by one deterministic tick `dt`.
 */
export function stepMatch(
  match: MatchState,
  dt: number = match.world.config.fixedDt,
): MatchStepResult {
  const previousPhase = match.phase;
  let step: StepResult | null = null;
  let roundFinished: RoundResult | null = null;
  let matchFinished = false;

  if (match.phase === "countdown") {
    match.phaseTimer = Math.max(0, match.phaseTimer - dt);
    if (match.phaseTimer <= 0) {
      match.phase = "playing";
      match.goBannerTimer = match.config.goBannerSeconds;
    }

    return {
      step,
      previousPhase,
      phaseChanged: match.phase !== previousPhase,
      roundFinished,
      matchFinished,
    };
  }

  if (match.phase === "playing") {
    if (match.goBannerTimer > 0) {
      match.goBannerTimer = Math.max(0, match.goBannerTimer - dt);
    }

    step = stepWorld(match.world, dt);

    const p1 = findBody(match.world, match.participants.p1Id);
    const p2 = findBody(match.world, match.participants.p2Id);
    const p1Out = Boolean(p1?.outOfRing);
    const p2Out = Boolean(p2?.outOfRing);

    if (p1Out || p2Out) {
      let outcome: RoundOutcome;
      let winnerId: string | null = null;
      let loserId: string | null = null;

      if (p1Out && p2Out) {
        outcome = "draw";
      } else if (p1Out) {
        outcome = "p2_win";
        winnerId = match.participants.p2Id;
        loserId = match.participants.p1Id;
        match.scores.p2 += 1;
      } else {
        outcome = "p1_win";
        winnerId = match.participants.p1Id;
        loserId = match.participants.p2Id;
        match.scores.p1 += 1;
      }

      roundFinished = {
        roundNumber: match.roundNumber,
        outcome,
        winnerId,
        loserId,
      };
      match.lastRoundResult = roundFinished;
      match.history.push(roundFinished);
      match.roundsPlayed += 1;
      match.goBannerTimer = 0;

      const p1WonMatch = match.scores.p1 >= match.config.roundsToWin;
      const p2WonMatch = match.scores.p2 >= match.config.roundsToWin;

      if (p1WonMatch || p2WonMatch) {
        match.phase = "match_over";
        match.phaseTimer = 0;
        match.matchWinnerId = p1WonMatch
          ? match.participants.p1Id
          : match.participants.p2Id;
        matchFinished = true;
      } else {
        match.phase = "round_over";
        match.phaseTimer = match.config.roundOverSeconds;
      }
    }

    return {
      step,
      previousPhase,
      phaseChanged: match.phase !== previousPhase,
      roundFinished,
      matchFinished,
    };
  }

  if (match.phase === "round_over") {
    // Let wrestlers coast out smoothly while inputs stay locked during intermission.
    step = stepWorld(match.world, dt);
    match.phaseTimer = Math.max(0, match.phaseTimer - dt);

    if (match.phaseTimer <= 0) {
      if (match.lastRoundResult && match.lastRoundResult.outcome !== "draw") {
        match.roundNumber += 1;
      }
      match.world = createMatchWorld(match.participants, match.config.physics);
      if (match.config.countdownSeconds === 0) {
        match.phase = "playing";
        match.phaseTimer = 0;
        match.goBannerTimer = match.config.goBannerSeconds;
      } else {
        match.phase = "countdown";
        match.phaseTimer = match.config.countdownSeconds;
        match.goBannerTimer = 0;
      }
    }

    return {
      step,
      previousPhase,
      phaseChanged: match.phase !== previousPhase,
      roundFinished,
      matchFinished,
    };
  }

  // `match_over`: coast physics gently to rest until rematch/reset.
  step = stepWorld(match.world, dt);
  return {
    step,
    previousPhase,
    phaseChanged: false,
    roundFinished,
    matchFinished,
  };
}
