import { describe, expect, it } from "vitest"

import { searchAdrese } from "./adrese-search"

describe("searchAdrese()", () => {
  it("finds a house number without diacritics or the full street name", () => {
    expect(searchAdrese("savska 25")[0]).toMatchObject({
      label: "Savska cesta 25",
      kind: "adresa",
    })
  })

  it("falls back to the street when the number does not exist", () => {
    expect(searchAdrese("ilica 99999")[0]).toMatchObject({
      label: "Ilica",
      kind: "ulica",
    })
  })

  it("puts a street with the typed word before one with a similar stem", () => {
    expect(searchAdrese("trešnjevka").map((h) => [h.label, h.loose])).toEqual([
      ["Park Stara Trešnjevka", false],
      ["Trešnjevac", true],
      ["Trešnjevački trg", true],
    ])
  })

  it.each([
    ["Ilica 10, Zagreb", "Ilica 10"],
    ["ilica 10 zagreb", "Ilica 10"],
    ["Ilica 10, 10000 Zagreb", "Ilica 10"],
    ["Ilica br. 10", "Ilica 10"],
    ["Ilica, 10", "Ilica 10"],
    ["Bogdanovačka ulica 8/1", "Bogdanovačka ulica 8/1"],
    ["Medjimurska ulica 20", "Međimurska ulica 20"],
    ["ulica 24. prosinca 12", "Ulica 24. prosinca 12"],
    ["Ulica 9. maja", "Ulica 9. maja"],
    ["Ilica, Zagreb", "Ilica"],
  ])("finds %s", (query, label) => {
    expect(searchAdrese(query)[0]?.label).toBe(label)
  })
})
