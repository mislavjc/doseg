import { describe, expect, it } from "vitest"

import {
  clockTime,
  departureTerminals,
  downstreamTerminal,
  introText,
  lineMetaDescription,
  lineTitle,
  numberWord,
  numberWordF,
  nightAnswer,
  peakRange,
  plural,
  routeName,
  serviceHistogram,
  serviceSpan,
  unevenPeakText,
} from "./copy"
import { pinnedLine } from "./pinned-line"
import { buildFaq, frekvencijaCopy } from "./sections"

it("distinguishes the Iver origin from the 269 route name", () => {
  const data = pinnedLine("269")
  expect(departureTerminals(data)).toEqual(["Borongaj", "Iver"])
  expect(downstreamTerminal(data, 1)).toMatchObject({
    name: "Sesvetski Kraljevec",
    offsetMin: 6,
  })
  expect(lineTitle(data)).toContain("Borongaj - Sesvetski Kraljevec (Iver)")
  expect(routeName(data.terminals)).toBe("Borongaj - Sesvetski Kraljevec")
})

// ---------------------------------------------------------------------------
// plural() — Croatian paukal / genitive rules
// ---------------------------------------------------------------------------

describe("plural()", () => {
  describe("with 'minuta/minute/minuta'", () => {
    // Singular (last digit 1), paucal (2-4), genitive plural (0, 5+),
    // with the 11-14 exception and its recurrence at 111-114.
    it.each([
      [0, "minuta"],
      [1, "minuta"],
      [2, "minute"],
      [3, "minute"],
      [4, "minute"],
      [5, "minuta"],
      [6, "minuta"],
      [12, "minuta"],
      [13, "minuta"],
      [14, "minuta"],
      [21, "minuta"],
      [22, "minute"],
      [101, "minuta"],
      [102, "minute"],
      [111, "minuta"],
    ])("%i minuta → %s", (n, expected) => {
      expect(plural(n, "minuta", "minute", "minuta")).toBe(expected)
    })

    // The regression sentinel, kept as a named test: 11 must NOT take the
    // singular even though its last digit is 1.
    it("11 → genitive plural (11-14 exception)", () => {
      expect(plural(11, "minuta", "minute", "minuta")).toBe("minuta")
    })
  })

  describe("with 'polazak/polaska/polazaka'", () => {
    it("1 → singular", () => {
      expect(plural(1, "polazak", "polaska", "polazaka")).toBe("polazak")
    })
    it("2 → paucal", () => {
      expect(plural(2, "polazak", "polaska", "polazaka")).toBe("polaska")
    })
    it("5 → genitive plural", () => {
      expect(plural(5, "polazak", "polaska", "polazaka")).toBe("polazaka")
    })
    it("11 → genitive plural (exception)", () => {
      expect(plural(11, "polazak", "polaska", "polazaka")).toBe("polazaka")
    })
    it("14 → genitive plural (exception)", () => {
      expect(plural(14, "polazak", "polaska", "polazaka")).toBe("polazaka")
    })
    it("21 → singular", () => {
      expect(plural(21, "polazak", "polaska", "polazaka")).toBe("polazak")
    })
  })

  describe("with 'stanicu/stanice/stanica'", () => {
    it("1 → stanicu", () => {
      expect(plural(1, "stanicu", "stanice", "stanica")).toBe("stanicu")
    })
    it("2 → stanice", () => {
      expect(plural(2, "stanicu", "stanice", "stanica")).toBe("stanice")
    })
    it("5 → stanica", () => {
      expect(plural(5, "stanicu", "stanice", "stanica")).toBe("stanica")
    })
    it("11 → stanica (exception)", () => {
      expect(plural(11, "stanicu", "stanice", "stanica")).toBe("stanica")
    })
  })
})

// ---------------------------------------------------------------------------
// numberWord() and numberWordF()
// ---------------------------------------------------------------------------

describe("numberWord()", () => {
  it("0 → 'nula'", () => expect(numberWord(0)).toBe("nula"))
  it("1 → 'jedan' (masculine)", () => expect(numberWord(1)).toBe("jedan"))
  it("2 → 'dva' (masculine)", () => expect(numberWord(2)).toBe("dva"))
  it("3 → 'tri'", () => expect(numberWord(3)).toBe("tri"))
  it("4 → 'četiri'", () => expect(numberWord(4)).toBe("četiri"))
  it("5 → 'pet'", () => expect(numberWord(5)).toBe("pet"))
  it("10 → 'deset'", () => expect(numberWord(10)).toBe("deset"))
  it("20 → 'dvadeset'", () => expect(numberWord(20)).toBe("dvadeset"))
  it("21 → '21' (beyond word list)", () => expect(numberWord(21)).toBe("21"))
  it("100 → '100' (beyond word list)", () =>
    expect(numberWord(100)).toBe("100"))
})

