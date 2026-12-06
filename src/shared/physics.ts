import { RING_RADIUS, WRESTLER_RADIUS } from "./constants";

export interface Vec2 {
  x: number;
  y: number;
}

export type BodyKind = "wrestler" | "dummy" | "barrel" | "post";

export interface Body {
  id: string;
  kind: BodyKind;
  /** Center X in logical arena units (ring centered at 0, 0). */
  x: number;
  /** Center Y in logical arena units (ring centered at 0, 0). */
  y: number;
  /** Linear velocity in logical units / second. */
  vx: number;
  /** Linear velocity in logical units / second. */
  vy: number;
  /** Orientation in radians (0 = +X, positive = clockwise in Y-down canvas space). */
  angle: number;
  /** Angular velocity in radians / second. */
  angularVelocity: number;
  /** Circle radius in logical units. */
  radius: number;
  /** Mass (ignored when isStatic is true). */
  mass: number;
  /** Rotational moment of inertia (solid disk: 0.5 * m * r^2). */
  inertia: number;
  /** Bounce coefficient in [0, 1]. */
  restitution: number;
  /** Surface friction coefficient in [0, 1] for spin/tangential coupling. */
  friction: number;
  /** Exponential linear drag rate (1 / second). */
  linearDamping: number;
  /** Exponential angular drag rate (1 / second). */
  angularDamping: number;
  /** Static bodies never move or rotate (e.g., wooden teppo posts). */
  isStatic: boolean;
  /** Current stamina in [0, 1] shared by dashes and throws. */
  stamina: number;
  /** Seconds remaining before another dash pull is permitted. */
  dashCooldown: number;
  /** Seconds remaining before another throw is permitted. */
  throwCooldown: number;
  /** Whether other wrestlers can throw this body when within reach. */
  throwable: boolean;
  /** Seconds remaining of airborne throw lift/glide feel (0 when grounded). */
  thrownTimer: number;
  /** True once body center exits the ring radius. */
  outOfRing: boolean;
}

export interface CreateBodyOptions {
  id: string;
  kind?: BodyKind;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  angle?: number;
  angularVelocity?: number;
  radius?: number;
  mass?: number;
  inertia?: number;
  restitution?: number;
  friction?: number;
  linearDamping?: number;
  angularDamping?: number;
  isStatic?: boolean;
  stamina?: number;
  dashCooldown?: number;
  throwCooldown?: number;
  throwable?: boolean;
  thrownTimer?: number;
}

export interface PhysicsConfig {
  /** Nominal fixed timestep in seconds (60 Hz). */
  fixedDt: number;
  /** Dohyo ring radius in logical arena units. */
  ringRadius: number;
  /** Pull length that produces 100% dash/throw impulse. */
  maxPullDistance: number;
  /** Minimum pull length required to trigger a dash or throw. */
  minPullDistance: number;
  /** Peak linear impulse at 100% pull on a center dash pull. */
  maxPullImpulse: number;
  /** Multiplier on r x J torque to tune dash spin feel. */
  torqueScale: number;
  /** Linear impulse trade-off at pure rim pull [0, 1) so center pulls charge fastest. */
  offCenterLinearPenalty: number;
  /** Seconds between consecutive dash pulls. */
  dashCooldownSeconds: number;
  /** Minimum stamina consumed by the shortest dash in [0, dashStaminaCost]. */
  minDashStaminaCost: number;
  /** Peak stamina consumed by a 100% full-power dash in [0, 1]. */
  dashStaminaCost: number;
  /** Stamina regenerated per second when neither dash nor throw is on cooldown. */
  staminaRegenPerSecond: number;
  /** Safety cap on linear speed (units / second). */
  maxLinearSpeed: number;
  /** Safety cap on angular speed (radians / second). */
  maxAngularSpeed: number;
  /** Speed below which linear velocity snaps to zero. */
  velocityEpsilon: number;
  /** Speed below which angular velocity snaps to zero. */
  angularVelocityEpsilon: number;
  /** Solver passes per step for multi-body collision stability. */
  collisionIterations: number;
  /** Fraction of penetration resolved per pass. */
  positionalCorrectionPercent: number;
  /** Allowed penetration slop to prevent jitter. */
  positionalCorrectionSlop: number;
  /** Maximum rim-to-rim gap allowed to initiate and execute a full throw (logical units). */
  throwReach: number;
  /** Extended rim-to-rim grace cap for weak slipped throws when distance breaks mid-aim or across network latency. */
  throwSlipMaxReach: number;
  /** Peak linear impulse applied to the thrown target at 100% pull. */
  maxThrowImpulse: number;
  /** Fraction of the throw linear impulse applied in the opposite direction to the thrower. */
  throwRecoilFraction: number;
  /** Multiplier on r x J torque applied to the thrown target for spin throws. */
  throwTorqueScale: number;
  /** Subtle follow-through torso twist factor applied to the thrower. */
  throwerTwistScale: number;
  /** Seconds between consecutive throws. */
  throwCooldownSeconds: number;
  /** Minimum stamina consumed by the shortest throw in [0, throwStaminaCost]. */
  minThrowStaminaCost: number;
  /** Peak stamina consumed by a 100% full-power throw in [0, 1]. */
  throwStaminaCost: number;
  /** Reduced impulse multiplier when a throw slips because distance broke before release. */
  throwSlipImpulseScale: number;
  /** Reduced stamina cost multiplier on a slipped throw. */
  throwSlipStaminaFraction: number;
  /** Reduced throw cooldown multiplier on a slipped throw. */
  throwSlipCooldownFraction: number;
  /** Brief airborne heave duration (seconds) after a full throw. */
  throwAirDuration: number;
  /** Ground damping multiplier while a thrown wrestler is airborne. */
  throwAirDragScale: number;
}

