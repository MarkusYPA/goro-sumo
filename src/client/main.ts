import {
  BOT_DIFFICULTIES,
  createBotState,
  resetBotState,
  stepMatchBot,
  type BotDifficulty,
} from "../shared/bot";
import type { HealthResponse } from "../shared/constants";
import {
  DOJO_PLAYER_ID,
  DOJO_PRESETS,
  createDojoWorld,
  getDojoRoundStatus,
  type DojoPresetId,
} from "../shared/dojo";
import {
  MATCH_OPPONENT_ID,
  MATCH_PLAYER_ID,
  applyMatchPull,
  canAcceptMatchInput,
  createMatchState,
  getCountdownCue,
  releaseMatchGrab,
  resetMatch,
  startMatchGrab,
  stepMatch,
  type MatchState,
  type RoundResult,
} from "../shared/match";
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
import {
  resolveWrestlerVisuals,
  type WrestlerCustomization,
} from "../shared/customization";
import type { UserProfile } from "../shared/profile";
import { SoundEngine } from "./audio";
import { loadLocalCustomization, setupCustomizeUI } from "./customize";
import {
  createFxState,
  resetFxState,
  sampleBodyMotionFx,
  spawnCollisionFx,
  spawnDashFx,
  spawnGrabBreakFx,
  spawnRingOutFx,
  stepFx,
} from "./fx";
import { DirectPullController } from "./input";
import { setupLeaderboardUI, submitMatchResult } from "./leaderboard";
import { isTypingInFormField, setupProfileUI } from "./profile";
import {
  renderWorld,
  syncCanvasSize,
  type ArenaTransform,
  type WrestlerStyle,
} from "./renderer";

type GameMode = "dojo" | "cpu";

const MAX_FRAME_DT = 0.05;
const AUTO_RESET_DELAY_SECONDS = 1.25;
const PARTIAL_BANNER_SECONDS = 1.1;
const HINT_STORAGE_KEY = "sumo-superdash:hint-dismissed";
const DIFFICULTY_STORAGE_KEY = "sumo-superdash:cpu-difficulty";

const CPU_STYLES: Readonly<Record<BotDifficulty, WrestlerStyle>> = Object.freeze({
  easy: {
    mawashiColor: "#2563eb",
    topknotStyle: "chonmage",
  },
  medium: {
    mawashiColor: "#7c3aed",
    mawashiTrimColor: "#e2e8f0",
    topknotStyle: "oicho",
  },
  hard: {
    mawashiColor: "#1e293b",
    mawashiTrimColor: "#fbbf24",
    topknotStyle: "oicho",
    hairColor: "#8a9099",
  },
});

function loadSavedDifficulty(): BotDifficulty {
  try {
    const saved = window.localStorage.getItem(DIFFICULTY_STORAGE_KEY);
    if (saved === "easy" || saved === "medium" || saved === "hard") {
      return saved;
    }
  } catch {
    // Ignore storage failures.
  }
  return "medium";
}

