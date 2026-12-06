/**
 * Authentic sumo ring name (shikona) generator built from classic Japanese sumo name parts.
 * Pure, deterministic TypeScript (zero DOM or Cloudflare dependencies).
 */

export const SHIKONA_PREFIXES: readonly string[] = Object.freeze([
  "Asa",
  "Taka",
  "Waka",
  "Koto",
  "Fuji",
  "Chiyo",
  "Hoku",
  "Kuro",
  "Aki",
  "Haru",
  "Tama",
  "Teru",
  "Kiri",
  "Tochi",
  "Mochi",
  "Sora",
  "Hana",
  "Oki",
  "Riku",
  "Kaze",
  "Yuki",
  "Matsu",
  "Take",
  "Koma",
  "Shiro",
  "Tora",
  "Iwa",
  "Hoshi",
]);

/** Classic shikona endings joined directly to the prefix (e.g. Asayama, Takakaze, Fujizan). */
export const SHIKONA_DIRECT_SUFFIXES: readonly string[] = Object.freeze([
  "yama",
  "kaze",
  "shima",
  "zan",
  "ryu",
  "umi",
  "fuji",
  "maru",
  "kawa",
  "nami",
  "shio",
  "tani",
  "mori",
  "waka",
  "hana",
  "sato",
  "mine",
  "saki",
  "sho",
  "nishiki",
]);

/** Shikona endings that flow naturally after the possessive "no" (e.g. Asanoyama, Kotonoryu). */
export const SHIKONA_NO_SUFFIXES: readonly string[] = Object.freeze([
  "yama",
  "kaze",
  "shima",
  "ryu",
  "umi",
  "fuji",
  "kawa",
  "nami",
  "shio",
  "tani",
  "mori",
  "waka",
  "hana",
  "sato",
  "mine",
  "sho",
]);

/** Probability of inserting "no" between prefix and suffix. */
export const SHIKONA_NO_CHANCE = 0.36;

function pickFrom<T>(items: readonly T[], rng: () => number): T {
  const idx = Math.floor(rng() * items.length) % items.length;
  return items[idx < 0 ? 0 : idx];
}

/**
 * Generate a sumo shikona (6–12 characters, always valid as a Sumo Superdash display name).
 * Pass `avoid` (e.g. current name) when re-rolling so the player always gets a fresh name.
 */
export function generateShikona(
  rng: () => number = Math.random,
  options: { avoid?: string } = {},
): string {
  const avoidLower = options.avoid?.trim().toLowerCase();

  for (let attempt = 0; attempt < 16; attempt++) {
    const prefix = pickFrom(SHIKONA_PREFIXES, rng);
    const useNo = rng() < SHIKONA_NO_CHANCE;
    const suffixPool = useNo ? SHIKONA_NO_SUFFIXES : SHIKONA_DIRECT_SUFFIXES;
    const suffix = pickFrom(suffixPool, rng);

    // Avoid redundant doubles like Kazekaze, Fujifuji, Wakanowaka
    if (prefix.toLowerCase() === suffix.toLowerCase()) {
      continue;
    }

    const candidate = useNo ? `${prefix}no${suffix}` : `${prefix}${suffix}`;
    if (avoidLower && candidate.toLowerCase() === avoidLower) {
      continue;
    }

    return candidate;
  }

  return "Asanoyama";
}
