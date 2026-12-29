import { sampleAt } from "./geometry"
import type { Mark, Piece, Point, Ribbon, Sample, TramMap } from "./geometry"
import { KIND, STRIDE, Strips, toRgb, WHITE } from "./strips"
import type { Rgb } from "./strips"

/**
 * Paints the map with WebGL2. Ribbons are strips along their middle; the
 * fragment shader finds their edge from the distance to it, so one number
 * softens an edge from crisp to out of focus. Pieces are painted bottom to
 * top, each with the trams on it, which is what hides a tram under a
 * crossing.
 */

export interface View {
  /** Map point in the middle of the screen, and CSS pixels per map unit. */
  x: number
  y: number
  k: number
}

export interface TramLight {
  broj: string
  /** Distance of the front along the line, and which way it goes. */
  s: number
  forward: boolean
  /** 0 to 1, for trams that begin or end their trip. */
  alpha: number
}

export interface Look {
  /** Line colours as #rrggbb. */
  colours: Record<string, string>
  ink: string
  water: string
}

export interface Frame {
  view: View
  trams: Array<TramLight>
  /** Lines to keep in full colour; the rest fade. */
  selected: ReadonlySet<string> | null
  /** 0 to 1: how far the rest has faded. */
  dim: number
}

/** Trams in one buffer, and per piece they lie on [piece, start, count]. */
interface Painted {
  strips: Strips
  runs: Array<[number, number, number]>
}

/** Ribbon width and tram width, in units of ribbon pitch. */
const RIBBON = 0.86
const TRAM = 0.68
const HUB = 0.47
const DOT = 0.31
const RIVER = 3.6

const VERTEX = `#version 300 es
layout(location=0) in vec4 a_place;
layout(location=1) in vec4 a_edge;
layout(location=2) in vec4 a_colour;
layout(location=3) in vec2 a_span;
uniform vec3 u_view;
uniform vec2 u_size;
uniform float u_soft;
out vec3 v_edge;
out vec4 v_colour;
out vec2 v_span;
out vec2 v_screen;
flat out float v_kind;
void main() {
  float pad = (u_soft + 1.5) / u_view.z;
  float across = a_edge.x * (a_edge.y + pad);
  vec2 at = a_place.xy + a_place.zw * across;
  v_edge = vec3(across, a_edge.y, a_edge.z);
  v_kind = a_edge.w;
  v_colour = a_colour;
  v_span = a_span;
  vec2 px = (at - u_view.xy) * u_view.z;
  v_screen = px;
  gl_Position = vec4(px * 2.0 / u_size * vec2(1.0, -1.0), 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 v_edge;
in vec4 v_colour;
in vec2 v_span;
in vec2 v_screen;
flat in float v_kind;
uniform vec3 u_view;
uniform vec2 u_size;
uniform float u_soft;
uniform float u_ratio;
out vec4 colour;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
void main() {
  float far = length(v_screen / (u_size * 0.5)) * 0.78;
  float blur = 0.55 / u_ratio + u_soft * smoothstep(0.45, 1.05, far);
  float k = u_view.z;
  float d;
  if (v_kind < 1.5) {
    d = (abs(v_edge.x) - v_edge.y) * k;
  } else {
    // A rounded bar between v_span.x and v_span.y, or a disc or capsule.
    float half_ = v_edge.y;
    float mid = (v_span.x + v_span.y) * 0.5;
    float run = abs(v_edge.z - mid) - max(0.0, (v_span.y - v_span.x) * 0.5 - half_);
    d = (length(vec2(max(run, 0.0), v_edge.x)) - half_) * k;
  }
  float cover = 1.0 - smoothstep(-blur, blur, d);
  vec3 c = v_colour.rgb;
  float a = v_colour.a;
  float grain = hash(floor(gl_FragCoord.xy / max(1.0, u_ratio * 0.75))) - 0.5;
  if (v_kind > 0.5 && v_kind < 1.5) {
    // Colour is deepest where you look and pales towards the edges.
    float pale = smoothstep(0.12, 1.15, far);
    c = mix(c, vec3(1.0), pale * 0.34);
    c = mix(c, c * c, (1.0 - smoothstep(0.0, 0.55, far)) * 0.16);
    c += grain * 0.045;
  } else if (v_kind > 1.5 && v_kind < 2.5) {
    float t = clamp((v_edge.z - v_span.x) / max(1e-4, v_span.y - v_span.x), 0.0, 1.0);
    a *= mix(0.16, 0.95, t * t);
    c += grain * 0.03;
  } else {
    c += grain * 0.012;
  }
  a *= cover;
  colour = vec4(c * a, a);
}`