function getDifficultyBadge(difficulty: BotDifficulty): string {
  return BOT_DIFFICULTIES.find((d) => d.id === difficulty)?.badge ?? "CPU";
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

function renderScorePips(
  container: HTMLElement | null,
  wins: number,
  roundsToWin: number,
  sideClass: "p1" | "p2",
): void {
  if (!container) return;
  container.replaceChildren();
  for (let i = 0; i < roundsToWin; i++) {
    const pip = document.createElement("span");
    pip.className = `round-pip ${sideClass}${i < wins ? " won" : ""}`;
    container.appendChild(pip);
  }
}

function formatRoundBanner(result: RoundResult): string {
  if (result.outcome === "draw") {
    return "DOUBLE RING-OUT! Replay round…";
  }
  if (result.outcome === "p1_win") {
    return `ROUND ${result.roundNumber} — YOU WIN!`;
  }
  return `ROUND ${result.roundNumber} — CPU WINS!`;
}

function mountArena(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const modeDojoBtn = document.getElementById("mode-dojo");
  const modeCpuBtn = document.getElementById("mode-cpu");
  const dojoBar = document.getElementById("dojo-bar");
  const cpuPanel = document.getElementById("cpu-panel");
  const difficultyBar = document.getElementById("difficulty-bar");
  const cpuMawashiDot = document.getElementById("cpu-mawashi-dot");
  const p1Pips = document.getElementById("p1-pips");
  const p2Pips = document.getElementById("p2-pips");
  const p1MawashiDot = document.getElementById("p1-mawashi-dot");
  const p1FighterName = document.getElementById("p1-fighter-name");
  const roundBadge = document.getElementById("round-badge");

  const banner = document.getElementById("ringout-banner");
  const countdownEl = document.getElementById("countdown-overlay");
  const matchOverOverlay = document.getElementById("match-over-overlay");
  const matchOverTitle = document.getElementById("match-over-title");
  const matchOverScore = document.getElementById("match-over-score");
  const matchOverNote = document.getElementById("match-over-note");
  const matchOverGuestCta = document.getElementById("match-over-guest-cta");
  const rematchBtn = document.getElementById("rematch-btn");
  const backToDojoBtn = document.getElementById("back-to-dojo-btn");

  const resetBtn = document.getElementById("reset-btn");
  const presetBar = document.getElementById("preset-bar");
  const koCountEl = document.getElementById("ko-count");
  const grabBtn = document.getElementById("grab-btn") as HTMLButtonElement | null;
  const grabLabel = document.getElementById("grab-label");
  const grabMeter = document.getElementById("grab-meter");

  let mode: GameMode = "dojo";
  let activePreset: DojoPresetId = "one-dummy";
  let cpuDifficulty: BotDifficulty = loadSavedDifficulty();
  let activeProfile: UserProfile | null = null;
  let activeCustomization: WrestlerCustomization = loadLocalCustomization();
  let playerWrestlerStyle: WrestlerStyle = resolveWrestlerVisuals(activeCustomization);
  let dojoWorld: WorldState = createDojoWorld(activePreset);
  const match: MatchState = createMatchState();
  const cpuBot = createBotState({
    difficulty: cpuDifficulty,
    botId: MATCH_OPPONENT_ID,
    opponentId: MATCH_PLAYER_ID,
  });

  const getPlayerDisplayName = (): string =>
    activeProfile ? activeProfile.username : "YOU";

  const syncPlayerNameUI = (): void => {
    const name = getPlayerDisplayName();
    if (p1FighterName) {
      p1FighterName.textContent = name.toUpperCase();
    }
    if (p1MawashiDot) {
      p1MawashiDot.style.background = playerWrestlerStyle.mawashiColor;
    }
  };

  let profileController: ReturnType<typeof setupProfileUI> | null = null;

  const customizeController = setupCustomizeUI({
    getToken: () => profileController?.getToken() ?? null,
    getDisplayName: getPlayerDisplayName,
    onChange: (next) => {
      activeCustomization = next;
      playerWrestlerStyle = resolveWrestlerVisuals(next);
      syncPlayerNameUI();
    },
  });

  profileController = setupProfileUI({
    getGuestCustomization: () => customizeController.getCustomization(),
    onProfileChange: (profile) => {
      activeProfile = profile;
      if (profile) {
        customizeController.applyFromProfile(profile.customization);
      }
      syncPlayerNameUI();
      syncMatchHudUI();
    },
  });

  setupLeaderboardUI({
    getCurrentProfileId: () => activeProfile?.id ?? null,
  });

  matchOverGuestCta?.addEventListener("click", () => {
    profileController?.openModal("register");
  });

  syncPlayerNameUI();

  const sound = new SoundEngine();
  const soundToggle = document.getElementById("sound-toggle");
  const iconSoundOn = soundToggle?.querySelector(".icon-sound-on");
  const iconSoundOff = soundToggle?.querySelector(".icon-sound-off");

  const syncSoundToggleUI = (): void => {
    if (!soundToggle) return;
    const muted = sound.isMuted();
    soundToggle.classList.toggle("muted", muted);
    soundToggle.setAttribute("aria-pressed", String(muted));
    soundToggle.setAttribute(
      "aria-label",
      muted ? "Unmute sound effects" : "Mute sound effects",
    );
    soundToggle.title = muted
      ? "Sound effects muted (click to unmute)"
      : "Sound effects on (click to mute)";
    iconSoundOn?.classList.toggle("hidden", muted);
    iconSoundOff?.classList.toggle("hidden", !muted);
  };

  syncSoundToggleUI();
  soundToggle?.addEventListener("click", () => {
    sound.toggleMuted();
    syncSoundToggleUI();
  });

  // Unlock Web Audio cleanly on first user gesture.
  const unlockAudioOnce = (): void => {
    sound.unlock();
  };
  window.addEventListener("pointerdown", unlockAudioOnce, { passive: true });
  window.addEventListener("keydown", unlockAudioOnce, { passive: true });

  const reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  const fx = createFxState({
    reducedMotion: Boolean(reducedMotionQuery?.matches),
  });
  reducedMotionQuery?.addEventListener?.("change", (event) => {
    fx.reducedMotion = event.matches;
  });

  let transform: ArenaTransform = syncCanvasSize(canvas);
  let sessionRingOuts = 0;
  let pendingResetTimer: number | null = null;
  let bannerHideTimer: number | null = null;
  let matchResultRecorded = false;
  let grabFeedbackTimer = 0;
  let lastGrabVisualKey = "";
  let lastCountdownCue = "";
  let accumulator = 0;
  let lastFrameTime = performance.now();

  const getActiveWorld = (): WorldState => (mode === "dojo" ? dojoWorld : match.world);
  const getActivePlayerId = (): string =>
    mode === "dojo" ? DOJO_PLAYER_ID : MATCH_PLAYER_ID;
  const isInputEnabled = (): boolean =>
    mode === "dojo" || canAcceptMatchInput(match);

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

  const syncCountdownUI = (): void => {
    if (!countdownEl) return;
    const cue = mode === "cpu" ? (getCountdownCue(match) ?? "") : "";
    if (cue === lastCountdownCue) return;
    lastCountdownCue = cue;

    if (!cue) {
      countdownEl.textContent = "";
      countdownEl.classList.remove("visible", "go");
      return;
    }

    countdownEl.textContent = cue;
    countdownEl.classList.toggle("go", cue === "HAKKEYOI!");
    countdownEl.classList.add("visible");

    if (cue === "HAKKEYOI!") {
      sound.playHakkeyoi();
    } else if (cue === "3" || cue === "2" || cue === "1") {
      sound.playCountdownTick();
    }
  };

  const syncMatchHudUI = (): void => {
    renderScorePips(p1Pips, match.scores.p1, match.config.roundsToWin, "p1");
    renderScorePips(p2Pips, match.scores.p2, match.config.roundsToWin, "p2");

    if (roundBadge) {
      if (match.phase === "match_over") {
        roundBadge.textContent = "MATCH OVER";
      } else if (
        match.scores.p1 === match.config.roundsToWin - 1 &&
        match.scores.p2 === match.config.roundsToWin - 1
      ) {
        roundBadge.textContent = "FINAL ROUND";
      } else {
        roundBadge.textContent = `ROUND ${match.roundNumber}`;
      }
    }

    if (matchOverOverlay) {
      const isOver = mode === "cpu" && match.phase === "match_over";
      matchOverOverlay.classList.toggle("hidden", !isOver);
      if (isOver && matchOverTitle && matchOverScore) {
        const playerWon = match.matchWinnerId === MATCH_PLAYER_ID;
        matchOverTitle.textContent = playerWon ? "VICTORY!" : "DEFEAT";
        matchOverTitle.classList.toggle("defeat", !playerWon);
        matchOverScore.textContent = `${getPlayerDisplayName().toUpperCase()} ${match.scores.p1} – ${match.scores.p2} CPU`;
        if (matchOverGuestCta) {
          matchOverGuestCta.classList.toggle("hidden", activeProfile !== null);
        }
        if (matchOverNote && activeProfile === null) {
          matchOverNote.classList.add("hidden");
        }
      }
    }
  };

  const updateKoCounter = (): void => {
    if (koCountEl) {
      koCountEl.textContent = String(sessionRingOuts);
    }
  };

  const resetDojo = (presetId: DojoPresetId = activePreset): void => {
    activePreset = presetId;
    controller.cancel();
    dojoWorld = createDojoWorld(activePreset);
    resetFxState(fx);
    pendingResetTimer = null;
    accumulator = 0;
    setBanner(null);
    syncPresetButtons();
  };

  const restartCpuMatch = (): void => {
    controller.cancel();
    resetMatch(match);
    resetBotState(cpuBot, cpuDifficulty);
    resetFxState(fx);
    matchResultRecorded = false;
    matchOverNote?.classList.add("hidden");
    accumulator = 0;
    setBanner(null);
    syncDifficultyUI();
    syncMatchHudUI();
    syncCountdownUI();
  };

  const difficultyButtons = new Map<BotDifficulty, HTMLButtonElement>();
  const syncDifficultyUI = (): void => {
    for (const [id, btn] of difficultyButtons) {
      const isActive = id === cpuDifficulty;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    }
    if (cpuMawashiDot) {
      cpuMawashiDot.dataset.difficulty = cpuDifficulty;
    }
  };

  const setCpuDifficulty = (next: BotDifficulty): void => {
    if (cpuDifficulty === next) return;
    cpuDifficulty = next;
    try {
      window.localStorage.setItem(DIFFICULTY_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures.
    }
    restartCpuMatch();
  };

  if (difficultyBar) {
    for (const info of BOT_DIFFICULTIES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "difficulty-btn";
      btn.dataset.difficulty = info.id;
      btn.textContent = info.shortLabel;
      btn.title = info.description;
      btn.addEventListener("click", () => setCpuDifficulty(info.id));
      difficultyBar.appendChild(btn);
      difficultyButtons.set(info.id, btn);
    }
    syncDifficultyUI();
  }

  const setMode = (nextMode: GameMode): void => {
    if (mode === nextMode) return;
    mode = nextMode;
    controller.cancel();
    resetFxState(fx);
    pendingResetTimer = null;
    accumulator = 0;
    setBanner(null);

    const isDojo = mode === "dojo";
    modeDojoBtn?.classList.toggle("active", isDojo);
    modeDojoBtn?.setAttribute("aria-selected", String(isDojo));
    modeCpuBtn?.classList.toggle("active", !isDojo);
    modeCpuBtn?.setAttribute("aria-selected", String(!isDojo));

    dojoBar?.classList.toggle("hidden", !isDojo);
    cpuPanel?.classList.toggle("hidden", isDojo);

    if (resetBtn) {
      resetBtn.textContent = isDojo ? "Reset Ring" : "Restart Match";
      resetBtn.title = isDojo ? "Reset ring (R)" : "Restart match (R)";
    }

    if (isDojo) {
      document.title = "Sumo Superdash — Practice Dojo";
      matchOverOverlay?.classList.add("hidden");
      syncCountdownUI();
      resetDojo(activePreset);
    } else {
      document.title = "Sumo Superdash — 1P vs. CPU";
      restartCpuMatch();
    }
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
      btn.addEventListener("click", () => resetDojo(preset.id));
      presetBar.appendChild(btn);
      presetButtons.set(preset.id, btn);
    }
    syncPresetButtons();
  }

  const controller = new DirectPullController({
    canvas,
    grabButton: grabBtn,
    getWorld: getActiveWorld,
    getTransform: () => transform,
    getControlledBodyId: getActivePlayerId,
    isInputEnabled,
    onPull: (input) => {
      const world = getActiveWorld();
      const body = findBody(world, input.bodyId);
      const result =
        mode === "dojo"
          ? applyPull(dojoWorld, input)
          : applyMatchPull(match, input);
      if (result?.applied && body) {
        spawnDashFx(fx, body, result);
        sound.playDash(result.strength, result.leverFraction >= 0.14);
      }
    },
    onGrabStart: () => {
      const result =
        mode === "dojo"
          ? startGrab(dojoWorld, DOJO_PLAYER_ID)
          : startMatchGrab(match, MATCH_PLAYER_ID);
      if (result.started) {
        sound.playGrabStart();
      } else if (result.reason === "no_target_in_reach") {
        grabFeedbackTimer = 0.28;
      }
    },
    onGrabRelease: () => {
      if (mode === "dojo") {
        releaseGrab(dojoWorld, DOJO_PLAYER_ID);
      } else {
        releaseMatchGrab(match, MATCH_PLAYER_ID);
      }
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

  modeDojoBtn?.addEventListener("click", () => setMode("dojo"));
  modeCpuBtn?.addEventListener("click", () => setMode("cpu"));
  rematchBtn?.addEventListener("click", () => restartCpuMatch());
  backToDojoBtn?.addEventListener("click", () => setMode("dojo"));

  const handlePrimaryReset = (): void => {
    if (mode === "dojo") {
      resetDojo();
    } else {
      restartCpuMatch();
    }
  };

  resetBtn?.addEventListener("click", handlePrimaryReset);
  window.addEventListener("keydown", (e) => {
    if (isTypingInFormField(e.target)) return;
    if (e.key === "r" || e.key === "R") {
      handlePrimaryReset();
    }
  });

  const syncGrabButtonUI = (grabbableTargetId: string | null): void => {
    if (!grabBtn || !grabLabel || !grabMeter) return;

    const world = getActiveWorld();
    const playerId = getActivePlayerId();
    const player = findBody(world, playerId);
    const activeGrab = getActiveGrab(world, playerId);

    let state:
      | "holding"
      | "warning"
      | "ready"
      | "cooldown"
      | "miss"
      | "locked"
      | "idle" = "idle";
    let label = "GRAB";
    let meterScale = 0;

    if (!isInputEnabled()) {
      state = "locked";
      label = match.phase === "countdown" ? "READY" : "GRAB";
      meterScale = 0;
    } else if (activeGrab) {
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

  syncMatchHudUI();
  const fixedDt = DEFAULT_PHYSICS_CONFIG.fixedDt;

  const frame = (now: number): void => {
    const rawDt = Math.max(0, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    const frameDt = Math.min(rawDt, MAX_FRAME_DT);

    accumulator += frameDt;
    while (accumulator >= fixedDt) {
      accumulator -= fixedDt;

      if (mode === "dojo") {
        const step = stepWorld(dojoWorld, fixedDt);

        for (let i = 0; i < step.collisions.length; i++) {
          const col = step.collisions[i];
          spawnCollisionFx(fx, col);
          sound.playCollision(col.impactSpeed);
        }

        for (let i = 0; i < step.grabBreaks.length; i++) {
          const brk = step.grabBreaks[i];
          spawnGrabBreakFx(fx, dojoWorld, brk);
          if (brk.reason === "force_break" || brk.reason === "timeout") {
            sound.playGrabBreak();
          }
        }

        sampleBodyMotionFx(fx, dojoWorld, fixedDt);

        if (step.ringOuts.length > 0) {
          for (let i = 0; i < step.ringOuts.length; i++) {
            const outBody = findBody(dojoWorld, step.ringOuts[i].bodyId);
            if (outBody) spawnRingOutFx(fx, outBody);
          }

          const targetOuts = step.ringOuts.filter((r) => r.bodyId !== DOJO_PLAYER_ID);
          sound.playRingOut(targetOuts.length > 0);
          if (targetOuts.length > 0) {
            sessionRingOuts += targetOuts.length;
            updateKoCounter();
          }

          const status = getDojoRoundStatus(dojoWorld, DOJO_PLAYER_ID);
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
      } else {
        const botRes = stepMatchBot(match, cpuBot, fixedDt);
        if (botRes.pullResult?.applied) {
          const cpuBody = findBody(match.world, MATCH_OPPONENT_ID);
          if (cpuBody) {
            spawnDashFx(fx, cpuBody, botRes.pullResult);
            sound.playDash(
              botRes.pullResult.strength,
              botRes.pullResult.leverFraction >= 0.14,
            );
          }
        } else if (botRes.action === "grab_start") {
          sound.playGrabStart();
        }

        const matchStep = stepMatch(match, fixedDt);

        if (matchStep.step) {
          for (let i = 0; i < matchStep.step.collisions.length; i++) {
            const col = matchStep.step.collisions[i];
            spawnCollisionFx(fx, col);
            sound.playCollision(col.impactSpeed);
          }

          for (let i = 0; i < matchStep.step.grabBreaks.length; i++) {
            const brk = matchStep.step.grabBreaks[i];
            spawnGrabBreakFx(fx, match.world, brk);
            if (brk.reason === "force_break" || brk.reason === "timeout") {
              sound.playGrabBreak();
            }
          }

          for (let i = 0; i < matchStep.step.ringOuts.length; i++) {
            const outBody = findBody(match.world, matchStep.step.ringOuts[i].bodyId);
            if (outBody) spawnRingOutFx(fx, outBody);
          }

          sampleBodyMotionFx(fx, match.world, fixedDt);
        }

        if (matchStep.roundFinished) {
          sound.playRingOut(matchStep.roundFinished.outcome === "p1_win");
        }

        if (matchStep.matchFinished && !matchResultRecorded) {
          matchResultRecorded = true;
          const token = profileController?.getToken();
          if (token) {
            const won = match.matchWinnerId === MATCH_PLAYER_ID;
            const ringOuts = match.scores.p1;
            void submitMatchResult(token, {
              mode: "cpu",
              won,
              ringOuts,
              difficulty: cpuDifficulty,
            }).then((updatedStats) => {
              if (updatedStats) {
                profileController?.updateStats(updatedStats);
                if (matchOverNote && match.phase === "match_over") {
                  matchOverNote.textContent =
                    updatedStats.currentStreak > 1
                      ? `Record saved! ${updatedStats.currentStreak}-win streak!`
                      : "Match result saved to your record!";
                  matchOverNote.classList.remove("hidden");
                }
              }
            });
          }
        }

        if (matchStep.phaseChanged) {
          if (match.phase !== "playing") {
            controller.cancel();
          }
          if (match.phase === "countdown") {
            resetBotState(cpuBot, cpuDifficulty);
            resetFxState(fx);
          }
          if (match.phase === "round_over" && matchStep.roundFinished) {
            setBanner(formatRoundBanner(matchStep.roundFinished));
          } else if (match.phase === "countdown" || match.phase === "match_over") {
            setBanner(null);
          }
          syncMatchHudUI();
        }
      }
    }

    stepFx(fx, frameDt);

    if (grabFeedbackTimer > 0) {
      grabFeedbackTimer = Math.max(0, grabFeedbackTimer - frameDt);
    }

    if (bannerHideTimer !== null) {
      bannerHideTimer -= frameDt;
      if (bannerHideTimer <= 0) {
        setBanner(null);
      }
    }

    if (mode === "dojo" && pendingResetTimer !== null) {
      pendingResetTimer -= frameDt;
      if (pendingResetTimer <= 0) {
        resetDojo();
      }
    }

    const activeWorld = getActiveWorld();
    const activePlayerId = getActivePlayerId();
    const grabbableTarget = isInputEnabled()
      ? findGrabbableTarget(activeWorld, activePlayerId)
      : null;
    const grabbableTargetId = grabbableTarget?.id ?? null;

    syncCountdownUI();
    syncGrabButtonUI(grabbableTargetId);

    const playerLabel = getPlayerDisplayName().toUpperCase();
    renderWorld(ctx, activeWorld, transform, {
      playerId: activePlayerId,
      aim: controller.getAimOverlay(),
      impacts: [],
      fx,
      grabbableTargetId,
      bodyLabels:
        mode === "cpu"
          ? {
              [MATCH_PLAYER_ID]: playerLabel,
              [MATCH_OPPONENT_ID]: getDifficultyBadge(cpuDifficulty),
            }
          : {
              [DOJO_PLAYER_ID]: playerLabel,
            },
      bodyStyles:
        mode === "cpu"
          ? {
              [MATCH_PLAYER_ID]: playerWrestlerStyle,
              [MATCH_OPPONENT_ID]: CPU_STYLES[cpuDifficulty],
            }
          : {
              [DOJO_PLAYER_ID]: playerWrestlerStyle,
            },
    });

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

setupControlsHint();
const canvas = document.getElementById("dohyo");
if (canvas instanceof HTMLCanvasElement) {
  mountArena(canvas);
}
void checkWorkerHealth();