export const DEFAULT_PHYSICS_CONFIG: Readonly<PhysicsConfig> = Object.freeze({
  fixedDt: 1 / 60,
  ringRadius: RING_RADIUS,
  maxPullDistance: 140,
  minPullDistance: 8,
  maxPullImpulse: 540,
  torqueScale: 0.55,
  offCenterLinearPenalty: 0.2,
  dashCooldownSeconds: 0.75,
  minDashStaminaCost: 0.1,
  dashStaminaCost: 0.4,
  staminaRegenPerSecond: 0.35,
  maxLinearSpeed: 900,
  maxAngularSpeed: 28,
  velocityEpsilon: 0.5,
  angularVelocityEpsilon: 0.01,
  collisionIterations: 2,
  positionalCorrectionPercent: 0.85,
  positionalCorrectionSlop: 0.01,
  throwReach: 28,
  throwSlipMaxReach: 64,
  maxThrowImpulse: 445,
  throwRecoilFraction: 0.42,
  throwTorqueScale: 0.62,
  throwerTwistScale: 0.24,
  throwCooldownSeconds: 0.85,
  minThrowStaminaCost: 0.12,
  throwStaminaCost: 0.42,
  throwSlipImpulseScale: 0.28,
  throwSlipStaminaFraction: 0.45,
  throwSlipCooldownFraction: 0.55,
  throwAirDuration: 0.26,
  throwAirDragScale: 0.7,
});

export interface WorldState {
  tick: number;
  time: number;
  config: PhysicsConfig;
  bodies: Body[];
}

export interface PullInput {
  /** ID of the body receiving the direct pull. */
  bodyId: string;
  /**
   * World-space offset from the body's center to the pull anchor point.
   * Clamped inside the body's radius.
   */
  anchorOffset: Vec2;
  /**
   * Direct-pull displacement vector in logical arena units (dragEnd - dragStart).
   * Force is applied directly in this direction.
   */
  pullVector: Vec2;
}

export type PullRejectReason =
  | "body_not_found"
  | "static_body"
  | "out_of_ring"
  | "cooldown"
  | "insufficient_stamina"
  | "below_threshold";

export interface PullResult {
  applied: boolean;
  reason?: PullRejectReason;
  clampedAnchor: Vec2;
  clampedPull: Vec2;
  /** Normalized pull magnitude in [0, 1]. */
  strength: number;
  /** Stamina consumed by this pull (scales linearly with pull strength). */
  staminaCost: number;
  /** Normalized perpendicular lever arm in [0, 1]. */
  leverFraction: number;
  linearImpulse: Vec2;
  angularImpulse: number;
  deltaVx: number;
  deltaVy: number;
  deltaAngularVelocity: number;
}

export interface ThrowInput {
  /** ID of the wrestler executing the throw. */
  throwerId: string;
  /** ID of the nearby opponent/dummy being thrown. */
  targetId: string;
  /**
   * World-space offset from the target's center to the pull anchor point.
   * Clamped inside the target's radius.
   */
  anchorOffset: Vec2;
  /**
   * Direct-pull displacement vector in logical arena units (dragEnd - dragStart).
   * Target is thrown in this direction; thrower receives a smaller opposite recoil.
   */
  pullVector: Vec2;
  /**
   * True when the throw broke out of allowed reach mid-aim and fires as a weak
   * glancing tug in the aimed direction.
   */
  slipped?: boolean;
}

export type ThrowRejectReason =
  | "thrower_not_found"
  | "target_not_found"
  | "same_body"
  | "static_body"
  | "not_throwable"
  | "out_of_ring"
  | "out_of_reach"
  | "cooldown"
  | "insufficient_stamina"
  | "below_threshold";

