/**
 * TeX Gyre Heros advance widths in em, from app/fonts/TeXGyreHeros-*.woff2
 * (fontTools hmtx / unitsPerEm). Station labels are 16px Heros, bold at
 * interchanges and terminals, so placement needs real text widths.
 */

/** Characters covered, in the order of the width lists below. */
const CHARS =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ .,-'()/čćžšđČĆŽŠĐ"

/** Advance widths in thousandths of an em, one per character of CHARS. */
const WIDTHS = {
  regular:
    "556 556 556 556 556 556 556 556 556 556 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 333 191 333 333 278 500 500 500 500 556 722 722 611 667 722",
  bold: "556 556 556 556 556 556 556 556 556 556 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 333 238 333 333 278 556 556 500 556 611 722 722 611 667 722",
}

const ADVANCE = {
  regular: widthTable(WIDTHS.regular),
  bold: widthTable(WIDTHS.bold),
}

function widthTable(widths: string): Record<string, number> {
  const list = widths.split(" ").map((w) => Number(w) / 1000)
  return Object.fromEntries(Array.from(CHARS, (ch, i) => [ch, list[i]]))
}

const LABEL_SIZE = 16

export function textWidth(text: string, bold: boolean): number {
  const table: Record<string, number> = bold ? ADVANCE.bold : ADVANCE.regular
  let em = 0
  for (const ch of text) {
    em += table[ch] ?? 0.6
  }
  return em * LABEL_SIZE
}
