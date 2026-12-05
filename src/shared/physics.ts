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
  /** Current dash stamina in [0, 1]. */
  stamina: number;
  /** Seconds remaining before another dash pull is permitted. */
  dashCooldown: number;
  /** Seconds remaining before another grab is permitted. */
  grabCooldown: number;
  /** Whether other wrestlers can latch onto this body's rim/belt. */
  grabbable: boolean;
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
  grabCooldown?: number;
  grabbable?: boolean;
}

export interface PhysicsConfig {
  /** Nominal fixed timestep in seconds (60 Hz). */
  fixedDt: number;
  /** Dohyo ring radius in logical arena units. */
  ringRadius: number;
  /** Pull length that produces 100% dash impulse. */
  maxPullDistance: number;
  /** Minimum pull length required to trigger a dash. */
  minPullDistance: number;
  /** Peak linear impulse at 100% pull on a center pull. */
  maxPullImpulse: number;
  /** Multiplier on r x J torque to tune spin feel. */
  torqueScale: number;
  /** Linear impulse trade-off at pure rim pull [0, 1) so center pulls charge fastest. */
  offCenterLinearPenalty: number;
  /** Seconds between consecutive pulls. */
  dashCooldownSeconds: number;
  /** Minimum stamina consumed by the shortest dash in [0, dashStaminaCost]. */
  minDashStaminaCost: number;
  /** Peak stamina consumed by a 100% full-power dash in [0, 1]. */
  dashStaminaCost: number;
  /** Stamina regenerated per second. */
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
  /** Maximum rim-to-rim gap allowed to initiate a grab (logical units). */
  grabReach: number;
  /** Target rim-to-rim hand offset while holding a grab (logical units). */
  grabRestLength: number;
  /** Maximum hold duration in seconds before grip slips automatically. */
  grabMaxDuration: number;
  /** Cooldown in seconds after releasing or breaking a grab. */
  grabCooldownSeconds: number;
  /** Soft constraint harmonic frequency (Hz) governing grip tightness. */
  grabFrequencyHz: number;
  /** Soft constraint damping ratio (0..1+) preventing tether oscillation. */
  grabDampingRatio: number;
  /** Constraint tension force above which the grip snaps cleanly. */
  grabBreakForce: number;
  /** Anchor separation distance above which the grip snaps cleanly. */
  grabBreakDistance: number;
  /** Extra torque leverage when pulling off-center while holding a grab. */
  grabThrowTorqueBoost: number;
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
  grabReach: 28,
  grabRestLength: 6,
  grabMaxDuration: 2.6,
  grabCooldownSeconds: 0.4,
  grabFrequencyHz: 7.5,
  grabDampingRatio: 0.85,
  grabBreakForce: 22000,
  grabBreakDistance: 76,
  grabThrowTorqueBoost: 2.2,
});

export interface GrabJoint {
  id: string;
  grabberId: string;
  targetId: string;
  /** Local angle on grabber's rim (radians relative to grabber.angle). */
  grabberLocalAngle: number;
  /** Local angle on target's rim (radians relative to target.angle). */
  targetLocalAngle: number;
  /** Seconds held so far. */
  elapsed: number;
  /** Maximum hold duration in seconds. */
  maxDuration: number;
  /** Latest constraint tension force (units/s^2 * mass) for UI feedback. */
  tension: number;
}

export type GrabStartRejectReason =
  | "grabber_not_found"
  | "static_grabber"
  | "out_of_ring"
  | "cooldown"
  | "already_grabbing"
  | "no_target_in_reach";

export interface GrabStartResult {
  started: boolean;
  reason?: GrabStartRejectReason;
  grab?: GrabJoint;
}

export type GrabBreakReason =
  | "timeout"
  | "force_break"
  | "ring_out"
  | "missing_body";

export interface GrabBreakEvent {
  grabId: string;
  grabberId: string;
  targetId: string;
  reason: GrabBreakReason;
}

export interface WorldState {
  tick: number;
  time: number;
  config: PhysicsConfig;
  bodies: Body[];
  grabs: GrabJoint[];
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
  grabBreaks: GrabBreakEvent[];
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
    grabCooldown: Math.max(options.grabCooldown ?? 0, 0),
    grabbable: options.grabbable ?? true,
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
    grabs: [],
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
    grabs: world.grabs.map((g) => ({ ...g })),
  };
}

export function findBody(world: WorldState, id: string): Body | undefined {
  return world.bodies.find((b) => b.id === id);
}

/**
 * Compute world-space coordinates of a body's rim anchor (optionally offset outward by `extraRadius`).
 */
