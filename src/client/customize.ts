import {
  BODY_TINT_OPTIONS,
  EYE_COLOR_OPTIONS,
  HAIR_COLOR_OPTIONS,
  MAWASHI_OPTIONS,
  TOPKNOT_OPTIONS,
  randomizeCustomization,
  resolveWrestlerVisuals,
  sanitizeCustomization,
  type WrestlerCustomization,
} from "../shared/customization";
import {
  validateUsername,
  type ProfileErrorResponse,
  type ProfileMeResponse,
} from "../shared/profile";
import { generateShikona } from "../shared/shikona";
import { drawWrestlerPreview } from "./renderer";

export const CUSTOMIZATION_STORAGE_KEY = "sumo-superdash:customization";
export const GUEST_NAME_STORAGE_KEY = "sumo-superdash:guest-name";

export interface CustomizeController {
  getCustomization: () => WrestlerCustomization;
  getGuestName: () => string;
  applyFromProfile: (customization: WrestlerCustomization) => void;
  openModal: () => void;
  closeModal: () => void;
}

function customizationsEqual(a: WrestlerCustomization, b: WrestlerCustomization): boolean {
  return (
    a.mawashiId === b.mawashiId &&
    a.bodyTintId === b.bodyTintId &&
    a.topknotId === b.topknotId &&
    a.hairColorId === b.hairColorId &&
    a.eyeColorId === b.eyeColorId
  );
}

function saveLocalCustomization(customization: WrestlerCustomization): void {
  try {
    window.localStorage.setItem(
      CUSTOMIZATION_STORAGE_KEY,
      JSON.stringify(customization),
    );
  } catch {
    // Ignore storage failures.
  }
}

export function saveGuestName(name: string): void {
  try {
    window.localStorage.setItem(GUEST_NAME_STORAGE_KEY, name);
  } catch {
    // Ignore storage failures.
  }
}

/**
 * Load saved local customization, or generate and persist a fresh randomized look
 * for first-time guests so two guest players don't share an identical default look.
 */
export function loadLocalCustomization(
  rng: () => number = Math.random,
): WrestlerCustomization {
  try {
    const raw = window.localStorage.getItem(CUSTOMIZATION_STORAGE_KEY);
    if (raw) {
      return sanitizeCustomization(JSON.parse(raw));
    }
  } catch {
    // Ignore storage failures.
  }
  const fresh = randomizeCustomization(rng);
  saveLocalCustomization(fresh);
  return fresh;
}

/**
 * Load saved guest shikona, or generate and persist a random sumo shikona on first visit.
 */
export function loadGuestName(rng: () => number = Math.random): string {
  try {
    const raw = window.localStorage.getItem(GUEST_NAME_STORAGE_KEY);
    if (raw) {
      const check = validateUsername(raw);
      if (check.ok) return check.username;
    }
  } catch {
    // Ignore storage failures.
  }
  const fresh = generateShikona(rng);
  saveGuestName(fresh);
  return fresh;
}

