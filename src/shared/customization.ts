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

export type HeadbandId = "none" | "white" | "red" | "gold" | "navy" | "emerald";

export type TitleId =
  | "rookie"
  | "mochi"
  | "tornado"
  | "iron-belly"
  | "dohyo-king"
  | "salt-shaker"
  | "belt-snatcher"
  | "yokozuna";

export interface WrestlerCustomization {
  mawashiId: MawashiId;
  bodyTintId: BodyTintId;
  topknotId: TopknotId;
  headbandId: HeadbandId;
  titleId: TitleId;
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

export interface HeadbandOption {
  id: HeadbandId;
  label: string;
  color: string | null;
}

export interface TitleOption {
  id: TitleId;
  label: string;
}

export interface ResolvedWrestlerVisuals {
  mawashiColor: string;
  mawashiTrimColor?: string;
  bodyLightColor: string;
  bodyDarkColor: string;
  shoulderColor: string;
  topknotStyle: TopknotId;
  headbandColor?: string;
  titleLabel: string;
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

export const HEADBAND_OPTIONS: readonly HeadbandOption[] = Object.freeze([
  { id: "none", label: "None", color: null },
  { id: "white", label: "White", color: "#f8fafc" },
  { id: "red", label: "Crimson", color: "#ef4444" },
  { id: "gold", label: "Gold", color: "#fbbf24" },
  { id: "navy", label: "Indigo", color: "#1d4ed8" },
  { id: "emerald", label: "Jade", color: "#10b981" },
]);

export const TITLE_OPTIONS: readonly TitleOption[] = Object.freeze([
  { id: "rookie", label: "Dohyo Rookie" },
  { id: "mochi", label: "Mochi Crusher" },
  { id: "tornado", label: "Spin Tornado" },
  { id: "iron-belly", label: "Iron Belly" },
  { id: "dohyo-king", label: "Dohyo King" },
  { id: "salt-shaker", label: "Salt Shaker" },
  { id: "belt-snatcher", label: "Belt Snatcher" },
  { id: "yokozuna", label: "Grand Yokozuna" },
]);

export const DEFAULT_CUSTOMIZATION: Readonly<WrestlerCustomization> = Object.freeze({
  mawashiId: "crimson",
  bodyTintId: "warm",
  topknotId: "chonmage",
  headbandId: "none",
  titleId: "rookie",
});

const MAWASHI_MAP = new Map<string, MawashiOption>(MAWASHI_OPTIONS.map((o) => [o.id, o]));
const BODY_TINT_MAP = new Map<string, BodyTintOption>(BODY_TINT_OPTIONS.map((o) => [o.id, o]));
const TOPKNOT_SET = new Set<string>(TOPKNOT_OPTIONS.map((o) => o.id));
const HEADBAND_MAP = new Map<string, HeadbandOption>(HEADBAND_OPTIONS.map((o) => [o.id, o]));
const TITLE_MAP = new Map<string, TitleOption>(TITLE_OPTIONS.map((o) => [o.id, o]));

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

  const headbandId =
    typeof input.headbandId === "string" && HEADBAND_MAP.has(input.headbandId)
      ? (input.headbandId as HeadbandId)
      : DEFAULT_CUSTOMIZATION.headbandId;

  const titleId =
    typeof input.titleId === "string" && TITLE_MAP.has(input.titleId)
      ? (input.titleId as TitleId)
      : DEFAULT_CUSTOMIZATION.titleId;

  return {
    mawashiId,
    bodyTintId,
    topknotId,
    headbandId,
    titleId,
  };
}

/**
 * Resolve customization IDs into concrete renderer colors and labels.
 */
export function resolveWrestlerVisuals(
  customization: WrestlerCustomization,
): ResolvedWrestlerVisuals {
  const mawashi = MAWASHI_MAP.get(customization.mawashiId) ?? MAWASHI_OPTIONS[0];
  const bodyTint = BODY_TINT_MAP.get(customization.bodyTintId) ?? BODY_TINT_OPTIONS[0];
  const headband = HEADBAND_MAP.get(customization.headbandId) ?? HEADBAND_OPTIONS[0];
  const title = TITLE_MAP.get(customization.titleId) ?? TITLE_OPTIONS[0];

  return {
    mawashiColor: mawashi.color,
    mawashiTrimColor: mawashi.trimColor,
    bodyLightColor: bodyTint.light,
    bodyDarkColor: bodyTint.dark,
    shoulderColor: bodyTint.shoulder,
    topknotStyle: customization.topknotId,
    headbandColor: headband.color ?? undefined,
    titleLabel: title.label,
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
    headbandId: pick(HEADBAND_OPTIONS).id,
    titleId: pick(TITLE_OPTIONS).id,
  };
}
