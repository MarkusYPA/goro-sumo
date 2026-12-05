export type MawashiId =
  | "crimson"
  | "cobalt"
  | "emerald"
  | "gold"
  | "plum"
  | "obsidian"
  | "sunset"
  | "sakura";

export type BodyTintId = "warm" | "fair" | "tan" | "bronze" | "deep" | "rosy";

export type TopknotId = "chonmage" | "oicho" | "shaved" | "wild";

export type HairColorId = "black" | "brown" | "blonde" | "ginger" | "gray";

export type EyeColorId = "dark" | "brown" | "blue" | "green" | "gray";

export interface WrestlerCustomization {
  mawashiId: MawashiId;
  bodyTintId: BodyTintId;
  topknotId: TopknotId;
  hairColorId: HairColorId;
  eyeColorId: EyeColorId;
}

export interface MawashiOption {
  id: MawashiId;
  label: string;
  color: string;
  trimColor?: string;
}

export interface BodyTintOption {
  id: BodyTintId;
  label: string;
  light: string;
  dark: string;
  shoulder: string;
}

export interface TopknotOption {
  id: TopknotId;
  label: string;
}

export interface HairColorOption {
  id: HairColorId;
  label: string;
  color: string;
}

export interface EyeColorOption {
  id: EyeColorId;
  label: string;
  color: string;
}

export interface ResolvedWrestlerVisuals {
  mawashiColor: string;
  mawashiTrimColor?: string;
  bodyLightColor: string;
  bodyDarkColor: string;
  shoulderColor: string;
  topknotStyle: TopknotId;
  hairColor: string;
  eyeColor: string;
}

export const MAWASHI_OPTIONS: readonly MawashiOption[] = Object.freeze([
  { id: "crimson", label: "Crimson", color: "#d9463e" },
  { id: "cobalt", label: "Cobalt", color: "#2563eb", trimColor: "#bfdbfe" },
  { id: "emerald", label: "Jade", color: "#059669", trimColor: "#a7f3d0" },
  { id: "gold", label: "Imperial Gold", color: "#d97706", trimColor: "#fef08a" },
  { id: "plum", label: "Royal Plum", color: "#7c3aed", trimColor: "#e9d5ff" },
  { id: "obsidian", label: "Obsidian", color: "#1e293b", trimColor: "#fbbf24" },
  { id: "sunset", label: "Persimmon", color: "#ea580c", trimColor: "#fed7aa" },
  { id: "sakura", label: "Sakura", color: "#db2777", trimColor: "#fbcfe8" },
]);

export const BODY_TINT_OPTIONS: readonly BodyTintOption[] = Object.freeze([
  { id: "warm", label: "Warm", light: "#fbd0b0", dark: "#e4a47a", shoulder: "#ebb18a" },
  { id: "fair", label: "Porcelain", light: "#fde2ce", dark: "#ebba99", shoulder: "#f2c8aa" },
  { id: "rosy", label: "Rosy", light: "#fcc8ba", dark: "#e29886", shoulder: "#eba896" },
  { id: "tan", label: "Sunlit", light: "#eeb98d", dark: "#cf8e5a", shoulder: "#da9f6e" },
  { id: "bronze", label: "Bronze", light: "#d69666", dark: "#ad6b3c", shoulder: "#bc7c4e" },
  { id: "deep", label: "Mahogany", light: "#ab6d47", dark: "#7d4829", shoulder: "#915836" },
]);

export const TOPKNOT_OPTIONS: readonly TopknotOption[] = Object.freeze([
  { id: "chonmage", label: "Chonmage" },
  { id: "oicho", label: "Oicho Fan" },
  { id: "wild", label: "Wild Mane" },
  { id: "shaved", label: "Smooth" },
]);

export const HAIR_COLOR_OPTIONS: readonly HairColorOption[] = Object.freeze([
  { id: "black", label: "Black", color: "#1f1a17" },
  { id: "brown", label: "Brown", color: "#5c3b24" },
  { id: "blonde", label: "Blonde", color: "#bfa06a" },
  { id: "ginger", label: "Ginger", color: "#9c4d28" },
  { id: "gray", label: "Gray", color: "#8a9099" },
]);

