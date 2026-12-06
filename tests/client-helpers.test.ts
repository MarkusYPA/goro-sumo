import { describe, expect, it, vi } from "vitest";
import { ARENA_SIZE, RING_RADIUS, WRESTLER_RADIUS } from "../src/shared/constants";
import {
  DEFAULT_PHYSICS_CONFIG,
  createBody,
  createWorld,
  type PullInput,
  type ThrowInput,
} from "../src/shared/physics";
import {
  DirectPullController,
  isWithinBodyHitArea,
  pickDragTarget,
} from "../src/client/input";
import {
  MOBILE_PORTRAIT_ARENA_SPAN,
  computeArenaTransform,
  isMobilePortraitViewport,
  screenToWorld,
  worldToScreen,
} from "../src/client/renderer";

type Listener = (event: unknown) => void;

function createMockEventTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, fn: Listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string, event: Record<string, unknown>) {
      const fullEvent = {
        preventDefault: vi.fn(),
        ...event,
      };
      for (const fn of listeners.get(type) ?? []) {
        fn(fullEvent);
      }
    },
  };
}

describe("Client arena transform and input helpers", () => {
  it("maps arena center (0, 0) to canvas center and round-trips coordinates cleanly", () => {
    const transform = computeArenaTransform(480, 480, 2);
    expect(transform.scale).toBeCloseTo(480 / ARENA_SIZE, 6);
    expect(transform.centerX).toBe(240);
    expect(transform.centerY).toBe(240);

    const centerScreen = worldToScreen(0, 0, transform);
    expect(centerScreen).toEqual({ x: 240, y: 240 });

    const sampleWorld = { x: -92, y: 145 };
    const screen = worldToScreen(sampleWorld.x, sampleWorld.y, transform);
    const back = screenToWorld(screen.x, screen.y, transform);
    expect(back.x).toBeCloseTo(sampleWorld.x, 6);
    expect(back.y).toBeCloseTo(sampleWorld.y, 6);
  });

  it("clamps devicePixelRatio safely between 1 and 2", () => {
    expect(computeArenaTransform(300, 300, 0.5).dpr).toBe(1);
    expect(computeArenaTransform(300, 300, 3).dpr).toBe(2);
  });

  it("zooms in on portrait mobile viewports while keeping the full circular dohyo visible", () => {
    expect(isMobilePortraitViewport(390, 844)).toBe(true);
    expect(isMobilePortraitViewport(844, 390)).toBe(false);
    expect(isMobilePortraitViewport(1024, 1366)).toBe(false);

    const desktop = computeArenaTransform(390, 520, 2, { mobilePortrait: false });
    const mobile = computeArenaTransform(390, 520, 2, { mobilePortrait: true });

    expect(mobile.scale).toBeCloseTo(390 / MOBILE_PORTRAIT_ARENA_SPAN, 6);
    expect(mobile.scale).toBeGreaterThan(desktop.scale);

    // Full circular ring + outer straw rope (~RING_RADIUS + 20) must fit inside canvas width
    const ringEdgeScreen = worldToScreen(RING_RADIUS + 20, 0, mobile);
    expect(ringEdgeScreen.x).toBeLessThan(390);
    expect(ringEdgeScreen.x).toBeGreaterThan(360);

    // Pointer coordinate round-trip remains exact under mobile zoom
    const back = screenToWorld(ringEdgeScreen.x, ringEdgeScreen.y, mobile);
    expect(back.x).toBeCloseTo(RING_RADIUS + 20, 6);
    expect(back.y).toBeCloseTo(0, 6);
  });

  it("provides a more generous hit area for touch than mouse", () => {
    const center = { x: 0, y: 0 };
    // Just outside normal mouse hit radius (1.3 * R) but inside touch hit radius (1.6 * R).
    const rimEdgePoint = { x: WRESTLER_RADIUS * 1.45, y: 0 };

    expect(
      isWithinBodyHitArea(rimEdgePoint, center, WRESTLER_RADIUS, "mouse"),
    ).toBe(false);
    expect(
      isWithinBodyHitArea(rimEdgePoint, center, WRESTLER_RADIUS, "touch"),
    ).toBe(true);
    // Well outside both
    expect(
      isWithinBodyHitArea(
        { x: WRESTLER_RADIUS * 2, y: 0 },
        center,
        WRESTLER_RADIUS,
        "touch",
      ),
    ).toBe(false);
  });

  it("selects dash on self and throw on nearby in-reach opponent, ignoring out-of-reach foes", () => {
    const worldClose = createWorld([
      createBody({ id: "player", x: 0, y: 0 }),
      createBody({ id: "opp", kind: "wrestler", x: 85, y: 0 }), // gap = 85 - 72 = 13 <= 28
    ]);

    expect(pickDragTarget(worldClose, "player", { x: 0, y: 0 }, "mouse")).toMatchObject({
      kind: "dash",
      body: { id: "player" },
    });
    expect(pickDragTarget(worldClose, "player", { x: 85, y: 0 }, "mouse")).toMatchObject({
      kind: "throw",
      body: { id: "opp" },
    });

    const worldFar = createWorld([
      createBody({ id: "player", x: 0, y: 0 }),
      createBody({
        id: "opp",
        kind: "wrestler",
        x: WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.throwReach + 20,
        y: 0,
      }),
    ]);
    expect(
      pickDragTarget(
        worldFar,
        "player",
        { x: WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.throwReach + 20, y: 0 },
        "mouse",
      ),
    ).toBeNull();
  });

  it("drags nearby opponent to throw, ignores right-click, and breaks into a slipped throw when distance exceeds throwReach", () => {
    const mockWindow = createMockEventTarget();
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: mockWindow,
      configurable: true,
      writable: true,
    });

    try {
      const mockCanvas = {
        ...createMockEventTarget(),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
        setPointerCapture: vi.fn(),
        releasePointerCapture: vi.fn(),
        hasPointerCapture: vi.fn(() => true),
      };

      const world = createWorld([
        createBody({ id: "player", x: 0, y: 0 }),
        createBody({ id: "dummy", kind: "dummy", x: 82, y: 0 }), // gap = 10 <= 28
      ]);
      const transform = computeArenaTransform(600, 600, 1);

      const pulls: PullInput[] = [];
      const throws: ThrowInput[] = [];

      const controller = new DirectPullController({
        canvas: mockCanvas as unknown as HTMLCanvasElement,
        getWorld: () => world,
        getTransform: () => transform,
        getControlledBodyId: () => "player",
        onPull: (input) => pulls.push(input),
        onThrow: (input) => throws.push(input),
      });

      // 1. Right-click does nothing (right-click grab removed)
      mockCanvas.emit("pointerdown", {
        pointerId: 1,
        pointerType: "mouse",
        button: 2,
        buttons: 2,
        clientX: 382,
        clientY: 300,
      });
      expect(controller.getAimOverlay()).toBeNull();

      // 2. Left-click down on nearby dummy starts a throw aim
      mockCanvas.emit("pointerdown", {
        pointerId: 1,
        pointerType: "mouse",
        button: 0,
        buttons: 1,
        clientX: 382, // world x = +82 (dummy center)
        clientY: 300,
      });
      expect(controller.getAimOverlay()?.kind).toBe("throw");

      // 3. Drag right & down -> live throw preview updates
      mockCanvas.emit("pointermove", {
        pointerId: 1,
        pointerType: "mouse",
        button: -1,
        buttons: 1,
        clientX: 462, // pullVector = (+80, +60)
        clientY: 360,
      });
      const overlay = controller.getAimOverlay();
      expect(overlay?.kind).toBe("throw");
      if (overlay?.kind === "throw") {
        expect(overlay.preview.applied).toBe(true);
        expect(overlay.preview.targetDeltaVx).toBeGreaterThan(0);
        expect(overlay.preview.throwerDeltaVx).toBeLessThan(0);
      }

      // 4. Release executes full throw (not slipped)
      mockCanvas.emit("pointerup", {
        pointerId: 1,
        pointerType: "mouse",
        button: 0,
        buttons: 0,
        clientX: 462,
        clientY: 360,
      });
      expect(pulls).toHaveLength(0);
      expect(throws).toHaveLength(1);
      expect(throws[0].targetId).toBe("dummy");
      expect(throws[0].slipped).toBeUndefined();
      expect(throws[0].pullVector.x).toBeCloseTo(80, 4);

      // 5. Start another throw drag, pull arrow, then opponent moves out of reach -> breaks immediately into slipped throw!
      mockCanvas.emit("pointerdown", {
        pointerId: 2,
        pointerType: "mouse",
        button: 0,
        buttons: 1,
        clientX: 382,
        clientY: 300,
      });
      mockCanvas.emit("pointermove", {
        pointerId: 2,
        pointerType: "mouse",
        button: -1,
        buttons: 1,
        clientX: 442, // pullVector = (+60, 0)
        clientY: 300,
      });
      expect(controller.getAimOverlay()?.kind).toBe("throw");

      // Opponent drifts outside allowed throwReach (28)
      world.bodies[1].x = WRESTLER_RADIUS * 2 + DEFAULT_PHYSICS_CONFIG.throwReach + 6;
      controller.checkThrowReach();

      expect(controller.getAimOverlay()).toBeNull();
      expect(throws).toHaveLength(2);
      expect(throws[1].slipped).toBe(true);
      expect(throws[1].pullVector.x).toBeCloseTo(60, 4);

      controller.destroy();
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  });
});
