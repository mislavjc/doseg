import { describe, expect, it } from "vitest"

import { directHit, findLines } from "./find-lines"
import type { DirectoryLine } from "./find-lines"

const line = (broj: string, a: string, b: string): DirectoryLine => ({
  broj,
  terminals: [a, b],
  fact: { unit: "10 min" },
})
const LINES = [
  line("1", "Zapadni kolodvor", "Borongaj"),
  line("6", "Črnomerec", "Sopot"),
  line("14", "Mihaljevac", "Zapruđe"),
  line("109", "Črnomerec", "Dugave"),
  line("150", "Garaža Tuškanac", "Trg bana J. Jelačića"),
  line("201", "Kaptol", "Kvaternikov trg"),
]
const STOPS = new Map([
  ["14", ["Mihaljevac", "Sopot", "Zapruđe"]],
  ["109", ["Črnomerec", "Sopot", "Autobusni kolodvor", "Dugave"]],
])
const find = (query: string, stops: typeof STOPS | null = STOPS) =>
  findLines(LINES, stops, query)
const numbers = (query: string) => find(query)?.map((m) => m.line.broj)

describe("findLines", () => {
  it("puts the exact number before longer ones", () => {
    expect(numbers("1")).toEqual(["1", "14", "109", "150"])
  })

  it("reads a number the way people search for it", () => {
    for (const query of [
      "109",
      "zet 109",
      "bus 109 stanice",
      "109 vozni red",
    ]) {
      expect(numbers(query)).toEqual(["109"])
    }
  })

  it("lists lines ending at a place before lines passing through it", () => {
    expect(find("sopot")).toEqual([
      { line: LINES[1] },
      { line: LINES[2], stop: "Sopot" },
      { line: LINES[3], stop: "Sopot" },
    ])
  })

  it("ignores diacritics and skipped words", () => {
    expect(numbers("zaprude")).toEqual(["14"])
    expect(numbers("zaprudje")).toEqual(["14"])
    expect(numbers("trg jelacic")).toEqual(["150"])
  })

  it("knows the colloquial name of a square", () => {
    expect(numbers("Kvatrić")).toEqual(["201"])
  })

  it("keeps the directory until the query names something", () => {
    expect(find("")).toBeNull()
    expect(find("tramvaj")).toBeNull()
    expect(find("xyz")).toEqual([])
    expect(numbers("autobus")).toEqual(["109"])
  })

  it("finds end stops before stop names have loaded", () => {
    expect(find("sopot", null)).toEqual([{ line: LINES[1] }])
  })
})

describe("directHit", () => {
  it.each([
    ["zet 1", "1"],
    ["dugave", "109"],
    ["10", "109"],
    ["sopot", null],
    ["xyz", null],
  ])("%s opens %s", (query, broj) => {
    expect(directHit(findLines(LINES, STOPS, query)!, query)).toBe(broj)
  })
})
