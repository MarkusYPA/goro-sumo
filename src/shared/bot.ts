import {
  applyMatchPull,
  canAcceptMatchInput,
  releaseMatchGrab,
  startMatchGrab,
  type MatchState,
} from "./match";
import {
  applyPull,
  findBody,
  findGrabbableTarget,
  getActiveGrab,
  releaseGrab,
  startGrab,
  type Body,
  type PullInput,
  type PullResult,
  type Vec2,
  type WorldState,
} from "./physics";

export type BotDifficulty = "easy" | "medium" | "hard";

export interface BotDifficultyInfo {
  id: BotDifficulty;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
}

export const BOT_DIFFICULTIES: readonly BotDifficultyInfo[] = Object.freeze([
  {
    id: "easy",
    label: "Easy",
    shortLabel: "Easy",
    badge: "CPU · EASY",
    description: "Relaxed cadence, straight charges, rare belt grabs.",
  },
  {
    id: "medium",
    label: "Medium",
    shortLabel: "Medium",
    badge: "CPU · MED",
    description: "Recovers from the edge, aims outward, mixes in belt throws.",
  },
  {
    id: "hard",
    label: "Hard",
    shortLabel: "Hard",
    badge: "CPU · HARD",
    description: "Fast reactions, leads targets, sets up spinning edge throws.",
  },
]);

export type BotRng = () => number;

export interface BotTuning {
  /** Base interval (seconds) between tactical decisions. */
  decisionIntervalMin: number;
  decisionIntervalMax: number;
  /** Interval (seconds) when in urgent edge danger or holding a grab. */
  urgentInterval: number;
  /** Aim angle jitter half-range in radians. */
  aimJitterRad: number;
  /** Pull power fraction range [0..1] for normal offensive dashes. */
  minPower: number;
  maxPower: number;
  /** Fraction of ringRadius considered urgent edge danger. */
  edgeDangerFraction: number;
  /** Velocity lookahead (seconds) for predicting imminent ring-out. */
  edgeLookaheadSeconds: number;
  /** Lead-time (seconds) for predicting moving opponent position. */
  targetLeadSeconds: number;
  /** How strongly the bot aims for the opponent's inside flank [0..1]. */
  outwardFlankBias: number;
  /** Chance [0..1] to add deliberate off-center spin on offensive charges. */
  spinChargeChance: number;
  /** Chance [0..1] to initiate a grab when in reach and able to follow up. */
  grabChance: number;
  /** Minimum opponent outward speed before releasing a spin-throw grab. */
  throwReleaseOutwardSpeed: number;
  /** Minimum stamina before initiating a non-urgent offensive dash. */
  attackStaminaThreshold: number;
}

export const BOT_TUNING: Readonly<Record<BotDifficulty, Readonly<BotTuning>>> = Object.freeze({
  easy: Object.freeze({
    decisionIntervalMin: 0.95,
    decisionIntervalMax: 1.45,
    urgentInterval: 0.48,
    aimJitterRad: 0.28,
    minPower: 0.52,
    maxPower: 0.8,
    edgeDangerFraction: 0.84,
    edgeLookaheadSeconds: 0.08,
    targetLeadSeconds: 0.0,
    outwardFlankBias: 0.0,
    spinChargeChance: 0.08,
    grabChance: 0.12,
    throwReleaseOutwardSpeed: 95,
    attackStaminaThreshold: 0.62,
  }),
  medium: Object.freeze({
    decisionIntervalMin: 0.65,
    decisionIntervalMax: 0.95,
    urgentInterval: 0.18,
    aimJitterRad: 0.11,
    minPower: 0.68,
    maxPower: 0.88,
    edgeDangerFraction: 0.7,
    edgeLookaheadSeconds: 0.24,
    targetLeadSeconds: 0.14,
    outwardFlankBias: 0.45,
    spinChargeChance: 0.22,
    grabChance: 0.45,
    throwReleaseOutwardSpeed: 135,
    attackStaminaThreshold: 0.48,
  }),
  hard: Object.freeze({
    decisionIntervalMin: 0.32,
    decisionIntervalMax: 0.5,
    urgentInterval: 0.06,
    aimJitterRad: 0.03,
    minPower: 0.74,
    maxPower: 0.96,
    edgeDangerFraction: 0.58,
    edgeLookaheadSeconds: 0.36,
    targetLeadSeconds: 0.22,
    outwardFlankBias: 0.7,
    spinChargeChance: 0.16,
    grabChance: 0.75,
    throwReleaseOutwardSpeed: 150,
    attackStaminaThreshold: 0.44,
  }),
});

