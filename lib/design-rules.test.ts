import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"

import { describe, expect, it } from "vitest"

import { color } from "./design-tokens"

const root = join(import.meta.dirname, "..")
const skip = ["app/api/og/", "lib/generated/"]

function sources(dir: string): Array<string> {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .map((p) => join(dir, p))
    .filter((p) => /\.tsx?$/u.test(p) && !p.endsWith(".test.ts"))
    .filter((p) => !skip.some((s) => p.startsWith(s)))
}

const files = ["app", "components", "lib", "hooks"].flatMap((dir) =>
  sources(dir)
)

const stylesheets = ["app", "components"].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((p) => p.endsWith(".css"))
    .map((p) => join(dir, p))
)

const fontSizeOwnedElsewhere = ["app/karta-tramvaja/"]

function offenders(
  pattern: RegExp,
  isBad: (match: RegExpMatchArray) => boolean = () => true,
  scanned: Array<string> = files
): Array<string> {
  return scanned.flatMap((file) =>
    readFileSync(join(root, file), "utf8")
      .split("\n")
      .flatMap((line, i) =>
        [...line.matchAll(pattern)].flatMap((m) =>
          isBad(m)
            ? [`${relative(root, join(root, file))}:${i + 1} ${m[0]}`]
            : []
        )
      )
  )
}

// Comments are blanked (line count kept) so prose about a rule doesn't trip it.
const code = (file: string) =>
  readFileSync(join(root, file), "utf8")
    .replaceAll(/\/\*[\s\S]*?\*\//gu, (m) => m.replaceAll(/[^\n]/gu, " "))
    .replaceAll(/(^|\s)\/\/.*$/gmu, "$1")

const ownedByTramMap = (file: string) =>
  file.startsWith("app/karta-tramvaja/") ||
  file === "lib/zagreb-tram-network.ts"

function countPerFile(pattern: RegExp, scanned: Array<string>) {
  return Object.fromEntries(
    scanned.flatMap((file) => {
      const n = [...code(file).matchAll(pattern)].length
      return n > 0 ? [[file, n]] : []
    })
  )
}

// Colour literals outside the token file. Data palettes (map modes, reach
// ramp, ZET lines) and renderers that can't read CSS variables keep theirs;
// every count here is a ceiling, so a file can only lose literals. New colour
// goes into app/globals.css (and lib/design-tokens.ts if a renderer needs hex).
const colourLiteralCeiling = new Map(
  Object.entries({
    "app/bajs/hero-map.tsx": 1,
    "app/bajs/station-marks.ts": 3,
    "app/kvartovi/sections.tsx": 2,
    "app/promjene/diff-map.tsx": 17,
    "app/promjene/lib.ts": 5,
    "app/promjene/page.tsx": 8,
    "app/promjene/timeline.tsx": 1,
    "app/statistika/bajs-station-map.tsx": 4,
    "components/home/map-canvas.tsx": 6,
    "lib/design-tokens.ts": 7,
    "lib/map-styles.ts": 1,
    "lib/mode-colors.ts": 14,
    "lib/reach-ramp.ts": 7,
    "lib/transit.ts": 7,
  })
)

// Non-circle radii that predate the rule (the /karta mode chips and the
// pristup legend swatch). Nothing may join this list.
const roundedCeiling = new Map(
  Object.entries({
    "app/statistika/editorial/pristup.tsx": 1,
    "components/home/panel-content.tsx": 3,
    "components/home/ui/chip.tsx": 2,
  })
)

function oklchToHex(value: string) {
  const [l = 0, c = 0, h = 0] = (value.match(/[\d.]+/gu) ?? []).map(Number)
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const lms = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ] as const
  const linear = [
    4.0767416621 * lms[0] - 3.3077115913 * lms[1] + 0.2309699292 * lms[2],
    -1.2684380046 * lms[0] + 2.6097574011 * lms[1] - 0.3413193965 * lms[2],
    -0.0041960863 * lms[0] - 0.7034186147 * lms[1] + 1.707614701 * lms[2],
  ]
  return `#${linear
    .map((x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))
    .map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255))
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("")}`
}

const globalsCss = readFileSync(join(root, "app/globals.css"), "utf8")
const rootVars = Object.fromEntries(
  [
    ...(/:root\s*\{([^}]*)\}/u.exec(globalsCss)?.[1] ?? "").matchAll(
      /--([a-z0-9-]+):\s*([^;]+);/gu
    ),
  ].map((m) => [m[1], (m[2] ?? "").trim()])
)
function resolveVar(name: string): string {
  const value = rootVars[name] ?? ""
  const ref = /^var\(--([a-z0-9-]+)\)$/u.exec(value)
  return ref?.[1] === undefined ? value : resolveVar(ref[1])
}