describe("numberWordF()", () => {
  it("0 → 'nula'", () => expect(numberWordF(0)).toBe("nula"))
  it("1 → 'jedna' (feminine differs)", () =>
    expect(numberWordF(1)).toBe("jedna"))
  it("2 → 'dvije' (feminine differs)", () =>
    expect(numberWordF(2)).toBe("dvije"))
  it("3 → 'tri' (same as masculine)", () => expect(numberWordF(3)).toBe("tri"))
  it("10 → 'deset'", () => expect(numberWordF(10)).toBe("deset"))
  it("21 → '21' (beyond word list)", () => expect(numberWordF(21)).toBe("21"))
})

// ---------------------------------------------------------------------------
// clockTime()
// ---------------------------------------------------------------------------

describe("clockTime()", () => {
  it('"04:55" → "4:55"', () => expect(clockTime("04:55")).toBe("4:55"))
  it('"24:11" → "0:11" (GTFS past-midnight wraps)', () => {
    expect(clockTime("24:11")).toBe("0:11")
  })
  it('"00:00" → "0:00"', () => expect(clockTime("00:00")).toBe("0:00"))
  it('"12:05" → "12:05"', () => expect(clockTime("12:05")).toBe("12:05"))
  it("invalid string passes through", () => {
    expect(clockTime("bad")).toBe("bad")
  })
})

// ---------------------------------------------------------------------------
// peakRange() — using minimal synthetic LinePageData
// ---------------------------------------------------------------------------

type MinimalLinePageData = {
  timetable: {
    radniDan: Array<Array<{ hour: number; minutes: Array<number> }>>
    subota: Array<Array<{ hour: number; minutes: Array<number> }>>
    nedjelja: Array<Array<{ hour: number; minutes: Array<number> }>>
  }
  // peakRange only reads timetable.radniDan[0]
}

function makeLinePageData(
  radniDanDir0: Array<{ hour: number; minutes: Array<number> }>
): MinimalLinePageData {
  return {
    timetable: {
      radniDan: [radniDanDir0],
      subota: [],
      nedjelja: [],
    },
  }
}

describe("peakRange()", () => {
  it("returns null when fewer than 4 departures in peak window", () => {
    // 3 departures in 06:30–09:30 window
    const data = makeLinePageData([{ hour: 7, minutes: [0, 20, 40] }])
    expect(peakRange(data)).toBeNull()
  })

  it("returns [lo, hi] tuple for regular peak service", () => {
    // Departures every ~10 minutes during the 07:xx hour → gaps all 10
    const data = makeLinePageData([
      { hour: 7, minutes: [0, 10, 20, 30, 40, 50] },
    ])
    const result = peakRange(data)
    expect(result).not.toBeNull()
    expect(Array.isArray(result)).toBe(true)
    expect(result).toHaveLength(2)
    // gaps are all 10, so both p20 and p80 should be 10
    expect(result).toEqual([10, 10])
  })

  it("returns null when no departures in peak window (06:30–09:30)", () => {
    // Departures only in the evening
    const data = makeLinePageData([
      { hour: 17, minutes: [0, 15, 30, 45] },
      { hour: 18, minutes: [0, 15, 30, 45] },
    ])
    expect(peakRange(data)).toBeNull()
  })
})

const every = (min: number) =>
  [6, 7, 8, 9].map((hour) => ({
    hour,
    minutes: Array.from({ length: 60 / min }, (_, i) => i * min),
  }))

const unevenLine = (first: number, second: number) => {
  const data = pinnedLine("269")
  return {
    ...data,
    timetable: { ...data.timetable, radniDan: [every(first), every(second)] },
  }
}

const answer = (second: number) =>
  buildFaq(unevenLine(15, 15), unevenLine(15, second).timetable).find((item) =>
    item.q.startsWith("Koliko često")
  )!.a

