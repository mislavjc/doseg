import { TimetableNote } from "./open-tab-check"

/**
 * Marks where a page starts to show facts from the timetable. On a repeat visit
 * the service worker paints what is above at once, and holds the rest until the
 * server confirms the timetable (docs/stored-pages.md). Nothing above it may
 * hold a departure, a frequency or a first or last time.
 *
 * `className` is the look of the note that takes the place of the rest when
 * there is no connection.
 */
export function TimetableCut({
  className,
  floats = false,
  isList = false,
}: {
  className: string
  /** The note lies over the page, not in it. */
  floats?: boolean
  /** The page lists changes: the note speaks of a list, not a timetable. */
  isList?: boolean
}) {
  return (
    <>
      <template
        data-timetable-cut=""
        className={`font-heros text-body text-ink-muted ${className}`}
      />
      <TimetableNote className={className} floats={floats} isList={isList} />
    </>
  )
}
