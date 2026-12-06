import type {
  Body,
  CollisionEvent,
  PullResult,
  ThrowResult,
  WorldState,
} from "../shared/physics";

export const MAX_PARTICLES = 140;
export const MAX_SHOCKWAVES = 24;
export const MAX_TRAILS = 56;

export type ParticleKind = "dust" | "spark";

export interface FxParticle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  maxAge: number;
  color: string;
}

export interface FxShockwave {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  maxRadius: number;
  color: string;
  lineWidth: number;
}

export interface FxTrail {
  kind: "dash" | "spin";
  x: number;
  y: number;
  radius: number;
  angle: number;
  sweep: number;
  spinSign: 1 | -1;
  age: number;
  maxAge: number;
  color: string;
}

export interface FxState {
  particles: FxParticle[];
  shockwaves: FxShockwave[];
  trails: FxTrail[];
  shakeTrauma: number;
  shakeX: number;
  shakeY: number;
  reducedMotion: boolean;
  trailCooldown: number;
  rng: () => number;
}

export function createFxState(options: {
  reducedMotion?: boolean;
  rng?: () => number;
} = {}): FxState {
  return {
    particles: [],
    shockwaves: [],
    trails: [],
    shakeTrauma: 0,
    shakeX: 0,
    shakeY: 0,
    reducedMotion: options.reducedMotion ?? false,
    trailCooldown: 0,
    rng: options.rng ?? Math.random,
  };
}

export function resetFxState(fx: FxState): void {
  fx.particles.length = 0;
  fx.shockwaves.length = 0;
  fx.trails.length = 0;
  fx.shakeTrauma = 0;
  fx.shakeX = 0;
  fx.shakeY = 0;
  fx.trailCooldown = 0;
}

function pushParticle(fx: FxState, particle: FxParticle): void {
  if (fx.particles.length >= MAX_PARTICLES) {
    fx.particles.shift();
  }
  fx.particles.push(particle);
}

function pushShockwave(fx: FxState, wave: FxShockwave): void {
  if (fx.shockwaves.length >= MAX_SHOCKWAVES) {
    fx.shockwaves.shift();
  }
  fx.shockwaves.push(wave);
}

function pushTrail(fx: FxState, trail: FxTrail): void {
  if (fx.trails.length >= MAX_TRAILS) {
    fx.trails.shift();
  }
  fx.trails.push(trail);
}

export function addScreenShake(fx: FxState, trauma: number): void {
  if (fx.reducedMotion || trauma <= 0) return;
  fx.shakeTrauma = Math.min(1, fx.shakeTrauma + trauma);
}

/**
 * Spawn clay dust puffs kicked up behind a wrestler's dash takeoff.
 */
export function spawnDashFx(
  fx: FxState,
  body: Body,
  pull: PullResult,
): void {
  if (!pull.applied) return;

  const thrustLen = Math.hypot(pull.deltaVx, pull.deltaVy);
  const backX = thrustLen > 1 ? -pull.deltaVx / thrustLen : -Math.cos(body.angle);
  const backY = thrustLen > 1 ? -pull.deltaVy / thrustLen : -Math.sin(body.angle);
  const perpX = -backY;
  const perpY = backX;

  const puffCount = Math.round(5 + pull.strength * 5);
  for (let i = 0; i < puffCount; i++) {
    const spread = (fx.rng() - 0.5) * 1.1;
    const speed = 35 + fx.rng() * (65 + pull.strength * 65);
    const dirX = backX + perpX * spread;
    const dirY = backY + perpY * spread;
    const norm = Math.hypot(dirX, dirY) || 1;
    const spawnDist = body.radius * (0.55 + fx.rng() * 0.45);

    pushParticle(fx, {
      kind: "dust",
      x: body.x + backX * spawnDist + perpX * (fx.rng() - 0.5) * body.radius * 0.7,
      y: body.y + backY * spawnDist + perpY * (fx.rng() - 0.5) * body.radius * 0.7,
      vx: (dirX / norm) * speed,
      vy: (dirY / norm) * speed,
      radius: 4 + fx.rng() * (4.5 + pull.strength * 3.5),
      age: 0,
      maxAge: 0.28 + fx.rng() * 0.22,
      color: fx.rng() > 0.45 ? "#e9caa0" : "#d4a86e",
    });
  }

  // Immediate bright spin arc on strong off-center pulls
  if (pull.leverFraction >= 0.14 && Math.abs(pull.deltaAngularVelocity) >= 1.5) {
    const spinSign: 1 | -1 = pull.deltaAngularVelocity >= 0 ? 1 : -1;
    pushTrail(fx, {
      kind: "spin",
      x: body.x,
      y: body.y,
      radius: body.radius + 7,
      angle: body.angle,
      sweep: Math.min(2.1, 0.8 + Math.abs(pull.deltaAngularVelocity) * 0.14),
      spinSign,
      age: 0,
      maxAge: 0.26,
      color: "#38bdf8",
    });
  }
}

