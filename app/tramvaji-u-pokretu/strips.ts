/** Triangle strips for the renderer, collected into one buffer. */

/** Numbers per vertex: place and normal, edge, colour, span. */
export const STRIDE = 14

export type Rgb = [number, number, number]

export function toRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export const WHITE: Rgb = [1, 1, 1]
export const KIND = { river: 0, casing: 0, ribbon: 1, tram: 2, mark: 3 }

/** Collects strips; a strip starts and ends with a doubled vertex so that
 *  many of them go into one draw call. */
export class Strips {
  data = new Float32Array(1 << 14)
  count = 0

  private vertex(values: ReadonlyArray<number>) {
    const at = this.count * STRIDE
    if (at + STRIDE > this.data.length) {
      const grown = new Float32Array(this.data.length * 2)
      grown.set(this.data)
      this.data = grown
    }
    this.data.set(values, at)
    this.count++
  }

  strip(
    points: Array<{ x: number; y: number; nx: number; ny: number; s: number }>,
    half: number,
    kind: number,
    [r, g, b]: Rgb,
    alpha: number,
    span: [number, number] = [0, 0]
  ) {
    points.forEach((p, i) => {
      const at = (side: number) => [
        p.x,
        p.y,
        p.nx,
        p.ny,
        side,
        half,
        p.s,
        kind,
        r,
        g,
        b,
        alpha,
        ...span,
      ]
      if (i === 0) {
        this.vertex(at(-1))
      }
      this.vertex(at(-1))
      this.vertex(at(1))
      if (i === points.length - 1) {
        this.vertex(at(1))
      }
    })
  }
}
