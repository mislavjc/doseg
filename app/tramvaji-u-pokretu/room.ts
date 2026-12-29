import type { Point, TramMap } from "./geometry"

/** Room for names: what the ribbons and other names already cover. */

export const TEXT_HEIGHT = 15

/** Four corners of a name on screen, relative to the map's origin. */
export type Quad = Array<Point>

export function overlap(a: Quad, b: Quad): boolean {
  return [a, b].every((quad) =>
    [0, 1].every((i) => {
      const axis = {
        x: quad[i + 1].y - quad[i].y,
        y: quad[i].x - quad[i + 1].x,
      }
      const [pa, pb] = [a, b].map((q) =>
        q.map((p) => p.x * axis.x + p.y * axis.y)
      )
      return (
        Math.max(...pa) > Math.min(...pb) && Math.max(...pb) > Math.min(...pa)
      )
    })
  )
}

/** Which half-unit squares of the map have a ribbon on them. */
export class Occupied {
  private cells = new Set<number>()

  constructor(map: TramMap) {
    for (const { samples } of Object.values(map.ribbons)) {
      samples.slice(1).forEach((b, i) => {
        const a = samples[i]
        const steps = Math.ceil((b.s - a.s) * 3)
        for (let k = 0; k <= steps; k++) {
          const t = k / steps
          for (const side of [-0.45, 0, 0.45]) {
            const x = a.x + (b.x - a.x) * t + a.nx * side
            const y = a.y + (b.y - a.y) * t + a.ny * side
            this.cells.add(squareAt(x, y))
          }
        }
      })
    }
  }

  /** Whether a name of these corners, at `k` pixels per unit, touches one. */
  under([a, b, , d]: Quad, k: number): boolean {
    const step = Math.max(4, k * 0.4)
    const long = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step)
    const high = Math.ceil(TEXT_HEIGHT / step)
    for (let i = 0; i <= long; i++) {
      for (let j = 0; j <= high; j++) {
        const [u, v] = [i / long, j / high]
        const x = a.x + (b.x - a.x) * u + (d.x - a.x) * v
        const y = a.y + (b.y - a.y) * u + (d.y - a.y) * v
        if (this.cells.has(squareAt(x / k, y / k))) {
          return true
        }
      }
    }
    return false
  }
}

function squareAt(x: number, y: number): number {
  return (Math.floor(x * 2) + 500) * 1000 + Math.floor(y * 2) + 500
}