export interface ThrowFxParams {
  strength: number;
  leverFraction: number;
  slipped: boolean;
  targetDeltaVx: number;
  targetDeltaVy: number;
  targetDeltaAngularVelocity: number;
  throwerDeltaVx: number;
  throwerDeltaVy: number;
}

/**
 * Spawn directional heave burst, bracing clay dust under the thrower, and slip-snap cues
 * when a wrestler throws (or glances/slips) an opponent.
 */
export function spawnThrowFx(
  fx: FxState,
  thrower: Body,
  target: Body,
  result: Pick<ThrowResult, keyof ThrowFxParams> | ThrowFxParams,
): void {
  const midX = (thrower.x + target.x) / 2;
  const midY = (thrower.y + target.y) / 2;

  const throwSpeed = Math.hypot(result.targetDeltaVx, result.targetDeltaVy);
  const dirX = throwSpeed > 1 ? result.targetDeltaVx / throwSpeed : 1;
  const dirY = throwSpeed > 1 ? result.targetDeltaVy / throwSpeed : 0;
  const perpX = -dirY;
  const perpY = dirX;

  if (result.slipped) {
    // Crisp slip-snap burst at the grip midpoint so a broken throw feels tactile
    pushShockwave(fx, {
      x: midX,
      y: midY,
      age: 0,
      maxAge: 0.2,
      maxRadius: 24 + result.strength * 10,
      color: "#f59e0b",
      lineWidth: 2.6,
    });

    for (let i = 0; i < 6; i++) {
      const spread = (fx.rng() - 0.5) * 1.4;
      const speed = 55 + fx.rng() * 95;
      const vx = (dirX + perpX * spread) * speed;
      const vy = (dirY + perpY * spread) * speed;
      pushParticle(fx, {
        kind: "spark",
        x: midX + (fx.rng() - 0.5) * 8,
        y: midY + (fx.rng() - 0.5) * 8,
        vx,
        vy,
        radius: 1.8 + fx.rng() * 1.6,
        age: 0,
        maxAge: 0.16 + fx.rng() * 0.12,
        color: i % 2 === 0 ? "#fde68a" : "#d8b4fe",
      });
    }

    addScreenShake(fx, 0.14);
    return;
  }

  // Full throw: vibrant violet/magenta heave shockwave + launch streaks
  pushShockwave(fx, {
    x: target.x,
    y: target.y,
    age: 0,
    maxAge: 0.26 + result.strength * 0.08,
    maxRadius: target.radius + 18 + result.strength * 24,
    color: result.strength > 0.72 ? "#e879f9" : "#c084fc",
    lineWidth: 3 + result.strength * 2,
  });

  // Directional fling sparks streaming along the throw vector
  const sparkCount = Math.round(6 + result.strength * 8);
  for (let i = 0; i < sparkCount; i++) {
    const spread = (fx.rng() - 0.5) * 0.95;
    const speed = 90 + fx.rng() * (135 + result.strength * 145);
    const sDirX = dirX + perpX * spread;
    const sDirY = dirY + perpY * spread;
    const norm = Math.hypot(sDirX, sDirY) || 1;

    pushParticle(fx, {
      kind: "spark",
      x: midX + (fx.rng() - 0.5) * 14,
      y: midY + (fx.rng() - 0.5) * 14,
      vx: (sDirX / norm) * speed,
      vy: (sDirY / norm) * speed,
      radius: 2 + fx.rng() * (1.8 + result.strength * 1.5),
      age: 0,
      maxAge: 0.16 + fx.rng() * 0.16,
      color: i % 3 === 0 ? "#ffffff" : i % 2 === 0 ? "#e879f9" : "#c084fc",
    });
  }

  // Bracing clay dust kicked up under the thrower's planted feet
  const dustCount = Math.round(5 + result.strength * 5);
  for (let i = 0; i < dustCount; i++) {
    const spread = (fx.rng() - 0.5) * 1.25;
    const speed = 30 + fx.rng() * (55 + result.strength * 50);
    const dDirX = dirX + perpX * spread;
    const dDirY = dirY + perpY * spread;
    const norm = Math.hypot(dDirX, dDirY) || 1;
    const spawnDist = thrower.radius * (0.45 + fx.rng() * 0.45);

    pushParticle(fx, {
      kind: "dust",
      x: thrower.x + dirX * spawnDist + perpX * (fx.rng() - 0.5) * thrower.radius * 0.7,
      y: thrower.y + dirY * spawnDist + perpY * (fx.rng() - 0.5) * thrower.radius * 0.7,
      vx: (dDirX / norm) * speed,
      vy: (dDirY / norm) * speed,
      radius: 4 + fx.rng() * (4.2 + result.strength * 3.2),
      age: 0,
      maxAge: 0.28 + fx.rng() * 0.22,
      color: fx.rng() > 0.45 ? "#e9caa0" : "#d4a86e",
    });
  }

  // Initial violet launch halo + spin arc on off-center throws
  pushTrail(fx, {
    kind: "dash",
    x: target.x,
    y: target.y,
    radius: target.radius * 0.96,
    angle: Math.atan2(dirY, dirX),
    sweep: Math.PI * 2,
    spinSign: 1,
    age: 0,
    maxAge: 0.22,
    color: "rgba(216, 180, 254, 0.72)",
  });

  if (result.leverFraction >= 0.14 && Math.abs(result.targetDeltaAngularVelocity) >= 1.5) {
    const spinSign: 1 | -1 = result.targetDeltaAngularVelocity >= 0 ? 1 : -1;
    pushTrail(fx, {
      kind: "spin",
      x: target.x,
      y: target.y,
      radius: target.radius + 8,
      angle: target.angle,
      sweep: Math.min(2.2, 0.85 + Math.abs(result.targetDeltaAngularVelocity) * 0.14),
      spinSign,
      age: 0,
      maxAge: 0.28,
      color: "#e879f9",
    });
  }

  addScreenShake(fx, 0.18 + result.strength * 0.26);
}

