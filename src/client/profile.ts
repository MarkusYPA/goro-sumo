import type { WrestlerCustomization } from "../shared/customization";
import {
  validatePassword,
  validateUsername,
  type ProfileAuthResponse,
  type ProfileErrorResponse,
  type ProfileMeResponse,
  type ProfileStats,
  type UserProfile,
} from "../shared/profile";

const SESSION_TOKEN_KEY = "sumo-superdash:session-token";

export interface ProfileController {
  getProfile: () => UserProfile | null;
  getToken: () => string | null;
  updateStats: (stats: ProfileStats) => void;
  refreshProfile: () => Promise<void>;
  signOut: () => void;
  openModal: (tab?: "register" | "login") => void;
  closeModal: () => void;
}

export function isTypingInFormField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Ignore storage failures in private browsing.
  }
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function setupProfileUI(options: {
  getGuestCustomization?: () => WrestlerCustomization;
  getGuestName?: () => string;
  onProfileChange: (profile: UserProfile | null) => void;
}): ProfileController {
  const profileBtn = document.getElementById("profile-btn");
  const profileBtnLabel = document.getElementById("profile-btn-label");
  const modal = document.getElementById("profile-modal");
  const closeBtn = document.getElementById("profile-close");

  const guestView = document.getElementById("profile-guest-view");
  const signedInView = document.getElementById("profile-signedin-view");
  const tabRegister = document.getElementById("profile-tab-register");
  const tabLogin = document.getElementById("profile-tab-login");
  const registerForm = document.getElementById("profile-register-form") as HTMLFormElement | null;
  const loginForm = document.getElementById("profile-login-form") as HTMLFormElement | null;
  const passwordForm = document.getElementById("profile-password-form") as HTMLFormElement | null;

  const regUsernameInput = document.getElementById("reg-username") as HTMLInputElement | null;
  const regPasswordInput = document.getElementById("reg-password") as HTMLInputElement | null;
  const loginUsernameInput = document.getElementById("login-username") as HTMLInputElement | null;
  const loginPasswordInput = document.getElementById("login-password") as HTMLInputElement | null;
  const updatePasswordInput = document.getElementById(
    "update-password-input",
  ) as HTMLInputElement | null;

  const signedInNameEl = document.getElementById("profile-signedin-name");
  const passwordStatusBadge = document.getElementById("profile-password-status");
  const statWinsEl = document.getElementById("profile-stat-wins");
  const statLossesEl = document.getElementById("profile-stat-losses");
  const statStreakEl = document.getElementById("profile-stat-streak");
  const statRingOutsEl = document.getElementById("profile-stat-ringouts");
  const statSplitEl = document.getElementById("profile-stat-split");
  const passwordSubmitBtn = document.getElementById("profile-password-submit");
  const signOutBtn = document.getElementById("profile-signout-btn");
  const feedbackEl = document.getElementById("profile-feedback");

  let currentProfile: UserProfile | null = null;
  let currentToken: string | null = readStoredToken();
  let activeGuestTab: "register" | "login" = "register";
  let busy = false;

  const setFeedback = (message: string | null, kind: "error" | "ok" = "error"): void => {
    if (!feedbackEl) return;
    if (!message) {
      feedbackEl.textContent = "";
      feedbackEl.classList.add("hidden");
      feedbackEl.classList.remove("ok", "error");
      return;
    }
    feedbackEl.textContent = message;
    feedbackEl.classList.remove("hidden", "ok", "error");
    feedbackEl.classList.add(kind);
  };

  const syncGuestTabs = (): void => {
    const isReg = activeGuestTab === "register";
    tabRegister?.classList.toggle("active", isReg);
    tabRegister?.setAttribute("aria-selected", String(isReg));
    tabLogin?.classList.toggle("active", !isReg);
    tabLogin?.setAttribute("aria-selected", String(!isReg));
    registerForm?.classList.toggle("hidden", !isReg);
    loginForm?.classList.toggle("hidden", isReg);
  };

  const syncProfileUI = (): void => {
    const signedIn = currentProfile !== null;
    if (profileBtn && profileBtnLabel) {
      profileBtn.classList.toggle("signed-in", signedIn);
      profileBtnLabel.textContent = currentProfile ? currentProfile.username : "Guest";
      profileBtn.title = currentProfile
        ? `Signed in as ${currentProfile.username} (click for profile)`
        : "Playing as Guest (click to claim a username or sign in)";
    }

    guestView?.classList.toggle("hidden", signedIn);
    signedInView?.classList.toggle("hidden", !signedIn);

    if (currentProfile) {
      if (signedInNameEl) signedInNameEl.textContent = currentProfile.username;
      if (passwordStatusBadge) {
        passwordStatusBadge.textContent = currentProfile.hasPassword
          ? "Password protected"
          : "No password set yet";
        passwordStatusBadge.classList.toggle("has-pin", currentProfile.hasPassword);
      }
      if (passwordSubmitBtn) {
        passwordSubmitBtn.textContent = currentProfile.hasPassword
          ? "Update Password"
          : "Save Password";
      }

      const s = currentProfile.stats;
      const totalWins = s.cpuWins + s.onlineWins;
      const totalLosses = s.cpuLosses + s.onlineLosses;
      const totalRingOuts = s.cpuRingOuts + s.onlineRingOuts;
      if (statWinsEl) statWinsEl.textContent = String(totalWins);
      if (statLossesEl) statLossesEl.textContent = String(totalLosses);
      if (statStreakEl) statStreakEl.textContent = String(s.bestStreak);
      if (statRingOutsEl) statRingOutsEl.textContent = String(totalRingOuts);
      if (statSplitEl) {
        statSplitEl.textContent = `vs. CPU: ${s.cpuWins}W–${s.cpuLosses}L · Online 2P: ${s.onlineWins}W–${s.onlineLosses}L`;
      }
    } else {
      syncGuestTabs();
    }
  };

  const setSession = (profile: UserProfile | null, token: string | null): void => {
    currentProfile = profile;
    currentToken = token;
    writeStoredToken(token);
    syncProfileUI();
    options.onProfileChange(currentProfile);
  };

  const openModal = (tab: "register" | "login" = "register"): void => {
    if (!modal) return;
    activeGuestTab = tab;
    setFeedback(null);
    syncProfileUI();
    modal.classList.remove("hidden");

    if (!currentProfile) {
      if (tab === "register" && regUsernameInput && !regUsernameInput.value.trim()) {
        const guestName = options.getGuestName?.();
        if (guestName) regUsernameInput.value = guestName;
      }
      const input = tab === "register" ? regUsernameInput : loginUsernameInput;
      input?.focus();
    }
  };

  const closeModal = (): void => {
    modal?.classList.add("hidden");
    setFeedback(null);
  };

  profileBtn?.addEventListener("click", () => openModal());
  closeBtn?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal && !modal.classList.contains("hidden")) {
      closeModal();
    }
  });

  tabRegister?.addEventListener("click", () => {
    activeGuestTab = "register";
    setFeedback(null);
    syncGuestTabs();
    regUsernameInput?.focus();
  });

  tabLogin?.addEventListener("click", () => {
    activeGuestTab = "login";
    setFeedback(null);
    syncGuestTabs();
    loginUsernameInput?.focus();
  });

  registerForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;

    const usernameCheck = validateUsername(regUsernameInput?.value ?? "");
    if (!usernameCheck.ok) {
      setFeedback(usernameCheck.error, "error");
      return;
    }

    const passwordCheck = validatePassword(regPasswordInput?.value ?? "");
    if (!passwordCheck.ok) {
      setFeedback(passwordCheck.error, "error");
      return;
    }

    busy = true;
    setFeedback(null);
    try {
      const res = await fetch("/api/profile/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: usernameCheck.username,
          password: passwordCheck.password,
          ...(options.getGuestCustomization
            ? { customization: options.getGuestCustomization() }
            : {}),
        }),
      });
      const data = await parseJsonSafe<ProfileAuthResponse | ProfileErrorResponse>(res);
      if (!res.ok || !data || !data.ok) {
        setFeedback(
          (data && !data.ok ? data.error : null) ?? "Could not create profile right now.",
          "error",
        );
        return;
      }

      if (regUsernameInput) regUsernameInput.value = "";
      if (regPasswordInput) regPasswordInput.value = "";
      setSession(data.profile, data.token);
      setFeedback(`Welcome to the dohyo, ${data.profile.username}!`, "ok");
    } catch {
      setFeedback("Network error while creating profile.", "error");
    } finally {
      busy = false;
    }
  });

  loginForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;

    const usernameCheck = validateUsername(loginUsernameInput?.value ?? "");
    if (!usernameCheck.ok) {
      setFeedback(usernameCheck.error, "error");
      return;
    }
    const passwordCheck = validatePassword(loginPasswordInput?.value ?? "");
    if (!passwordCheck.ok) {
      setFeedback(passwordCheck.error, "error");
      return;
    }

    busy = true;
    setFeedback(null);
    try {
      const res = await fetch("/api/profile/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: usernameCheck.username,
          password: passwordCheck.password,
        }),
      });
      const data = await parseJsonSafe<ProfileAuthResponse | ProfileErrorResponse>(res);
      if (!res.ok || !data || !data.ok) {
        setFeedback(
          (data && !data.ok ? data.error : null) ?? "Invalid username or password.",
          "error",
        );
        return;
      }

      if (loginUsernameInput) loginUsernameInput.value = "";
      if (loginPasswordInput) loginPasswordInput.value = "";
      setSession(data.profile, data.token);
      setFeedback(`Signed in as ${data.profile.username}!`, "ok");
    } catch {
      setFeedback("Network error while signing in.", "error");
    } finally {
      busy = false;
    }
  });

  passwordForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy || !currentToken) return;

    const passwordCheck = validatePassword(updatePasswordInput?.value ?? "");
    if (!passwordCheck.ok) {
      setFeedback(passwordCheck.error, "error");
      return;
    }

    busy = true;
    setFeedback(null);
    try {
      const res = await fetch("/api/profile/password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${currentToken}`,
        },
        body: JSON.stringify({ password: passwordCheck.password }),
      });
      const data = await parseJsonSafe<ProfileMeResponse | ProfileErrorResponse>(res);
      if (!res.ok || !data || !data.ok) {
        setFeedback(
          (data && !data.ok ? data.error : null) ?? "Could not update password.",
          "error",
        );
        return;
      }

      if (updatePasswordInput) updatePasswordInput.value = "";
      currentProfile = data.profile;
      syncProfileUI();
      options.onProfileChange(currentProfile);
      setFeedback("Password saved! You can now sign in from any device.", "ok");
    } catch {
      setFeedback("Network error while saving password.", "error");
    } finally {
      busy = false;
    }
  });

  const signOut = (): void => {
    setSession(null, null);
    setFeedback("Signed out. Playing as Guest.", "ok");
  };

  signOutBtn?.addEventListener("click", signOut);

  const hydrateProfile = async (): Promise<void> => {
    if (!currentToken) return;
    try {
      const res = await fetch("/api/profile/me", {
        headers: { Authorization: `Bearer ${currentToken}` },
      });
      if (res.status === 401) {
        setSession(null, null);
        return;
      }
      const data = await parseJsonSafe<ProfileMeResponse>(res);
      if (res.ok && data?.ok) {
        currentProfile = data.profile;
        syncProfileUI();
        options.onProfileChange(currentProfile);
      }
    } catch {
      // Offline or preview DB busy — keep stored token and play as Guest until reachable.
    }
  };

  // Hydrate existing session token on page load
  syncProfileUI();
  if (currentToken) {
    void hydrateProfile();
  }

  return {
    getProfile: () => currentProfile,
    getToken: () => currentToken,
    updateStats: (stats) => {
      if (!currentProfile) return;
      currentProfile = { ...currentProfile, stats };
      syncProfileUI();
      options.onProfileChange(currentProfile);
    },
    refreshProfile: hydrateProfile,
    signOut,
    openModal,
    closeModal,
  };
}