export function getGrabAnchorWorld(
  body: Body,
  localAngle: number,
  extraRadius: number = 0,
): Vec2 {
  const worldAngle = body.angle + localAngle;
  const dist = body.radius + extraRadius;
  return {
    x: body.x + Math.cos(worldAngle) * dist,
    y: body.y + Math.sin(worldAngle) * dist,
  };
}

/**
 * Find the active grab held by a given grabber, if any.
 */
export function getActiveGrab(
  world: WorldState,
  grabberId: string,
): GrabJoint | undefined {
  return world.grabs.find((g) => g.grabberId === grabberId);
}

/**
 * Find the nearest grabbable target currently within `config.grabReach` rim-to-rim distance.
 */
export function findGrabbableTarget(
  world: WorldState,
  grabberId: string,
  preferredTargetId?: string,
): Body | null {
  const grabber = findBody(world, grabberId);
  if (!grabber || grabber.isStatic || grabber.outOfRing) {
    return null;
  }

  let best: Body | null = null;
  let bestGap = Infinity;

  for (let i = 0; i < world.bodies.length; i++) {
    const candidate = world.bodies[i];
    if (candidate.id === grabberId) continue;
    if (!candidate.grabbable || candidate.outOfRing) continue;
    if (preferredTargetId && candidate.id !== preferredTargetId) continue;

    const dist = Math.hypot(candidate.x - grabber.x, candidate.y - grabber.y);
    const rimGap = dist - (grabber.radius + candidate.radius);
    if (rimGap <= world.config.grabReach && rimGap < bestGap) {
      bestGap = rimGap;
      best = candidate;
    }
  }

  return best;
}

/**
 * Latch a grabber onto the nearest grabbable target within reach.
 */
export function startGrab(
  world: WorldState,
  grabberId: string,
  preferredTargetId?: string,
): GrabStartResult {
  const grabber = findBody(world, grabberId);
  if (!grabber) {
    return { started: false, reason: "grabber_not_found" };
  }
  if (grabber.isStatic) {
    return { started: false, reason: "static_grabber" };
  }
  if (grabber.outOfRing) {
    return { started: false, reason: "out_of_ring" };
  }
  if (getActiveGrab(world, grabberId)) {
    return { started: false, reason: "already_grabbing" };
  }
  if (grabber.grabCooldown > 0) {
    return { started: false, reason: "cooldown" };
  }

  const target = findGrabbableTarget(world, grabberId, preferredTargetId);
  if (!target) {
    return { started: false, reason: "no_target_in_reach" };
  }

  const dx = target.x - grabber.x;
  const dy = target.y - grabber.y;
  const angleToTarget = dx * dx + dy * dy <= EPSILON ? grabber.angle : Math.atan2(dy, dx);
  const angleToGrabber = normalizeAngle(angleToTarget + Math.PI);

  const grab: GrabJoint = {
    id: `${grabber.id}->${target.id}@${world.tick}`,
    grabberId: grabber.id,
    targetId: target.id,
    grabberLocalAngle: normalizeAngle(angleToTarget - grabber.angle),
    targetLocalAngle: normalizeAngle(angleToGrabber - target.angle),
    elapsed: 0,
    maxDuration: world.config.grabMaxDuration,
    tension: 0,
  };

  world.grabs.push(grab);
  return { started: true, grab };
}

/**
 * Voluntarily release an active grab, preserving tangential velocity for spin-throws.
 */
export function releaseGrab(world: WorldState, grabberId: string): boolean {
  const idx = world.grabs.findIndex((g) => g.grabberId === grabberId);
  if (idx === -1) return false;

  world.grabs.splice(idx, 1);
  const grabber = findBody(world, grabberId);
  if (grabber && !grabber.isStatic) {
    grabber.grabCooldown = Math.max(
      grabber.grabCooldown,
      world.config.grabCooldownSeconds,
    );
  }
  return true;
}

/**
 * Compute proportional stamina cost for a pull of normalized strength in [0, 1].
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
 * Compute the exact impulse & torque that a direct-pull would apply to a body,
 * without mutating state. Used both by `applyPull` and by the client aiming UI.
 */