export interface ThrowResult {
  applied: boolean;
  /** True when executed as a weak slipped tug after distance broke mid-aim. */
  slipped: boolean;
  reason?: ThrowRejectReason;
  clampedAnchor: Vec2;
  clampedPull: Vec2;
  /** Normalized pull magnitude in [0, 1]. */
  strength: number;
  /** Stamina consumed by the thrower. */
  staminaCost: number;
  /** Normalized perpendicular lever arm on target in [0, 1]. */
  leverFraction: number;
  /** Rim-to-rim gap between thrower and target at evaluation time. */
  rimGap: number;
  targetLinearImpulse: Vec2;
  targetAngularImpulse: number;
  targetDeltaVx: number;
  targetDeltaVy: number;
  targetDeltaAngularVelocity: number;
  throwerRecoilImpulse: Vec2;
  throwerDeltaVx: number;
  throwerDeltaVy: number;
  throwerDeltaAngularVelocity: number;
}

export interface CollisionEvent {
  bodyAId: string;
  bodyBId: string;
  contactX: number;
  contactY: number;
  normalX: number;
  normalY: number;
  impactSpeed: number;
}

export interface RingOutEvent {
  bodyId: string;
  x: number;
  y: number;
}

export interface StepResult {
  tick: number;
  collisions: CollisionEvent[];
  ringOuts: RingOutEvent[];
}

const EPSILON = 1e-9;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampVector(v: Vec2, maxLength: number): Vec2 {
  const lenSq = v.x * v.x + v.y * v.y;
  if (lenSq <= maxLength * maxLength || lenSq <= EPSILON) {
    return { x: v.x, y: v.y };
  }
  const scale = maxLength / Math.sqrt(lenSq);
  return { x: v.x * scale, y: v.y * scale };
}

/**
 * Normalize an angle into (-PI, PI] for numerical tidiness over long matches.
 */
export function normalizeAngle(angle: number): number {
  let a = angle % (Math.PI * 2);
  if (a <= -Math.PI) a += Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  return a;
}

/**
 * Returns true when a circle's center has crossed outside the dohyo ring boundary.
 */
export function isOutOfRing(
  x: number,
  y: number,
  ringRadius: number = RING_RADIUS,
): boolean {
  return x * x + y * y > ringRadius * ringRadius;
}

/**
 * Create a physics body (wrestler, training dummy, weighted barrel, or static post).
 */
export function createBody(
  options: CreateBodyOptions,
  ringRadius: number = RING_RADIUS,
): Body {
  const isStatic = options.isStatic ?? options.kind === "post";
  const radius = options.radius ?? WRESTLER_RADIUS;
  const mass = isStatic ? 0 : Math.max(options.mass ?? 1, EPSILON);
  const inertia = isStatic
    ? 0
    : Math.max(options.inertia ?? 0.5 * mass * radius * radius, EPSILON);
  const x = options.x ?? 0;
  const y = options.y ?? 0;

  return {
    id: options.id,
    kind: options.kind ?? (isStatic ? "post" : "wrestler"),
    x,
    y,
    vx: isStatic ? 0 : (options.vx ?? 0),
    vy: isStatic ? 0 : (options.vy ?? 0),
    angle: normalizeAngle(options.angle ?? 0),
    angularVelocity: isStatic ? 0 : (options.angularVelocity ?? 0),
    radius,
    mass,
    inertia,
    restitution: clamp(options.restitution ?? 0.45, 0, 1),
    friction: clamp(options.friction ?? 0.35, 0, 1),
    linearDamping: Math.max(options.linearDamping ?? 2.2, 0),
    angularDamping: Math.max(options.angularDamping ?? 2.0, 0),
    isStatic,
    stamina: clamp(options.stamina ?? 1, 0, 1),
    dashCooldown: Math.max(options.dashCooldown ?? 0, 0),
    throwCooldown: Math.max(options.throwCooldown ?? 0, 0),
    throwable: options.throwable ?? !isStatic,
    thrownTimer: isStatic ? 0 : Math.max(options.thrownTimer ?? 0, 0),
    outOfRing: isOutOfRing(x, y, ringRadius),
  };
}

/**
 * Create a new deterministic physics world.
 */
export function createWorld(
  bodies: Body[] = [],
  configOverrides: Partial<PhysicsConfig> = {},
): WorldState {
  const config: PhysicsConfig = {
    ...DEFAULT_PHYSICS_CONFIG,
    ...configOverrides,
  };

  return {
    tick: 0,
    time: 0,
    config,
    bodies: bodies.map((b) => ({
      ...b,
      outOfRing: isOutOfRing(b.x, b.y, config.ringRadius),
    })),
  };
}

/**
 * Deep-clone a WorldState for deterministic replay, rollback, or tests.
 */
