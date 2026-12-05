import type {
  LeaderboardEntry,
  LeaderboardMode,
  LeaderboardResponse,
  RecordMatchRequest,
  RecordMatchResponse,
} from "../shared/stats";
import type { ProfileStats } from "../shared/profile";

export interface LeaderboardController {
  openModal: (mode?: LeaderboardMode) => void;
  closeModal: () => void;
}

/**
 * Submit a completed match result to D1 for an authenticated wrestler.
 */
export async function submitMatchResult(
  token: string,
  payload: RecordMatchRequest,
): Promise<ProfileStats | null> {
  try {
    const res = await fetch("/api/stats/match", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as RecordMatchResponse;
    return data.ok ? data.stats : null;
  } catch {
    return null;
  }
}

export function setupLeaderboardUI(options: {
  getCurrentProfileId: () => string | null;
}): LeaderboardController {
  const openBtn = document.getElementById("leaderboard-btn");
  const modal = document.getElementById("leaderboard-modal");
  const closeBtn = document.getElementById("leaderboard-close");
  const tabAll = document.getElementById("lb-tab-all");
  const tabCpu = document.getElementById("lb-tab-cpu");
  const tabOnline = document.getElementById("lb-tab-online");
  const statusEl = document.getElementById("leaderboard-status");
  const listEl = document.getElementById("leaderboard-list");

  let activeMode: LeaderboardMode = "all";
  let requestSeq = 0;

  const tabs: ReadonlyArray<{ mode: LeaderboardMode; el: HTMLElement | null }> = [
    { mode: "all", el: tabAll },
    { mode: "cpu", el: tabCpu },
    { mode: "online", el: tabOnline },
  ];

  const syncTabs = (): void => {
    for (const tab of tabs) {
      const isActive = tab.mode === activeMode;
      tab.el?.classList.toggle("active", isActive);
      tab.el?.setAttribute("aria-selected", String(isActive));
    }
  };

  const renderRows = (entries: readonly LeaderboardEntry[]): void => {
    if (!listEl) return;
    listEl.replaceChildren();

    const selfId = options.getCurrentProfileId();

    for (const entry of entries) {
      const row = document.createElement("li");
      row.className = "lb-row";
      if (selfId && entry.profileId === selfId) {
        row.classList.add("is-self");
      }

      const rankEl = document.createElement("span");
      rankEl.className = `lb-rank${entry.rank <= 3 ? ` top-${entry.rank}` : ""}`;
      rankEl.textContent = `#${entry.rank}`;

      const fighterEl = document.createElement("span");
      fighterEl.className = "lb-fighter";

      const dot = document.createElement("span");
      dot.className = "lb-dot";
      dot.style.background = entry.mawashiColor;

      const name = document.createElement("span");
      name.className = "lb-name";
      name.textContent = entry.username;

      fighterEl.appendChild(dot);
      fighterEl.appendChild(name);

      const recordEl = document.createElement("span");
      recordEl.className = "lb-stat";
      recordEl.textContent = `${entry.wins}W–${entry.losses}L`;

      const rateEl = document.createElement("span");
      rateEl.className = "lb-stat lb-rate";
      rateEl.textContent = `${entry.winRate}%`;

      const streakEl = document.createElement("span");
      streakEl.className = "lb-stat lb-streak";
      streakEl.title = `Best win streak: ${entry.bestStreak} · Ring-outs: ${entry.ringOuts}`;
      streakEl.textContent = `${entry.bestStreak}🔥`;

      row.appendChild(rankEl);
      row.appendChild(fighterEl);
      row.appendChild(recordEl);
      row.appendChild(rateEl);
      row.appendChild(streakEl);
      listEl.appendChild(row);
    }
  };

  const loadLeaderboard = async (): Promise<void> => {
    if (!statusEl || !listEl) return;
    const seq = ++requestSeq;
    syncTabs();

    statusEl.textContent = "Loading rankings…";
    statusEl.classList.remove("hidden");
    listEl.replaceChildren();

    try {
      const res = await fetch(`/api/leaderboard?mode=${encodeURIComponent(activeMode)}`);
      if (seq !== requestSeq) return;

      if (!res.ok) {
        statusEl.textContent = "Could not load leaderboard right now.";
        return;
      }

      const data = (await res.json()) as LeaderboardResponse;
      if (!data.ok || data.entries.length === 0) {
        statusEl.textContent =
          activeMode === "online"
            ? "No Online 2P matches yet — climb the vs. CPU board first!"
            : "No ranked wrestlers yet. Claim a username and win a Best-of-3 match to take #1!";
        return;
      }

      statusEl.classList.add("hidden");
      renderRows(data.entries);
    } catch {
      if (seq !== requestSeq) return;
      statusEl.textContent = "Network error while loading leaderboard.";
    }
  };

  const openModal = (mode: LeaderboardMode = activeMode): void => {
    if (!modal) return;
    activeMode = mode;
    modal.classList.remove("hidden");
    void loadLeaderboard();
  };

  const closeModal = (): void => {
    modal?.classList.add("hidden");
  };

  openBtn?.addEventListener("click", () => openModal());
  closeBtn?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal && !modal.classList.contains("hidden")) {
      closeModal();
    }
  });

  for (const tab of tabs) {
    tab.el?.addEventListener("click", () => {
      if (activeMode === tab.mode) return;
      activeMode = tab.mode;
      void loadLeaderboard();
    });
  }

  return {
    openModal,
    closeModal,
  };
}
