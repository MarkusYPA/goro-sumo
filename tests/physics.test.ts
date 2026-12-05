import { describe, expect, it } from "vitest";
import { RING_RADIUS, WRESTLER_RADIUS } from "../src/shared/constants";
import {
  DEFAULT_PHYSICS_CONFIG,
  applyPull,
  cloneWorld,
  computePullPreview,
  createBody,
  createWorld,
  findBody,
  isOutOfRing,
  normalizeAngle,
  stepWorld,
} from "../src/shared/physics";

describe("Sumo Superdash 2D Physics Engine", () => {
  describe("direct-pull linear impulse and rotational torque", () => {
    it("applies pure linear velocity and zero spin on a center pull", () => {
      const world = createWorld([createBody({ id: "p1", x: 0, y: 0 })]);

      const result = applyPull(world, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: DEFAULT_PHYSICS_CONFIG.maxPullDistance, y: 0 },
      });

      const p1 = findBody(world, "p1")!;
      expect(result.applied).toBe(true);
      expect(result.strength).toBeCloseTo(1, 6);
      expect(result.leverFraction).toBe(0);
      expect(p1.vx).toBeCloseTo(DEFAULT_PHYSICS_CONFIG.maxPullImpulse, 6);
      expect(p1.vy).toBeCloseTo(0, 6);
      expect(p1.angularVelocity).toBeCloseTo(0, 6);
    });

    it("applies signed rotational torque (tau = r x F) on off-center pulls", () => {
      // Pull downward (+Y) on right rim (+R, 0) => clockwise (+angularVelocity in Y-down canvas).
      const worldCW = createWorld([createBody({ id: "p1" })]);
      const cwResult = applyPull(worldCW, {
        bodyId: "p1",
        anchorOffset: { x: WRESTLER_RADIUS, y: 0 },
        pullVector: { x: 0, y: DEFAULT_PHYSICS_CONFIG.maxPullDistance },
      });

      // Pull downward (+Y) on left rim (-R, 0) => counter-clockwise (-angularVelocity).
      const worldCCW = createWorld([createBody({ id: "p1" })]);
      const ccwResult = applyPull(worldCCW, {
        bodyId: "p1",
        anchorOffset: { x: -WRESTLER_RADIUS, y: 0 },
        pullVector: { x: 0, y: DEFAULT_PHYSICS_CONFIG.maxPullDistance },
      });

      const pCW = findBody(worldCW, "p1")!;
      const pCCW = findBody(worldCCW, "p1")!;

      expect(cwResult.applied).toBe(true);
      expect(ccwResult.applied).toBe(true);
      expect(pCW.vy).toBeGreaterThan(0);
      expect(pCW.angularVelocity).toBeGreaterThan(0);
      expect(pCCW.angularVelocity).toBeCloseTo(-pCW.angularVelocity, 6);

      // Center charge should be faster linearly than a full-rim spin pull.
      const expectedCenterSpeed = DEFAULT_PHYSICS_CONFIG.maxPullImpulse;
      expect(pCW.vy).toBeLessThan(expectedCenterSpeed);
      expect(pCW.vy).toBeCloseTo(
        expectedCenterSpeed * (1 - DEFAULT_PHYSICS_CONFIG.offCenterLinearPenalty),
        6,
      );
    });

    it("clamps oversized anchor offsets to body radius and oversized pulls to maxPullDistance", () => {
      const worldAtRim = createWorld([createBody({ id: "p1" })]);
      const worldOversized = createWorld([createBody({ id: "p1" })]);

      const rimRes = applyPull(worldAtRim, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: -WRESTLER_RADIUS },
        pullVector: { x: DEFAULT_PHYSICS_CONFIG.maxPullDistance, y: 0 },
      });
      const overRes = applyPull(worldOversized, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: -WRESTLER_RADIUS * 5 },
        pullVector: { x: DEFAULT_PHYSICS_CONFIG.maxPullDistance * 4, y: 0 },
      });

      expect(overRes.clampedAnchor.y).toBeCloseTo(-WRESTLER_RADIUS, 6);
      expect(overRes.clampedPull.x).toBeCloseTo(
        DEFAULT_PHYSICS_CONFIG.maxPullDistance,
        6,
      );
      expect(overRes.deltaVx).toBeCloseTo(rimRes.deltaVx, 6);
      expect(overRes.deltaAngularVelocity).toBeCloseTo(
        rimRes.deltaAngularVelocity,
        6,
      );
    });

    it("rejects tiny pulls below minPullDistance without consuming stamina or cooldown", () => {
      const world = createWorld([createBody({ id: "p1" })]);
      const res = applyPull(world, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: DEFAULT_PHYSICS_CONFIG.minPullDistance * 0.5, y: 0 },
      });

      const p1 = findBody(world, "p1")!;
      expect(res.applied).toBe(false);
      expect(res.reason).toBe("below_threshold");
      expect(p1.stamina).toBe(1);
      expect(p1.dashCooldown).toBe(0);
    });

    it("rejects pulls on static bodies, missing bodies, and ringed-out bodies", () => {
      const world = createWorld([
        createBody({ id: "post", kind: "post", x: 50, y: 0 }),
        createBody({ id: "out", x: RING_RADIUS + 40, y: 0 }),
      ]);

      expect(
        applyPull(world, {
          bodyId: "missing",
          anchorOffset: { x: 0, y: 0 },
          pullVector: { x: 100, y: 0 },
        }).reason,
      ).toBe("body_not_found");

      expect(
        applyPull(world, {
          bodyId: "post",
          anchorOffset: { x: 0, y: 0 },
          pullVector: { x: 100, y: 0 },
        }).reason,
      ).toBe("static_body");

      expect(
        applyPull(world, {
          bodyId: "out",
          anchorOffset: { x: 0, y: 0 },
          pullVector: { x: -100, y: 0 },
        }).reason,
      ).toBe("out_of_ring");
    });
  });

  describe("cooldown, stamina gating, and damping", () => {
    it("gates back-to-back pulls by cooldown and stamina, then recovers over time", () => {
      const world = createWorld([createBody({ id: "p1" })]);

      // First pull succeeds.
      const first = applyPull(world, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: 100, y: 0 },
      });
      expect(first.applied).toBe(true);

      // Immediate second pull is blocked by cooldown.
      const blockedCooldown = applyPull(world, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: 100, y: 0 },
      });
      expect(blockedCooldown.applied).toBe(false);
      expect(blockedCooldown.reason).toBe("cooldown");

      // Preview still exposes calculated impulse while on cooldown for aiming UI.
      const preview = computePullPreview(
        findBody(world, "p1")!,
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        world.config,
      );
      expect(preview.applied).toBe(false);
      expect(preview.reason).toBe("cooldown");
      expect(preview.deltaVx).toBeGreaterThan(0);

      // Drain stamina below cost and clear cooldown manually to verify insufficient_stamina gate.
      const p1 = findBody(world, "p1")!;
      p1.dashCooldown = 0;
      p1.stamina = world.config.dashStaminaCost * 0.5;
      const blockedStamina = applyPull(world, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: 100, y: 0 },
      });
      expect(blockedStamina.applied).toBe(false);
      expect(blockedStamina.reason).toBe("insufficient_stamina");

      // Step enough frames for stamina to recover above dashStaminaCost.
      for (let i = 0; i < 60; i++) {
        stepWorld(world);
      }
      expect(p1.stamina).toBeGreaterThanOrEqual(world.config.dashStaminaCost);
      const recovered = applyPull(world, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: 100, y: 0 },
      });
      expect(recovered.applied).toBe(true);
    });

    it("pauses stamina regen during dash cooldown and drains below cost on back-to-back dashes", () => {
      const world = createWorld([createBody({ id: "p1" })]);
      const p1 = findBody(world, "p1")!;
      const dt = world.config.fixedDt;

      // Dash 1 (full power): stamina drops to 1 - dashStaminaCost (0.60)
      const fullPull = world.config.maxPullDistance;
      expect(
        applyPull(world, {
          bodyId: "p1",
          anchorOffset: { x: 0, y: 0 },
          pullVector: { x: fullPull, y: 0 },
        }).applied,
      ).toBe(true);
      const afterFirst = p1.stamina;
      expect(afterFirst).toBeCloseTo(1 - world.config.dashStaminaCost, 5);

      // Step through half of dashCooldown -> stamina must stay paused (not refilling during load time)
      const halfCooldownTicks = Math.floor((world.config.dashCooldownSeconds * 0.5) / dt);
      for (let i = 0; i < halfCooldownTicks; i++) {
        stepWorld(world, dt);
      }
      expect(p1.dashCooldown).toBeGreaterThan(0);
      expect(p1.stamina).toBeCloseTo(afterFirst, 5);

      // Finish dashCooldown cleanly and immediately fire Dash 2 (full power)
      while (p1.dashCooldown > 0) {
        stepWorld(world, dt);
      }
      expect(
        applyPull(world, {
          bodyId: "p1",
          anchorOffset: { x: 0, y: 0 },
          pullVector: { x: -fullPull, y: 0 },
        }).applied,
      ).toBe(true);

      // Two consecutive full dashes drain stamina clearly below dashStaminaCost
      expect(p1.stamina).toBeLessThan(world.config.dashStaminaCost);

      // Even right after Dash 2's cooldown ends, a 3rd full-power dash is gated by insufficient_stamina
      while (p1.dashCooldown > 0) {
        stepWorld(world, dt);
      }
      const thirdBlocked = applyPull(world, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: fullPull, y: 0 },
      });
      expect(thirdBlocked.applied).toBe(false);
      expect(thirdBlocked.reason).toBe("insufficient_stamina");
    });

    it("scales stamina depletion proportionally with pull strength and allows short dashes at low stamina", () => {
      const worldShort = createWorld([createBody({ id: "p1" })]);
      const worldFull = createWorld([createBody({ id: "p1" })]);

      const shortPull = applyPull(worldShort, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: worldShort.config.maxPullDistance * 0.2, y: 0 },
      });
      const fullPull = applyPull(worldFull, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: worldFull.config.maxPullDistance, y: 0 },
      });

      expect(shortPull.applied).toBe(true);
      expect(fullPull.applied).toBe(true);
      expect(shortPull.staminaCost).toBeLessThan(fullPull.staminaCost * 0.5);
      expect(findBody(worldShort, "p1")!.stamina).toBeGreaterThan(
        findBody(worldFull, "p1")!.stamina,
      );

      // At 0.22 stamina: full pull (cost 0.40) is blocked, but a short nudge (cost ~0.16) succeeds!
      const p1 = findBody(worldFull, "p1")!;
      p1.dashCooldown = 0;
      p1.stamina = 0.22;

      const blockedFull = applyPull(worldFull, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: worldFull.config.maxPullDistance, y: 0 },
      });
      expect(blockedFull.applied).toBe(false);
      expect(blockedFull.reason).toBe("insufficient_stamina");

      const allowedShort = applyPull(worldFull, {
        bodyId: "p1",
        anchorOffset: { x: 0, y: 0 },
        pullVector: { x: worldFull.config.maxPullDistance * 0.2, y: 0 },
      });
      expect(allowedShort.applied).toBe(true);
      expect(p1.stamina).toBeCloseTo(0.22 - allowedShort.staminaCost, 5);
    });

    it("smoothly damps linear and angular velocity to an exact stop", () => {
      const world = createWorld([
        createBody({
          id: "p1",
          vx: 300,
          vy: -120,
          angularVelocity: 12,
        }),
      ]);

      for (let i = 0; i < 300; i++) {
        stepWorld(world);
      }

      const p1 = findBody(world, "p1")!;
      expect(p1.vx).toBe(0);
      expect(p1.vy).toBe(0);
      expect(p1.angularVelocity).toBe(0);
    });
  });

  describe("circle-circle collisions and spin transfer", () => {
    it("conserves linear momentum during a head-on collision", () => {
      const world = createWorld([
        createBody({
          id: "a",
          x: -34,
          y: 0,
          vx: 240,
          mass: 1,
          linearDamping: 0,
          angularDamping: 0,
        }),
        createBody({
          id: "b",
          x: 34,
          y: 0,
          vx: -60,
          mass: 2,
          linearDamping: 0,
          angularDamping: 0,
        }),
      ]);

      const initialMomentumX = 1 * 240 + 2 * -60;
      const step = stepWorld(world, 1 / 60);

      const a = findBody(world, "a")!;
      const b = findBody(world, "b")!;
      const finalMomentumX = a.mass * a.vx + b.mass * b.vx;

      expect(step.collisions.length).toBe(1);
      expect(step.collisions[0].bodyAId).toBe("a");
      expect(step.collisions[0].bodyBId).toBe("b");
      expect(finalMomentumX).toBeCloseTo(initialMomentumX, 4);
      // After impact, bodies should separate (b moving faster right than a).
      expect(b.vx).toBeGreaterThan(a.vx);
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThanOrEqual(
        a.radius + b.radius - 1,
      );
    });

    it("bounces a dynamic body off a static teppo post without moving the post", () => {
      const world = createWorld([
        createBody({
          id: "wrestler",
          x: -50,
          y: 0,
          vx: 300,
          restitution: 0.6,
          linearDamping: 0,
        }),
        createBody({
          id: "post",
          kind: "post",
          x: 20,
          y: 0,
          radius: 36,
          restitution: 0.6,
        }),
      ]);

      const step = stepWorld(world, 1 / 60);
      const wrestler = findBody(world, "wrestler")!;
      const post = findBody(world, "post")!;

      expect(step.collisions.length).toBe(1);
      expect(wrestler.vx).toBeLessThan(0);
      expect(post.x).toBe(20);
      expect(post.y).toBe(0);
      expect(post.vx).toBe(0);
      expect(post.vy).toBe(0);
      expect(post.angularVelocity).toBe(0);
    });

    it("transfers sideways tangential kick and opposite gear-like spin from a spinning wrestler", () => {
      const world = createWorld([
        createBody({
          id: "spinner",
          x: -35,
          y: 0,
          vx: 250,
          vy: 0,
          angularVelocity: 16, // clockwise in Y-down space
          friction: 0.5,
          linearDamping: 0,
          angularDamping: 0,
        }),
        createBody({
          id: "target",
          x: 35,
          y: 0,
          vx: 0,
          vy: 0,
          angularVelocity: 0,
          friction: 0.5,
          linearDamping: 0,
          angularDamping: 0,
        }),
      ]);

      stepWorld(world, 1 / 60);

      const spinner = findBody(world, "spinner")!;
      const target = findBody(world, "target")!;

      // Clockwise rim on right edge drags target downward (+Y) and induces counter-clockwise spin (-omega).
      expect(target.vy).toBeGreaterThan(0);
      expect(target.angularVelocity).toBeLessThan(0);
      // Equal-and-opposite reaction on spinner kicks it upward (-Y) and slows clockwise spin.
      expect(spinner.vy).toBeLessThan(0);
      expect(spinner.angularVelocity).toBeLessThan(16);
      // Total Y momentum remains zero.
      expect(spinner.mass * spinner.vy + target.mass * target.vy).toBeCloseTo(0, 5);
    });

    it("separates exactly coincident circles deterministically without NaN", () => {
      const world = createWorld([
        createBody({ id: "a", x: 10, y: 10 }),
        createBody({ id: "b", x: 10, y: 10 }),
      ]);

      stepWorld(world, 1 / 60);
      const a = findBody(world, "a")!;
      const b = findBody(world, "b")!;

      expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
      expect(Number.isFinite(b.x) && Number.isFinite(b.y)).toBe(true);
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThan(0);
    });
  });

  describe("ring-out detection and helpers", () => {
    it("treats interior and exact boundary as inside, and emits ringOut once upon crossing", () => {
      expect(isOutOfRing(0, 0, RING_RADIUS)).toBe(false);
      expect(isOutOfRing(RING_RADIUS, 0, RING_RADIUS)).toBe(false);
      expect(isOutOfRing(RING_RADIUS + 0.01, 0, RING_RADIUS)).toBe(true);

      const world = createWorld([
        createBody({
          id: "p1",
          x: RING_RADIUS - 2,
          y: 0,
          vx: 300,
          linearDamping: 0,
        }),
      ]);

      const step1 = stepWorld(world, 1 / 60);
      expect(step1.ringOuts).toHaveLength(1);
      expect(step1.ringOuts[0].bodyId).toBe("p1");
      expect(findBody(world, "p1")!.outOfRing).toBe(true);

      // Subsequent ticks outside the ring should not re-emit the ring-out event.
      const step2 = stepWorld(world, 1 / 60);
      expect(step2.ringOuts).toHaveLength(0);
    });

    it("normalizes angles into (-PI, PI]", () => {
      expect(normalizeAngle(0)).toBe(0);
      expect(normalizeAngle(Math.PI * 3)).toBeCloseTo(Math.PI, 6);
      expect(normalizeAngle(-Math.PI * 3)).toBeCloseTo(Math.PI, 6);
      expect(normalizeAngle(-Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 6);
    });
  });

  describe("determinism", () => {
    it("produces bit-for-bit identical states across identical simulations", () => {
      const initial = createWorld([
        createBody({ id: "p1", x: -80, y: 10, angle: 0.2 }),
        createBody({ id: "p2", x: 80, y: -15, angle: Math.PI - 0.1 }),
        createBody({ id: "post", kind: "post", x: 0, y: 90, radius: 24 }),
      ]);

      const worldA = cloneWorld(initial);
      const worldB = cloneWorld(initial);

      const runSequence = (w: typeof worldA) => {
        const events = [];
        applyPull(w, {
          bodyId: "p1",
          anchorOffset: { x: 10, y: -22 },
          pullVector: { x: 120, y: -15 },
        });
        applyPull(w, {
          bodyId: "p2",
          anchorOffset: { x: -18, y: 14 },
          pullVector: { x: -115, y: 20 },
        });

        for (let tick = 0; tick < 120; tick++) {
          if (tick === 35) {
            applyPull(w, {
              bodyId: "p1",
              anchorOffset: { x: -5, y: 18 },
              pullVector: { x: 60, y: 80 },
            });
          }
          events.push(stepWorld(w, 1 / 60));
        }
        return events;
      };

      const eventsA = runSequence(worldA);
      const eventsB = runSequence(worldB);

      expect(worldA).toEqual(worldB);
      expect(eventsA).toEqual(eventsB);
    });
  });
});
