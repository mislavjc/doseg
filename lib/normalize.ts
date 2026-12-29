/**
 * Diacritic-insensitive lowercase for Croatian substring matching — one
 * implementation so "Zapruđe"/"zaprude" agree everywhere. đ needs the
 * explicit map (no NFD decomposition).
 */
export const norm = (s: string) =>
  s
    .toLowerCase()
    .replaceAll("đ", "d")
    .normalize("NFD")
    .replaceAll(/[\u0300-\u036F]/gu, "")

/** norm() for matching what someone typed: "dj" stands for đ on a keyboard
 * without it. Not for slugs, where "dječji" must keep its j. */
export const searchKey = (s: string) => norm(s).replaceAll("dj", "d")
