import { describe, expect, test } from "bun:test"
import {
  continentCountries,
  continentTally,
  continents,
  countries,
  searchCountries,
  toggleMark,
  worldPercent,
  worldTally,
} from "./index"

describe("dataset", () => {
  test("195 countries: UN 193 + Vatican City + Palestine, plus Antarctica as a place", () => {
    expect(countries.filter((c) => c.status === "un-member")).toHaveLength(193)
    expect(
      countries
        .filter((c) => c.status === "observer")
        .map((c) => c.code)
        .toSorted(),
    ).toEqual(["PS", "VA"])
    expect(countries.filter((c) => c.status === "territory").map((c) => c.code)).toEqual(["AQ"])
  })

  test("codes and numerics are unique", () => {
    expect(new Set(countries.map((c) => c.code)).size).toBe(countries.length)
    expect(new Set(countries.map((c) => c.numeric)).size).toBe(countries.length)
  })

  test("continent sizes under 195", () => {
    const sizes = Object.fromEntries(continents.map((k) => [k, continentCountries(k, "195").length]))
    expect(sizes).toEqual({
      europe: 44,
      asia: 48,
      africa: 54,
      "north-america": 23,
      "south-america": 12,
      oceania: 14,
      antarctica: 1,
    })
  })

  test("UN 193 drops Vatican City from Europe and Palestine from Asia", () => {
    expect(continentCountries("europe", "193")).toHaveLength(43)
    expect(continentCountries("asia", "193")).toHaveLength(47)
  })
})

describe("marks", () => {
  test("tap the selected option again to unmark", () => {
    const once = toggleMark({}, "FR", "visited")
    expect(once).toEqual({ FR: "visited" })
    expect(toggleMark(once, "FR", "visited")).toEqual({})
  })

  test("tap the other option to switch", () => {
    expect(toggleMark({ FR: "visited" }, "FR", "wishlist")).toEqual({ FR: "wishlist" })
  })
})

describe("counting", () => {
  const marks = { FR: "visited", VA: "visited", IT: "wishlist", AQ: "visited" } as const

  test("world count follows the chosen list and never counts Antarctica", () => {
    expect(worldTally(marks, "195")).toEqual({ visited: 2, wishlist: 1, total: 195 })
    expect(worldTally(marks, "193")).toEqual({ visited: 1, wishlist: 1, total: 193 })
  })

  test("Antarctica fills its own ring", () => {
    expect(continentTally("antarctica", marks, "195")).toEqual({ visited: 1, wishlist: 0, total: 1 })
  })

  test("percent rounds down", () => {
    expect(worldPercent({}, "195")).toBe(0)
    const all = Object.fromEntries(countries.map((c) => [c.code, "visited" as const]))
    expect(worldPercent(all, "195")).toBe(100)
    const { VA: _, ...allButOne } = all
    expect(worldPercent(allButOne, "195")).toBe(99)
  })
})

describe("search", () => {
  test("prefix first, accents folded", () => {
    expect(searchCountries("mon").map((c) => c.name)).toEqual(["Monaco", "Mongolia", "Montenegro"])
    expect(searchCountries("cote")[0]?.code).toBe("CI")
    expect(searchCountries("  ")).toEqual([])
  })
})
