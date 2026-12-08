import { countries } from "./countries"
import type { Country } from "./types"

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replaceAll(/[\u0300-\u036f]/g, "")
    .toLowerCase()

/** Name prefix matches first, then matches at the start of a later word ("korea"). */
export function searchCountries(query: string): Country[] {
  const q = fold(query.trim())
  if (q === "") return []
  const rank = (c: Country) => {
    const name = fold(c.name)
    if (name.startsWith(q)) return 0
    return name.split(/[\s-]/).some((w) => w.startsWith(q)) ? 1 : 2
  }
  return countries
    .map((c) => ({ c, r: rank(c) }))
    .filter(({ r }) => r < 2)
    .toSorted((a, b) => a.r - b.r)
    .map(({ c }) => c)
}
