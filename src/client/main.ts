import {
  START_OFFSET,
  type HealthResponse,
} from "../shared/constants";
import {
  DEFAULT_PHYSICS_CONFIG,
  applyPull,
  createBody,
  createWorld,
  stepWorld,
  type WorldState,
} from "../shared/physics";
import { DirectPullController } from "./input";
import {
  createImpactFlash,
  renderWorld,
  syncCanvasSize,
  type ArenaTransform,
  type ImpactFlash,
} from "./renderer";

const PLAYER_ID = "player";
const DUMMY_ID = "dummy-1";
const MAX_FRAME_DT = 0.05;
const AUTO_RESET_DELAY_SECONDS = 1.25;

function createInitialWorld(): WorldState {
  return createWorld([
    createBody({
      id: PLAYER_ID,
      kind: "wrestler",
      x: -START_OFFSET,
      y: 0,
      angle: 0,
    }),
    createBody({
      id: DUMMY_ID,
      kind: "dummy",
      x: START_OFFSET,
      y: 0,
      angle: Math.PI,
      mass: 1.05,
      restitution: 0.5,
      friction: 0.4,
    }),
  ]);
}

async function checkWorkerHealth(): Promise<void> {
  const dot = document.getElementById("status-dot");
  const text = document.getElementById("status-text");
  if (!dot || !text) return;

  try {
    const res = await fetch("/api/health");
    const data = (await res.json()) as HealthResponse;
    if (!res.ok || !data.ok) {
      dot.className = "status-dot err";
      text.textContent = `${data.env} · D1 ${data.db.status}`;
      return;
    }

    const dbLabel =
      data.db.status === "ok"
        ? data.db.schemaVersion
          ? `D1 v${data.db.schemaVersion}`
          : "D1 ok"
        : `D1 ${data.db.status}`;

    dot.className = "status-dot ok";
    text.textContent = `${data.env} · API ok · ${dbLabel}`;
  } catch {
    dot.className = "status-dot err";
    text.textContent = "API offline";
  }
}

function mountArena(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const banner = document.getElementById("ringout-banner");
  const resetBtn = document.getElementById("reset-btn");

  let world = createInitialWorld();
  let transform: ArenaTransform = syncCanvasSize(canvas);
  let impacts: ImpactFlash[] = [];
  let pendingResetTimer: number | null = null;
  let accumulator = 0;
  let lastFrameTime = performance.now();

  const setBanner = (message: string | null): void => {
    if (!banner) return;
    if (!message) {
      banner.textContent = "";
      banner.classList.remove("visible");
      return;
    }
    banner.textContent = message;
    banner.classList.add("visible");
  };

  const resetRing = (): void => {
    controller.cancel();
    world = createInitialWorld();
    impacts = [];
    pendingResetTimer = null;
    accumulator = 0;
    setBanner(null);
  };

  const controller = new DirectPullController({
    canvas,
    getWorld: () => world,
    getTransform: () => transform,
    getControlledBodyId: () => PLAYER_ID,
    onPull: (input) => {
      applyPull(world, input);
    },
  });

  // Prevent context menu on canvas (reserves right-click for Grab in #11).
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
  });

  const handleResize = (): void => {
    transform = syncCanvasSize(canvas);
  };
  window.addEventListener("resize", handleResize);
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(handleResize);
    observer.observe(canvas);
  }

  resetBtn?.addEventListener("click", resetRing);
  window.addEventListener("keydown", (e) => {
    if (e.key === "r" || e.key === "R") {
      resetRing();
    }
  });

  const fixedDt = DEFAULT_PHYSICS_CONFIG.fixedDt;

  const frame = (now: number): void => {
    const rawDt = Math.max(0, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    const frameDt = Math.min(rawDt, MAX_FRAME_DT);

    accumulator += frameDt;
    while (accumulator >= fixedDt) {
      const step = stepWorld(world, fixedDt);
      accumulator -= fixedDt;

      for (let i = 0; i < step.collisions.length; i++) {
        impacts.push(createImpactFlash(step.collisions[i]));
      }

      if (step.ringOuts.length > 0 && pendingResetTimer === null) {
        const playerOut = step.ringOuts.some((r) => r.bodyId === PLAYER_ID);
        setBanner(playerOut ? "RING OUT! Resetting…" : "DUMMY OUT! Nice throw!");
        pendingResetTimer = AUTO_RESET_DELAY_SECONDS;
      }
    }

    // Age collision impact rings
    if (impacts.length > 0) {
      impacts = impacts.filter((imp) => {
        imp.age += frameDt;
        return imp.age < imp.maxAge;
      });
    }

    if (pendingResetTimer !== null) {
      pendingResetTimer -= frameDt;
      if (pendingResetTimer <= 0) {
        resetRing();
      }
    }

    renderWorld(ctx, world, transform, {
      playerId: PLAYER_ID,
      aim: controller.getAimOverlay(),
      impacts,
    });

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

const canvas = document.getElementById("dohyo");
if (canvas instanceof HTMLCanvasElement) {
  mountArena(canvas);
}
void checkWorkerHealth();