export function computePullPreview(
  body: Body,
  anchorOffset: Vec2,
  pullVector: Vec2,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
  isGrabbing: boolean = false,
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

  // Rotational impulse tau = (r x J_base) * torqueScale (boosted while planting feet for a grab throw)
  const rawTorque =
    clampedAnchor.x * (dirY * baseImpulseMag) -
    clampedAnchor.y * (dirX * baseImpulseMag);
  const torqueBoost = isGrabbing ? config.grabThrowTorqueBoost : 1;
  const angularImpulse = rawTorque * config.torqueScale * torqueBoost;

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

  const isGrabbing = Boolean(getActiveGrab(world, body.id));
  const preview = computePullPreview(
    body,
    input.anchorOffset,
    input.pullVector,
    world.config,
    isGrabbing,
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

function solveGrabConstraints(
  world: WorldState,
  dt: number,
  grabBreaks: GrabBreakEvent[],
): void {
  if (world.grabs.length === 0) return;

  const { config } = world;
  const omega = Math.PI * 2 * Math.max(config.grabFrequencyHz, 0.5);
  const damping = 2 * Math.max(config.grabDampingRatio, 0.1) * omega;
  const stiffness = omega * omega;
  const denomSoft = damping + dt * stiffness;
  const beta = (dt * stiffness) / denomSoft;
  const gammaRel = 1 / (dt * denomSoft);

  const remaining: GrabJoint[] = [];

  for (let i = 0; i < world.grabs.length; i++) {
    const grab = world.grabs[i];
    const grabber = findBody(world, grab.grabberId);
    const target = findBody(world, grab.targetId);

    if (!grabber || !target || (grabber.isStatic && target.isStatic)) {
      grabBreaks.push({
        grabId: grab.id,
        grabberId: grab.grabberId,
        targetId: grab.targetId,
        reason: "missing_body",
      });
      continue;
    }

    if (grabber.outOfRing || target.outOfRing) {
      if (!grabber.isStatic) {
        grabber.grabCooldown = Math.max(
          grabber.grabCooldown,
          config.grabCooldownSeconds,
        );
      }
      grabBreaks.push({
        grabId: grab.id,
        grabberId: grab.grabberId,
        targetId: grab.targetId,
        reason: "ring_out",
      });
      continue;
    }

    grab.elapsed += dt;
    if (grab.elapsed >= grab.maxDuration) {
      grabber.grabCooldown = Math.max(
        grabber.grabCooldown,
        config.grabCooldownSeconds,
      );
      grabBreaks.push({
        grabId: grab.id,
        grabberId: grab.grabberId,
        targetId: grab.targetId,
        reason: "timeout",
      });
      continue;
    }

    const handWorld = getGrabAnchorWorld(
      grabber,
      grab.grabberLocalAngle,
      config.grabRestLength,
    );
    const targetWorld = getGrabAnchorWorld(target, grab.targetLocalAngle, 0);

    // Grabber whips from its rim; belt force pulls near target's torso (center of mass)
    // so spinning throws sling the opponent's body instead of merely spinning them in place.
    const rAx = handWorld.x - grabber.x;
    const rAy = handWorld.y - grabber.y;
    const targetTorsoLever = 0.2;
    const rBx = (targetWorld.x - target.x) * targetTorsoLever;
    const rBy = (targetWorld.y - target.y) * targetTorsoLever;

    const errX = targetWorld.x - handWorld.x;
    const errY = targetWorld.y - handWorld.y;
    const stretch = Math.hypot(errX, errY);

    if (stretch > config.grabBreakDistance) {
      grabber.grabCooldown = Math.max(
        grabber.grabCooldown,
        config.grabCooldownSeconds,
      );
      grabBreaks.push({
        grabId: grab.id,
        grabberId: grab.grabberId,
        targetId: grab.targetId,
        reason: "force_break",
      });
      continue;
    }

    const invMassA = grabber.isStatic ? 0 : 1 / grabber.mass;
    const invMassB = target.isStatic ? 0 : 1 / target.mass;
    const invMassSum = invMassA + invMassB;
    const invInertiaA = grabber.isStatic ? 0 : 1 / grabber.inertia;
    const invInertiaB = target.isStatic ? 0 : 1 / target.inertia;

    // 2x2 effective mass matrix K with dimensionless soft-constraint compliance.
    const gamma = gammaRel * invMassSum;
    const kxx = invMassSum + invInertiaA * rAy * rAy + invInertiaB * rBy * rBy + gamma;
    const kyy = invMassSum + invInertiaA * rAx * rAx + invInertiaB * rBx * rBx + gamma;
    const kxy = -invInertiaA * rAx * rAy - invInertiaB * rBx * rBy;
    const det = kxx * kyy - kxy * kxy;

    if (det <= EPSILON) {
      remaining.push(grab);
      continue;
    }

    const vAx = grabber.vx - grabber.angularVelocity * rAy;
    const vAy = grabber.vy + grabber.angularVelocity * rAx;
    const vBx = target.vx - target.angularVelocity * rBy;
    const vBy = target.vy + target.angularVelocity * rBx;

    const rvx = vBx - vAx;
    const rvy = vBy - vAy;

    const rhsX = -(rvx + (beta / dt) * errX);
    const rhsY = -(rvy + (beta / dt) * errY);

    const jx = (kyy * rhsX - kxy * rhsY) / det;
    const jy = (-kxy * rhsX + kxx * rhsY) / det;
    const tension = Math.hypot(jx, jy) / dt;
    grab.tension = tension;

    if (tension > config.grabBreakForce) {
      grabber.grabCooldown = Math.max(
        grabber.grabCooldown,
        config.grabCooldownSeconds,
      );
      grabBreaks.push({
        grabId: grab.id,
        grabberId: grab.grabberId,
        targetId: grab.targetId,
        reason: "force_break",
      });
      continue;
    }

    if (!grabber.isStatic) {
      grabber.vx -= jx * invMassA;
      grabber.vy -= jy * invMassA;
      grabber.angularVelocity -= (rAx * jy - rAy * jx) * invInertiaA;
      clampBodySpeeds(grabber, config);
    }
    if (!target.isStatic) {
      target.vx += jx * invMassB;
      target.vy += jy * invMassB;
      target.angularVelocity += (rBx * jy - rBy * jx) * invInertiaB;
      clampBodySpeeds(target, config);
    }

    remaining.push(grab);
  }

  world.grabs = remaining;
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
    return { tick: world.tick, collisions: [], ringOuts: [], grabBreaks: [] };
  }

  const { config, bodies } = world;
  const collisions: CollisionEvent[] = [];
  const ringOuts: RingOutEvent[] = [];
  const grabBreaks: GrabBreakEvent[] = [];

  // Bodies currently being hoisted/swung by a belt grab experience reduced ground drag.
  let grabbedTargetIds: Set<string> | null = null;
  if (world.grabs.length > 0) {
    grabbedTargetIds = new Set<string>();
    for (let i = 0; i < world.grabs.length; i++) {
      grabbedTargetIds.add(world.grabs[i].targetId);
    }
  }

  // 1. Update cooldowns, stamina, integrate motion, and apply clay damping.
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i];
    if (body.isStatic) continue;

    if (body.dashCooldown > 0) {
      body.dashCooldown = Math.max(0, body.dashCooldown - dt);
    } else if (body.stamina < 1) {
      // Stamina pauses during the post-dash load cooldown so rapid dashes visibly drain the dial.
      body.stamina = Math.min(1, body.stamina + config.staminaRegenPerSecond * dt);
    }
    if (body.grabCooldown > 0) {
      body.grabCooldown = Math.max(0, body.grabCooldown - dt);
    }

    body.x += body.vx * dt;
    body.y += body.vy * dt;
    body.angle = normalizeAngle(body.angle + body.angularVelocity * dt);

    // Exponential damping is stable across timesteps.
    const dragScale = grabbedTargetIds?.has(body.id) ? 0.45 : 1;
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

  // 2. Solve active grab constraints (belt-throw joints, timers, break thresholds).
  solveGrabConstraints(world, dt, grabBreaks);

  // 3. Resolve circle-circle collisions (multiple passes for pileup stability).
  const iterations = Math.max(1, Math.floor(config.collisionIterations));
  for (let iter = 0; iter < iterations; iter++) {
    const recordEvent = iter === 0;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        resolveCircleCollision(bodies[i], bodies[j], config, recordEvent, collisions);
      }
    }
  }

  // 4. Detect newly crossed ring-outs and release any grabs involving ringed-out bodies.
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i];
    const nowOut = isOutOfRing(body.x, body.y, config.ringRadius);
    if (nowOut && !body.outOfRing) {
      ringOuts.push({ bodyId: body.id, x: body.x, y: body.y });
    }
    body.outOfRing = nowOut;
  }

  if (ringOuts.length > 0 && world.grabs.length > 0) {
    world.grabs = world.grabs.filter((grab) => {
      const g = findBody(world, grab.grabberId);
      const t = findBody(world, grab.targetId);
      if (g?.outOfRing || t?.outOfRing) {
        if (g && !g.isStatic) {
          g.grabCooldown = Math.max(g.grabCooldown, config.grabCooldownSeconds);
        }
        grabBreaks.push({
          grabId: grab.id,
          grabberId: grab.grabberId,
          targetId: grab.targetId,
          reason: "ring_out",
        });
        return false;
      }
      return true;
    });
  }

  world.tick += 1;
  world.time += dt;

  return {
    tick: world.tick,
    collisions,
    ringOuts,
    grabBreaks,
  };
}