/**
 * Light visual puff when a throw aim breaks out of reach before passing minPullDistance.
 */
export function spawnThrowSlipPuff(
  fx: FxState,
  thrower: Body,
  target: Body,
): void {
  const midX = (thrower.x + target.x) / 2;
  const midY = (thrower.y + target.y) / 2;
  for (let i = 0; i < 4; i++) {
    const angle = fx.rng() * Math.PI * 2;
    const speed = 35 + fx.rng() * 55;
    pushParticle(fx, {
      kind: "spark",
      x: midX,
      y: midY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: 1.6 + fx.rng() * 1.2,
      age: 0,
      maxAge: 0.14 + fx.rng() * 0.08,
      color: "#e9d5ff",
    });
  }
}

/**
 * Subtle diegetic glint ring when dash or throw cooldown finishes, replacing persistent cooldown rings.
 */
export function spawnCooldownReadyFx(
  fx: FxState,
  body: Body,
  action: "dash" | "throw",
): void {
  if (body.outOfRing) return;
  pushShockwave(fx, {
    x: body.x,
    y: body.y,
    age: 0,
    maxAge: 0.22,
    maxRadius: body.radius + 9,
    color: action === "throw" ? "#d8b4fe" : "#6ee7b7",
    lineWidth: 2.4,
  });
}

/**
 * Spawn sparks, shockwave ring, clay dust, and subtle screen shake for a body collision.
 */