describe("a line that runs more often one way", () => {
  const [there, back] = pinnedLine("269").directions.map((d) => d.headsign)

  it("gives both intervals only when they are far apart", () => {
    expect(unevenPeakText(unevenLine(15, 30))).toBe(
      `svakih 15 minuta u smjeru ${there}, a svakih 30 minuta u smjeru ${back}`
    )
    expect(unevenPeakText(unevenLine(15, 20))).toBeNull()
    expect(unevenPeakText(unevenLine(15, 15))).toBeNull()
  })

  it("says so in the intro, the section and the answer", () => {
    const both = unevenPeakText(unevenLine(30, 15))!
    expect(introText(unevenLine(30, 15))).toContain(both)
    expect(frekvencijaCopy(unevenLine(30, 15))!.body).toContain(both)
    expect(frekvencijaCopy(unevenLine(30, 15))!.body).toContain(
      `po satu, u smjeru ${back}.`
    )
    expect(frekvencijaCopy(unevenLine(15, 15))!.body).toContain(
      "u jednom smjeru."
    )
  })

  it("answers from the timetable the page shows", () => {
    expect(answer(30)).toContain(`svakih 30 minuta u smjeru ${back}`)
    expect(answer(15)).not.toContain("u smjeru")
  })
})

// ---------------------------------------------------------------------------
// serviceHistogram()
// ---------------------------------------------------------------------------