export function cloneWorld(world: WorldState): WorldState {
  return {
    tick: world.tick,
    time: world.time,
    config: { ...world.config },
    bodies: world.bodies.map((b) => ({ ...b })),
  };
}

export function findBody(world: WorldState, id: string): Body | undefined {
  return world.bodies.find((b) => b.id === id);
}

/**
 * Compute rim-to-rim gap between two circular bodies (negative when overlapping).
 */
export function getRimGap(a: Body, b: Body): number {
  return Math.hypot(b.x - a.x, b.y - a.y) - (a.radius + b.radius);
}

/**
 * Returns true if `thrower` is close enough to throw `target` within `reach`.
 */
export function isWithinThrowReach(
  thrower: Body,
  target: Body,
  reach: number = DEFAULT_PHYSICS_CONFIG.throwReach,
): boolean {
  if (thrower.id === target.id) return false;
  if (thrower.isStatic || thrower.outOfRing) return false;
  if (target.isStatic || !target.throwable || target.outOfRing) return false;
  return getRimGap(thrower, target) <= reach;
}

/**
 * Find all throwable dynamic targets currently within `config.throwReach` rim-to-rim distance,
 * ordered nearest-first.
 */
export function findThrowableTargets(
  world: WorldState,
  throwerId: string,
): Body[] {
  const thrower = findBody(world, throwerId);
  if (!thrower || thrower.isStatic || thrower.outOfRing) {
    return [];
  }

  const matches: Array<{ body: Body; gap: number }> = [];
  for (let i = 0; i < world.bodies.length; i++) {
    const candidate = world.bodies[i];
    if (candidate.id === throwerId) continue;
    if (candidate.isStatic || !candidate.throwable || candidate.outOfRing) continue;

    const gap = getRimGap(thrower, candidate);
    if (gap <= world.config.throwReach) {
      matches.push({ body: candidate, gap });
    }
  }

  matches.sort((a, b) => a.gap - b.gap);
  return matches.map((m) => m.body);
}

/**
 * Find the nearest throwable target currently within `config.throwReach` rim-to-rim distance.
 */
export function findThrowableTarget(
  world: WorldState,
  throwerId: string,
  preferredTargetId?: string,
): Body | null {
  const targets = findThrowableTargets(world, throwerId);
  if (preferredTargetId) {
    return targets.find((b) => b.id === preferredTargetId) ?? null;
  }
  return targets[0] ?? null;
}

/**
 * Compute proportional stamina cost for a dash pull of normalized strength in [0, 1].
 */
export function computeDashStaminaCost(
  strength: number,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
): number {
  const s = clamp(strength, 0, 1);
  const minCost = clamp(config.minDashStaminaCost, 0, config.dashStaminaCost);
  return minCost + (config.dashStaminaCost - minCost) * s;
}

/**
 * Compute proportional stamina cost for a throw of normalized strength in [0, 1].
 */
export function computeThrowStaminaCost(
  strength: number,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
  slipped: boolean = false,
): number {
  const s = clamp(strength, 0, 1);
  const minCost = clamp(config.minThrowStaminaCost, 0, config.throwStaminaCost);
  const fullCost = minCost + (config.throwStaminaCost - minCost) * s;
  return slipped ? fullCost * clamp(config.throwSlipStaminaFraction, 0, 1) : fullCost;
}

/**
 * Compute the exact impulse & torque that a direct-pull dash would apply to a body,
 * without mutating state. Used both by `applyPull` and by the client aiming UI.
 */
