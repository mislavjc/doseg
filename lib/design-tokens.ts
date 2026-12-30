// Hex mirror of the semantic colour tokens in app/globals.css (:root), for
// renderers that can't read CSS variables: Satori (app/api/og), MapLibre paint
// and canvas. lib/design-rules.test.ts converts each :root OKLCH value to sRGB
// and fails when a value here drifts. Add a key only when something reads it.
export const color = {
  ground: "#ffffff",
  ink: "#0a0a0a",
  inkMuted: "#5d646b",
  zgBlue: "#0e51c9",
  navy: "#0e3fb0",
  bluePale: "#c2d2f2",
  surfaceBlue: "#eaf0fa",
  rank0: "#f4f8fe",
  rank100: "#0e3fb0",
} as const