export function spawnCollisionFx(
  fx: FxState,
  event: CollisionEvent,
): void {
  const intensity = Math.min(Math.max(event.impactSpeed / 340, 0.15), 1.35);

  // Expanding impact shockwave
  pushShockwave(fx, {
    x: event.contactX,
    y: event.contactY,
    age: 0,
    maxAge: 0.22 + intensity * 0.08,
    maxRadius: 24 + intensity * 28,
    color: intensity > 0.75 ? "#fef08a" : "#fff5d2",
    lineWidth: 2.5 + intensity * 2.5,
  });

  // Bright impact sparks flying along the contact tangent and normal
  const sparkCount = Math.round(4 + intensity * 9);
  for (let i = 0; i < sparkCount; i++) {
    const angle = fx.rng() * Math.PI * 2;
    const speed = 75 + fx.rng() * (140 + intensity * 165);
    pushParticle(fx, {
      kind: "spark",
      x: event.contactX + (fx.rng() - 0.5) * 6,
      y: event.contactY + (fx.rng() - 0.5) * 6,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: 2 + fx.rng() * (2 + intensity * 1.5),
      age: 0,
      maxAge: 0.16 + fx.rng() * 0.16,
      color: i % 3 === 0 ? "#ffffff" : i % 2 === 0 ? "#fde047" : "#fb923c",
    });
  }

  // Secondary clay puffs on solid collisions
  if (event.impactSpeed > 95) {
    const dustCount = Math.round(2 + intensity * 4);
    for (let i = 0; i < dustCount; i++) {
      const angle = fx.rng() * Math.PI * 2;
      const speed = 25 + fx.rng() * 65;
      pushParticle(fx, {
        kind: "dust",
        x: event.contactX,
        y: event.contactY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 4.5 + fx.rng() * 4.5,
        age: 0,
        maxAge: 0.3 + fx.rng() * 0.18,
        color: "#e6c18c",
      });
    }
  }

  if (event.impactSpeed > 110) {
    addScreenShake(fx, Math.min(0.65, (event.impactSpeed - 100) / 520));
  }
}

/**
 * Spawn a dramatic clay cloud & shockwave when a body crosses out of the ring.
 */
export function spawnRingOutFx(fx: FxState, body: Body): void {
  pushShockwave(fx, {
    x: body.x,
    y: body.y,
    age: 0,
    maxAge: 0.42,
    maxRadius: body.radius + 46,
    color: "#fbbf24",
    lineWidth: 4.5,
  });

  for (let i = 0; i < 14; i++) {
    const angle = fx.rng() * Math.PI * 2;
    const speed = 45 + fx.rng() * 145;
    pushParticle(fx, {
      kind: i < 8 ? "dust" : "spark",
      x: body.x + (fx.rng() - 0.5) * body.radius * 0.6,
      y: body.y + (fx.rng() - 0.5) * body.radius * 0.6,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: i < 8 ? 5 + fx.rng() * 6 : 2.4 + fx.rng() * 2.2,
      age: 0,
      maxAge: i < 8 ? 0.4 + fx.rng() * 0.25 : 0.22 + fx.rng() * 0.16,
      color: i < 8 ? "#e5be85" : "#fde047",
    });
  }

  addScreenShake(fx, 0.55);
}

/**
 * Sample high-speed dash afterimages, airborne throw trails, fast spin arcs, and clay skid puffs.
 */
