import { describe, expect, it } from "vitest";
import { RING_RADIUS } from "../src/shared/constants";
import {
  DOJO_PLAYER_ID,
  DOJO_PRESETS,
  createDojoWorld,
  getDojoRoundStatus,
} from "../src/shared/dojo";
import {
  DEFAULT_PHYSICS_CONFIG,
  applyPull,
  findBody,
  stepWorld,
} from "../src/shared/physics";

describe("Practice Dojo presets and archetypes", () => {
  it("spawns all presets cleanly inside the ring with no overlapping bodies", () => {
    for (const preset of DOJO_PRESETS) {
      const world = createDojoWorld(preset.id);
      const player = findBody(world, DOJO_PLAYER_ID);
      expect(player).toBeDefined();

      for (let i = 0; i < world.bodies.length; i++) {
        const a = world.bodies[i];
        expect(a.outOfRing).toBe(false);
        expect(Math.hypot(a.x, a.y) + a.radius).toBeLessThan(RING_RADIUS);

        for (let j = i + 1; j < world.bodies.length; j++) {
          const b = world.bodies[j];
          expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThan(
            a.radius + b.radius,
          );
        }
      }
    }
  });

  it("gives Straw Dummy, Weighted Barrel, and Teppo Post distinct physical behavior", () => {
    // 1. Straw Dummy vs Weighted Barrel under an identical direct charge
    const dummyWorld = createDojoWorld("one-dummy");
    const barrelWorld = createDojoWorld("heavy-barrels");

    const dummy = findBody(dummyWorld, "dummy-1")!;
    const barrel = findBody(barrelWorld, "barrel-1")!;
    const pDummy = findBody(dummyWorld, DOJO_PLAYER_ID)!;
    const pBarrel = findBody(barrelWorld, DOJO_PLAYER_ID)!;

    // Place player at identical striking distance directly left of each target
    pDummy.x = dummy.x - (pDummy.radius + dummy.radius + 10);
    pDummy.y = dummy.y;
    pBarrel.x = barrel.x - (pBarrel.radius + barrel.radius + 10);
    pBarrel.y = barrel.y;

    applyPull(dummyWorld, {
      bodyId: DOJO_PLAYER_ID,
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: DEFAULT_PHYSICS_CONFIG.maxPullDistance, y: 0 },
    });
    applyPull(barrelWorld, {
      bodyId: DOJO_PLAYER_ID,
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: DEFAULT_PHYSICS_CONFIG.maxPullDistance, y: 0 },
    });

    for (let i = 0; i < 20; i++) {
      stepWorld(dummyWorld, 1 / 60);
      stepWorld(barrelWorld, 1 / 60);
    }

    // Heavier barrel should gain far less speed than the lighter straw dummy.
    expect(dummy.vx).toBeGreaterThan(barrel.vx * 1.4);

    // 2. Teppo Post stays completely immovable when struck
    const teppoWorld = createDojoWorld("teppo-combo");
    const post = findBody(teppoWorld, "post-1")!;
    const pTeppo = findBody(teppoWorld, DOJO_PLAYER_ID)!;
    expect(post.isStatic).toBe(true);
    expect(post.throwable).toBe(false);

    const postStartX = post.x;
    const postStartY = post.y;
    pTeppo.x = post.x - (pTeppo.radius + post.radius + 6);
    pTeppo.y = post.y;
    pTeppo.vx = 400;
    pTeppo.vy = 0;

    for (let i = 0; i < 10; i++) {
      stepWorld(teppoWorld, 1 / 60);
    }

    expect(post.x).toBe(postStartX);
    expect(post.y).toBe(postStartY);
    expect(pTeppo.vx).toBeLessThan(0);
  });

  it("tracks round status across multi-dummy presets and ignores static teppo posts", () => {
    const teppoWorld = createDojoWorld("teppo-combo");
    const teppoInitial = getDojoRoundStatus(teppoWorld);
    // Only the 1 straw dummy counts as a clearable target (static teppo post is excluded).
    expect(teppoInitial.targetCount).toBe(1);
    expect(teppoInitial.ringedOutTargets).toBe(0);
    expect(teppoInitial.allTargetsCleared).toBe(false);

    const threeWorld = createDojoWorld("three-dummies");
    expect(getDojoRoundStatus(threeWorld).targetCount).toBe(3);

    // Knock out dummy 1 of 3
    findBody(threeWorld, "dummy-1")!.x = RING_RADIUS + 40;
    stepWorld(threeWorld, 1 / 60);
    const afterOne = getDojoRoundStatus(threeWorld);
    expect(afterOne.ringedOutTargets).toBe(1);
    expect(afterOne.allTargetsCleared).toBe(false);

    // Knock out dummies 2 and 3
    findBody(threeWorld, "dummy-2")!.x = RING_RADIUS + 40;
    findBody(threeWorld, "dummy-3")!.x = RING_RADIUS + 40;
    stepWorld(threeWorld, 1 / 60);
    const afterAll = getDojoRoundStatus(threeWorld);
    expect(afterAll.ringedOutTargets).toBe(3);
    expect(afterAll.allTargetsCleared).toBe(true);
  });
});
