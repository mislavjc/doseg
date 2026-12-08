/**
 * Design tokens from the Paper file "Trip app · Explored world" (01M8YFCXWWEK8HDE30TXP416DF),
 * page "MVP flow", read through getComputedStyles. Names follow the design system's semantic roles.
 */
export const color = {
  ground: "#FFFFFF",
  ink: "#111111",
  ink2: "#5B5752",
  ink3: "#6E6A64",
  ink4: "#B5B0A9",
  wash: "#F3F1EE",
  hairline: "#EBE8E4",
  track: "#E5E2DD",
  border: "#DEDAD4",
  onInk: "#FFFFFF",
  scrim: "rgba(17, 17, 17, 0.4)",
} as const

export const map = {
  /** Dusty rose-brown, painted inside the country border at 45% so the texture shows through. */
  wishlist: "rgb(190, 118, 104)",
  wishlistOpacity: 0.45,
  /** Thin semi-transparent grey borders; never a white coastline. */
  border: "rgba(40, 38, 48, 0.45)",
  borderWidth: 0.75,
  sea: "#4A6AA8",
} as const

export const font = {
  medium: "Allo-Medium",
  semibold: "Allo-SemiBold",
  bold: "Allo-Bold",
  softBold: "AlloSoft-Bold",
  softExtraBold: "AlloSoft-ExtraBold",
} as const

/** The type scale: size / line height in pt. */
export const type = {
  display: { fontSize: 72, lineHeight: 72 },
  title: { fontSize: 34, lineHeight: 40, letterSpacing: -0.3 },
  heading: { fontSize: 28, lineHeight: 34, letterSpacing: -0.3 },
  section: { fontSize: 22, lineHeight: 28 },
  body: { fontSize: 17, lineHeight: 22 },
  callout: { fontSize: 13, lineHeight: 16 },
  label: { fontSize: 11, lineHeight: 11, letterSpacing: -0.11 },
} as const

export const space = {
  margin: 20,
  gap: 8,
} as const

export const radius = {
  row: 6,
  window: 24,
  control: 22,
} as const

/** Sizes in pt. */
export const size = {
  control: 44,
  check: 28,
  flag: 28,
  icon: 20,
  row: 56,
} as const