/** The same place, measured from the far end, for a tram coming back. */
function backwards({ x, y, nx, ny, s }: Sample): Sample {
  return { x, y, nx, ny, s: -s }
}

function along(ribbon: Ribbon, from: number, to: number) {
  return [
    sampleAt(ribbon, from),
    ...ribbon.samples.filter(({ s }) => s > from + 1e-4 && s < to - 1e-4),
    sampleAt(ribbon, to),
  ]
}

function shader(gl: WebGL2RenderingContext, type: number, source: string) {
  const s = gl.createShader(type)
  if (!s) {
    throw new Error("no shader")
  }
  gl.shaderSource(s, source)
  gl.compileShader(s)
  if (
    gl.getShaderParameter(s, gl.COMPILE_STATUS) === false &&
    !gl.isContextLost()
  ) {
    throw new Error(gl.getShaderInfoLog(s) ?? "shader")
  }
  return s
}

function smooth(from: number, to: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

export class Renderer {
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private uniforms: Record<
    "view" | "size" | "soft" | "ratio",
    WebGLUniformLocation | null
  >
  private ground: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer }
  private moving: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer }
  private pieceStart: Array<number> = []
  private paintedFor = ""
  private colours: Record<string, Rgb>
  private piecesOn: Record<string, Array<{ index: number; piece: Piece }>> = {}

  constructor(
    private canvas: HTMLCanvasElement,
    private map: TramMap,
    private look: Look
  ) {
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: true,
      premultipliedAlpha: true,
      powerPreference: "low-power",
    })
    if (!gl) {
      throw new Error("no webgl2")
    }
    this.gl = gl
    const program = gl.createProgram()
    gl.attachShader(program, shader(gl, gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, shader(gl, gl.FRAGMENT_SHADER, FRAGMENT))
    gl.linkProgram(program)
    this.program = program
    this.uniforms = {
      view: gl.getUniformLocation(program, "u_view"),
      size: gl.getUniformLocation(program, "u_size"),
      soft: gl.getUniformLocation(program, "u_soft"),
      ratio: gl.getUniformLocation(program, "u_ratio"),
    }
    this.ground = this.layer()
    this.moving = this.layer()
    this.colours = Object.fromEntries(
      Object.entries(look.colours).map(([broj, hex]) => [broj, toRgb(hex)])
    )
    map.pieces.forEach((piece, index) => {
      ;(this.piecesOn[piece.broj] ??= []).push({ index, piece })
    })
  }

  private layer() {
    const { gl } = this
    const vao = gl.createVertexArray()
    const buffer = gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    ;[4, 4, 4, 2].reduce((offset, size, i) => {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, STRIDE * 4, offset * 4)
      return offset + size
    }, 0)
    return { vao, buffer }
  }

  resize(width: number, height: number, ratio: number) {
    this.canvas.width = Math.round(width * ratio)
    this.canvas.height = Math.round(height * ratio)
  }

  private colourOf(broj: string, { selected, dim }: Frame): Rgb {
    const [r, g, b] = this.colours[broj]
    const fade = selected && !selected.has(broj) ? dim * 0.86 : 0
    const paler = (v: number) => v + (0.93 - v) * fade
    return [paler(r), paler(g), paler(b)]
  }

  private paintGround(frame: Frame) {
    const strips = new Strips()
    strips.strip(
      this.map.river,
      RIVER / 2,
      KIND.river,
      toRgb(this.look.water),
      1
    )
    this.pieceStart = this.map.pieces.map((piece, i) => {
      const start = i === 0 ? 0 : strips.count
      const points = along(this.map.ribbons[piece.broj], piece.from, piece.to)
      strips.strip(points, 1 - RIBBON / 2, KIND.casing, WHITE, 1)
      strips.strip(
        points,
        RIBBON / 2,
        KIND.ribbon,
        this.colourOf(piece.broj, frame),
        1
      )
      return start
    })
    this.pieceStart.push(strips.count)
    const { gl } = this
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ground.buffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      strips.data.subarray(0, strips.count * STRIDE),
      gl.STATIC_DRAW
    )
  }

  private capsule(
    strips: Strips,
    [a, b]: [Point, Point],
    radius: number,
    colour: Rgb,
    alpha: number
  ) {
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const [ux, uy] =
      length > 0 ? [(b.x - a.x) / length, (b.y - a.y) / length] : [1, 0]
    const pad = radius + 0.3
    const end = (s: number) => ({
      x: a.x + ux * s,
      y: a.y + uy * s,
      nx: -uy,
      ny: ux,
      s,
    })
    strips.strip(
      [end(-pad), end(length + pad)],
      radius,
      KIND.mark,
      colour,
      alpha,
      [-radius, length + radius]
    )
  }

  private paintMark(strips: Strips, { hub, dots }: Mark, frame: Frame) {
    const { k } = frame.view
    const { selected, dim } = frame
    // Stops grow out of the ribbon as you come closer.
    const size = hub ? smooth(4.6, 6.2, k) : smooth(9, 12.5, k)
    const ofLine = !selected || dots.some(({ broj }) => selected.has(broj))
    const alpha = ofLine ? 1 : 1 - dim
    if (size <= 0 || alpha <= 0) {
      return
    }
    if (!hub) {
      for (const dot of dots) {
        const own = selected && !selected.has(dot.broj) ? 1 - dim : 1
        this.capsule(strips, [dot, dot], DOT * size, WHITE, alpha * own)
      }
      return
    }
    const ends: [Point, Point] = [dots[0], dots[dots.length - 1]]
    const line = Math.max(0.035, 0.9 / k)
    this.capsule(strips, ends, (HUB + line) * size, toRgb(this.look.ink), alpha)
    this.capsule(strips, ends, HUB * size, WHITE, alpha)
    for (const dot of dots) {
      this.capsule(
        strips,
        [dot, dot],
        DOT * size,
        this.colourOf(dot.broj, frame),
        alpha
      )
    }
  }

  private paintTrams(frame: Frame): Painted {
    const strips = new Strips()
    const { trams, view, selected, dim } = frame
    const byPiece = new Map<number, Array<() => void>>()
    const length = Math.max(2.1, 11 / view.k)
    const half = view.k < 9 ? RIBBON / 2 : TRAM / 2
    for (const tram of trams) {
      const ribbon = this.map.ribbons[tram.broj]
      const alpha =
        tram.alpha * (selected && !selected.has(tram.broj) ? 1 - dim : 1)
      const back = tram.s + (tram.forward ? -length : length)
      const lo = Math.max(0, Math.min(tram.s, back))
      const hi = Math.min(ribbon.length, Math.max(tram.s, back))
      if (alpha <= 0 || hi - lo < 0.02) {
        continue
      }
      const span: [number, number] = tram.forward ? [lo, hi] : [-hi, -lo]
      for (const { index, piece } of this.piecesOn[tram.broj]) {
        const from = Math.max(lo, piece.from)
        const to = Math.min(hi, piece.to)
        if (to <= from) {
          continue
        }
        const paint = () => {
          const points = along(ribbon, from, to)
          strips.strip(
            tram.forward ? points : points.map((p) => backwards(p)),
            half,
            KIND.tram,
            WHITE,
            alpha,
            span
          )
        }
        const list = byPiece.get(index)
        if (list) {
          list.push(paint)
        } else {
          byPiece.set(index, [paint])
        }
      }
    }
    const runs = [...byPiece]
      .toSorted((a, b) => a[0] - b[0])
      .map(([index, paints]): [number, number, number] => {
        const start = strips.count
        for (const paint of paints) {
          paint()
        }
        return [index, start, strips.count - start]
      })
    return { strips, runs }
  }

  draw(frame: Frame, width: number, height: number, ratio: number) {
    const { gl, uniforms, pieceStart } = this
    const key = frame.selected
      ? `${[...frame.selected].join()}:${frame.dim}`
      : ""
    if (key !== this.paintedFor || pieceStart.length === 0) {
      this.paintGround(frame)
      this.paintedFor = key
    }
    const { strips, runs } = this.paintTrams(frame)
    const marksFrom = strips.count
    for (const mark of this.map.marks) {
      this.paintMark(strips, mark, frame)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.moving.buffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      strips.data.subarray(0, strips.count * STRIDE),
      gl.STREAM_DRAW
    )

    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.useProgram(this.program)
    const { x, y, k } = frame.view
    gl.uniform3f(uniforms.view, x, y, k)
    gl.uniform2f(uniforms.size, width, height)
    gl.uniform1f(uniforms.soft, Math.min(6, Math.max(0, (k - 20) * 0.09)))
    gl.uniform1f(uniforms.ratio, ratio)
    let done = 0
    const paintPieces = (to: number) => {
      const [first, last] = [this.pieceStart[done], this.pieceStart[to]]
      if (last > first) {
        gl.bindVertexArray(this.ground.vao)
        gl.drawArrays(gl.TRIANGLE_STRIP, first, last - first)
      }
      done = to
    }
    for (const [index, start, count] of runs) {
      paintPieces(index + 1)
      gl.bindVertexArray(this.moving.vao)
      gl.drawArrays(gl.TRIANGLE_STRIP, start, count)
    }
    paintPieces(this.map.pieces.length)
    gl.bindVertexArray(this.moving.vao)
    gl.drawArrays(gl.TRIANGLE_STRIP, marksFrom, strips.count - marksFrom)
  }
}