export function computePullPreview(
  body: Body,
  anchorOffset: Vec2,
  pullVector: Vec2,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
): PullResult {
  const clampedAnchor = clampVector(anchorOffset, body.radius);
  const pullLen = Math.hypot(pullVector.x, pullVector.y);
  const clampedPull = clampVector(pullVector, config.maxPullDistance);

  const empty: PullResult = {
    applied: false,
    clampedAnchor,
    clampedPull,
    strength: 0,
    staminaCost: 0,
    leverFraction: 0,
    linearImpulse: { x: 0, y: 0 },
    angularImpulse: 0,
    deltaVx: 0,
    deltaVy: 0,
    deltaAngularVelocity: 0,
  };

  if (body.isStatic) {
    return { ...empty, reason: "static_body" };
  }
  if (body.outOfRing) {
    return { ...empty, reason: "out_of_ring" };
  }
  if (pullLen < config.minPullDistance) {
    return { ...empty, reason: "below_threshold" };
  }

  const clampedLen = Math.min(pullLen, config.maxPullDistance);
  const strength = clampedLen / config.maxPullDistance;
  const staminaCost = computeDashStaminaCost(strength, config);
  const dirX = pullVector.x / pullLen;
  const dirY = pullVector.y / pullLen;

  // 2D cross product r x dir gives perpendicular lever arm signed for torque:
  // positive => clockwise rotation in Y-down canvas space.
  const perpLever = clampedAnchor.x * dirY - clampedAnchor.y * dirX;
  const leverFraction = clamp(Math.abs(perpLever) / Math.max(body.radius, EPSILON), 0, 1);

  const baseImpulseMag = strength * config.maxPullImpulse;
  const linearScale = 1 - clamp(config.offCenterLinearPenalty, 0, 0.9) * leverFraction;
  const linearImpulse: Vec2 = {
    x: dirX * baseImpulseMag * linearScale,
    y: dirY * baseImpulseMag * linearScale,
  };

  const rawTorque =
    clampedAnchor.x * (dirY * baseImpulseMag) -
    clampedAnchor.y * (dirX * baseImpulseMag);
  const angularImpulse = rawTorque * config.torqueScale;

  const deltaVx = linearImpulse.x / body.mass;
  const deltaVy = linearImpulse.y / body.mass;
  const deltaAngularVelocity = angularImpulse / body.inertia;

  if (body.dashCooldown > 0) {
    return {
      applied: false,
      reason: "cooldown",
      clampedAnchor,
      clampedPull,
      strength,
      staminaCost,
      leverFraction,
      linearImpulse,
      angularImpulse,
      deltaVx,
      deltaVy,
      deltaAngularVelocity,
    };
  }

  if (body.stamina + EPSILON < staminaCost) {
    return {
      applied: false,
      reason: "insufficient_stamina",
      clampedAnchor,
      clampedPull,
      strength,
      staminaCost,
      leverFraction,
      linearImpulse,
      angularImpulse,
      deltaVx,
      deltaVy,
      deltaAngularVelocity,
    };
  }

  return {
    applied: true,
    clampedAnchor,
    clampedPull,
    strength,
    staminaCost,
    leverFraction,
    linearImpulse,
    angularImpulse,
    deltaVx,
    deltaVy,
    deltaAngularVelocity,
  };
}

/**
 * Apply a direct-pull dash + spin impulse to a body if ready (off cooldown and enough stamina).
 */
export function applyPull(world: WorldState, input: PullInput): PullResult {
  const body = findBody(world, input.bodyId);
  if (!body) {
    return {
      applied: false,
      reason: "body_not_found",
      clampedAnchor: { x: 0, y: 0 },
      clampedPull: { x: 0, y: 0 },
      strength: 0,
      staminaCost: 0,
      leverFraction: 0,
      linearImpulse: { x: 0, y: 0 },
      angularImpulse: 0,
      deltaVx: 0,
      deltaVy: 0,
      deltaAngularVelocity: 0,
    };
  }

  const preview = computePullPreview(
    body,
    input.anchorOffset,
    input.pullVector,
    world.config,
  );
  if (!preview.applied) {
    return preview;
  }

  body.vx += preview.deltaVx;
  body.vy += preview.deltaVy;
  body.angularVelocity += preview.deltaAngularVelocity;
  clampBodySpeeds(body, world.config);

  body.stamina = clamp(body.stamina - preview.staminaCost, 0, 1);
  body.dashCooldown = world.config.dashCooldownSeconds;

  return preview;
}

/**
 * Compute the exact throw impulse on the target and opposite recoil on the thrower,
 * without mutating state. Used both by `applyThrow` and by the client aiming UI.
 */
