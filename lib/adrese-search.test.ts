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
})
