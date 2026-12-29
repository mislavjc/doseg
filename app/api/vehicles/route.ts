import { connection } from "next/server"

import { apiErrorResponse, jsonResponse } from "@/lib/api-response"
import { getVehiclePositions, waitForLive } from "@/lib/gtfs-rt"

export async function GET() {
  await connection()
  try {
    await waitForLive()
    const vehicles = getVehiclePositions()

    const { response } = jsonResponse(vehicles, "public, max-age=15")
    return response
  } catch (error) {
    return apiErrorResponse("vehicles route error", error, 500)
  }
}
