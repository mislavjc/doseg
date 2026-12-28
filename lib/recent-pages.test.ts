import { describe, expect, it } from "vitest"

import { parseRecents, withRecent } from "./recent-pages"

const page = (n: number) => ({ href: `/linije/${n}`, label: `Linija ${n}` })

describe("recent pages", () => {
  it("puts a reopened page first without repeating it", () => {
    expect(withRecent([page(1), page(2)], page(2))).toEqual([page(2), page(1)])
  })

  it("keeps the four newest", () => {
    expect(
      withRecent([page(1), page(2), page(3), page(4)], page(5)).map(
        (r) => r.href
      )
    ).toEqual(["/linije/5", "/linije/1", "/linije/2", "/linije/3"])
  })

  it("reads damaged storage as no history", () => {
    expect(parseRecents("")).toEqual([])
    expect(parseRecents("{oops")).toEqual([])
    expect(parseRecents('[{"href":1}, null]')).toEqual([])
  })
})
