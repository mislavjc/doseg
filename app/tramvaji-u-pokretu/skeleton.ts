import { z } from "zod"

import json from "@/data/tramvaji-u-pokretu/kostur.json"

/** The hand-made skeleton of the map, checked on the server as it is read. */

const point = z.tuple([z.number(), z.number()])

const stop = z.object({
  stop: z.string(),
  /** Position along the corridor: x, or y on a north-south one. */
  at: z.number(),
  lines: z.array(z.string()).min(1),
  /** Side of the name; a stop drawn twice is named once. */
  name: z.enum(["up", "over", "down", "left", "right", "none"]).optional(),
  hub: z.boolean().optional(),
})

const corridor = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  /** A point on a corridor that runs south-east at 45 degrees. */
  diag: point.optional(),
  stops: z.array(stop),
})

const skeletonSchema = z.object({
  /** Points the river runs through, west to east. */
  sava: z.array(point),
  /** Full names of stops that ZET shortens. */
  names: z.record(z.string(), z.string()),
  /** The squares of Lenuci's horseshoe: x, y, width and height. */
  parks: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])),
  /** Street names, the middle of the stretch each may stand along and its
   *  length. */
  streets: z.array(
    z.object({
      text: z.string(),
      x: z.number(),
      y: z.number(),
      long: z.number(),
      side: z.enum(["above", "below", "left", "right"]),
    })
  ),
  corridors: z.record(z.string(), corridor),
  lines: z.record(
    z.string(),
    z.object({
      start: z.number(),
      path: z.array(z.string()),
      end: z.number(),
    })
  ),
})

export type Skeleton = z.infer<typeof skeletonSchema>
export type Corridor = z.infer<typeof corridor>
type SkeletonStop = z.infer<typeof stop>
export type NameSide = NonNullable<SkeletonStop["name"]>
export type Street = Skeleton["streets"][number]

export function loadSkeleton(): Skeleton {
  return skeletonSchema.parse(json)
}
