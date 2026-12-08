import { describe, expect, it } from "vitest"

import type { Pt } from "./geometry"
import { schematicGround } from "./ground"
import { toKm } from "./graph"
import { kvartNames } from "./kvart-names"
import { textWidth } from "@/lib/heros-metrics"

type XY = [number, number]

const g = schematicGround()

const ringArea = (r: Array<XY>) =>
  Math.abs(
    r.reduce((s, [x, y], i) => {
      const [nx, ny] = r[(i + 1) % r.length]
      return s + x * ny - nx * y
    }, 0) / 2
  )

function inside(r: Array<XY>, [x, y]: XY) {
  let odd = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]
    const [xj, yj] = r[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      odd = !odd
    }
  }
  return odd
}

function toSeg([x, y]: XY, [ax, ay]: XY, [bx, by]: XY) {
  const [dx, dy] = [bx - ax, by - ay]
  const len = dx * dx + dy * dy || 1
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}

const toEdge = (p: XY, r: Array<XY>) =>
  Math.min(...r.map((a, i) => toSeg(p, a, r[(i + 1) % r.length])))

/**
 * Which bank of a west-to-east line a point is on: 1 north, -1 south. The
 * side of the nearest segment; when the nearest point is a vertex two
 * segments share, the side of their summed unit normals there, since either
 * segment alone can point the wrong way at a sharp bend.
 */
function bank(line: Array<XY>, p: XY) {
  const d = line.slice(1).map((b, k) => toSeg(p, line[k], b))
  const least = Math.min(...d)
  const side = line.slice(1).reduce((sum, [bx, by], k) => {
    if (d[k] > least + 1e-9) {
      return sum
    }
    const [ax, ay] = line[k]
    const len = Math.hypot(bx - ax, by - ay) || 1
    return sum + ((bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax)) / len
  }, 0)
  return side < 0 ? 1 : -1
}

const xy = (p: Pt): XY => [p.x, p.y]
/** Area centroid of a ring. */
function centroid(r: Array<XY>): XY {
  let [a, cx, cy] = [0, 0, 0]
  r.forEach(([x, y], i) => {
    const [nx, ny] = r[(i + 1) % r.length]
    const c = x * ny - nx * y
    a += c
    cx += (x + nx) * c
    cy += (y + ny) * c
  })
  return [cx / (3 * a), cy / (3 * a)]
}
const real = g.districts.features.map((f) =>
  f.geometry.coordinates[0].map(([lon, lat]): XY => {
    const k = toKm(lat, lon)
    return [k.gx, k.gy]
  })
)
const warped = real.map((r) => r.map(([x, y]) => xy(g.forward({ x, y }))))
const drawn = g.kvarts.map((k) => k.rings[0])
const river = g.savaLine.map((p) => xy(p))
const share = (rings: Array<Array<XY>>) => {
  const a = rings.map((r) => ringArea(r))
  const sum = a.reduce((s, v) => s + v, 0)
  return a.map((v) => v / sum)
}
const [realShare, warpedShare, drawnShare] = [real, warped, drawn].map((r) =>
  share(r)
)
const names = g.kvarts.map((k) => k.name)

/**
 * Where the warp itself moves a kvart's size past 25%, and why. The warp
 * spreads the centre so its ~40 stops and their names fit, so Donji grad
 * reads about four times its true share and Trešnjevka sjever, holding the
 * centre's west side, a little over; the kvarts ringing the centre give way.
 * The snapped outlines add nothing to this: they stay within 25% of the
 * warped city. Pass 15's label-fit layout (--label-fit) widens the centre's
 * west side further for its names, so Trešnjevka sjever reads about half as
 * large again and Trešnjevka jug gives way to about 0.6, slack accepted for
 * the names it buys.
 */
const SPREAD = new Map<string, [number, number]>([
  ["Donji grad", [1, 4.25]],
  ["Trešnjevka - sjever", [0.75, 1.55]],
  ["Maksimir", [0.55, 1]],
  ["Donja Dubrava", [0.65, 1]],
  ["Peščenica - Žitnjak", [0.65, 1]],
  ["Trešnjevka - jug", [0.55, 1]],
])
const TRUE: [number, number] = [0.75, 1.25]
const boundsOf = (name: string) => SPREAD.get(name) ?? TRUE

