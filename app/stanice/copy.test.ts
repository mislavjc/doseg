import { describe, expect, it } from "vitest"

import type { StopLine } from "@/lib/generated/StopLine"
import type { StopPageData } from "@/lib/generated/StopPageData"
import { loadStopData } from "@/lib/stop-data"
import { SUSPENSIONS } from "@/lib/suspensions"

import {
  directionLabel,
  dosegCopy,
  introText,
  lineHeadway,
  lineModeNoun,
  stopDescription,
  stopTitle,
} from "./copy"
import { serviceCopy } from "./sections"

// ---------------------------------------------------------------------------
// lineHeadway()
// ---------------------------------------------------------------------------

describe("lineHeadway()", () => {
  it("returns null when both headway fields are null", () => {
    const line: Pick<
      StopLine,
      "peakRangeMin" | "peakHeadwayMin" | "allDayHeadwayMin"
    > = {
      peakRangeMin: null,
      peakHeadwayMin: null,
      allDayHeadwayMin: null,
    }
    expect(lineHeadway(line)).toBeNull()
  })

  it("uses peakRangeMin when present (range branch)", () => {
    const line: Pick<
      StopLine,
      "peakRangeMin" | "peakHeadwayMin" | "allDayHeadwayMin"
    > = {
      peakRangeMin: [5, 8],
      peakHeadwayMin: null,
      allDayHeadwayMin: null,
    }
    const result = lineHeadway(line)
    expect(result).not.toBeNull()
    expect(result!.startsWith("svakih ")).toBe(true)
    expect(result).toBe("svakih 5-8 min")
  })

  it("uses peakRangeMin equal range → single number", () => {
    const line: Pick<
      StopLine,
      "peakRangeMin" | "peakHeadwayMin" | "allDayHeadwayMin"
    > = {
      peakRangeMin: [7, 7],
      peakHeadwayMin: null,
      allDayHeadwayMin: null,
    }
    expect(lineHeadway(line)).toBe("svakih 7 min")
  })

  it("uses allDayHeadwayMin when peakRangeMin is null", () => {
    const line: Pick<
      StopLine,
      "peakRangeMin" | "peakHeadwayMin" | "allDayHeadwayMin"
    > = {
      peakRangeMin: null,
      peakHeadwayMin: null,
      allDayHeadwayMin: 7.4,
    }
    // Math.round(7.4) = 7
    expect(lineHeadway(line)).toBe("svakih 7 min")
  })

  it("rounds allDayHeadwayMin (7.6 → 8)", () => {
    const line: Pick<
      StopLine,
      "peakRangeMin" | "peakHeadwayMin" | "allDayHeadwayMin"
    > = {
      peakRangeMin: null,
      peakHeadwayMin: null,
      allDayHeadwayMin: 7.6,
    }
    expect(lineHeadway(line)).toBe("svakih 8 min")
  })
})

// ---------------------------------------------------------------------------
// lineModeNoun()
// ---------------------------------------------------------------------------

describe("lineModeNoun()", () => {
  it("tram → 'tramvaj'", () => {
    const line: Pick<StopLine, "mode"> = { mode: "tram" }
    expect(lineModeNoun(line)).toBe("tramvaj")
  })

  it("bus → 'autobus'", () => {
    const line: Pick<StopLine, "mode"> = { mode: "bus" }
    expect(lineModeNoun(line)).toBe("autobus")
  })
})

// ---------------------------------------------------------------------------
// dosegCopy()
// ---------------------------------------------------------------------------

// Minimal StopPageData with just the reach field
function makeStopData(reach?: {
  stations15: number
  stations30: number
  stations45: number
}): Pick<StopPageData, "reach"> {
  return {
    reach,
  }
}