export const EYE_COLOR_OPTIONS: readonly EyeColorOption[] = Object.freeze([
  { id: "dark", label: "Dark", color: "#231b17" },
  { id: "brown", label: "Brown", color: "#6e4427" },
  { id: "blue", label: "Blue", color: "#2c6aa8" },
  { id: "green", label: "Green", color: "#2f784c" },
  { id: "gray", label: "Gray", color: "#5c6975" },
]);

export const DEFAULT_CUSTOMIZATION: Readonly<WrestlerCustomization> = Object.freeze({
  mawashiId: "crimson",
  bodyTintId: "warm",
  topknotId: "chonmage",
  hairColorId: "black",
  eyeColorId: "dark",
});

const MAWASHI_MAP = new Map<string, MawashiOption>(MAWASHI_OPTIONS.map((o) => [o.id, o]));
const BODY_TINT_MAP = new Map<string, BodyTintOption>(BODY_TINT_OPTIONS.map((o) => [o.id, o]));
const TOPKNOT_SET = new Set<string>(TOPKNOT_OPTIONS.map((o) => o.id));
const HAIR_COLOR_MAP = new Map<string, HairColorOption>(
  HAIR_COLOR_OPTIONS.map((o) => [o.id, o]),
);
const EYE_COLOR_MAP = new Map<string, EyeColorOption>(
  EYE_COLOR_OPTIONS.map((o) => [o.id, o]),
);

/**
 * Sanitize untrusted input into a guaranteed-valid WrestlerCustomization object.
 */
export function sanitizeCustomization(raw: unknown): WrestlerCustomization {
  const input =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const mawashiId =
    typeof input.mawashiId === "string" && MAWASHI_MAP.has(input.mawashiId)
      ? (input.mawashiId as MawashiId)
      : DEFAULT_CUSTOMIZATION.mawashiId;

  const bodyTintId =
    typeof input.bodyTintId === "string" && BODY_TINT_MAP.has(input.bodyTintId)
      ? (input.bodyTintId as BodyTintId)
      : DEFAULT_CUSTOMIZATION.bodyTintId;

  const topknotId =
    typeof input.topknotId === "string" && TOPKNOT_SET.has(input.topknotId)
      ? (input.topknotId as TopknotId)
      : DEFAULT_CUSTOMIZATION.topknotId;

  const hairColorId =
    typeof input.hairColorId === "string" && HAIR_COLOR_MAP.has(input.hairColorId)
      ? (input.hairColorId as HairColorId)
      : DEFAULT_CUSTOMIZATION.hairColorId;

  const eyeColorId =
    typeof input.eyeColorId === "string" && EYE_COLOR_MAP.has(input.eyeColorId)
      ? (input.eyeColorId as EyeColorId)
      : DEFAULT_CUSTOMIZATION.eyeColorId;

  return {
    mawashiId,
    bodyTintId,
    topknotId,
    hairColorId,
    eyeColorId,
  };
}

/**
 * Resolve customization IDs into concrete renderer colors and styles.
 */
export function resolveWrestlerVisuals(
  customization: WrestlerCustomization,
): ResolvedWrestlerVisuals {
  const mawashi = MAWASHI_MAP.get(customization.mawashiId) ?? MAWASHI_OPTIONS[0];
  const bodyTint = BODY_TINT_MAP.get(customization.bodyTintId) ?? BODY_TINT_OPTIONS[0];
  const hair = HAIR_COLOR_MAP.get(customization.hairColorId) ?? HAIR_COLOR_OPTIONS[0];
  const eye = EYE_COLOR_MAP.get(customization.eyeColorId) ?? EYE_COLOR_OPTIONS[0];

  return {
    mawashiColor: mawashi.color,
    mawashiTrimColor: mawashi.trimColor,
    bodyLightColor: bodyTint.light,
    bodyDarkColor: bodyTint.dark,
    shoulderColor: bodyTint.shoulder,
    topknotStyle: customization.topknotId,
    hairColor: hair.color,
    eyeColor: eye.color,
  };
}

/**
 * Generate a fun random customization using an optional RNG.
 */
export function randomizeCustomization(rng: () => number = Math.random): WrestlerCustomization {
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];
  return {
    mawashiId: pick(MAWASHI_OPTIONS).id,
    bodyTintId: pick(BODY_TINT_OPTIONS).id,
    topknotId: pick(TOPKNOT_OPTIONS).id,
    hairColorId: pick(HAIR_COLOR_OPTIONS).id,
    eyeColorId: pick(EYE_COLOR_OPTIONS).id,
  };
}
