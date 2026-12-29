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

export const searchWords = (s: string) =>
  searchKey(s)
    .split(/[^a-z0-9]+/u)
    .filter(Boolean)

/** Every typed word starts a word of the name, in any order: "trg jelacic"
 * finds "Trg bana J. Jelačića". */
export const matchesWords = (name: Array<string>, query: Array<string>) =>
  query.every((q) => name.some((word) => word.startsWith(q)))
