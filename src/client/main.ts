import type { HealthResponse } from "../shared/constants";
import {
  DOJO_PLAYER_ID,
  DOJO_PRESETS,
  createDojoWorld,
  getDojoRoundStatus,
  type DojoPresetId,
} from "../shared/dojo";
import {
  DEFAULT_PHYSICS_CONFIG,
  applyPull,
  findBody,
  findGrabbableTarget,
  getActiveGrab,
  releaseGrab,
  startGrab,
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

const MAX_FRAME_DT = 0.05;
const AUTO_RESET_DELAY_SECONDS = 1.25;
const PARTIAL_BANNER_SECONDS = 1.1;
const HINT_STORAGE_KEY = "sumo-superdash:hint-dismissed";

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

function setupControlsHint(): void {
  const hint = document.getElementById("controls-hint");
  const dismissBtn = document.getElementById("hint-dismiss");
  const helpToggle = document.getElementById("help-toggle");
  if (!hint || !dismissBtn || !helpToggle) return;

  const setHintVisible = (visible: boolean): void => {
    hint.classList.toggle("hidden", !visible);
    helpToggle.setAttribute("aria-expanded", String(visible));
    try {
      window.localStorage.setItem(HINT_STORAGE_KEY, visible ? "0" : "1");
    } catch {
      // Ignore storage failures in private browsing.
    }
  };

  try {
    if (window.localStorage.getItem(HINT_STORAGE_KEY) === "1") {
      setHintVisible(false);
    }
  } catch {
    // Ignore storage failures.
  }

  dismissBtn.addEventListener("click", () => setHintVisible(false));
  helpToggle.addEventListener("click", () => {
    setHintVisible(hint.classList.contains("hidden"));
  });
}

function mountDojo(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const banner = document.getElementById("ringout-banner");
  const resetBtn = document.getElementById("reset-btn");
  const presetBar = document.getElementById("preset-bar");
  const koCountEl = document.getElementById("ko-count");
  const grabBtn = document.getElementById("grab-btn") as HTMLButtonElement | null;
  const grabLabel = document.getElementById("grab-label");
  const grabMeter = document.getElementById("grab-meter");

  let activePreset: DojoPresetId = "one-dummy";
  let world: WorldState = createDojoWorld(activePreset);
  let transform: ArenaTransform = syncCanvasSize(canvas);
  let impacts: ImpactFlash[] = [];
  let sessionRingOuts = 0;
  let pendingResetTimer: number | null = null;
  let bannerHideTimer: number | null = null;
  let grabFeedbackTimer = 0;
  let lastGrabVisualKey = "";
  let accumulator = 0;
  let lastFrameTime = performance.now();

  const setBanner = (
    message: string | null,
    autoHideSeconds: number | null = null,
  ): void => {
    if (!banner) return;
    bannerHideTimer = autoHideSeconds;
    if (!message) {
      banner.textContent = "";
      banner.classList.remove("visible");
      return;
    }
    banner.textContent = message;
    banner.classList.add("visible");
  };

  const updateKoCounter = (): void => {
    if (koCountEl) {
      koCountEl.textContent = String(sessionRingOuts);
    }
  };

  const resetRing = (presetId: DojoPresetId = activePreset): void => {
    activePreset = presetId;
    controller.cancel();
    world = createDojoWorld(activePreset);
    impacts = [];
    pendingResetTimer = null;
    accumulator = 0;
    setBanner(null);
    syncPresetButtons();
  };

  const presetButtons = new Map<DojoPresetId, HTMLButtonElement>();
  const syncPresetButtons = (): void => {
    for (const [id, btn] of presetButtons) {
      const isActive = id === activePreset;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    }
  };

  if (presetBar) {
    for (const preset of DOJO_PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn";
      btn.textContent = preset.shortLabel;
      btn.title = preset.description;
      btn.addEventListener("click", () => resetRing(preset.id));
      presetBar.appendChild(btn);
      presetButtons.set(preset.id, btn);
    }
    syncPresetButtons();
  }

  const controller = new DirectPullController({
    canvas,
    grabButton: grabBtn,
    getWorld: () => world,
    getTransform: () => transform,
    getControlledBodyId: () => DOJO_PLAYER_ID,
    onPull: (input) => {
      applyPull(world, input);
    },
    onGrabStart: () => {
      const result = startGrab(world, DOJO_PLAYER_ID);
      if (!result.started && result.reason === "no_target_in_reach") {
        grabFeedbackTimer = 0.28;
      }
    },
    onGrabRelease: () => {
      releaseGrab(world, DOJO_PLAYER_ID);
    },
  });

  // Prevent browser context menu on canvas so desktop right-click grabs cleanly.
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
  });
  grabBtn?.addEventListener("contextmenu", (e) => {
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

  resetBtn?.addEventListener("click", () => resetRing());
  window.addEventListener("keydown", (e) => {
    if (e.key === "r" || e.key === "R") {
      resetRing();
    }
  });

  const syncGrabButtonUI = (grabbableTargetId: string | null): void => {
    if (!grabBtn || !grabLabel || !grabMeter) return;

    const player = findBody(world, DOJO_PLAYER_ID);
    const activeGrab = getActiveGrab(world, DOJO_PLAYER_ID);

    let state: "holding" | "warning" | "ready" | "cooldown" | "miss" | "idle" = "idle";
    let label = "GRAB";
    let meterScale = 0;

    if (activeGrab) {
      const remaining = Math.max(
        0,
        1 - activeGrab.elapsed / Math.max(activeGrab.maxDuration, 0.01),
      );
      const stress = activeGrab.tension / Math.max(world.config.grabBreakForce, 1);
      state = remaining < 0.28 || stress > 0.72 ? "warning" : "holding";
      label = "HOLDING";
      meterScale = remaining;
    } else if (player && player.grabCooldown > 0) {
      state = "cooldown";
      label = "GRAB";
      meterScale = Math.min(
        player.grabCooldown / Math.max(world.config.grabCooldownSeconds, 0.01),
        1,
      );
    } else if (grabbableTargetId) {
      state = "ready";
      label = "GRAB!";
      meterScale = 1;
    } else if (grabFeedbackTimer > 0) {
      state = "miss";
      label = "TOO FAR";
      meterScale = 0;
    }

    const visualKey = `${state}:${label}`;
    if (visualKey !== lastGrabVisualKey) {
      grabBtn.dataset.state = state;
      grabLabel.textContent = label;
      lastGrabVisualKey = visualKey;
    }
    grabMeter.style.transform = `scaleX(${meterScale.toFixed(3)})`;
  };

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

      if (step.ringOuts.length > 0) {
        const targetOuts = step.ringOuts.filter((r) => r.bodyId !== DOJO_PLAYER_ID);
        if (targetOuts.length > 0) {
          sessionRingOuts += targetOuts.length;
          updateKoCounter();
        }

        const status = getDojoRoundStatus(world, DOJO_PLAYER_ID);
        if (status.playerOut && pendingResetTimer === null) {
          setBanner("RING OUT! Resetting…");
          pendingResetTimer = AUTO_RESET_DELAY_SECONDS;
        } else if (status.allTargetsCleared && pendingResetTimer === null) {
          setBanner(
            status.targetCount > 1
              ? `ALL ${status.targetCount} CLEARED! Resetting…`
              : "DUMMY OUT! Nice throw!",
          );
          pendingResetTimer = AUTO_RESET_DELAY_SECONDS;
        } else if (targetOuts.length > 0 && pendingResetTimer === null) {
          setBanner(
            `RING OUT! (${status.ringedOutTargets}/${status.targetCount})`,
            PARTIAL_BANNER_SECONDS,
          );
        }
      }
    }

    if (impacts.length > 0) {
      impacts = impacts.filter((imp) => {
        imp.age += frameDt;
        return imp.age < imp.maxAge;
      });
    }

    if (grabFeedbackTimer > 0) {
      grabFeedbackTimer = Math.max(0, grabFeedbackTimer - frameDt);
    }

    if (bannerHideTimer !== null) {
      bannerHideTimer -= frameDt;
      if (bannerHideTimer <= 0) {
        setBanner(null);
      }
    }

    if (pendingResetTimer !== null) {
      pendingResetTimer -= frameDt;
      if (pendingResetTimer <= 0) {
        resetRing();
      }
    }

    const grabbableTarget = findGrabbableTarget(world, DOJO_PLAYER_ID);
    const grabbableTargetId = grabbableTarget?.id ?? null;
    syncGrabButtonUI(grabbableTargetId);

    renderWorld(ctx, world, transform, {
      playerId: DOJO_PLAYER_ID,
      aim: controller.getAimOverlay(),
      impacts,
      grabbableTargetId,
    });

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

setupControlsHint();
const canvas = document.getElementById("dohyo");
if (canvas instanceof HTMLCanvasElement) {
  mountDojo(canvas);
}
void checkWorkerHealth();