export function computeThrowPreview(
  thrower: Body,
  target: Body,
  anchorOffset: Vec2,
  pullVector: Vec2,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
  options: { slipped?: boolean; allowSlipFallback?: boolean } = {},
): ThrowResult {
  const clampedAnchor = clampVector(anchorOffset, target.radius);
  const pullLen = Math.hypot(pullVector.x, pullVector.y);
  const clampedPull = clampVector(pullVector, config.maxPullDistance);
  const rimGap = getRimGap(thrower, target);

  const empty: ThrowResult = {
    applied: false,
    slipped: Boolean(options.slipped),
    clampedAnchor,
    clampedPull,
    strength: 0,
    staminaCost: 0,
    leverFraction: 0,
    rimGap,
    targetLinearImpulse: { x: 0, y: 0 },
    targetAngularImpulse: 0,
    targetDeltaVx: 0,
    targetDeltaVy: 0,
    targetDeltaAngularVelocity: 0,
    throwerRecoilImpulse: { x: 0, y: 0 },
    throwerDeltaVx: 0,
    throwerDeltaVy: 0,
    throwerDeltaAngularVelocity: 0,
  };

  if (thrower.id === target.id) {
    return { ...empty, reason: "same_body" };
  }
  if (thrower.isStatic || target.isStatic) {
    return { ...empty, reason: "static_body" };
  }
  if (!target.throwable) {
    return { ...empty, reason: "not_throwable" };
  }
  if (thrower.outOfRing || target.outOfRing) {
    return { ...empty, reason: "out_of_ring" };
  }

  let effectiveSlipped = Boolean(options.slipped);
  if (effectiveSlipped) {
    if (rimGap > config.throwSlipMaxReach) {
      return { ...empty, slipped: true, reason: "out_of_reach" };
    }
  } else if (rimGap > config.throwReach) {
    if (options.allowSlipFallback && rimGap <= config.throwSlipMaxReach) {
      effectiveSlipped = true;
    } else {
      return { ...empty, slipped: false, reason: "out_of_reach" };
    }
  }

  if (pullLen < config.minPullDistance) {
    return { ...empty, slipped: effectiveSlipped, reason: "below_threshold" };
  }

  const clampedLen = Math.min(pullLen, config.maxPullDistance);
  const strength = clampedLen / config.maxPullDistance;
  const staminaCost = computeThrowStaminaCost(strength, config, effectiveSlipped);
  const dirX = pullVector.x / pullLen;
  const dirY = pullVector.y / pullLen;

  const perpLever = clampedAnchor.x * dirY - clampedAnchor.y * dirX;
  const leverFraction = clamp(
    Math.abs(perpLever) / Math.max(target.radius, EPSILON),
    0,
    1,
  );

  const slipScale = effectiveSlipped ? clamp(config.throwSlipImpulseScale, 0.05, 1) : 1;
  const baseImpulseMag = strength * config.maxThrowImpulse * slipScale;
  const linearScale = 1 - clamp(config.offCenterLinearPenalty, 0, 0.9) * leverFraction;

  const targetLinearImpulse: Vec2 = {
    x: dirX * baseImpulseMag * linearScale,
    y: dirY * baseImpulseMag * linearScale,
  };
  const rawTorque =
    clampedAnchor.x * (dirY * baseImpulseMag) -
    clampedAnchor.y * (dirX * baseImpulseMag);
  const targetAngularImpulse = rawTorque * config.throwTorqueScale;

  // Smaller opposite linear reaction force on the thrower
  const recoilFrac = clamp(config.throwRecoilFraction, 0, 1);
  const throwerRecoilImpulse: Vec2 = {
    x: -targetLinearImpulse.x * recoilFrac,
    y: -targetLinearImpulse.y * recoilFrac,
  };

  // Subtle hip-toss follow-through rotation on the thrower in the throw direction
  const toTX = target.x - thrower.x;
  const toTY = target.y - thrower.y;
  const toTLen = Math.hypot(toTX, toTY);
  const twistCross = toTLen > EPSILON ? (toTX * dirY - toTY * dirX) / toTLen : 0;
  const throwerAngularImpulse =
    twistCross * thrower.radius * baseImpulseMag * config.throwerTwistScale;

  const targetDeltaVx = targetLinearImpulse.x / target.mass;
  const targetDeltaVy = targetLinearImpulse.y / target.mass;
  const targetDeltaAngularVelocity = targetAngularImpulse / target.inertia;

  const throwerDeltaVx = throwerRecoilImpulse.x / thrower.mass;
  const throwerDeltaVy = throwerRecoilImpulse.y / thrower.mass;
  const throwerDeltaAngularVelocity = throwerAngularImpulse / thrower.inertia;

  const populated: ThrowResult = {
    applied: true,
    slipped: effectiveSlipped,
    clampedAnchor,
    clampedPull,
    strength,
    staminaCost,
    leverFraction,
    rimGap,
    targetLinearImpulse,
    targetAngularImpulse,
    targetDeltaVx,
    targetDeltaVy,
    targetDeltaAngularVelocity,
    throwerRecoilImpulse,
    throwerDeltaVx,
    throwerDeltaVy,
    throwerDeltaAngularVelocity,
  };

  if (thrower.throwCooldown > 0) {
    return { ...populated, applied: false, reason: "cooldown" };
  }

  if (thrower.stamina + EPSILON < staminaCost) {
    return { ...populated, applied: false, reason: "insufficient_stamina" };
  }

  return populated;
}

/**
 * Execute a throw on a nearby target, applying full throw impulse + spin to the target
 * and a smaller opposite recoil + hip-twist to the thrower. If the distance broke just
 * beyond `throwReach` (or `input.slipped` is set), fires a weak glancing slipped throw.
 */
