import { describe, expect, it } from "vitest";
import {
  MAX_PARTICLES,
  MAX_SHOCKWAVES,
  MAX_TRAILS,
  createFxState,
  sampleBodyMotionFx,
  spawnCollisionFx,
  spawnCooldownReadyFx,
  spawnDashFx,
  spawnRingOutFx,
  spawnThrowFx,
  stepFx,
} from "../src/client/fx";
import { createSeededRng } from "../src/shared/bot";
import { applyPull, applyThrow, createBody, createWorld } from "../src/shared/physics";

describe("Client visual FX engine", () => {
  it("spawns clay dust puffs on dash and spin arc on off-center pull", () => {
    const world = createWorld([createBody({ id: "p1", x: 0, y: 0 })]);
    const body = world.bodies[0];
    const fx = createFxState({ rng: createSeededRng(1) });

    const pull = applyPull(world, {
      bodyId: "p1",
      anchorOffset: { x: 0, y: -body.radius * 0.8 },
      pullVector: { x: 140, y: 0 },
    });
    expect(pull.applied).toBe(true);

    spawnDashFx(fx, body, pull);

    const dust = fx.particles.filter((p) => p.kind === "dust");
    const spinTrails = fx.trails.filter((t) => t.kind === "spin");
    expect(dust.length).toBeGreaterThanOrEqual(5);
    expect(spinTrails).toHaveLength(1);
    expect(spinTrails[0].spinSign).toBe(1);
  });

  it("spawns heave shockwave, fling sparks, bracing dust, and slip-snap cues for throws", () => {
    const world = createWorld([
      createBody({ id: "p1", x: -40, y: 0 }),
      createBody({ id: "p2", x: 40, y: 0 }),
    ]);
    const fxFull = createFxState({ rng: createSeededRng(10) });
    const fullThrow = applyThrow(world, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: 0, y: -30 },
      pullVector: { x: 140, y: 0 },
    });
    expect(fullThrow.applied).toBe(true);

    spawnThrowFx(fxFull, world.bodies[0], world.bodies[1], fullThrow);
    expect(fxFull.shockwaves).toHaveLength(1);
    expect(fxFull.particles.some((p) => p.kind === "spark")).toBe(true);
    expect(fxFull.particles.some((p) => p.kind === "dust")).toBe(true);
    expect(fxFull.trails.some((t) => t.kind === "spin")).toBe(true);
    expect(fxFull.shakeTrauma).toBeGreaterThan(0.2);

    const fxSlip = createFxState({ rng: createSeededRng(11) });
    spawnThrowFx(fxSlip, world.bodies[0], world.bodies[1], {
      ...fullThrow,
      slipped: true,
    });
    expect(fxSlip.shockwaves).toHaveLength(1);
    expect(fxSlip.particles.some((p) => p.kind === "spark")).toBe(true);
    expect(fxSlip.shakeTrauma).toBeLessThan(fxFull.shakeTrauma);

    // Cooldown ready glint spawns subtle distinct rings for dash vs throw
    spawnCooldownReadyFx(fxSlip, world.bodies[0], "dash");
    spawnCooldownReadyFx(fxSlip, world.bodies[0], "throw");
    expect(fxSlip.shockwaves).toHaveLength(3);
    expect(fxSlip.shockwaves[1].color).not.toBe(fxSlip.shockwaves[2].color);
  });

  it("spawns impact sparks, shockwave, and shake on heavy collisions while respecting reduced motion", () => {
    const normalFx = createFxState({ reducedMotion: false, rng: createSeededRng(2) });
    const reducedFx = createFxState({ reducedMotion: true, rng: createSeededRng(2) });

    const collision = {
      bodyAId: "p1",
      bodyBId: "cpu",
      contactX: 12,
      contactY: -4,
      normalX: 1,
      normalY: 0,
      impactSpeed: 320,
    };

    spawnCollisionFx(normalFx, collision);
    spawnCollisionFx(reducedFx, collision);

    expect(normalFx.shockwaves).toHaveLength(1);
    expect(normalFx.particles.some((p) => p.kind === "spark")).toBe(true);
    expect(normalFx.shakeTrauma).toBeGreaterThan(0);

    stepFx(normalFx, 0.016);
    expect(Math.hypot(normalFx.shakeX, normalFx.shakeY)).toBeGreaterThan(0);

    // Reduced motion still renders sparks/shockwaves, but strictly suppresses camera shake
    expect(reducedFx.shockwaves).toHaveLength(1);
    expect(reducedFx.shakeTrauma).toBe(0);
    stepFx(reducedFx, 0.016);
    expect(reducedFx.shakeX).toBe(0);
    expect(reducedFx.shakeY).toBe(0);
  });

  it("samples dash and spin motion trails for fast-moving and fast-spinning bodies", () => {
    const world = createWorld([
      createBody({
        id: "p1",
        x: 0,
        y: 0,
        vx: 310,
        vy: 0,
        angularVelocity: 11,
      }),
    ]);
    const fx = createFxState({ rng: createSeededRng(3) });

    sampleBodyMotionFx(fx, world, 0.05);

    expect(fx.trails.some((t) => t.kind === "dash")).toBe(true);
    expect(fx.trails.some((t) => t.kind === "spin")).toBe(true);
  });

  it("enforces bounded pools under burst spam and cleans up expired effects", () => {
    const fx = createFxState({ rng: createSeededRng(4) });
    const body = createBody({ id: "p1", x: 240, y: 0, vx: 340, angularVelocity: 12 });
    const world = createWorld([body]);

    for (let i = 0; i < 40; i++) {
      spawnRingOutFx(fx, body);
      fx.trailCooldown = 0;
      sampleBodyMotionFx(fx, world, 0.05);
    }

    expect(fx.particles.length).toBeLessThanOrEqual(MAX_PARTICLES);
    expect(fx.shockwaves.length).toBeLessThanOrEqual(MAX_SHOCKWAVES);
    expect(fx.trails.length).toBeLessThanOrEqual(MAX_TRAILS);

    // Step past all max lifetimes -> every effect & shake settles cleanly to empty/zero
    for (let i = 0; i < 90; i++) {
      stepFx(fx, 0.02);
    }

    expect(fx.particles).toHaveLength(0);
    expect(fx.shockwaves).toHaveLength(0);
    expect(fx.trails).toHaveLength(0);
    expect(fx.shakeTrauma).toBe(0);
    expect(fx.shakeX).toBe(0);
    expect(fx.shakeY).toBe(0);
  });
});
