import { describe, expect, it } from "vitest";
import { RING_RADIUS, WRESTLER_RADIUS } from "../src/shared/constants";
import {
  DEFAULT_PHYSICS_CONFIG,
  applyPull,
  applyThrow,
  cloneWorld,
  computeThrowPreview,
  createBody,
  createWorld,
  findBody,
  findThrowableTarget,
  findThrowableTargets,
  stepWorld,
} from "../src/shared/physics";

describe("Direct Throw physics (reach, recoil, spin, airborne heave, and slip-break)", () => {
  it("only allows throwing dynamic, throwable targets within throwReach", () => {
    const tooFarDist = WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.throwReach + 5;
    const worldFar = createWorld([
      createBody({ id: "p1", x: 0, y: 0 }),
      createBody({ id: "d1", kind: "dummy", x: tooFarDist, y: 0 }),
      createBody({ id: "post", kind: "post", x: WRESTLER_RADIUS + 26 + 5, y: 0, radius: 26 }),
    ]);

    expect(findThrowableTarget(worldFar, "p1")).toBeNull();
    expect(findThrowableTargets(worldFar, "p1")).toHaveLength(0);

    const postThrow = applyThrow(worldFar, {
      throwerId: "p1",
      targetId: "post",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 100, y: 0 },
    });
    expect(postThrow.applied).toBe(false);
    expect(postThrow.reason).toBe("static_body");

    // Place two dynamic dummies within throwReach; nearest comes first
    const inReachDist = WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.throwReach - 4;
    const worldClose = createWorld([
      createBody({ id: "p1", x: 0, y: 0 }),
      createBody({ id: "d1", kind: "dummy", x: inReachDist, y: 0 }),
      createBody({ id: "d2", kind: "dummy", x: inReachDist - 12, y: 0 }),
    ]);

    expect(findThrowableTarget(worldClose, "p1")?.id).toBe("d2");
    expect(findThrowableTargets(worldClose, "p1").map((b) => b.id)).toEqual(["d2", "d1"]);
  });

  it("applies throw impulse + spin to target, smaller opposite recoil + twist to thrower, and airborne lift", () => {
    const world = createWorld([
      createBody({ id: "p1", x: -40, y: 0, angle: 0 }),
      createBody({ id: "p2", x: 40, y: 0, angle: Math.PI }),
    ]);

    // Throw p2 downward (+Y) while anchoring on p2's right rim (+R, 0) => clockwise spin on p2
    const result = applyThrow(world, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: WRESTLER_RADIUS, y: 0 },
      pullVector: { x: 0, y: DEFAULT_PHYSICS_CONFIG.maxPullDistance },
    });

    const p1 = findBody(world, "p1")!;
    const p2 = findBody(world, "p2")!;

    expect(result.applied).toBe(true);
    expect(result.slipped).toBe(false);
    expect(result.strength).toBeCloseTo(1, 6);

    // Target launches downward with clockwise spin and enters airborne heave timer
    expect(p2.vy).toBeGreaterThan(300);
    expect(p2.angularVelocity).toBeGreaterThan(0);
    expect(p2.thrownTimer).toBeCloseTo(DEFAULT_PHYSICS_CONFIG.throwAirDuration, 5);

    // Thrower feels a smaller opposite linear recoil (-Y) and clockwise follow-through twist
    expect(p1.vy).toBeLessThan(0);
    expect(Math.abs(p1.vy)).toBeCloseTo(
      Math.abs(p2.vy) * DEFAULT_PHYSICS_CONFIG.throwRecoilFraction,
      5,
    );
    expect(p1.angularVelocity).toBeGreaterThan(0);

    // Stamina and throw cooldown are consumed on thrower (not target)
    expect(p1.stamina).toBeCloseTo(1 - result.staminaCost, 5);
    expect(p1.throwCooldown).toBeCloseTo(DEFAULT_PHYSICS_CONFIG.throwCooldownSeconds, 5);
    expect(p1.dashCooldown).toBe(0);
    expect(p2.stamina).toBe(1);
  });

  it("supports fluid dash-into-throw combos using separate cooldowns while sharing stamina", () => {
    const world = createWorld([
      createBody({ id: "p1", x: -40, y: 0 }),
      createBody({ id: "p2", x: 40, y: 0 }),
    ]);

    // Quick short closing dash puts dashCooldown > 0, leaves throwCooldown == 0 and ample stamina
    const dash = applyPull(world, {
      bodyId: "p1",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 30, y: 0 },
    });
    expect(dash.applied).toBe(true);
    const p1 = findBody(world, "p1")!;
    expect(p1.dashCooldown).toBeGreaterThan(0);
    expect(p1.throwCooldown).toBe(0);

    // Immediate throw succeeds right after dashing!
    const thr = applyThrow(world, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 100, y: 0 },
    });
    expect(thr.applied).toBe(true);
    expect(p1.throwCooldown).toBeGreaterThan(0);

    // Immediate back-to-back throw is blocked by throwCooldown
    const blocked = applyThrow(world, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 100, y: 0 },
    });
    expect(blocked.applied).toBe(false);
    expect(blocked.reason).toBe("cooldown");
  });

  it("fires a weak glancing slipped throw when distance breaks out of allowed reach before execution", () => {
    const brokenDist = WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.throwReach + 10;
    const worldSlip = createWorld([
      createBody({ id: "p1", x: 0, y: 0 }),
      createBody({ id: "p2", x: brokenDist, y: 0 }),
    ]);
    const worldFull = createWorld([
      createBody({ id: "p1", x: 0, y: 0 }),
      createBody({ id: "p2", x: WRESTLER_RADIUS * 2 + 10, y: 0 }),
    ]);

    // Preview strictly checks throwReach unless slipped flag is passed
    const strictPreview = computeThrowPreview(
      findBody(worldSlip, "p1")!,
      findBody(worldSlip, "p2")!,
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      worldSlip.config,
    );
    expect(strictPreview.applied).toBe(false);
    expect(strictPreview.reason).toBe("out_of_reach");

    // Applying throw at broken distance triggers weak slipped throw in aimed direction
    const slipRes = applyThrow(worldSlip, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 120, y: 0 },
      slipped: true,
    });
    const fullRes = applyThrow(worldFull, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 120, y: 0 },
    });

    expect(slipRes.applied).toBe(true);
    expect(slipRes.slipped).toBe(true);
    expect(fullRes.applied).toBe(true);
    expect(fullRes.slipped).toBe(false);

    // Slipped throw applies a weak fraction of full throw impulse and recoil, with no airborne lift
    expect(slipRes.targetDeltaVx).toBeCloseTo(
      fullRes.targetDeltaVx * DEFAULT_PHYSICS_CONFIG.throwSlipImpulseScale,
      5,
    );
    expect(slipRes.throwerDeltaVx).toBeCloseTo(
      fullRes.throwerDeltaVx * DEFAULT_PHYSICS_CONFIG.throwSlipImpulseScale,
      5,
    );
    expect(findBody(worldSlip, "p2")!.thrownTimer).toBe(0);
    expect(slipRes.staminaCost).toBeLessThan(fullRes.staminaCost);

    // Far beyond throwSlipMaxReach -> rejected completely with out_of_reach
    const worldVeryFar = createWorld([
      createBody({ id: "p1", x: 0, y: 0 }),
      createBody({
        id: "p2",
        x: WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.throwSlipMaxReach + 25,
        y: 0,
      }),
    ]);
    const farRes = applyThrow(worldVeryFar, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 120, y: 0 },
      slipped: true,
    });
    expect(farRes.applied).toBe(false);
    expect(farRes.reason).toBe("out_of_reach");
  });

  it("glides farther during airborne thrownTimer and rejects out-of-ring targets", () => {
    const worldThrown = createWorld([
      createBody({ id: "p1", x: -40, y: 0 }),
      createBody({ id: "p2", x: 40, y: 0 }),
    ]);
    const worldGrounded = createWorld([
      createBody({ id: "p1", x: -40, y: 0 }),
      createBody({ id: "p2", x: 40, y: 0 }),
    ]);

    const res = applyThrow(worldThrown, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 140, y: 0 },
    });
    expect(res.applied).toBe(true);

    // Give grounded twin identical initial velocity but zero airborne timer
    const groundedTarget = findBody(worldGrounded, "p2")!;
    groundedTarget.vx = findBody(worldThrown, "p2")!.vx;
    groundedTarget.thrownTimer = 0;

    for (let i = 0; i < 40; i++) {
      stepWorld(worldThrown, 1 / 60);
      stepWorld(worldGrounded, 1 / 60);
    }

    expect(findBody(worldThrown, "p2")!.x).toBeGreaterThan(groundedTarget.x);
    expect(findBody(worldThrown, "p2")!.thrownTimer).toBe(0);

    // Ringed-out target cannot be thrown
    const worldOut = createWorld([
      createBody({ id: "p1", x: RING_RADIUS - 20, y: 0 }),
      createBody({ id: "p2", x: RING_RADIUS + 15, y: 0 }),
    ]);
    const outRes = applyThrow(worldOut, {
      throwerId: "p1",
      targetId: "p2",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 100, y: 0 },
    });
    expect(outRes.applied).toBe(false);
    expect(outRes.reason).toBe("out_of_ring");
  });

  it("remains bit-for-bit deterministic across cloned worlds during throws", () => {
    const initial = createWorld([
      createBody({ id: "p1", x: -40, y: 4, angle: 0.1 }),
      createBody({ id: "d1", kind: "dummy", x: 40, y: -4, angle: Math.PI - 0.1 }),
    ]);

    const a = cloneWorld(initial);
    const b = cloneWorld(initial);

    const run = (w: typeof a) => {
      const events = [];
      applyThrow(w, {
        throwerId: "p1",
        targetId: "d1",
        anchorOffset: { x: 18, y: -14 },
        pullVector: { x: 95, y: 80 },
      });
      for (let tick = 0; tick < 50; tick++) {
        events.push(stepWorld(w, 1 / 60));
      }
      return events;
    };

    const eventsA = run(a);
    const eventsB = run(b);
    expect(a).toEqual(b);
    expect(eventsA).toEqual(eventsB);
  });
});
