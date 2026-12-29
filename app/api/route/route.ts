import type { NextRequest } from "next/server"

import { apiErrorResponse, jsonResponse } from "@/lib/api-response"
import { planDirections } from "@/lib/directions"
import { secondsOfDay } from "@/lib/zagreb-time"

function parseDepartureTime(timeStr: string | null): number {
  if (timeStr) {
    const [h, m] = timeStr.split(":").map(Number)
    if (!Number.isNaN(h) && !Number.isNaN(m)) {
      return h * 3600 + m * 60
    }
  }
  return secondsOfDay()
}

function parseCoord(value: string | null): number {
  return Number.parseFloat(value ?? "")
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const originLat = parseCoord(searchParams.get("originLat"))
  const originLon = parseCoord(searchParams.get("originLon"))
  const destLat = parseCoord(searchParams.get("destLat"))
  const destLon = parseCoord(searchParams.get("destLon"))

  if (
    Number.isNaN(originLat) ||
    Number.isNaN(originLon) ||
    Number.isNaN(destLat) ||
    Number.isNaN(destLon)
  ) {
    return Response.json(
      { error: "originLat, originLon, destLat and destLon are required" },
      { status: 400 }
    )
  }

  try {
    const itinerary = await planDirections({
      origin: { lat: originLat, lon: originLon },
      dest: { lat: destLat, lon: destLon },
      departure: parseDepartureTime(searchParams.get("time")),
      useBajs: searchParams.get("bajs") === "1",
    })

    if (!itinerary) {
      return Response.json({ error: "Route not found" }, { status: 404 })
    }

    const { response } = jsonResponse(itinerary, "private, max-age=5")
    return response
  } catch (error) {
    return apiErrorResponse("route route error", error, 502)
  }
}