export function sampleBodyMotionFx(
  fx: FxState,
  world: WorldState,
  dt: number,
): void {
  fx.trailCooldown -= dt;
  if (fx.trailCooldown > 0) return;
  fx.trailCooldown = 0.035;

  for (let i = 0; i < world.bodies.length; i++) {
    const body = world.bodies[i];
    if (body.isStatic) continue;

    const speed = Math.hypot(body.vx, body.vy);
    const absSpin = Math.abs(body.angularVelocity);
    const isThrown = body.thrownTimer > 0;

    // High-speed dash ghost ring (or violet airborne heave ring when thrown)
    if ((speed > 215 || (isThrown && speed > 120)) && !body.outOfRing) {
      pushTrail(fx, {
        kind: "dash",
        x: body.x,
        y: body.y,
        radius: body.radius * (isThrown ? 0.98 : 0.92),
        angle: Math.atan2(body.vy, body.vx),
        sweep: Math.PI * 2,
        spinSign: 1,
        age: 0,
        maxAge: isThrown ? 0.21 : 0.17,
        color: isThrown
          ? "rgba(216, 180, 254, 0.62)"
          : body.kind === "wrestler"
            ? "rgba(255, 243, 214, 0.5)"
            : "rgba(229, 190, 133, 0.45)",
      });

      if (!isThrown && fx.rng() < 0.65) {
        const backX = -body.vx / speed;
        const backY = -body.vy / speed;
        pushParticle(fx, {
          kind: "dust",
          x: body.x + backX * body.radius * 0.75 + (fx.rng() - 0.5) * 14,
          y: body.y + backY * body.radius * 0.75 + (fx.rng() - 0.5) * 14,
          vx: backX * (20 + fx.rng() * 35) + (fx.rng() - 0.5) * 24,
          vy: backY * (20 + fx.rng() * 35) + (fx.rng() - 0.5) * 24,
          radius: 3.5 + fx.rng() * 3.5,
          age: 0,
          maxAge: 0.24 + fx.rng() * 0.16,
          color: "#e6c594",
        });
      }
    }

    // Fast spin ribbon arc
    if (absSpin > 4.2) {
      const spinSign: 1 | -1 = body.angularVelocity >= 0 ? 1 : -1;
      const intensity = Math.min((absSpin - 4.2) / 14, 1);
      pushTrail(fx, {
        kind: "spin",
        x: body.x,
        y: body.y,
        radius: body.radius + 5 + intensity * 4,
        angle: body.angle,
        sweep: 0.75 + intensity * 1.4,
        spinSign,
        age: 0,
        maxAge: 0.16 + intensity * 0.08,
        color: isThrown
          ? "#e879f9"
          : intensity > 0.55
            ? "#38bdf8"
            : "#fde68a",
      });
    }
  }
}

/**
 * Advance all particles, shockwaves, motion trails, and damped screen shake by `dt`.
 */
export function stepFx(fx: FxState, dt: number): void {
  if (dt <= 0) return;

  // Update particles with drag & lifetime cleanup
  let writeIdx = 0;
  const dustDrag = Math.exp(-3.8 * dt);
  const sparkDrag = Math.exp(-5.2 * dt);

  for (let i = 0; i < fx.particles.length; i++) {
    const p = fx.particles[i];
    p.age += dt;
    if (p.age >= p.maxAge) continue;

    const drag = p.kind === "dust" ? dustDrag : sparkDrag;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= drag;
    p.vy *= drag;
    if (p.kind === "dust") {
      p.radius += 9 * dt;
    }

    fx.particles[writeIdx++] = p;
  }
  fx.particles.length = writeIdx;

  // Update shockwaves
  let waveIdx = 0;
  for (let i = 0; i < fx.shockwaves.length; i++) {
    const w = fx.shockwaves[i];
    w.age += dt;
    if (w.age >= w.maxAge) continue;
    fx.shockwaves[waveIdx++] = w;
  }
  fx.shockwaves.length = waveIdx;

  // Update motion trails
  let trailIdx = 0;
  for (let i = 0; i < fx.trails.length; i++) {
    const t = fx.trails[i];
    t.age += dt;
    if (t.age >= t.maxAge) continue;
    fx.trails[trailIdx++] = t;
  }
  fx.trails.length = trailIdx;

  // Update damped screen shake
  if (fx.reducedMotion || fx.shakeTrauma <= 0.005) {
    fx.shakeTrauma = 0;
    fx.shakeX = 0;
    fx.shakeY = 0;
  } else {
    fx.shakeTrauma = Math.max(0, fx.shakeTrauma - dt * 2.4);
    const amp = fx.shakeTrauma * fx.shakeTrauma * 11;
    fx.shakeX = (fx.rng() * 2 - 1) * amp;
    fx.shakeY = (fx.rng() * 2 - 1) * amp;
  }
}
