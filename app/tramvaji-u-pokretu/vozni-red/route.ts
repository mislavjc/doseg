import { loadTimetable } from "../timetable"

/** The day trams' timetable for the moving map, fetched once the map is drawn. */
export function GET() {
  return Response.json(loadTimetable(), {
    headers: { "Cache-Control": "public, max-age=3600" },
  })
}