export function setupCustomizeUI(options: {
  getToken: () => string | null;
  getDisplayName: () => string;
  isSignedIn: () => boolean;
  onChange: (customization: WrestlerCustomization) => void;
  onGuestNameChange: (guestName: string) => void;
}): CustomizeController {
  const openBtn = document.getElementById("customize-btn");
  const homeCustomizeLink = document.getElementById("home-customize-link");
  const profileOpenBtn = document.getElementById("profile-customize-btn");
  const modal = document.getElementById("customize-modal");
  const closeBtn = document.getElementById("customize-close");
  const previewCanvas = document.getElementById(
    "customize-preview",
  ) as HTMLCanvasElement | null;
  const previewNameEl = document.getElementById("customize-preview-name");
  const guestNameEditor = document.getElementById("guest-name-editor");
  const guestNameInput = document.getElementById(
    "guest-name-input",
  ) as HTMLInputElement | null;
  const guestNameRandomBtn = document.getElementById("guest-name-random-btn");
  const feedbackEl = document.getElementById("customize-feedback");

  const mawashiRow = document.getElementById("custom-mawashi-row");
  const tintRow = document.getElementById("custom-tint-row");
  const topknotRow = document.getElementById("custom-topknot-row");
  const hairColorRow = document.getElementById("custom-hair-row");
  const eyeColorRow = document.getElementById("custom-eye-row");

  const randomBtn = document.getElementById("customize-random-btn");
  const saveBtn = document.getElementById("customize-save-btn");

  let saved: WrestlerCustomization = loadLocalCustomization();
  let draft: WrestlerCustomization = { ...saved };
  let savedGuestName: string = loadGuestName();
  let draftGuestName: string = savedGuestName;
  let isOpen = false;
  let saving = false;
  let previewAngle = -0.3;
  let previewRafId: number | null = null;
  let lastPreviewTime = 0;

  const setFeedback = (message: string | null, kind: "ok" | "error" = "ok"): void => {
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

  const swatchButtons = {
    mawashi: new Map<string, HTMLButtonElement>(),
    tint: new Map<string, HTMLButtonElement>(),
    topknot: new Map<string, HTMLButtonElement>(),
    hairColor: new Map<string, HTMLButtonElement>(),
    eyeColor: new Map<string, HTMLButtonElement>(),
  };

  const syncSelectionUI = (): void => {
    for (const [id, btn] of swatchButtons.mawashi) {
      const active = id === draft.mawashiId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    for (const [id, btn] of swatchButtons.tint) {
      const active = id === draft.bodyTintId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    for (const [id, btn] of swatchButtons.topknot) {
      const active = id === draft.topknotId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    for (const [id, btn] of swatchButtons.hairColor) {
      const active = id === draft.hairColorId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    for (const [id, btn] of swatchButtons.eyeColor) {
      const active = id === draft.eyeColorId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }

    const signedIn = options.isSignedIn();
    previewNameEl?.classList.toggle("hidden", !signedIn);
    guestNameEditor?.classList.toggle("hidden", signedIn);

    if (signedIn) {
      if (previewNameEl) previewNameEl.textContent = options.getDisplayName();
    } else if (guestNameInput && document.activeElement !== guestNameInput) {
      guestNameInput.value = draftGuestName;
    }

    if (saveBtn) {
      saveBtn.textContent = signedIn ? "Save Look" : "Save";
    }
  };

  const applyDraft = (next: WrestlerCustomization): void => {
    draft = { ...next };
    syncSelectionUI();
    options.onChange(draft);
  };

  if (mawashiRow) {
    for (const opt of MAWASHI_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "color-swatch";
      btn.title = opt.label;
      btn.setAttribute("aria-label", `${opt.label} mawashi`);
      btn.style.background = opt.trimColor
        ? `linear-gradient(135deg, ${opt.color} 68%, ${opt.trimColor} 68%)`
        : opt.color;
      btn.addEventListener("click", () => applyDraft({ ...draft, mawashiId: opt.id }));
      mawashiRow.appendChild(btn);
      swatchButtons.mawashi.set(opt.id, btn);
    }
  }

  if (tintRow) {
    for (const opt of BODY_TINT_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "color-swatch";
      btn.title = opt.label;
      btn.setAttribute("aria-label", `${opt.label} skin tone`);
      btn.style.background = `radial-gradient(circle at 35% 35%, ${opt.light}, ${opt.dark})`;
      btn.addEventListener("click", () => applyDraft({ ...draft, bodyTintId: opt.id }));
      tintRow.appendChild(btn);
      swatchButtons.tint.set(opt.id, btn);
    }
  }

  if (topknotRow) {
    for (const opt of TOPKNOT_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-pill";
      btn.textContent = opt.label;
      btn.addEventListener("click", () => applyDraft({ ...draft, topknotId: opt.id }));
      topknotRow.appendChild(btn);
      swatchButtons.topknot.set(opt.id, btn);
    }
  }

  if (hairColorRow) {
    for (const opt of HAIR_COLOR_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-pill";
      const dot = document.createElement("span");
      dot.className = "pill-dot";
      dot.style.background = opt.color;
      btn.appendChild(dot);
      btn.appendChild(document.createTextNode(opt.label));
      btn.addEventListener("click", () => applyDraft({ ...draft, hairColorId: opt.id }));
      hairColorRow.appendChild(btn);
      swatchButtons.hairColor.set(opt.id, btn);
    }
  }

  if (eyeColorRow) {
    for (const opt of EYE_COLOR_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-pill";
      const dot = document.createElement("span");
      dot.className = "pill-dot";
      dot.style.background = opt.color;
      btn.appendChild(dot);
      btn.appendChild(document.createTextNode(opt.label));
      btn.addEventListener("click", () => applyDraft({ ...draft, eyeColorId: opt.id }));
      eyeColorRow.appendChild(btn);
      swatchButtons.eyeColor.set(opt.id, btn);
    }
  }

  const renderPreviewFrame = (now: number): void => {
    if (!isOpen || !previewCanvas) return;
    const ctx = previewCanvas.getContext("2d");
    if (ctx) {
      const dt = lastPreviewTime ? Math.min((now - lastPreviewTime) / 1000, 0.05) : 0;
      lastPreviewTime = now;
      previewAngle += dt * 0.75;

      const cssSize = 112;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetPx = Math.round(cssSize * dpr);
      if (previewCanvas.width !== targetPx || previewCanvas.height !== targetPx) {
        previewCanvas.width = targetPx;
        previewCanvas.height = targetPx;
      }

      drawWrestlerPreview(ctx, cssSize, dpr, resolveWrestlerVisuals(draft), previewAngle);
    }
    previewRafId = requestAnimationFrame(renderPreviewFrame);
  };

  const stopPreview = (): void => {
    if (previewRafId !== null) {
      cancelAnimationFrame(previewRafId);
      previewRafId = null;
    }
  };

  const openModal = (): void => {
    if (!modal) return;
    isOpen = true;
    draft = { ...saved };
    draftGuestName = savedGuestName;
    setFeedback(null);
    if (guestNameInput) guestNameInput.value = draftGuestName;
    syncSelectionUI();
    modal.classList.remove("hidden");
    lastPreviewTime = 0;
    stopPreview();
    previewRafId = requestAnimationFrame(renderPreviewFrame);
  };

  const closeModal = (): void => {
    if (!isOpen) return;
    isOpen = false;
    stopPreview();
    modal?.classList.add("hidden");
    setFeedback(null);
    draft = { ...saved };
    draftGuestName = savedGuestName;
    options.onChange(saved);
    options.onGuestNameChange(savedGuestName);
  };

  openBtn?.addEventListener("click", openModal);
  homeCustomizeLink?.addEventListener("click", openModal);
  profileOpenBtn?.addEventListener("click", () => {
    document.getElementById("profile-modal")?.classList.add("hidden");
    openModal();
  });
  closeBtn?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) {
      closeModal();
    }
  });

  guestNameInput?.addEventListener("input", () => {
    draftGuestName = guestNameInput.value;
    setFeedback(null);
  });

  guestNameInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveBtn?.click();
    }
  });

  guestNameRandomBtn?.addEventListener("click", () => {
    draftGuestName = generateShikona(Math.random, { avoid: draftGuestName });
    if (guestNameInput) {
      guestNameInput.value = draftGuestName;
    }
    options.onGuestNameChange(draftGuestName);
    setFeedback(null);
  });

  randomBtn?.addEventListener("click", () => {
    let next = randomizeCustomization();
    if (customizationsEqual(next, draft)) {
      next = randomizeCustomization();
    }
    applyDraft(next);
    setFeedback(null);
  });

  saveBtn?.addEventListener("click", async () => {
    if (saving) return;
    saving = true;
    setFeedback(null);

    const signedIn = options.isSignedIn();
    if (!signedIn) {
      const check = validateUsername(guestNameInput ? guestNameInput.value : draftGuestName);
      if (!check.ok) {
        saving = false;
        setFeedback(check.error, "error");
        guestNameInput?.focus();
        return;
      }
      savedGuestName = check.username;
      draftGuestName = savedGuestName;
      if (guestNameInput) guestNameInput.value = savedGuestName;
      saveGuestName(savedGuestName);
      options.onGuestNameChange(savedGuestName);
    }

    saved = { ...draft };
    saveLocalCustomization(saved);
    options.onChange(saved);

    const token = options.getToken();
    if (!token) {
      saving = false;
      setFeedback("Saved locally! Create a profile anytime to sync across devices.", "ok");
      return;
    }

    try {
      const res = await fetch("/api/profile/customization", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(saved),
      });
      const data = (await res.json().catch(() => null)) as
        | ProfileMeResponse
        | ProfileErrorResponse
        | null;

      if (!res.ok || !data || !data.ok) {
        setFeedback(
          (data && !data.ok ? data.error : null) ??
            "Saved locally, but could not sync to profile right now.",
          "error",
        );
        return;
      }

      saved = sanitizeCustomization(data.profile.customization);
      draft = { ...saved };
      saveLocalCustomization(saved);
      options.onChange(saved);
      setFeedback("Wrestler look saved to your profile!", "ok");
    } catch {
      setFeedback("Saved locally (offline — will stay on this device).", "ok");
    } finally {
      saving = false;
    }
  });

  syncSelectionUI();
  options.onChange(saved);
  options.onGuestNameChange(savedGuestName);

  return {
    getCustomization: () => saved,
    getGuestName: () => savedGuestName,
    applyFromProfile: (fromProfile) => {
      saved = sanitizeCustomization(fromProfile);
      draft = { ...saved };
      saveLocalCustomization(saved);
      syncSelectionUI();
      options.onChange(saved);
    },
    openModal,
    closeModal,
  };
}