export function applyThrow(world: WorldState, input: ThrowInput): ThrowResult {
  const thrower = findBody(world, input.throwerId);
  const target = findBody(world, input.targetId);

  const emptyBase: ThrowResult = {
    applied: false,
    slipped: Boolean(input.slipped),
    clampedAnchor: { x: 0, y: 0 },
    clampedPull: { x: 0, y: 0 },
    strength: 0,
    staminaCost: 0,
    leverFraction: 0,
    rimGap: Infinity,
    targetLinearImpulse: { x: 0, y: 0 },
    targetAngularImpulse: 0,
    targetDeltaVx: 0,
    targetDeltaVy: 0,
    targetDeltaAngularVelocity: 0,
    throwerRecoilImpulse: { x: 0, y: 0 },
    throwerDeltaVx: 0,
    throwerDeltaVy: 0,
    throwerDeltaAngularVelocity: 0,
  };

  if (!thrower) {
    return { ...emptyBase, reason: "thrower_not_found" };
  }
  if (!target) {
    return { ...emptyBase, reason: "target_not_found" };
  }

  const preview = computeThrowPreview(
    thrower,
    target,
    input.anchorOffset,
    input.pullVector,
    world.config,
    {
      slipped: input.slipped,
      allowSlipFallback: true,
    },
  );
  if (!preview.applied) {
    return preview;
  }

  target.vx += preview.targetDeltaVx;
  target.vy += preview.targetDeltaVy;
  target.angularVelocity += preview.targetDeltaAngularVelocity;
  if (!preview.slipped) {
    target.thrownTimer = Math.max(target.thrownTimer, world.config.throwAirDuration);
  }
  clampBodySpeeds(target, world.config);

  thrower.vx += preview.throwerDeltaVx;
  thrower.vy += preview.throwerDeltaVy;
  thrower.angularVelocity += preview.throwerDeltaAngularVelocity;
  clampBodySpeeds(thrower, world.config);

  thrower.stamina = clamp(thrower.stamina - preview.staminaCost, 0, 1);
  thrower.throwCooldown =
    world.config.throwCooldownSeconds *
    (preview.slipped ? world.config.throwSlipCooldownFraction : 1);

  return preview;
}

function clampBodySpeeds(body: Body, config: PhysicsConfig): void {
  const speedSq = body.vx * body.vx + body.vy * body.vy;
  if (speedSq > config.maxLinearSpeed * config.maxLinearSpeed) {
    const scale = config.maxLinearSpeed / Math.sqrt(speedSq);
    body.vx *= scale;
    body.vy *= scale;
  }
  body.angularVelocity = clamp(
    body.angularVelocity,
    -config.maxAngularSpeed,
    config.maxAngularSpeed,
  );
}

function resolveCircleCollision(
  a: Body,
  b: Body,
  config: PhysicsConfig,
  recordEvent: boolean,
  collisions: CollisionEvent[],
): void {
  if (a.isStatic && b.isStatic) return;

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = a.radius + b.radius;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) return;

  let nx: number;
  let ny: number;
  let dist: number;

  if (distSq <= 1e-12) {
    // Deterministic separation axis if two centers ever coincide exactly.
    nx = 1;
    ny = 0;
    dist = 0;
  } else {
    dist = Math.sqrt(distSq);
    nx = dx / dist;
    ny = dy / dist;
  }

  const penetration = minDist - dist;
  const invMassA = a.isStatic ? 0 : 1 / a.mass;
  const invMassB = b.isStatic ? 0 : 1 / b.mass;
  const invMassSum = invMassA + invMassB;
  if (invMassSum <= EPSILON) return;

  const invInertiaA = a.isStatic ? 0 : 1 / a.inertia;
  const invInertiaB = b.isStatic ? 0 : 1 / b.inertia;

  // Positional separation to prevent overlap sinking.
  const corrMag =
    (Math.max(penetration - config.positionalCorrectionSlop, 0) / invMassSum) *
    config.positionalCorrectionPercent;
  if (corrMag > 0) {
    a.x -= nx * corrMag * invMassA;
    a.y -= ny * corrMag * invMassA;
    b.x += nx * corrMag * invMassB;
    b.y += ny * corrMag * invMassB;
  }

  // Contact point offsets from each body center.
  const rAx = nx * a.radius;
  const rAy = ny * a.radius;
  const rBx = -nx * b.radius;
  const rBy = -ny * b.radius;

  // Surface velocities at the contact point (omega x r = (-omega * ry, omega * rx)).
  const vContactAx = a.vx - a.angularVelocity * rAy;
  const vContactAy = a.vy + a.angularVelocity * rAx;
  const vContactBx = b.vx - b.angularVelocity * rBy;
  const vContactBy = b.vy + b.angularVelocity * rBx;

  const rvx = vContactBx - vContactAx;
  const rvy = vContactBy - vContactAy;
  const velAlongNormal = rvx * nx + rvy * ny;

  // Bodies already separating — positional fix alone is enough.
  if (velAlongNormal >= 0) return;

  // Normal impulse (for circles, r x n == 0, so rotational terms vanish here).
  const restitution = 0.5 * (a.restitution + b.restitution);
  const jn = (-(1 + restitution) * velAlongNormal) / invMassSum;

  const impulseNx = jn * nx;
  const impulseNy = jn * ny;
  a.vx -= impulseNx * invMassA;
  a.vy -= impulseNy * invMassA;
  b.vx += impulseNx * invMassB;
  b.vy += impulseNy * invMassB;

  // Tangential impulse (Coulomb friction + spin-to-linear transfer).
  const tx = -ny;
  const ty = nx;
  const velAlongTangent = rvx * tx + rvy * ty;
  const rACrossT = rAx * ty - rAy * tx;
  const rBCrossT = rBx * ty - rBy * tx;

  const denomT =
    invMassSum +
    rACrossT * rACrossT * invInertiaA +
    rBCrossT * rBCrossT * invInertiaB;

  if (denomT > EPSILON) {
    const mu = Math.sqrt(a.friction * b.friction);
    const maxJt = jn * mu;
    const jt = clamp(-velAlongTangent / denomT, -maxJt, maxJt);

    const impulseTx = jt * tx;
    const impulseTy = jt * ty;
    a.vx -= impulseTx * invMassA;
    a.vy -= impulseTy * invMassA;
    a.angularVelocity -= rACrossT * jt * invInertiaA;

    b.vx += impulseTx * invMassB;
    b.vy += impulseTy * invMassB;
    b.angularVelocity += rBCrossT * jt * invInertiaB;
  }

  if (!a.isStatic) clampBodySpeeds(a, config);
  if (!b.isStatic) clampBodySpeeds(b, config);

  if (recordEvent) {
    collisions.push({
      bodyAId: a.id,
      bodyBId: b.id,
      contactX: a.x + nx * a.radius,
      contactY: a.y + ny * a.radius,
      normalX: nx,
      normalY: ny,
      impactSpeed: -velAlongNormal,
    });
  }
}

