import { countries } from "./countries"
import type { Continent, Country, CountList, Marks } from "./types"

export function inList(country: Country, list: CountList): boolean {
  return country.status === "un-member" || (list === "195" && country.status === "observer")
}

/** Countries a continent ring counts: the list's countries there, or Antarctica itself. */
export function continentCountries(continent: Continent, list: CountList): Country[] {
  return countries.filter(
    (c) => c.continent === continent && (continent === "antarctica" || inList(c, list)),
  )
}

export type Tally = { visited: number; wishlist: number; total: number }

function tally(pool: Country[], marks: Marks): Tally {
  let visited = 0
  let wishlist = 0
  for (const c of pool) {
    if (marks[c.code] === "visited") visited += 1
    else if (marks[c.code] === "wishlist") wishlist += 1
  }
  return { visited, wishlist, total: pool.length }
}

export function worldTally(marks: Marks, list: CountList): Tally {
  return tally(
    countries.filter((c) => inList(c, list)),
    marks,
  )
}

export function continentTally(continent: Continent, marks: Marks, list: CountList): Tally {
  return tally(continentCountries(continent, list), marks)
}

/** Whole percent of the world visited, rounded down so 194 of 195 never reads 100. */
export function worldPercent(marks: Marks, list: CountList): number {
  const { visited, total } = worldTally(marks, list)
  return Math.floor((visited / total) * 100)
}
