import {
  BODY_TINT_OPTIONS,
  HEADBAND_OPTIONS,
  MAWASHI_OPTIONS,
  TITLE_OPTIONS,
  TOPKNOT_OPTIONS,
  randomizeCustomization,
  resolveWrestlerVisuals,
  sanitizeCustomization,
  type WrestlerCustomization,
} from "../shared/customization";
import type { ProfileErrorResponse, ProfileMeResponse } from "../shared/profile";
import { drawWrestlerPreview } from "./renderer";

const CUSTOMIZATION_STORAGE_KEY = "sumo-superdash:customization";

export interface CustomizeController {
  getCustomization: () => WrestlerCustomization;
  applyFromProfile: (customization: WrestlerCustomization) => void;
  openModal: () => void;
  closeModal: () => void;
}

export function loadLocalCustomization(): WrestlerCustomization {
  try {
    const raw = window.localStorage.getItem(CUSTOMIZATION_STORAGE_KEY);
    if (raw) {
      return sanitizeCustomization(JSON.parse(raw));
    }
  } catch {
    // Ignore storage failures.
  }
  return sanitizeCustomization(null);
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

export function setupCustomizeUI(options: {
  getToken: () => string | null;
  getDisplayName: () => string;
  onChange: (customization: WrestlerCustomization) => void;
}): CustomizeController {
  const openBtn = document.getElementById("customize-btn");
  const profileOpenBtn = document.getElementById("profile-customize-btn");
  const modal = document.getElementById("customize-modal");
  const closeBtn = document.getElementById("customize-close");
  const previewCanvas = document.getElementById(
    "customize-preview",
  ) as HTMLCanvasElement | null;
  const previewNameEl = document.getElementById("customize-preview-name");
  const previewTitleEl = document.getElementById("customize-preview-title");
  const feedbackEl = document.getElementById("customize-feedback");

  const mawashiRow = document.getElementById("custom-mawashi-row");
  const tintRow = document.getElementById("custom-tint-row");
  const topknotRow = document.getElementById("custom-topknot-row");
  const headbandRow = document.getElementById("custom-headband-row");
  const titleRow = document.getElementById("custom-title-row");

  const randomBtn = document.getElementById("customize-random-btn");
  const saveBtn = document.getElementById("customize-save-btn");

  let saved: WrestlerCustomization = loadLocalCustomization();
  let draft: WrestlerCustomization = { ...saved };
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
    headband: new Map<string, HTMLButtonElement>(),
    title: new Map<string, HTMLButtonElement>(),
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
    for (const [id, btn] of swatchButtons.headband) {
      const active = id === draft.headbandId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    for (const [id, btn] of swatchButtons.title) {
      const active = id === draft.titleId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }

    const visuals = resolveWrestlerVisuals(draft);
    if (previewNameEl) previewNameEl.textContent = options.getDisplayName();
    if (previewTitleEl) previewTitleEl.textContent = visuals.titleLabel;
  };

  const applyDraft = (next: WrestlerCustomization): void => {
    draft = { ...next };
    syncSelectionUI();
    options.onChange(draft);
  };

  // Build option rows once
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

  if (headbandRow) {
    for (const opt of HEADBAND_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-pill";
      if (opt.color) {
        const dot = document.createElement("span");
        dot.className = "pill-dot";
        dot.style.background = opt.color;
        btn.appendChild(dot);
      }
      btn.appendChild(document.createTextNode(opt.label));
      btn.addEventListener("click", () => applyDraft({ ...draft, headbandId: opt.id }));
      headbandRow.appendChild(btn);
      swatchButtons.headband.set(opt.id, btn);
    }
  }

  if (titleRow) {
    for (const opt of TITLE_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-pill";
      btn.textContent = opt.label;
      btn.addEventListener("click", () => applyDraft({ ...draft, titleId: opt.id }));
      titleRow.appendChild(btn);
      swatchButtons.title.set(opt.id, btn);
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
    setFeedback(null);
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
    // Revert unsaved preview changes if closed without saving
    draft = { ...saved };
    options.onChange(saved);
  };

  openBtn?.addEventListener("click", openModal);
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

  randomBtn?.addEventListener("click", () => {
    applyDraft(randomizeCustomization());
    setFeedback(null);
  });

  saveBtn?.addEventListener("click", async () => {
    if (saving) return;
    saving = true;
    setFeedback(null);

    saved = { ...draft };
    saveLocalCustomization(saved);
    options.onChange(saved);

    const token = options.getToken();
    if (!token) {
      saving = false;
      setFeedback("Saved locally! Claim a username anytime to sync across devices.", "ok");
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

  return {
    getCustomization: () => saved,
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
