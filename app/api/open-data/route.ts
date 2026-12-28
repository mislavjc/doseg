import { loadScores } from "@/lib/district-scores"

export function GET() {
  const scores = loadScores()
  if (!scores) {
    return Response.json({ error: "Data not available" }, { status: 404 })
  }
  return new Response(JSON.stringify(scores, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition":
        'attachment; filename="doseg-district-scores.json"',
      "Cache-Control": "public, max-age=3600",
    },
  })
}
