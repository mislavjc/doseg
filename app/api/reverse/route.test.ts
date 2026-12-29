import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"

import { GET } from "./route"

async function nameAt(
  lat: number,
  lon: number,
  properties: Record<string, string>
) {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      Response.json({
        features: [{ properties, geometry: { coordinates: [lon, lat] } }],
      })
    )
  )
  const res = await GET(
    new NextRequest(`http://localhost/api/reverse?lat=${lat}&lon=${lon}`)
  )
  const body: unknown = await res.json()
  return body
}

const city = { name: "Zagreb", type: "city" }

afterEach(() => {
  vi.unstubAllGlobals()
})

it("names the main square, not the city around it", async () => {
  expect(await nameAt(45.8131, 15.9775, city)).toEqual({
    display_name: expect.stringContaining("Trg bana Josipa Jelačića"),
  })
})

it("keeps a street or a named place from the outside source", async () => {
  const street = { street: "Ilica", housenumber: "5", city: "Zagreb" }
  expect(await nameAt(45.8131, 15.9775, street)).toEqual({
    display_name: "Ilica 5, Zagreb",
  })
  const park = { name: "Park Zrinjevac", city: "Zagreb", type: "other" }
  expect(await nameAt(45.8103, 15.9785, park)).toEqual({
    display_name: "Park Zrinjevac, Zagreb",
  })
})

it("keeps the settlement where we know no address or stop", async () => {
  const village = { name: "Selo", type: "city" }
  expect(await nameAt(45.95, 15.95, village)).toEqual({ display_name: "Selo" })
})
