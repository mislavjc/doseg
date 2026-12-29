import { z } from "zod"

import json from "@/data/tramvaji-u-pokretu/kostur.json"

/** The hand-made skeleton of the map, checked on the server as it is read. */

const lanes = z.record(z.string(), z.number())
const point = z.tuple([z.number(), z.number()])

const stop = z.object({
  stop: z.string(),
  /** Position along the corridor: x, or y on a north-south one. */
  at: z.number(),
  lines: z.array(z.string()).min(1),
  /** Side of the name; a stop drawn twice is named once. */
  name: z.enum(["up", "over", "down", "left", "right", "none"]).optional(),
  hub: z.boolean().optional(),
  /** Lanes that differ here from the corridor's own. */
  lanes: lanes.optional(),
})

const corridor = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  /** A point on a corridor that runs south-east at 45 degrees. */
  diag: point.optional(),
  lanes,
  stops: z.array(stop),
})

const skeletonSchema = z.object({
  colours: z.record(z.string(), z.string()),
  water: z.string(),
  /** Points the river runs through, west to east. */
  sava: z.array(point),
  /** Full names of stops that ZET shortens. */
  names: z.record(z.string(), z.string()),
  corridors: z.record(z.string(), corridor),
  lines: z.record(
    z.string(),
    z.object({
      start: z.number(),
      path: z.array(
        z.union([z.string(), z.object({ to: z.string(), r: z.number() })])
      ),
      end: z.number(),
    })
  ),
})

export type Skeleton = z.infer<typeof skeletonSchema>
export type Corridor = z.infer<typeof corridor>
export type SkeletonStop = z.infer<typeof stop>

export function loadSkeleton(): Skeleton {
  return skeletonSchema.parse(json)
}
