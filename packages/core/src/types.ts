export const continents = [
  "europe",
  "asia",
  "africa",
  "north-america",
  "south-america",
  "oceania",
  "antarctica",
] as const

export type Continent = (typeof continents)[number]

/** UN member, UN observer state (Vatican City, Palestine), or a markable place outside every list (Antarctica). */
export type CountryStatus = "un-member" | "observer" | "territory"

export type Country = {
  /** ISO 3166-1 alpha-2. */
  code: string
  /** ISO 3166-1 numeric, the key Natural Earth geometry joins on. */
  numeric: string
  name: string
  continent: Continent
  status: CountryStatus
}

export type Mark = "visited" | "wishlist"

export type Marks = Readonly<Record<string, Mark>>

/** 195 = UN 193 + Vatican City + Palestine; 193 = UN members only. */
export type CountList = "195" | "193"
