import { START_OFFSET, WRESTLER_RADIUS } from "./constants";
import {
  createBody,
  createWorld,
  findBody,
  type Body,
  type WorldState,
} from "./physics";

export const DOJO_PLAYER_ID = "player";

export type DojoPresetId =
  | "one-dummy"
  | "three-dummies"
  | "teppo-combo"
  | "heavy-barrels";

export interface DojoPreset {
  id: DojoPresetId;
  label: string;
  shortLabel: string;
  description: string;
}

export const DOJO_PRESETS: readonly DojoPreset[] = Object.freeze([
  {
    id: "one-dummy",
    label: "1 Straw Dummy",
    shortLabel: "1 Dummy",
    description: "Classic 1-on-1 dummy for charges, spins, and close-range throws.",
  },
  {
    id: "three-dummies",
    label: "3 Straw Dummies",
    shortLabel: "3 Dummies",
    description: "Clear all three dummies with multi-body collisions and throws.",
  },
  {
    id: "teppo-combo",
    label: "Teppo Post + Dummy",
    shortLabel: "Teppo + Dummy",
    description: "Immovable striking post for spin deflections and bank throws.",
  },
  {
    id: "heavy-barrels",
    label: "Heavy Barrels",
    shortLabel: "Heavy Barrels",
    description: "Weighted barrels (2.6x mass) to test full-power center charges.",
  },
]);

export interface DojoRoundStatus {
  playerOut: boolean;
  targetCount: number;
  ringedOutTargets: number;
  allTargetsCleared: boolean;
}

function createPlayerBody(x: number, y: number = 0): Body {
  return createBody({
    id: DOJO_PLAYER_ID,
    kind: "wrestler",
    x,
    y,
    angle: 0,
  });
}

function createStrawDummy(id: string, x: number, y: number): Body {
  return createBody({
    id,
    kind: "dummy",
    x,
    y,
    angle: Math.PI,
    radius: WRESTLER_RADIUS,
    mass: 1.0,
    restitution: 0.52,
    friction: 0.4,
    linearDamping: 2.1,
    angularDamping: 1.9,
    throwable: true,
  });
}

function createWeightedBarrel(id: string, x: number, y: number): Body {
  return createBody({
    id,
    kind: "barrel",
    x,
    y,
    angle: Math.PI,
    radius: 40,
    mass: 2.6,
    restitution: 0.28,
    friction: 0.45,
    linearDamping: 2.7,
    angularDamping: 2.4,
    throwable: true,
  });
}

function createTeppoPost(id: string, x: number, y: number): Body {
  return createBody({
    id,
    kind: "post",
    x,
    y,
    angle: 0,
    radius: 26,
    isStatic: true,
    restitution: 0.65,
    friction: 0.55,
    throwable: false,
  });
}

/**
 * Build a fresh deterministic Practice Dojo world for the chosen preset.
 */
export function createDojoWorld(presetId: DojoPresetId = "one-dummy"): WorldState {
  switch (presetId) {
    case "one-dummy":
      return createWorld([
        createPlayerBody(-START_OFFSET, 0),
        createStrawDummy("dummy-1", START_OFFSET, 0),
      ]);

    case "three-dummies":
      return createWorld([
        createPlayerBody(-108, 0),
        createStrawDummy("dummy-1", 62, -80),
        createStrawDummy("dummy-2", 118, 0),
        createStrawDummy("dummy-3", 62, 80),
      ]);

    case "teppo-combo":
      return createWorld([
        createPlayerBody(-112, 16),
        createTeppoPost("post-1", 0, -52),
        createStrawDummy("dummy-1", 104, 34),
      ]);

    case "heavy-barrels":
      return createWorld([
        createPlayerBody(-114, 0),
        createWeightedBarrel("barrel-1", 62, -58),
        createWeightedBarrel("barrel-2", 62, 58),
      ]);
  }
}

/**
 * Inspect how many dynamic training targets remain inside the ring.
 */
export function getDojoRoundStatus(
  world: WorldState,
  playerId: string = DOJO_PLAYER_ID,
): DojoRoundStatus {
  const player = findBody(world, playerId);
  let targetCount = 0;
  let ringedOutTargets = 0;

  for (let i = 0; i < world.bodies.length; i++) {
    const body = world.bodies[i];
    if (body.id === playerId || body.isStatic) continue;
    targetCount += 1;
    if (body.outOfRing) {
      ringedOutTargets += 1;
    }
  }

  return {
    playerOut: Boolean(player?.outOfRing),
    targetCount,
    ringedOutTargets,
    allTargetsCleared: targetCount > 0 && ringedOutTargets === targetCount,
  };
}
