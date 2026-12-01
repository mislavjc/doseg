import type { Pt } from "./geometry"

/**
 * Thin-plate spline warps between real stop positions (km) and their drawn
 * schematic positions. The background (scripts/build-tram-map-basemap.ts)
 * pulls the OSM basemap through the inverse warp so streets, parks and
 * water sit where the schematic puts the stops around them, and the river
 * (river.ts) is carried through the forward warp.
 *
 * A ring of frame points around the network is mapped by the best uniform
 * scale and shift, so the warp eases back to plain geography outside it
 * instead of extrapolating the schematic's distortions. lambda trades exact
 * interpolation at the stops for smoothness (no folds).
 */

const kernel = (r2: number) => (r2 === 0 ? 0 : r2 * Math.log(r2) * 0.5)

function solve(a: Array<Float64Array>, b: Array<Float64Array>) {
  const n = a.length
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[piv][col])) {
        piv = r
      }
    }
    ;[a[col], a[piv]] = [a[piv], a[col]]
    ;[b[col], b[piv]] = [b[piv], b[col]]
    for (let r = 0; r < n; r++) {
      if (r === col || a[r][col] === 0) {
        continue
      }
      const f = a[r][col] / a[col][col]
      for (let c = col; c < n; c++) {
        a[r][c] -= f * a[col][c]
      }
      for (let k = 0; k < b[r].length; k++) {
        b[r][k] -= f * b[col][k]
      }
    }
  }
  return b.map((row, r) => row.map((v) => v / a[r][r]))
}

export type Warp = (p: Pt) => Pt

export function fitTps(src: Array<Pt>, dst: Array<Pt>, lambda: number): Warp {
  const n = src.length
  const m = n + 3
  const a = Array.from({ length: m }, () => new Float64Array(m))
  const b = Array.from({ length: m }, () => new Float64Array(2))
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const dx = src[i].x - src[j].x
      const dy = src[i].y - src[j].y
      a[i][j] = kernel(dx * dx + dy * dy) + (i === j ? lambda : 0)
    }
    a[i][n] = 1
    a[i][n + 1] = src[i].x
    a[i][n + 2] = src[i].y
    a[n][i] = 1
    a[n + 1][i] = src[i].x
    a[n + 2][i] = src[i].y
    b[i][0] = dst[i].x
    b[i][1] = dst[i].y
  }
  const w = solve(a, b)
  return (p) => {
    let [x, y] = [
      w[n][0] + w[n + 1][0] * p.x + w[n + 2][0] * p.y,
      w[n][1] + w[n + 1][1] * p.x + w[n + 2][1] * p.y,
    ]
    for (let i = 0; i < n; i++) {
      const dx = p.x - src[i].x
      const dy = p.y - src[i].y
      const u = kernel(dx * dx + dy * dy)
      x += w[i][0] * u
      y += w[i][1] * u
    }
    return { x, y }
  }
}

/** Uniform scale and shift that best map real onto drawn (no rotation). */
function similarity(real: Array<Pt>, drawn: Array<Pt>): Warp {
  const n = real.length
  const mean = (pts: Array<Pt>) => ({
    x: pts.reduce((s, p) => s + p.x, 0) / n,
    y: pts.reduce((s, p) => s + p.y, 0) / n,
  })
  const [g, d] = [mean(real), mean(drawn)]
  let [num, den] = [0, 0]
  real.forEach((p, i) => {
    num += (p.x - g.x) * (drawn[i].x - d.x) + (p.y - g.y) * (drawn[i].y - d.y)
    den += (p.x - g.x) ** 2 + (p.y - g.y) ** 2
  })
  const k = num / (den || 1)
  return (p) => ({ x: d.x + k * (p.x - g.x), y: d.y + k * (p.y - g.y) })
}

/** Frame points on rings at 1.8x and 3x the network's real extent. */
function frame(real: Array<Pt>): Array<Pt> {
  const xs = real.map((p) => p.x)
  const ys = real.map((p) => p.y)
  const [cx, cy] = [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ]
  const [hw, hh] = [
    (Math.max(...xs) - Math.min(...xs)) / 2,
    (Math.max(...ys) - Math.min(...ys)) / 2,
  ]
  return [1.8, 3].flatMap((k) =>
    Array.from({ length: 24 }, (_, i) => {
      const t = (i / 24) * 2 * Math.PI
      return { x: cx + Math.cos(t) * hw * k, y: cy + Math.sin(t) * hh * k }
    })
  )
}

const LAMBDA = 0.02

/** Real (km) to drawn and drawn to real, fitted on the stops plus the frame. */
export function stopWarps(real: Array<Pt>, drawn: Array<Pt>) {
  const ring = frame(real)
  const fit = similarity(real, drawn)
  const ringDrawn = ring.map((p) => fit(p))
  const scale = fit({ x: 1, y: 0 }).x - fit({ x: 0, y: 0 }).x
  const src = [...real, ...ring]
  const dst = [...drawn, ...ringDrawn]
  const ahead = fitTps(
    src,
    dst.map((p) => ({ x: p.x / scale, y: p.y / scale })),
    LAMBDA
  )
  const back = fitTps(
    dst.map((p) => ({ x: p.x / scale, y: p.y / scale })),
    src,
    LAMBDA
  )
  return {
    forward: (p: Pt) => {
      const q = ahead(p)
      return { x: q.x * scale, y: q.y * scale }
    },
    inverse: (p: Pt) => back({ x: p.x / scale, y: p.y / scale }),
    scale,
  }
}
