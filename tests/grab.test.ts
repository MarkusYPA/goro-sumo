import { describe, expect, it } from "vitest";
import { RING_RADIUS, WRESTLER_RADIUS } from "../src/shared/constants";
import {
  DEFAULT_PHYSICS_CONFIG,
  applyPull,
  cloneWorld,
  createBody,
  createWorld,
  findBody,
  findGrabbableTarget,
  getActiveGrab,
  releaseGrab,
  startGrab,
  stepWorld,
} from "../src/shared/physics";

describe("Grab & Release belt-throw joint physics", () => {
  it("only latches when a grabbable target is within grabReach", () => {
    const tooFarDist = WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.grabReach + 5;
    const worldFar = createWorld([
      createBody({ id: "p1", x: 0, y: 0 }),
      createBody({ id: "d1", kind: "dummy", x: tooFarDist, y: 0 }),
    ]);

    expect(findGrabbableTarget(worldFar, "p1")).toBeNull();
    const farRes = startGrab(worldFar, "p1");
    expect(farRes.started).toBe(false);
    expect(farRes.reason).toBe("no_target_in_reach");

    // Place within reach
    const inReachDist = WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.grabReach - 4;
    const worldClose = createWorld([
      createBody({ id: "p1", x: 0, y: 0 }),
      createBody({ id: "d1", kind: "dummy", x: inReachDist, y: 0 }),
      createBody({ id: "d2", kind: "dummy", x: inReachDist - 12, y: 0 }),
    ]);

    // Should select the nearest target (d2)
    expect(findGrabbableTarget(worldClose, "p1")?.id).toBe("d2");
    const closeRes = startGrab(worldClose, "p1");
    expect(closeRes.started).toBe(true);
    expect(closeRes.grab?.targetId).toBe("d2");
    expect(getActiveGrab(worldClose, "p1")?.targetId).toBe("d2");
  });

  it("whips a grabbed target around on an off-center spin pull and flings it on release", () => {
    const world = createWorld([
      createBody({ id: "p1", x: -40, y: 0, angle: 0 }),
      createBody({ id: "d1", kind: "dummy", x: 40, y: 0, angle: Math.PI }),
    ]);

    const grab = startGrab(world, "p1");
    expect(grab.started).toBe(true);

    // Off-center spin pull on p1 (pull downward at right rim => strong clockwise spin)
    const pull = applyPull(world, {
      bodyId: "p1",
      anchorOffset: { x: WRESTLER_RADIUS, y: 0 },
      pullVector: { x: 0, y: DEFAULT_PHYSICS_CONFIG.maxPullDistance },
    });
    expect(pull.applied).toBe(true);

    // Step 10 frames (~0.17s) while holding grab — grip must hold and whip dummy fast tangentially.
    for (let i = 0; i < 10; i++) {
      stepWorld(world, 1 / 60);
    }

    expect(getActiveGrab(world, "p1")).toBeDefined();
    const dummyBeforeRelease = findBody(world, "d1")!;
    const speedBeforeRelease = Math.hypot(
      dummyBeforeRelease.vx,
      dummyBeforeRelease.vy,
    );
    expect(speedBeforeRelease).toBeGreaterThan(170);

    // Release preserves the dummy's tangential fling velocity cleanly.
    const vxBefore = dummyBeforeRelease.vx;
    const vyBefore = dummyBeforeRelease.vy;
    expect(releaseGrab(world, "p1")).toBe(true);
    expect(getActiveGrab(world, "p1")).toBeUndefined();
    expect(dummyBeforeRelease.vx).toBe(vxBefore);
    expect(dummyBeforeRelease.vy).toBe(vyBefore);

    // Dummy continues flying outward after release.
    const posBeforeX = dummyBeforeRelease.x;
    const posBeforeY = dummyBeforeRelease.y;
    for (let i = 0; i < 15; i++) {
      stepWorld(world, 1 / 60);
    }
    const travelAfterRelease = Math.hypot(
      dummyBeforeRelease.x - posBeforeX,
      dummyBeforeRelease.y - posBeforeY,
    );
    expect(travelAfterRelease).toBeGreaterThan(35);
  });

  it("breaks automatically when grip timer expires and enforces grab cooldown", () => {
    const world = createWorld(
      [
        createBody({ id: "p1", x: -38, y: 0 }),
        createBody({ id: "d1", kind: "dummy", x: 38, y: 0 }),
      ],
      { grabMaxDuration: 0.5, grabCooldownSeconds: 0.4 },
    );

    expect(startGrab(world, "p1").started).toBe(true);

    let timedOut = false;
    for (let i = 0; i < 40; i++) {
      const step = stepWorld(world, 1 / 60);
      if (step.grabBreaks.some((b) => b.reason === "timeout")) {
        timedOut = true;
        break;
      }
    }

    expect(timedOut).toBe(true);
    expect(getActiveGrab(world, "p1")).toBeUndefined();

    // Immediate re-grab should be blocked by grabCooldown.
    const retry = startGrab(world, "p1");
    expect(retry.started).toBe(false);
    expect(retry.reason).toBe("cooldown");

    // After cooldown ticks down, grabbing works again.
    for (let i = 0; i < 30; i++) {
      stepWorld(world, 1 / 60);
    }
    expect(startGrab(world, "p1").started).toBe(true);
  });

  it("snaps cleanly with force_break when strong opposing forces pull bodies apart", () => {
    const world = createWorld([
      createBody({ id: "p1", x: -40, y: 0 }),
      createBody({ id: "p2", x: 40, y: 0 }),
    ]);

    expect(startGrab(world, "p1").started).toBe(true);

    // Slam both bodies violently in opposite directions.
    const p1 = findBody(world, "p1")!;
    const p2 = findBody(world, "p2")!;
    p1.vx = -650;
    p2.vx = 650;

    let forceBroke = false;
    for (let i = 0; i < 10; i++) {
      const step = stepWorld(world, 1 / 60);
      if (step.grabBreaks.some((b) => b.reason === "force_break")) {
        forceBroke = true;
        break;
      }
    }

    expect(forceBroke).toBe(true);
    expect(getActiveGrab(world, "p1")).toBeUndefined();
  });

  it("releases the grab with ring_out when a grabbed body exits the ring", () => {
    const world = createWorld([
      createBody({ id: "p1", x: RING_RADIUS - 85, y: 0 }),
      createBody({ id: "d1", kind: "dummy", x: RING_RADIUS - 5, y: 0, vx: 350 }),
    ]);

    expect(startGrab(world, "p1").started).toBe(true);

    let ringOutBreak = false;
    for (let i = 0; i < 10; i++) {
      const step = stepWorld(world, 1 / 60);
      if (step.grabBreaks.some((b) => b.reason === "ring_out")) {
        ringOutBreak = true;
        break;
      }
    }

    expect(ringOutBreak).toBe(true);
    expect(getActiveGrab(world, "p1")).toBeUndefined();
  });

  it("supports grab-pivoting around a static teppo post without moving the post", () => {
    const world = createWorld([
      createBody({ id: "p1", x: -75, y: 0 }),
      createBody({ id: "post", kind: "post", x: 0, y: 0, radius: 30 }),
    ]);

    expect(startGrab(world, "p1").started).toBe(true);

    // Pull straight downward — tethered to the post, p1 should swing inward (+X) around the post.
    applyPull(world, {
      bodyId: "p1",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 0, y: DEFAULT_PHYSICS_CONFIG.maxPullDistance },
    });

    for (let i = 0; i < 20; i++) {
      stepWorld(world, 1 / 60);
    }

    const p1 = findBody(world, "p1")!;
    const post = findBody(world, "post")!;
    expect(post.x).toBe(0);
    expect(post.y).toBe(0);
    expect(post.vx).toBe(0);
    expect(post.vy).toBe(0);
    // Tether pulls p1 radially inward (+X) while swinging downward (+Y)
    expect(p1.y).toBeGreaterThan(20);
    expect(p1.x).toBeGreaterThan(-75);
  });

  it("remains bit-for-bit deterministic across cloned worlds during grab and throw", () => {
    const initial = createWorld([
      createBody({ id: "p1", x: -40, y: 4, angle: 0.1 }),
      createBody({ id: "d1", kind: "dummy", x: 40, y: -4, angle: Math.PI - 0.1 }),
    ]);

    const a = cloneWorld(initial);
    const b = cloneWorld(initial);

    const run = (w: typeof a) => {
      const events = [];
      startGrab(w, "p1");
      applyPull(w, {
        bodyId: "p1",
        anchorOffset: { x: 24, y: -12 },
        pullVector: { x: 30, y: 120 },
      });
      for (let tick = 0; tick < 50; tick++) {
        if (tick === 20) {
          releaseGrab(w, "p1");
        }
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