/** Kvarts some stretch of the drawn Sava runs through. */
function across() {
  const samples = river.slice(1).flatMap((b, i) => {
    const a = river[i]
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10)
    return Array.from({ length: n }, (_, k): XY => [
      a[0] + ((b[0] - a[0]) * k) / n,
      a[1] + ((b[1] - a[1]) * k) / n,
    ])
  })
  return g.kvarts
    .filter((k) =>
      k.rings.some((r) => samples.some((p) => inside(r, p) && toEdge(p, r) > 2))
    )
    .map((k) => k.name)
}

/** Kvarts whose share of the drawn city strays outside bounds against base. */
function offShare(
  base: Array<number>,
  bounds: (name: string) => Array<number>
) {
  return names.flatMap((n, i) => {
    const r = drawnShare[i] / base[i]
    const [lo, hi] = bounds(n)
    return r < lo || r > hi ? [`${n} ${r.toFixed(2)}`] : []
  })
}

/** Pairs of kvarts more than 1.5 km apart on an axis whose drawn order flips. */
function swapped() {
  const [rc, dc] = [real.map((r) => centroid(r)), drawn.map((r) => centroid(r))]
  return names.flatMap((a, i) =>
    names.flatMap((b, j) =>
      [0, 1].some((ax) => rc[j][ax] - rc[i][ax] > 1.5 && dc[j][ax] <= dc[i][ax])
        ? [`${a} / ${b}`]
        : []
    )
  )
}

/** Kvart names placed at about the opening zoom, and those whose middle lies outside the real kvart. */
function astray() {
  const xs = g.layout.stations.map((s) => s.x)
  const ys = g.layout.stations.map((s) => s.y)
  const k = 0.4
  const [ox, oy] = [80 - Math.min(...xs) * k, 80 - Math.min(...ys) * k]
  const px = ([x, y]: XY): XY => [ox + x * k, oy + y * k]
  const segs: Array<[XY, XY]> = [
    ...g.trams.map(([a, b]): [XY, XY] => [xy(a), xy(b)]),
    ...river.slice(1).map((b, i): [XY, XY] => [river[i], b]),
  ]
  const placed = kvartNames({
    kvarts: g.kvarts.map((q) => ({
      name: q.name,
      rings: q.rings.map((r) => r.map((p) => px(p))),
      real: q.real.map((r) => r.map((p) => px(p))),
    })),
    voice: "heros",
    lines: segs.map(([a, b]): [number, number, number, number] => {
      const [[x1, y1], [x2, y2]] = [px(a), px(b)]
      return [x1, y1, x2, y2]
    }),
    marks: [],
    taken: [],
    frame: [
      (Math.max(...xs) - Math.min(...xs)) * k + 160,
      (Math.max(...ys) - Math.min(...ys)) * k + 160,
    ],
    w: 6,
  })
  const outside = placed.flatMap((n) => {
    const i = names.indexOf(n.lines.join(" - "))
    const w = Math.max(...n.lines.map((l) => textWidth(l, false)))
    const mid: XY = [
      (n.x + w / 2 - ox) / k,
      (n.y - 17 + (n.lines.length * n.lh) / 2 - oy) / k,
    ]
    return inside(warped[i], mid) ? [] : [n.lines.join(" ")]
  })
  return { placed: placed.length, outside }
}

describe("kvarts against the Sava", () => {
  it("keeps every kvart off the drawn Sava", () => {
    expect(across()).toEqual([])
  })

  it("keeps every kvart on its real bank", () => {
    const realRiver = g.km.map((p) => xy(p))
    const wrong = names.filter(
      (_, i) =>
        bank(realRiver, centroid(real[i])) !== bank(river, centroid(drawn[i]))
    )
    expect(wrong).toEqual([])
  })

  it("names each kvart inside its real outline", () => {
    const { placed, outside } = astray()
    expect(placed).toBeGreaterThan(8)
    expect(outside).toEqual([])
  })
})

describe("kvarts at their real size and place", () => {
  it("keeps each kvart's area share within 25% of the warped city", () => {
    expect(offShare(warpedShare, () => TRUE)).toEqual([])
  })

  it("keeps each kvart's area share within 25% of real, past the spread centre", () => {
    expect(offShare(realShare, boundsOf)).toEqual([])
  })

  it("keeps the kvarts in their real order west to east and north to south", () => {
    expect(swapped()).toEqual([])
  })
})
