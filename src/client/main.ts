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
import type { AllocateRoomResult, MultiplayerErrorResponse } from "../shared/matchmaker";
import { normalizeRoomCode } from "../shared/protocol";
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
import { MultiplayerClient, type StateSnapshot } from "./multiplayer";
import { isTypingInFormField, setupProfileUI } from "./profile";
import {
  drawWrestlerPreview,
  renderWorld,
  syncCanvasSize,
  type ArenaTransform,
  type WrestlerStyle,
} from "./renderer";

type ScreenView = "home" | "arena";
type GameMode = "dojo" | "cpu" | "online";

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

  const homeScreen = document.getElementById("home-screen");
  const arenaScreen = document.getElementById("arena-screen");
  const homePreviewCanvas = document.getElementById(
    "home-wrestler-preview",
  ) as HTMLCanvasElement | null;
  const homeProfileName = document.getElementById("home-profile-name");
  const homeSignInBtn = document.getElementById("home-signin-btn");
  const homeProfileBtn = document.getElementById("profile-btn");
  const homeSignOutBtn = document.getElementById("home-signout-btn");
  const homeDifficultyBar = document.getElementById("home-difficulty-bar");
  const openCpuMenuBtn = document.getElementById("open-cpu-menu-btn");
  const cpuSetupModal = document.getElementById("cpu-setup-modal");
  const cpuSetupCloseBtn = document.getElementById("cpu-setup-close");
  const openOnlineMenuBtn = document.getElementById("open-online-menu-btn");
  const onlineSetupModal = document.getElementById("online-setup-modal");
  const onlineSetupCloseBtn = document.getElementById("online-setup-close");
  const playCpuBtn = document.getElementById("play-cpu-btn");
  const playDojoBtn = document.getElementById("play-dojo-btn");

  const onlineQuickBtn = document.getElementById("online-quick-btn");
  const onlinePrivateBtn = document.getElementById("online-private-btn");
  const onlineJoinForm = document.getElementById("online-join-form") as HTMLFormElement | null;
  const onlineCodeInput = document.getElementById("online-code-input") as HTMLInputElement | null;
  const onlineRoomCard = document.getElementById("online-room-card");
  const onlineRoomLabel = document.getElementById("online-room-label");
  const onlineRoomCode = document.getElementById("online-room-code");
  const onlineCopyLinkBtn = document.getElementById("online-copy-link-btn");
  const onlineStatusNote = document.getElementById("online-status-note");

  const backToMenuBtn = document.getElementById("back-to-menu-btn");
  const arenaModeTitle = document.getElementById("arena-mode-title");
  const dojoBar = document.getElementById("dojo-bar");
  const onlineWarmupBar = document.getElementById("online-warmup-bar");
  const warmupStatusText = document.getElementById("warmup-status-text");
  const arenaRoomCodeEl = document.getElementById("arena-room-code");
  const arenaCopyInviteBtn = document.getElementById("arena-copy-invite-btn");
  const cpuPanel = document.getElementById("cpu-panel");
  const arenaDifficultyRow = document.getElementById("arena-difficulty-row");
  const difficultyBar = document.getElementById("difficulty-bar");
  const cpuMawashiDot = document.getElementById("cpu-mawashi-dot");
  const cpuFighterName = document.getElementById("cpu-fighter-name");
  const formatLabel = document.getElementById("format-label");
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
  const matchOverMenuBtn = document.getElementById("match-over-menu-btn");

  const resetBtn = document.getElementById("reset-btn");
  const presetBar = document.getElementById("preset-bar");
  const koCountEl = document.getElementById("ko-count");
  const grabBtn = document.getElementById("grab-btn") as HTMLButtonElement | null;
  const grabLabel = document.getElementById("grab-label");
  const grabMeter = document.getElementById("grab-meter");

  let currentScreen: ScreenView = "home";
  let mode: GameMode = "dojo";
  let activePreset: DojoPresetId = "one-dummy";
  let cpuDifficulty: BotDifficulty = loadSavedDifficulty();
  let activeProfile: UserProfile | null = null;
  let activeCustomization: WrestlerCustomization = loadLocalCustomization();
  let playerWrestlerStyle: WrestlerStyle = resolveWrestlerVisuals(activeCustomization);
  let homePreviewAngle = -0.35;
  let dojoWorld: WorldState = createDojoWorld(activePreset);
  let onlineClient: MultiplayerClient | null = null;
  let onlineRenderWorld: WorldState = createDojoWorld("one-dummy");
  let onlineSnapshot: StateSnapshot | null = null;
  const match: MatchState = createMatchState();
  const cpuBot = createBotState({
    difficulty: cpuDifficulty,
    botId: MATCH_OPPONENT_ID,
    opponentId: MATCH_PLAYER_ID,
  });

  const getPlayerDisplayName = (): string =>
    activeProfile ? activeProfile.username : "YOU";

  const syncHomeProfileCard = (): void => {
    const signedIn = activeProfile !== null;
    if (homeProfileName) {
      homeProfileName.textContent = activeProfile ? activeProfile.username : "Guest";
    }
    homeSignInBtn?.classList.toggle("hidden", signedIn);
    homeProfileBtn?.classList.toggle("hidden", !signedIn);
    homeSignOutBtn?.classList.toggle("hidden", !signedIn);
  };

  const syncPlayerNameUI = (): void => {
    if (mode !== "online") {
      const name = getPlayerDisplayName();
      if (p1FighterName) {
        p1FighterName.textContent = name.toUpperCase();
      }
      if (p1MawashiDot) {
        p1MawashiDot.style.background = playerWrestlerStyle.mawashiColor;
      }
      if (cpuFighterName) {
        cpuFighterName.textContent = "CPU";
      }
    }
    syncHomeProfileCard();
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

  homeSignInBtn?.addEventListener("click", () => {
    profileController?.openModal("register");
  });
  homeSignOutBtn?.addEventListener("click", () => {
    profileController?.signOut();
  });
  matchOverGuestCta?.addEventListener("click", () => {
    profileController?.openModal("register");
  });

  // Mode setup modals (1P vs. CPU & Online 2P)
  const openCpuSetup = (): void => {
    cpuSetupModal?.classList.remove("hidden");
  };
  const closeCpuSetup = (): void => {
    cpuSetupModal?.classList.add("hidden");
  };
  const openOnlineSetup = (): void => {
    onlineSetupModal?.classList.remove("hidden");
  };
  const closeOnlineSetup = (): void => {
    onlineSetupModal?.classList.add("hidden");
  };

  openCpuMenuBtn?.addEventListener("click", openCpuSetup);
  cpuSetupCloseBtn?.addEventListener("click", closeCpuSetup);
  cpuSetupModal?.addEventListener("click", (e) => {
    if (e.target === cpuSetupModal) closeCpuSetup();
  });

  openOnlineMenuBtn?.addEventListener("click", openOnlineSetup);
  onlineSetupCloseBtn?.addEventListener("click", closeOnlineSetup);
  onlineSetupModal?.addEventListener("click", (e) => {
    if (e.target === onlineSetupModal) closeOnlineSetup();
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeCpuSetup();
      closeOnlineSetup();
    }
  });

  // Wire Online 2P Matchmaker API, Private Ring invite links & ?room=CODE auto-detection
  let pendingOnlineCode: string | null = null;
  let onlineBusy = false;

  const showOnlineNotice = (message: string | null): void => {
    if (!onlineStatusNote) return;
    if (!message) {
      onlineStatusNote.textContent = "";
      onlineStatusNote.classList.add("hidden");
      return;
    }
    onlineStatusNote.textContent = message;
    onlineStatusNote.classList.remove("hidden");
  };

  const showAllocatedRoom = (code: string, label: string, showCopyLink: boolean): void => {
    pendingOnlineCode = code;
    if (onlineRoomCode) onlineRoomCode.textContent = code;
    if (onlineRoomLabel) onlineRoomLabel.textContent = label;
    onlineCopyLinkBtn?.classList.toggle("hidden", !showCopyLink);
    onlineRoomCard?.classList.remove("hidden");
  };

  const buildInviteUrl = (code: string): string => {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("room", code);
    return url.toString();
  };

  const copyInviteLinkForCode = async (
    code: string,
    button: HTMLElement | null,
  ): Promise<void> => {
    const inviteUrl = buildInviteUrl(code);
    try {
      await navigator.clipboard.writeText(inviteUrl);
      if (button) {
        button.textContent = "Copied!";
        setTimeout(() => {
          button.textContent = "Copy Invite Link";
        }, 1600);
      }
    } catch {
      showOnlineNotice(`Share link: ${inviteUrl}`);
    }
  };

  onlineCopyLinkBtn?.addEventListener("click", () => {
    if (!pendingOnlineCode) return;
    void copyInviteLinkForCode(pendingOnlineCode, onlineCopyLinkBtn);
  });

  arenaCopyInviteBtn?.addEventListener("click", () => {
    const code = onlineClient?.roomCode ?? pendingOnlineCode;
    if (!code) return;
    void copyInviteLinkForCode(code, arenaCopyInviteBtn);
  });

  onlineQuickBtn?.addEventListener("click", async () => {
    if (onlineBusy) return;
    onlineBusy = true;
    showOnlineNotice("Searching for an open sumo ring…");
    try {
      const res = await fetch("/api/multiplayer/quick-match", { method: "POST" });
      const data = (await res.json().catch(() => null)) as
        | AllocateRoomResult
        | MultiplayerErrorResponse
        | null;
      if (!res.ok || !data || !data.ok) {
        showOnlineNotice(
          (data && !data.ok ? data.error : null) ?? "Could not find a match right now.",
        );
        return;
      }
      showAllocatedRoom(
        data.code,
        data.matched ? "Opponent Found!" : "Quick Match Ring Ready",
        false,
      );
      closeOnlineSetup();
      enterOnlineRoom(data.code);
    } catch {
      showOnlineNotice("Network error while contacting Matchmaker.");
    } finally {
      onlineBusy = false;
    }
  });

  onlinePrivateBtn?.addEventListener("click", async () => {
    if (onlineBusy) return;
    onlineBusy = true;
    showOnlineNotice("Creating private sumo ring…");
    try {
      const res = await fetch("/api/multiplayer/private-room", { method: "POST" });
      const data = (await res.json().catch(() => null)) as
        | (AllocateRoomResult & { invitePath?: string })
        | MultiplayerErrorResponse
        | null;
      if (!res.ok || !data || !data.ok) {
        showOnlineNotice(
          (data && !data.ok ? data.error : null) ?? "Could not create a private ring right now.",
        );
        return;
      }
      showAllocatedRoom(data.code, "Private Ring Ready", true);
      closeOnlineSetup();
      enterOnlineRoom(data.code);
    } catch {
      showOnlineNotice("Network error while creating private ring.");
    } finally {
      onlineBusy = false;
    }
  });

  onlineJoinForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = normalizeRoomCode(onlineCodeInput?.value ?? "");
    if (!code) {
      showOnlineNotice("Enter a valid 4-letter room code (A–Z).");
      return;
    }
    showAllocatedRoom(code, "Joining Ring", true);
    closeOnlineSetup();
    enterOnlineRoom(code);
  });

  syncPlayerNameUI();

  const sound = new SoundEngine();
  const soundToggles = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-sound-toggle]"),
  );

  const syncSoundToggleUI = (): void => {
    const muted = sound.isMuted();
    for (const btn of soundToggles) {
      btn.classList.toggle("muted", muted);
      btn.setAttribute("aria-pressed", String(muted));
      btn.setAttribute(
        "aria-label",
        muted ? "Unmute sound effects" : "Mute sound effects",
      );
      btn.title = muted
        ? "Sound effects muted (click to unmute)"
        : "Sound effects on (click to mute)";
      btn.querySelector(".icon-sound-on")?.classList.toggle("hidden", muted);
      btn.querySelector(".icon-sound-off")?.classList.toggle("hidden", !muted);
    }
  };

  syncSoundToggleUI();
  for (const btn of soundToggles) {
    btn.addEventListener("click", () => {
      sound.toggleMuted();
      syncSoundToggleUI();
    });
  }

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

  const getActiveWorld = (): WorldState => {
    if (mode === "dojo") return dojoWorld;
    if (mode === "online") return onlineRenderWorld;
    return match.world;
  };
  const getActivePlayerId = (): string => {
    if (mode === "dojo") return DOJO_PLAYER_ID;
    if (mode === "online") return onlineClient?.seat ?? "p1";
    return MATCH_PLAYER_ID;
  };
  const isInputEnabled = (): boolean => {
    if (currentScreen !== "arena") return false;
    if (mode === "dojo") return true;
    if (mode === "online") {
      return (
        onlineSnapshot !== null &&
        (onlineSnapshot.phase === "warmup" || onlineSnapshot.phase === "playing")
      );
    }
    return canAcceptMatchInput(match);
  };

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
    let cue = "";
    if (currentScreen === "arena") {
      if (mode === "cpu") cue = getCountdownCue(match) ?? "";
      else if (mode === "online") cue = onlineSnapshot?.countdownCue ?? "";
    }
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

  const syncOnlineHudUI = (): void => {
    if (mode !== "online" || !onlineClient) return;

    const snap = onlineSnapshot;
    const isWaiting = !snap || snap.status === "waiting";
    onlineWarmupBar?.classList.toggle("hidden", !isWaiting);
    cpuPanel?.classList.toggle("hidden", isWaiting);
    arenaDifficultyRow?.classList.add("hidden");

    if (arenaRoomCodeEl) {
      arenaRoomCodeEl.textContent = onlineClient.roomCode;
    }
    if (warmupStatusText) {
      warmupStatusText.textContent =
        onlineClient.seat === null
          ? `Connecting to ring ${onlineClient.roomCode}…`
          : "Waiting for opponent — warm up in the ring!";
    }

    const p1Info = onlineClient.players.p1;
    const p2Info = onlineClient.players.p2;
    const p1Name = (p1Info?.displayName ?? "PLAYER 1").toUpperCase();
    const p2Name = (p2Info?.displayName ?? "PLAYER 2").toUpperCase();
    const p1Color = p1Info
      ? resolveWrestlerVisuals(p1Info.customization).mawashiColor
      : "#d9463e";
    const p2Color = p2Info
      ? resolveWrestlerVisuals(p2Info.customization).mawashiColor
      : "#2563eb";

    if (p1FighterName) p1FighterName.textContent = p1Name;
    if (cpuFighterName) cpuFighterName.textContent = p2Name;
    if (p1MawashiDot) p1MawashiDot.style.background = p1Color;
    if (cpuMawashiDot) {
      cpuMawashiDot.removeAttribute("data-difficulty");
      cpuMawashiDot.style.background = p2Color;
    }
    if (formatLabel) formatLabel.textContent = `RING ${onlineClient.roomCode}`;

    if (!snap) return;

    renderScorePips(p1Pips, snap.scores.p1, snap.roundsToWin, "p1");
    renderScorePips(p2Pips, snap.scores.p2, snap.roundsToWin, "p2");

    if (roundBadge) {
      if (snap.phase === "match_over") {
        roundBadge.textContent = "MATCH OVER";
      } else if (
        snap.scores.p1 === snap.roundsToWin - 1 &&
        snap.scores.p2 === snap.roundsToWin - 1
      ) {
        roundBadge.textContent = "FINAL ROUND";
      } else {
        roundBadge.textContent = `ROUND ${snap.roundNumber}`;
      }
    }

    if (matchOverOverlay) {
      const isOver = snap.phase === "match_over" && snap.status === "playing";
      matchOverOverlay.classList.toggle("hidden", !isOver);
      if (isOver && matchOverTitle && matchOverScore) {
        const mySeat = onlineClient.seat ?? "p1";
        const iWon = snap.matchWinnerId === mySeat;
        matchOverTitle.textContent = iWon ? "VICTORY!" : "DEFEAT";
        matchOverTitle.classList.toggle("defeat", !iWon);
        matchOverScore.textContent = `${p1Name} ${snap.scores.p1} – ${snap.scores.p2} ${p2Name}`;
        if (matchOverGuestCta) {
          matchOverGuestCta.classList.toggle("hidden", activeProfile !== null);
        }

        const myInfo = onlineClient.players[mySeat];
        const oppSeat = mySeat === "p1" ? "p2" : "p1";
        const oppInfo = onlineClient.players[oppSeat];
        if (rematchBtn instanceof HTMLButtonElement) {
          if (myInfo?.wantsRematch) {
            rematchBtn.textContent = "Waiting…";
            rematchBtn.disabled = true;
          } else if (oppInfo?.wantsRematch) {
            rematchBtn.textContent = "Accept Rematch!";
            rematchBtn.disabled = false;
          } else {
            rematchBtn.textContent = "Rematch";
            rematchBtn.disabled = false;
          }
        }
      }
    }
  };

  const syncMatchHudUI = (): void => {
    if (mode === "online") {
      syncOnlineHudUI();
      return;
    }
    if (formatLabel) formatLabel.textContent = "BEST OF 3";
    if (rematchBtn instanceof HTMLButtonElement) {
      rematchBtn.textContent = "Rematch";
      rematchBtn.disabled = false;
    }
    if (cpuMawashiDot) {
      cpuMawashiDot.style.background = "";
      cpuMawashiDot.dataset.difficulty = cpuDifficulty;
    }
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

  const difficultyButtons: Array<{ id: BotDifficulty; btn: HTMLButtonElement }> = [];
  const syncDifficultyUI = (): void => {
    for (const { id, btn } of difficultyButtons) {
      const isActive = id === cpuDifficulty;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    }
    if (cpuMawashiDot) {
      cpuMawashiDot.dataset.difficulty = cpuDifficulty;
    }
  };

  const setCpuDifficulty = (next: BotDifficulty, restartIfInArena: boolean): void => {
    if (cpuDifficulty === next) return;
    cpuDifficulty = next;
    try {
      window.localStorage.setItem(DIFFICULTY_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures.
    }
    syncDifficultyUI();
    if (restartIfInArena && currentScreen === "arena" && mode === "cpu") {
      restartCpuMatch();
    }
  };

  const populateDifficultyBar = (
    container: HTMLElement | null,
    restartIfInArena: boolean,
  ): void => {
    if (!container) return;
    for (const info of BOT_DIFFICULTIES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "difficulty-btn";
      btn.dataset.difficulty = info.id;
      btn.textContent = info.shortLabel;
      btn.title = info.description;
      btn.addEventListener("click", () => setCpuDifficulty(info.id, restartIfInArena));
      container.appendChild(btn);
      difficultyButtons.push({ id: info.id, btn });
    }
  };

  populateDifficultyBar(homeDifficultyBar, false);
  populateDifficultyBar(difficultyBar, true);
  syncDifficultyUI();

  const enterOnlineRoom = (code: string): void => {
    onlineClient?.disconnect();
    onlineClient = null;
    onlineSnapshot = null;
    onlineRenderWorld = createDojoWorld("one-dummy");

    mode = "online";
    currentScreen = "arena";
    controller.cancel();
    resetFxState(fx);
    pendingResetTimer = null;
    accumulator = 0;
    lastCountdownCue = "";
    setBanner(null);
    matchOverOverlay?.classList.add("hidden");
    matchOverNote?.classList.add("hidden");

    homeScreen?.classList.add("hidden");
    arenaScreen?.classList.remove("hidden");
    dojoBar?.classList.add("hidden");
    cpuPanel?.classList.add("hidden");
    arenaDifficultyRow?.classList.add("hidden");
    onlineWarmupBar?.classList.remove("hidden");
    resetBtn?.classList.add("hidden");

    if (arenaModeTitle) {
      arenaModeTitle.textContent = `ONLINE · ${code}`;
    }
    document.title = `Sumo Superdash — Ring ${code}`;

    const client = new MultiplayerClient({
      roomCode: code,
      displayName: activeProfile ? activeProfile.username : "Guest",
      customization: activeCustomization,
      token: profileController?.getToken() ?? null,
      onWelcome: () => {
        syncOnlineHudUI();
      },
      onRoomStatus: (msg) => {
        if (msg.status === "opponent_left") {
          controller.cancel();
          setBanner("Opponent left the ring.");
        } else if (msg.reason === "rematch_started") {
          setBanner(null);
          matchOverNote?.classList.add("hidden");
        }
        syncOnlineHudUI();
      },
      onState: (snap, prev) => {
        const prevPhase = prev?.phase ?? null;
        onlineSnapshot = snap;
        if (prevPhase !== snap.phase) {
          if (snap.phase !== "playing" && snap.phase !== "warmup") {
            controller.cancel();
          }
          if (snap.phase === "round_over" && snap.lastRoundResult) {
            const p1Name = onlineClient?.players.p1?.displayName ?? "Player 1";
            const p2Name = onlineClient?.players.p2?.displayName ?? "Player 2";
            const res = snap.lastRoundResult;
            const msg =
              res.outcome === "draw"
                ? "DOUBLE RING-OUT! Replay round…"
                : res.outcome === "p1_win"
                  ? `ROUND ${res.roundNumber} — ${p1Name.toUpperCase()} WINS!`
                  : `ROUND ${res.roundNumber} — ${p2Name.toUpperCase()} WINS!`;
            setBanner(msg);
          } else if (snap.phase === "countdown" || snap.phase === "match_over") {
            setBanner(null);
          }

          if (snap.phase === "match_over" && prevPhase === "playing") {
            const mySeat = onlineClient?.seat ?? "p1";
            sound.playRingOut(snap.matchWinnerId === mySeat);
            if (activeProfile) {
              void profileController?.refreshProfile().then(() => {
                if (matchOverNote && onlineSnapshot?.phase === "match_over") {
                  matchOverNote.textContent = "Online match saved to your record!";
                  matchOverNote.classList.remove("hidden");
                }
              });
            }
          }
          syncOnlineHudUI();
        }
      },
      onEvents: (events) => {
        for (let i = 0; i < events.length; i++) {
          const ev = events[i];
          if (ev.kind === "dash") {
            const body = findBody(onlineRenderWorld, ev.bodyId);
            if (body) {
              spawnDashFx(fx, body, {
                applied: true,
                clampedAnchor: { x: 0, y: 0 },
                clampedPull: { x: 0, y: 0 },
                strength: ev.strength,
                staminaCost: 0,
                leverFraction: ev.leverFraction,
                linearImpulse: { x: 0, y: 0 },
                angularImpulse: 0,
                deltaVx: ev.deltaVx,
                deltaVy: ev.deltaVy,
                deltaAngularVelocity: ev.deltaAngularVelocity,
              });
            }
            sound.playDash(ev.strength, ev.leverFraction >= 0.14);
          } else if (ev.kind === "collision") {
            spawnCollisionFx(fx, ev.event);
            sound.playCollision(ev.event.impactSpeed);
          } else if (ev.kind === "grab_start") {
            sound.playGrabStart();
          } else if (ev.kind === "grab_break") {
            spawnGrabBreakFx(fx, onlineRenderWorld, ev.event);
            if (ev.event.reason === "force_break" || ev.event.reason === "timeout") {
              sound.playGrabBreak();
            }
          } else if (ev.kind === "ring_out") {
            const outBody = findBody(onlineRenderWorld, ev.bodyId);
            if (outBody) spawnRingOutFx(fx, outBody);
            const mySeat = onlineClient?.seat ?? "p1";
            sound.playRingOut(ev.bodyId !== mySeat);
          }
        }
      },
      onError: (err) => {
        setBanner(err.message);
      },
      onDisconnect: (reason) => {
        if (currentScreen === "arena" && mode === "online") {
          setBanner(reason || "Disconnected from ring.");
        }
      },
    });

    onlineClient = client;
    syncOnlineHudUI();
    client.connect();

    handleResize();
    requestAnimationFrame(handleResize);
  };

  const enterArena = (nextMode: "dojo" | "cpu"): void => {
    onlineClient?.disconnect();
    onlineClient = null;
    onlineSnapshot = null;

    mode = nextMode;
    currentScreen = "arena";
    controller.cancel();
    resetFxState(fx);
    pendingResetTimer = null;
    accumulator = 0;
    lastCountdownCue = "";
    setBanner(null);

    homeScreen?.classList.add("hidden");
    arenaScreen?.classList.remove("hidden");
    onlineWarmupBar?.classList.add("hidden");
    resetBtn?.classList.remove("hidden");

    const isDojo = mode === "dojo";
    dojoBar?.classList.toggle("hidden", !isDojo);
    cpuPanel?.classList.toggle("hidden", isDojo);
    arenaDifficultyRow?.classList.toggle("hidden", isDojo);
    if (arenaModeTitle) {
      arenaModeTitle.textContent = isDojo ? "PRACTICE DOJO" : "1P VS. CPU";
    }
    if (resetBtn) {
      resetBtn.textContent = isDojo ? "Reset Ring" : "Restart Match";
      resetBtn.title = isDojo ? "Reset ring (R)" : "Restart match (R)";
    }

    syncPlayerNameUI();
    if (isDojo) {
      document.title = "Sumo Superdash — Practice Dojo";
      matchOverOverlay?.classList.add("hidden");
      syncCountdownUI();
      resetDojo(activePreset);
    } else {
      document.title = "Sumo Superdash — 1P vs. CPU";
      restartCpuMatch();
    }

    // Recompute HiDPI canvas size now that arena-screen is visible
    handleResize();
    requestAnimationFrame(handleResize);
  };

  const returnToHome = (): void => {
    if (onlineClient) {
      onlineClient.disconnect();
      onlineClient = null;
      onlineSnapshot = null;
    }
    currentScreen = "home";
    controller.cancel();
    resetFxState(fx);
    pendingResetTimer = null;
    accumulator = 0;
    setBanner(null);
    matchOverOverlay?.classList.add("hidden");
    onlineWarmupBar?.classList.add("hidden");
    resetBtn?.classList.remove("hidden");
    syncCountdownUI();

    arenaScreen?.classList.add("hidden");
    homeScreen?.classList.remove("hidden");
    document.title = "Sumo Superdash";
    if (window.location.search.includes("room=")) {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("room");
      window.history.replaceState({}, "", cleanUrl.toString());
    }
    syncHomeProfileCard();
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
      if (mode === "online") {
        onlineClient?.sendPull(input);
        return;
      }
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
      if (mode === "online") {
        onlineClient?.sendGrabStart();
        return;
      }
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
      if (mode === "online") {
        onlineClient?.sendGrabRelease();
        return;
      }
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

  playDojoBtn?.addEventListener("click", () => enterArena("dojo"));
  playCpuBtn?.addEventListener("click", () => {
    closeCpuSetup();
    enterArena("cpu");
  });
  backToMenuBtn?.addEventListener("click", returnToHome);
  matchOverMenuBtn?.addEventListener("click", returnToHome);
  rematchBtn?.addEventListener("click", () => {
    if (mode === "online") {
      onlineClient?.sendRematch();
      if (rematchBtn instanceof HTMLButtonElement) {
        rematchBtn.textContent = "Waiting…";
        rematchBtn.disabled = true;
      }
      return;
    }
    restartCpuMatch();
  });

  const handlePrimaryReset = (): void => {
    if (currentScreen !== "arena" || mode === "online") return;
    if (mode === "dojo") {
      resetDojo();
    } else {
      restartCpuMatch();
    }
  };

  resetBtn?.addEventListener("click", handlePrimaryReset);
  window.addEventListener("keydown", (e) => {
    if (currentScreen !== "arena" || isTypingInFormField(e.target)) return;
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

    if (currentScreen === "home") {
      if (homePreviewCanvas) {
        const previewCtx = homePreviewCanvas.getContext("2d");
        if (previewCtx) {
          homePreviewAngle += frameDt * 0.5;
          const cssSize = 44;
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const targetPx = Math.round(cssSize * dpr);
          if (
            homePreviewCanvas.width !== targetPx ||
            homePreviewCanvas.height !== targetPx
          ) {
            homePreviewCanvas.width = targetPx;
            homePreviewCanvas.height = targetPx;
          }
          drawWrestlerPreview(
            previewCtx,
            cssSize,
            dpr,
            playerWrestlerStyle,
            homePreviewAngle,
          );
        }
      }
      requestAnimationFrame(frame);
      return;
    }

    if (mode === "online") {
      const interpolated = onlineClient?.getRenderWorld(now);
      if (interpolated) {
        onlineRenderWorld = interpolated;
        sampleBodyMotionFx(fx, onlineRenderWorld, frameDt);
      }
    } else {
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
    let bodyLabels: Record<string, string>;
    let bodyStyles: Record<string, WrestlerStyle>;

    if (mode === "online" && onlineClient) {
      const p1 = onlineClient.players.p1;
      const p2 = onlineClient.players.p2;
      bodyLabels = {
        p1: (p1?.displayName ?? "PLAYER 1").toUpperCase(),
        p2: (p2?.displayName ?? "PLAYER 2").toUpperCase(),
      };
      bodyStyles = {
        p1: p1
          ? resolveWrestlerVisuals(p1.customization)
          : playerWrestlerStyle,
        p2: p2
          ? resolveWrestlerVisuals(p2.customization)
          : { mawashiColor: "#2563eb" },
      };
    } else if (mode === "cpu") {
      bodyLabels = {
        [MATCH_PLAYER_ID]: playerLabel,
        [MATCH_OPPONENT_ID]: getDifficultyBadge(cpuDifficulty),
      };
      bodyStyles = {
        [MATCH_PLAYER_ID]: playerWrestlerStyle,
        [MATCH_OPPONENT_ID]: CPU_STYLES[cpuDifficulty],
      };
    } else {
      bodyLabels = {
        [DOJO_PLAYER_ID]: playerLabel,
      };
      bodyStyles = {
        [DOJO_PLAYER_ID]: playerWrestlerStyle,
      };
    }

    renderWorld(ctx, activeWorld, transform, {
      playerId: activePlayerId,
      aim: controller.getAimOverlay(),
      impacts: [],
      fx,
      grabbableTargetId,
      bodyLabels,
      bodyStyles,
    });

    requestAnimationFrame(frame);
  };

  // Auto-join if the user opened a shared ?room=XXXX invite link
  const initialRoomParam = new URLSearchParams(window.location.search).get("room");
  const initialRoomCode = normalizeRoomCode(initialRoomParam);
  if (initialRoomCode) {
    if (onlineCodeInput) onlineCodeInput.value = initialRoomCode;
    enterOnlineRoom(initialRoomCode);
  }

  requestAnimationFrame(frame);
}

setupControlsHint();
const canvas = document.getElementById("dohyo");
if (canvas instanceof HTMLCanvasElement) {
  mountArena(canvas);
}
void checkWorkerHealth();