const hasForeignSize = (m: RegExpMatchArray) =>
  !/^(?:12|16)(?:px)?$/u.test((m[1] ?? "").replaceAll(/[\s"'{}]/gu, ""))

describe("design rules (AGENTS.md)", () => {
  it("scans the source tree", () => {
    expect(files.length).toBeGreaterThan(100)
  })

  it("uses only text-head, text-body and text-label for font size", () => {
    expect(
      offenders(
        /(?<![\w-])(?:[a-z0-9-]+:)*text-(?:\[\d+(?:\.\d+)?(?:px|rem|em)\]|xs|sm|base|lg|xl|[2-9]xl)(?![\w-])/gu
      )
    ).toEqual([])
  })

  it("sets inline and SVG font sizes only to 12px or 16px", () => {
    const inline = offenders(
      /fontSize\s*[:=]\s*(\{[^}\n]*\}|"[^"]*"|'[^']*'|[^,\s}]+)/gu,
      hasForeignSize
    )
    const css = offenders(/font-size\s*:\s*([^;"'`}\n]+)/gu, hasForeignSize, [
      ...files,
      ...stylesheets,
    ])
    expect(
      [...inline, ...css].filter(
        (o) => !fontSizeOwnedElsewhere.some((dir) => o.startsWith(dir))
      )
    ).toEqual([])
  })

  it("never scales SVG text through a computed viewBox", () => {
    const withText = files.filter((file) =>
      readFileSync(join(root, file), "utf8").includes("<text")
    )
    expect(
      offenders(/viewBox=\{/gu, () => true, withText).filter(
        (o) => !o.startsWith("components/dither-hero.tsx")
      )
    ).toEqual([])
  })

  it("has no all-caps or tracked-caps labels", () => {
    expect(
      offenders(
        /(?<![\w-])(?:[a-z0-9-]+:)*(?:uppercase|tracking-(?:wide|wider|widest))(?![\w-])/gu
      )
    ).toEqual([])
  })
})

const overCeiling = (
  counts: Record<string, number>,
  ceiling: Map<string, number>
) => Object.entries(counts).filter(([file, n]) => n > (ceiling.get(file) ?? 0))

const notTramMap = files.filter((f) => !ownedByTramMap(f))

const copyFiles = files.filter(
  (f) =>
    f.endsWith(".tsx") && (f.startsWith("app/") || f.startsWith("components/"))
)

function mirrorDrift() {
  return Object.entries(color).flatMap(([key, hex]) => {
    const name = key.replaceAll(/([a-z])([A-Z0-9])/gu, "$1-$2").toLowerCase()
    const css = oklchToHex(resolveVar(name))
    return css === hex ? [] : [`--${name}: ${css} in CSS, ${hex} in TS`]
  })
}

function unregisteredSizes() {
  const sizes = [...globalsCss.matchAll(/--text-([a-z]+):/gu)].map((m) => m[1])
  const utils = readFileSync(join(root, "lib/utils.ts"), "utf8")
  const registered = /text:\s*\[([^\]]*)\]/u.exec(utils)?.[1] ?? ""
  return sizes.filter((s) => !registered.includes(`"${s}"`))
}

describe("design rules (DESIGN.md)", () => {
  it("keeps colour literals out of components", () => {
    const counts = countPerFile(
      /(?<![&\w])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgba?|hsla?|oklch)\(/giu,
      notTramMap
    )
    expect(overCeiling(counts, colourLiteralCeiling)).toEqual([])
  })

  it("puts CSS colour literals only in app/globals.css", () => {
    expect(stylesheets.filter((s) => s !== "app/globals.css")).toEqual([])
  })

  it("mirrors :root exactly in lib/design-tokens.ts", () => {
    expect(mirrorDrift()).toEqual([])
  })

  it("registers every @theme text size with tailwind-merge", () => {
    expect(unregisteredSizes()).toEqual([])
  })

  it("rounds nothing but circles", () => {
    const radiusClasses = countPerFile(
      /(?<![\w-])(?:[a-z0-9-]+:)*rounded(?:-(?:[trblse]{1,2}))?(?:-(?!full(?![\w-])|none(?![\w-]))[a-z0-9]+|-\[[^\]]+\])(?![\w-])|(?<![\w-])(?:[a-z0-9-]+:)*rounded(?![\w-])/gu,
      notTramMap
    )
    const inlineRadii = countPerFile(
      /borderRadius:\s*(?!0\b|"0"|"50%"|"9999px")[^,}\n]+/gu,
      notTramMap
    )
    expect([
      ...overCeiling(radiusClasses, roundedCeiling),
      ...Object.entries(inlineRadii),
    ]).toEqual([])
  })

  it("writes copy without em-dashes or četvrt", () => {
    expect(countPerFile(/—|četvrt/giu, copyFiles)).toEqual({})
  })

  it("never hands map popups raw HTML", () => {
    expect(offenders(/\.setHTML\(/gu)).toEqual([])
  })
})