describe("dosegCopy()", () => {
  it("returns null when reach is undefined", () => {
    expect(dosegCopy(makeStopData())).toBeNull()
  })

  it("stations30: 1 → hook contains '1 stanicu'", () => {
    const result = dosegCopy(
      makeStopData({ stations15: 1, stations30: 1, stations45: 3 })
    )
    expect(result).not.toBeNull()
    expect(result!.hook).toContain("1 stanicu")
  })

  it("stations30: 2 → hook contains '2 stanice'", () => {
    const result = dosegCopy(
      makeStopData({ stations15: 1, stations30: 2, stations45: 5 })
    )
    expect(result).not.toBeNull()
    expect(result!.hook).toContain("2 stanice")
  })

  it("stations30: 5 → hook contains '5 stanica'", () => {
    const result = dosegCopy(
      makeStopData({ stations15: 2, stations30: 5, stations45: 10 })
    )
    expect(result).not.toBeNull()
    expect(result!.hook).toContain("5 stanica")
  })

  it("hook starts with 'Za pola sata dosegneš'", () => {
    const result = dosegCopy(
      makeStopData({ stations15: 3, stations30: 8, stations45: 15 })
    )
    expect(result!.hook.startsWith("Za pola sata dosegneš")).toBe(true)
  })

  it("lede mentions all three time bands", () => {
    const result = dosegCopy(
      makeStopData({ stations15: 3, stations30: 8, stations45: 15 })
    )
    expect(result!.lede).toContain("15 minuta")
    expect(result!.lede).toContain("pola sata")
    expect(result!.lede).toContain("45 minuta")
  })

  it("stations15: 4 → lede contains '4 stanice' (paucal)", () => {
    const result = dosegCopy(
      makeStopData({ stations15: 4, stations30: 8, stations45: 20 })
    )
    expect(result!.lede).toContain("4 stanice")
  })

  it("stations45: 11 → lede contains '11 stanica' (11-14 exception)", () => {
    const result = dosegCopy(
      makeStopData({ stations15: 3, stations30: 7, stations45: 11 })
    )
    expect(result!.lede).toContain("11 stanica")
  })
})

// ---------------------------------------------------------------------------
// stopTitle()
// ---------------------------------------------------------------------------

function makeStopLines(
  name: string,
  tramLines: Array<string>,
  busLines: Array<string>
) {
  return {
    name,
    tramLines,
    busLines,
    lineCount: tramLines.length + busLines.length,
  }
}

describe("introText()", () => {
  it.each([
    [1, "staje jedna linija"],
    [2, "staju dvije linije"],
    [3, "staju tri linije"],
    [4, "staju četiri linije"],
    [5, "staje pet linija"],
    [12, "staje dvanaest linija"],
  ] as const)("agrees with a count of %i", (lineCount, phrase) => {
    const stop = loadStopData("arena-centar-novi-zagreb-zapad")!
    expect(introText({ ...stop, lineCount })).toContain(`Ovdje ${phrase}:`)
  })
})

describe("stopDescription()", () => {
  it("gives no times where the only line is one ZET has changed", () => {
    const only = loadStopData("arena-centar-novi-zagreb-zapad")!
    const on = (broj: string) => {
      const line = { ...only.lines[0], broj }
      return stopDescription({ ...only, lineCount: 1, lines: [line] })
    }
    const [{ broj }] = SUSPENSIONS
    expect(on("109")).toMatch(/radnim danom od/u)
    expect(on(broj)).not.toMatch(/svakih|od \d/u)
  })
})

describe("serviceCopy()", () => {
  it("hides times and reach by date where the only line is a changed one", () => {
    const stop = loadStopData("arena-centar-novi-zagreb-zapad")!
    const only = (broj: string) =>
      serviceCopy({ ...stop, lines: [{ ...stop.lines[0], broj }] })
    expect(only(SUSPENSIONS[0].broj)).toMatch(/service=suspended.*hidden/u)
    expect(only("109")).toBeUndefined()
  })
})

describe("stopTitle()", () => {
  it.each([
    ["arena-centar-novi-zagreb-zapad", "112 Lučko, 222 Jaruščica"],
    ["arena-centar-novi-zagreb-zapad-2", "112 Savski most, 222 Žitnjak"],
  ])("names the outbound buses at %s", (slug, directions) => {
    const stop = loadStopData(slug)!
    expect(stopTitle(stop)).toContain(`Arena centar: ZET ${directions}`)
    expect(directionLabel(stop)).toBeNull()
  })

  it("names the lines serving a small stop", () => {
    // @ts-expect-error partial type for testing
    expect(stopTitle(makeStopLines("Voltino", [], ["118"]))).toBe(
      "Voltino: bus 118, polasci i vozni red (ZET) | Doseg"
    )
  })

  it("lists trams first and counts the rest past four lines", () => {
    const hub = makeStopLines(
      "Kvaternikov trg",
      ["4", "7", "11", "12", "13"],
      ["201", "202"]
    )
    // @ts-expect-error partial type for testing
    expect(stopTitle(hub)).toBe(
      "Kvaternikov trg: tramvaj 4, 7, 11, 12 i još 3 linije, polasci i vozni red (ZET)"
    )
  })
})