describe("serviceHistogram()", () => {
  it("returns 24-element array", () => {
    const data = makeLinePageData([
      { hour: 8, minutes: [0, 30] },
      { hour: 12, minutes: [0] },
    ])
    // @ts-expect-error partial type for testing
    const hist = serviceHistogram(data)
    expect(hist).toHaveLength(24)
  })

  it("picks the busier direction", () => {
    // Two directions: dir0 has 3 departures in hour 8; dir1 has 1
    const data = {
      timetable: {
        radniDan: [
          [{ hour: 8, minutes: [0, 20, 40] }],
          [{ hour: 8, minutes: [0] }],
        ],
        subota: [],
        nedjelja: [],
      },
    }
    // @ts-expect-error partial type for testing
    const hist = serviceHistogram(data)
    expect(hist[8]).toBe(3)
  })

  it("returns all-zero histogram for no service", () => {
    const data = {
      timetable: { radniDan: [], subota: [], nedjelja: [] },
    }
    // @ts-expect-error partial type for testing
    const hist = serviceHistogram(data)
    expect(hist).toHaveLength(24)
    expect(hist.every((v) => v === 0)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// nightAnswer() - both directions, whichever way the feed writes the night
// ---------------------------------------------------------------------------

const nightOf = (
  there: Array<{ hour: number; minutes: Array<number> }>,
  back: Array<{ hour: number; minutes: Array<number> }>,
  isNight = false
) =>
  nightAnswer({
    isNight,
    terminals: ["A", "B"],
    directions: [{ stops: [{ name: "A" }] }, { stops: [{ name: "B" }] }],
    timetable: { radniDan: [there, back], subota: [], nedjelja: [] },
    // @ts-expect-error partial type for testing
  } satisfies Partial<LinePageData>)

describe("nightAnswer()", () => {
  const day = [{ hour: 4, minutes: [1] }]
  it("sees the later end when only it runs past midnight", () => {
    const late = [...day, { hour: 24, minutes: [3] }]
    expect(nightOf([...day, { hour: 23, minutes: [20] }], late)).toBe(
      "Ne cijelu noć. Radnim danom zadnji polazak je s terminala A u 23:20, a s terminala B u 0:03. Prvi je s terminala A u 4:01, a s terminala B u 4:01."
    )
  })

  it("does not call a 0:30 run the first of the day", () => {
    expect(nightOf([{ hour: 0, minutes: [30] }, ...day], day)).toMatch(
      /s terminala A u 0:30, .*Prvi je s terminala A u 4:01/u
    )
  })

  it("answers no and yes", () => {
    expect(nightOf(day, day)).toMatch(/^Ne\./u)
    expect(nightOf(day, day, true)).toMatch(/^Da\./u)
  })
})

// ---------------------------------------------------------------------------
// serviceSpan() - the OG card's service hours
// ---------------------------------------------------------------------------

describe("serviceSpan()", () => {
  const stats = { firstDeparture: "04:12", lastDeparture: "23:47" }

  it("uses the weekday first/last departure for a running line", () => {
    const data = { ...makeLinePageData([{ hour: 4, minutes: [12] }]), stats }
    // @ts-expect-error partial type for testing
    expect(serviceSpan(data)).toBe("4:12 - 23:47")
  })

  it("says the line is not running instead of 0:00 - 0:00", () => {
    const data = {
      timetable: { radniDan: [], subota: [], nedjelja: [] },
      stats: { firstDeparture: "00:00", lastDeparture: "00:00" },
    }
    // @ts-expect-error partial type for testing
    expect(serviceSpan(data)).toBe("trenutno ne prometuje")
  })

  it("uses weekend hours for a weekend-only line", () => {
    const data = {
      timetable: {
        radniDan: [],
        subota: [
          [
            { hour: 8, minutes: [5] },
            { hour: 25, minutes: [10] },
          ],
        ],
        nedjelja: [],
      },
      stats: { firstDeparture: "00:00", lastDeparture: "00:00" },
    }
    // @ts-expect-error partial type for testing
    expect(serviceSpan(data)).toBe("vikendom 8:05 - 1:10")
  })
})

// ---------------------------------------------------------------------------
// routeName() / lineTitle() / lineMetaDescription() - the search snippet
// ---------------------------------------------------------------------------

interface LineOverrides {
  broj?: string
  mode?: string
  terminals?: Array<string>
  via?: Array<string>
  timetable?: MinimalLinePageData["timetable"]
}

function makeLine(overrides: LineOverrides = {}) {
  const day = [[{ hour: 7, minutes: [0] }], [{ hour: 8, minutes: [0] }]]
  return {
    broj: "269",
    mode: "bus",
    terminals: ["Borongaj", "Sesvetski Kraljevec"],
    via: ["Dubec"],
    directions: [{ stops: Array.from({ length: 18 }, () => ({})) }],
    timetable: { radniDan: day, subota: day, nedjelja: day },
    ...overrides,
  }
}

describe("routeName()", () => {
  it("joins the end stops with a hyphen", () => {
    expect(routeName(["Prečko", "Borongaj"])).toBe("Prečko - Borongaj")
  })

  it("names a loop's terminal once", () => {
    expect(routeName(["Dubec", "Dubec"])).toBe("Dubec, kružna")
  })
})

describe("lineTitle()", () => {
  it.each(["136", "134", "146"])(
    "puts the timetable first on bus %s",
    (broj) => {
      const data = pinnedLine(broj)
      expect(lineTitle(data)).toContain(
        `ZET ${broj} vozni red i stanice: ${routeName(data.terminals)}`
      )
    }
  )

  it.each(["234", "172", "116", "118"])(
    "keeps endpoints first on bus %s",
    (broj) => {
      const data = pinnedLine(broj)
      expect(lineTitle(data)).toContain(
        `ZET ${broj} ${routeName(data.terminals)}: vozni red i stanice`
      )
    }
  )

  it("leads buses with ZET and drops the brand past 60 characters", () => {
    // @ts-expect-error partial type for testing
    expect(lineTitle(makeLine())).toBe(
      "ZET 269 Borongaj - Sesvetski Kraljevec: vozni red i stanice"
    )
  })

  it("leads trams with Tramvaj and keeps the brand when it fits", () => {
    const tram = makeLine({
      broj: "17",
      mode: "tram",
      terminals: ["Prečko", "Borongaj"],
    })
    // @ts-expect-error partial type for testing
    expect(lineTitle(tram)).toBe(
      "Tramvaj 17 Prečko - Borongaj: vozni red i stanice | Doseg"
    )
  })
})

describe("lineMetaDescription()", () => {
  const generatedAt = "2026-11-20T00:00:00.000Z"

  it("names type, end stops, hubs, service days and the valid-from date", () => {
    // @ts-expect-error partial type for testing
    expect(lineMetaDescription(makeLine(), generatedAt)).toBe(
      "Vozni red autobusa 269 Borongaj - Sesvetski Kraljevec: svi polasci radnim danom, subotom i nedjeljom. 18 stanica, među njima Dubec. Podaci ažurirani 20. studenoga 2026."
    )
  })

  it("stays honest for a suspended line", () => {
    const none = { radniDan: [], subota: [], nedjelja: [] }
    const line = makeLine({ via: [], timetable: none })
    // @ts-expect-error partial type for testing
    expect(lineMetaDescription(line, generatedAt)).toBe(
      "Linija 269 (autobus) Borongaj - Sesvetski Kraljevec trenutno ne prometuje. Podaci ažurirani 20. studenoga 2026. Trasa ima 18 stanica."
    )
  })
})
