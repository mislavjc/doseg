import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET } from "./route"

const zagreb = { city_district: "Zagreb", city: "Grad Zagreb" }

/** Answers from the two outside services; without one, it is down. */
interface Outside {
  photon?: Record<string, string>
  nominatim?: { name: string; address: Record<string, string> }
}

async function nameAt(
  lat: number,
  lon: number,
  { photon, nominatim }: Outside
) {
  vi.stubGlobal("fetch", (url: string) => {
    if (url.includes("photon")) {
      return photon
        ? Promise.resolve(
            Response.json({
              features: [
                { properties: photon, geometry: { coordinates: [lon, lat] } },
              ],
            })
          )
        : Promise.reject(new TypeError("fetch failed"))
    }
    return Promise.resolve(
      nominatim
        ? Response.json({ ...nominatim, lat: String(lat), lon: String(lon) })
        : new Response("", { status: 503 })
    )
  })
  const res = await GET(
    new NextRequest(`http://localhost/api/reverse?lat=${lat}&lon=${lon}`)
  )
  const body: unknown = await res.json()
  return body
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("a point on the main square", () => {
  it.each<[string, Outside]>([
    [
      "Photon knows only the city",
      { photon: { name: "Zagreb", type: "city" } },
    ],
    [
      "Photon is down and Nominatim knows only the area",
      {
        nominatim: {
          name: "",
          address: {
            ...zagreb,
            quarter: "Kaptol",
            suburb: "Gradska četvrt Gornji grad - Medveščak",
            postcode: "10106",
            country: "Hrvatska",
          },
        },
      },
    ],
    ["both are down", {}],
  ])("has its own name when %s", async (_, outside) => {
    expect(await nameAt(45.8131, 15.9775, outside)).toEqual({
      display_name: "Trg bana Josipa Jelačića 7, Zagreb",
    })
  })
})

it.each<[string, Outside]>([
  [
    "Ilica 5, Zagreb",
    { photon: { street: "Ilica", housenumber: "5", city: "Zagreb" } },
  ],
  [
    "Park Zrinjevac, Zagreb",
    { photon: { name: "Park Zrinjevac", city: "Zagreb", type: "other" } },
  ],
  [
    "Avenija Dubrovnik 16, Zagreb",
    {
      nominatim: {
        name: "McDonald's",
        address: { ...zagreb, road: "Avenija Dubrovnik", house_number: "16" },
      },
    },
  ],
  [
    "Park Zrinjevac, Zagreb",
    { nominatim: { name: "Park Zrinjevac", address: zagreb } },
  ],
])("keeps the outside name %s", async (label, outside) => {
  expect(await nameAt(45.8131, 15.9775, outside)).toEqual({
    display_name: label,
  })
})

it("keeps the settlement where we know no address or stop", async () => {
  expect(
    await nameAt(45.95, 15.95, { photon: { name: "Selo", type: "city" } })
  ).toEqual({ display_name: "Selo" })
  expect(
    await nameAt(45.95, 15.95, {
      nominatim: { name: "", address: { village: "Općina Selo" } },
    })
  ).toEqual({ display_name: "Selo" })
})