/**
 * Advance the physics world by a fixed timestep `dt` (in seconds).
 * Mutates `world` in place for zero-allocation 60Hz execution and returns events.
 */
export function stepWorld(
  world: WorldState,
  dt: number = world.config.fixedDt,
): StepResult {
  if (dt <= 0) {
    return { tick: world.tick, collisions: [], ringOuts: [] };
  }

  const { config, bodies } = world;
  const collisions: CollisionEvent[] = [];
  const ringOuts: RingOutEvent[] = [];

  // 1. Update cooldowns, stamina, airborne throw timer, integrate motion, and apply clay damping.
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i];
    if (body.isStatic) continue;

    if (body.dashCooldown > 0) {
      body.dashCooldown = Math.max(0, body.dashCooldown - dt);
    }
    if (body.throwCooldown > 0) {
      body.throwCooldown = Math.max(0, body.throwCooldown - dt);
    }
    if (body.dashCooldown <= 0 && body.throwCooldown <= 0 && body.stamina < 1) {
      // Stamina pauses during active dash/throw cooldowns so rapid actions visibly drain the dial.
      body.stamina = Math.min(1, body.stamina + config.staminaRegenPerSecond * dt);
    }

    const dragScale = body.thrownTimer > 0 ? config.throwAirDragScale : 1;
    if (body.thrownTimer > 0) {
      body.thrownTimer = Math.max(0, body.thrownTimer - dt);
    }

    body.x += body.vx * dt;
    body.y += body.vy * dt;
    body.angle = normalizeAngle(body.angle + body.angularVelocity * dt);

    // Exponential damping is stable across timesteps.
    const linDecay = Math.exp(-body.linearDamping * dragScale * dt);
    const angDecay = Math.exp(-body.angularDamping * dragScale * dt);
    body.vx *= linDecay;
    body.vy *= linDecay;
    body.angularVelocity *= angDecay;

    // Snap tiny lingering velocities to zero.
    if (body.vx * body.vx + body.vy * body.vy < config.velocityEpsilon * config.velocityEpsilon) {
      body.vx = 0;
      body.vy = 0;
    }
    if (Math.abs(body.angularVelocity) < config.angularVelocityEpsilon) {
      body.angularVelocity = 0;
    }
  }

  // 2. Resolve circle-circle collisions (multiple passes for pileup stability).
  const iterations = Math.max(1, Math.floor(config.collisionIterations));
  for (let iter = 0; iter < iterations; iter++) {
    const recordEvent = iter === 0;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        resolveCircleCollision(bodies[i], bodies[j], config, recordEvent, collisions);
      }
    }
  }

  // 3. Detect newly crossed ring-outs.
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i];
    const nowOut = isOutOfRing(body.x, body.y, config.ringRadius);
    if (nowOut && !body.outOfRing) {
      ringOuts.push({ bodyId: body.id, x: body.x, y: body.y });
    }
    body.outOfRing = nowOut;
  }

  world.tick += 1;
  world.time += dt;

  return {
    tick: world.tick,
    collisions,
    ringOuts,
  };
}
