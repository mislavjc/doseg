import { connection } from "next/server"

import { apiErrorResponse, jsonResponse } from "@/lib/api-response"
import { getVehicleFeed } from "@/lib/gtfs-rt"

export async function GET() {
  await connection()
  try {
    const { response } = jsonResponse(
      await getVehicleFeed(),
      "public, max-age=5"
    )
    return response
  } catch (error) {
    return apiErrorResponse("vehicles route error", error, 500)
  }
}