export type BotActionType =
  | "idle"
  | "recover"
  | "attack"
  | "grab_start"
  | "grab_whip"
  | "grab_release";

export interface BotState {
  difficulty: BotDifficulty;
  botId: string;
  opponentId: string;
  decisionTimer: number;
  grabCheckTimer: number;
  spinDir: 1 | -1;
  lastAction: BotActionType;
  rng: BotRng;
}

export interface BotStepResult {
  action: BotActionType;
  pullInput?: PullInput;
  pullResult?: PullResult | null;
}

/**
 * Deterministic Mulberry32 PRNG for reproducible tests and simulations.
 */
export function createSeededRng(seed: number): BotRng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createBotState(options: {
  difficulty?: BotDifficulty;
  botId: string;
  opponentId: string;
  rng?: BotRng;
}): BotState {
  const difficulty = options.difficulty ?? "medium";
  const rng = options.rng ?? Math.random;
  const tuning = BOT_TUNING[difficulty];
  return {
    difficulty,
    botId: options.botId,
    opponentId: options.opponentId,
    decisionTimer: tuning.decisionIntervalMin * 0.55,
    grabCheckTimer: 0,
    spinDir: 1,
    lastAction: "idle",
    rng,
  };
}

export function resetBotState(bot: BotState, difficulty: BotDifficulty = bot.difficulty): void {
  bot.difficulty = difficulty;
  const tuning = BOT_TUNING[difficulty];
  bot.decisionTimer = tuning.decisionIntervalMin * 0.55;
  bot.grabCheckTimer = 0;
  bot.spinDir = 1;
  bot.lastAction = "idle";
}

function normalize(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y);
  if (len <= 1e-6) return { x: 1, y: 0 };
  return { x: x / len, y: y / len };
}

function rotateVec(v: Vec2, rad: number): Vec2 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: v.x * c - v.y * s,
    y: v.x * s + v.y * c,
  };
}

function randRange(rng: BotRng, min: number, max: number): number {
  return min + rng() * (max - min);
}

/**
 * Pick the spin direction (+1 CW, -1 CCW in Y-down space) that whips the opponent
 * toward the nearest ring boundary.
 */
function pickOutwardSpinDir(bot: Body, opponent: Body): 1 | -1 {
  const toOppX = opponent.x - bot.x;
  const toOppY = opponent.y - bot.y;
  // In Y-down space, +1 (CW) rotates vector (x, y) toward (-y, x).
  const cwTangX = -toOppY;
  const cwTangY = toOppX;
  const outwardDot = cwTangX * opponent.x + cwTangY * opponent.y;
  return outwardDot >= 0 ? 1 : -1;
}

interface BotActionExecutors {
  pull: (input: PullInput) => PullResult | null;
  grab: (grabberId: string) => boolean;
  release: (grabberId: string) => boolean;
}

