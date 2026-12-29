import type { Suspension } from "@/lib/suspension-rules"

const HIDDEN = {
  /** What the bus does on ordinary days: how often, first and last. */
  runs: "group-data-[service=shortened]/line:hidden group-data-[service=suspended]/line:hidden",
  /** Which days it runs. */
  days: "group-data-[service=suspended]/line:hidden",
  /** What only holds for the whole route: length, trip time, reach. */
  route: "group-data-[service=shortened]/line:hidden",
}

/** Class for copy that contradicts ZET while a line is suspended or shortened.
 *  LineService says when that is; other lines get no class. */
export function ordinaryCopy(
  kind: keyof typeof HIDDEN,
  suspensions: ReadonlyArray<Suspension> = []
): string | undefined {
  return suspensions.length > 0 ? HIDDEN[kind] : undefined
}
