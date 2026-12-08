import type { Mark, Marks } from "./types"

/** Tapping the selected option again clears it; tapping the other option switches. */
export function toggleMark(marks: Marks, code: string, mark: Mark): Marks {
  const { [code]: current, ...rest } = marks
  return current === mark ? rest : { ...rest, [code]: mark }
}

export function codesWith(marks: Marks, mark: Mark): string[] {
  return Object.keys(marks).filter((code) => marks[code] === mark)
}