function runBotDecision(
  world: WorldState,
  botState: BotState,
  dt: number,
  executors: BotActionExecutors,
): BotStepResult {
  const bot = findBody(world, botState.botId);
  const opponent = findBody(world, botState.opponentId);

  if (!bot || !opponent || bot.isStatic || bot.outOfRing || opponent.outOfRing) {
    botState.lastAction = "idle";
    return { action: "idle" };
  }

  const tuning = BOT_TUNING[botState.difficulty];
  const cfg = world.config;
  const ringR = cfg.ringRadius;

  botState.decisionTimer = Math.max(0, botState.decisionTimer - dt);
  botState.grabCheckTimer = Math.max(0, botState.grabCheckTimer - dt);

  const botDist = Math.hypot(bot.x, bot.y);
  const oppDist = Math.hypot(opponent.x, opponent.y);
  const botOutwardSpeed = botDist > 1 ? (bot.vx * bot.x + bot.vy * bot.y) / botDist : 0;
  const activeGrab = getActiveGrab(world, bot.id);

  // 1. Holding a belt grab: whip the opponent outward and release at peak sling speed.
  if (activeGrab) {
    const remaining = Math.max(0, activeGrab.maxDuration - activeGrab.elapsed);
    const oppOutDir = oppDist > 1 ? { x: opponent.x / oppDist, y: opponent.y / oppDist } : { x: 1, y: 0 };
    const oppOutwardSpeed = opponent.vx * oppOutDir.x + opponent.vy * oppOutDir.y;

    const botInSevereDanger =
      botDist > ringR * 0.72 && (oppDist < botDist - 10 || botOutwardSpeed > 40);
    const readyToFling =
      activeGrab.elapsed >= 0.2 &&
      oppOutwardSpeed >= tuning.throwReleaseOutwardSpeed &&
      oppDist > ringR * 0.36;
    const aboutToSlip = remaining <= 0.22 && oppOutwardSpeed > 40;

    if (botInSevereDanger || readyToFling || aboutToSlip) {
      executors.release(bot.id);
      botState.decisionTimer = tuning.urgentInterval;
      botState.lastAction = "grab_release";
      return { action: "grab_release" };
    }

    // Perform a spin-whip pull while holding the belt, pulling slightly toward ring center.
    if (
      botState.decisionTimer <= 0 &&
      bot.dashCooldown <= 0 &&
      bot.stamina + 1e-6 >= cfg.dashStaminaCost
    ) {
      botState.spinDir = pickOutwardSpinDir(bot, opponent);
      const inwardDir =
        botDist > 12
          ? normalize(-bot.x, -bot.y)
          : normalize(-(opponent.x - bot.x), -(opponent.y - bot.y));
      const jitter = randRange(botState.rng, -tuning.aimJitterRad * 0.5, tuning.aimJitterRad * 0.5);
      const pullDir = rotateVec(inwardDir, jitter);

      // anchorDir perpendicular to pullDir so r x F has exact sign = spinDir.
      const anchorRadius = bot.radius * 0.84;
      const anchorOffset: Vec2 = {
        x: pullDir.y * botState.spinDir * anchorRadius,
        y: -pullDir.x * botState.spinDir * anchorRadius,
      };
      const pullMag = cfg.maxPullDistance * randRange(botState.rng, 0.82, 1.0);
      const pullInput: PullInput = {
        bodyId: bot.id,
        anchorOffset,
        pullVector: {
          x: pullDir.x * pullMag,
          y: pullDir.y * pullMag,
        },
      };

      const pullResult = executors.pull(pullInput);
      botState.decisionTimer = tuning.urgentInterval;
      botState.lastAction = "grab_whip";
      return { action: "grab_whip", pullInput, pullResult };
    }

    botState.lastAction = "idle";
    return { action: "idle" };
  }

  // 2. Assess ring-edge danger (current radius or predicted outward trajectory).
  const predX = bot.x + bot.vx * tuning.edgeLookaheadSeconds;
  const predY = bot.y + bot.vy * tuning.edgeLookaheadSeconds;
  const predDist = Math.hypot(predX, predY);

  const isEdgeEmergency =
    botDist >= ringR * tuning.edgeDangerFraction ||
    (predDist >= ringR * 0.9 && botOutwardSpeed > 35);

  if (isEdgeEmergency) {
    if (botState.decisionTimer > tuning.urgentInterval) {
      botState.decisionTimer = tuning.urgentInterval;
    }

    if (
      botState.decisionTimer <= 0 &&
      bot.dashCooldown <= 0 &&
      bot.stamina + 1e-6 >= cfg.minDashStaminaCost + (cfg.dashStaminaCost - cfg.minDashStaminaCost) * 0.45
    ) {
      // Aim back to ring center; on Medium/Hard sidestep slightly if opponent blocks center.
      let recoverDir = normalize(-bot.x, -bot.y);
      if (botState.difficulty !== "easy") {
        const toOpp = normalize(opponent.x - bot.x, opponent.y - bot.y);
        const oppDistBetween = Math.hypot(opponent.x - bot.x, opponent.y - bot.y);
        const blockingDot = recoverDir.x * toOpp.x + recoverDir.y * toOpp.y;
        if (blockingDot > 0.78 && oppDistBetween < bot.radius * 3.4) {
          const cross = recoverDir.x * toOpp.y - recoverDir.y * toOpp.x;
          const sidestepSign = cross >= 0 ? -1 : 1;
          recoverDir = rotateVec(recoverDir, sidestepSign * 0.42);
        }
      }

      const jitter = randRange(botState.rng, -tuning.aimJitterRad * 0.6, tuning.aimJitterRad * 0.6);
      const finalDir = rotateVec(recoverDir, jitter);
      const urgency = Math.min(1, Math.max(0.72, predDist / ringR));
      const costSpan = Math.max(cfg.dashStaminaCost - cfg.minDashStaminaCost, 1e-6);
      const maxAffordableStrength = Math.min(
        1,
        Math.max(0.45, (bot.stamina - cfg.minDashStaminaCost) / costSpan),
      );
      const pullMag = cfg.maxPullDistance * Math.min(urgency, maxAffordableStrength);
      const pullInput: PullInput = {
        bodyId: bot.id,
        anchorOffset: { x: 0, y: 0 },
        pullVector: {
          x: finalDir.x * pullMag,
          y: finalDir.y * pullMag,
        },
      };

      const pullResult = executors.pull(pullInput);
      botState.decisionTimer = tuning.urgentInterval;
      botState.lastAction = "recover";
      return { action: "recover", pullInput, pullResult };
    }

    botState.lastAction = "idle";
    return { action: "idle" };
  }

  // 3. Opportunistic belt grab when within reach and planted safely inside the ring.
  if (botState.grabCheckTimer <= 0 && bot.grabCooldown <= 0) {
    const grabbable = findGrabbableTarget(world, bot.id);
    if (grabbable && grabbable.id === opponent.id) {
      botState.grabCheckTimer = 0.22;
      const plantedSafely = botDist < ringR * 0.64;
      const hasWhipStamina = bot.stamina >= cfg.dashStaminaCost;
      const oppVulnerable = oppDist >= ringR * 0.32;
      if (plantedSafely && hasWhipStamina && oppVulnerable && botState.rng() < tuning.grabChance) {
        const started = executors.grab(bot.id);
        if (started) {
          botState.spinDir = pickOutwardSpinDir(bot, opponent);
          botState.decisionTimer = tuning.urgentInterval * 0.5;
          botState.lastAction = "grab_start";
          return { action: "grab_start" };
        }
      }
    }
  }

  // 4. Offensive charge / flank push when decision timer is ready.
  if (botState.decisionTimer > 0) {
    botState.lastAction = "idle";
    return { action: "idle" };
  }

  const oppNearEdge = oppDist >= ringR * 0.62;
  const minStamina = oppNearEdge ? cfg.dashStaminaCost : tuning.attackStaminaThreshold;

  if (bot.dashCooldown > 0 || bot.stamina + 1e-6 < minStamina) {
    botState.lastAction = "idle";
    return { action: "idle" };
  }

  // Lead moving opponent and bias lightly toward their inside flank so collisions drive them outward.
  let targetX = opponent.x + opponent.vx * tuning.targetLeadSeconds;
  let targetY = opponent.y + opponent.vy * tuning.targetLeadSeconds;

  if (tuning.outwardFlankBias > 0 && oppDist > 18) {
    const outX = opponent.x / oppDist;
    const outY = opponent.y / oppDist;
    const flankOffset = opponent.radius * 0.22 * tuning.outwardFlankBias;
    targetX -= outX * flankOffset;
    targetY -= outY * flankOffset;
  }

  const baseDir = normalize(targetX - bot.x, targetY - bot.y);
  const jitter = randRange(botState.rng, -tuning.aimJitterRad, tuning.aimJitterRad);
  const pullDir = rotateVec(baseDir, jitter);

  const distToOpp = Math.hypot(opponent.x - bot.x, opponent.y - bot.y);
  // Moderate pull power when charging toward the outer rope so bot doesn't overshoot out of the ring.
  const chargingOutward =
    botDist > 20 && (pullDir.x * bot.x + pullDir.y * bot.y) / botDist > 0.35;
  const safetyCap =
    botState.difficulty !== "easy" && chargingOutward && botDist > ringR * 0.42
      ? 0.72
      : tuning.maxPower;

  // Smart stamina economy on Hard: use a cheaper short closing/positioning nudge when
  // far apart in neutral, and save heavier full-power thrusts for clashes and edge finishes.
  const isNeutralReposition =
    botState.difficulty === "hard" &&
    !oppNearEdge &&
    distToOpp > bot.radius * 4.4 &&
    bot.stamina < 0.72;

  const rawPower = oppNearEdge
    ? randRange(botState.rng, Math.max(tuning.minPower, 0.84), Math.max(tuning.maxPower, 0.98))
    : isNeutralReposition
      ? randRange(botState.rng, 0.42, 0.58)
      : randRange(botState.rng, tuning.minPower, tuning.maxPower);
  const pullMag = cfg.maxPullDistance * Math.min(rawPower, safetyCap);

  // Optionally add a controlled off-center spin lever on close-range clashes.
  let anchorOffset: Vec2 = { x: 0, y: 0 };
  if (distToOpp < bot.radius * 3.2 && botState.rng() < tuning.spinChargeChance) {
    const spinSign = pickOutwardSpinDir(bot, opponent);
    const lever = bot.radius * randRange(botState.rng, 0.35, 0.55);
    anchorOffset = {
      x: pullDir.y * spinSign * lever,
      y: -pullDir.x * spinSign * lever,
    };
  }

  const pullInput: PullInput = {
    bodyId: bot.id,
    anchorOffset,
    pullVector: {
      x: pullDir.x * pullMag,
      y: pullDir.y * pullMag,
    },
  };

  const pullResult = executors.pull(pullInput);
  botState.decisionTimer = randRange(
    botState.rng,
    tuning.decisionIntervalMin,
    tuning.decisionIntervalMax,
  );
  botState.lastAction = "attack";
  return { action: "attack", pullInput, pullResult };
}

/**
 * Step the CPU wrestler AI against a standalone physics `WorldState`.
 */
export function stepBot(
  world: WorldState,
  botState: BotState,
  dt: number = world.config.fixedDt,
): BotStepResult {
  return runBotDecision(world, botState, dt, {
    pull: (input) => applyPull(world, input),
    grab: (id) => startGrab(world, id).started,
    release: (id) => releaseGrab(world, id),
  });
}

/**
 * Step the CPU wrestler AI inside a `MatchState` (strictly respects match phase locking).
 */
export function stepMatchBot(
  match: MatchState,
  botState: BotState,
  dt: number = match.world.config.fixedDt,
): BotStepResult {
  if (!canAcceptMatchInput(match)) {
    releaseMatchGrab(match, botState.botId);
    botState.lastAction = "idle";
    return { action: "idle" };
  }

  return runBotDecision(match.world, botState, dt, {
    pull: (input) => applyMatchPull(match, input),
    grab: (id) => startMatchGrab(match, id).started,
    release: (id) => releaseMatchGrab(match, id),
  });
}
