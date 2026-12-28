import { describe, expect, it } from "vitest"

import {
  generalHospitals,
  hospitalForKvart,
  hospitalNear,
  loadHospitals,
} from "./hospitals"
import { loadKvart, loadKvartIndex, loadPois } from "./kvart-data"
import { nearestPois } from "./okolina"

const REBRO = 29_258_328
const MERKUR = 589_021_801
const AKROMION = { osmId: 1_253_297_761, lat: 45.7604884, lon: 15.9940061 }

describe("the checked hospital list", () => {
  it("covers every hospital in the OSM snapshot, each with a source", () => {
    const byPlace = new Set(loadHospitals().map((h) => `${h.lat},${h.lon}`))
    const snapshot = loadPois().filter((p) => p.category === "hospital")
    expect(snapshot.filter((p) => !byPlace.has(`${p.lat},${p.lon}`))).toEqual(
      []
    )
    expect(snapshot.length).toBeGreaterThan(0)
    for (const h of loadHospitals()) {
      expect(h.source).toMatch(/^https:\/\//u)
      expect(h.reason).not.toBe("")
    }
  })

  it("counts only the public hospitals with adult emergency care", () => {
    expect(generalHospitals().map((h) => h.name)).toEqual([
      "KBC Zagreb, Rebro",
      "KBC Sestre milosrdnice, Vinogradska",
      "KB Sveti Duh",
      "KB Dubrava",
      "KB Merkur",
    ])
  })
})

describe("the nearest hospital", () => {
  it("is not the private one next door", () => {
    expect(hospitalNear(AKROMION.lat, AKROMION.lon)?.name).toBe("KB Merkur")
    const place = nearestPois(AKROMION.lon, AKROMION.lat).find(
      (p) => p.key === "hospital"
    )
    expect(place?.name).toBe("KB Merkur")
    expect(place?.distM).toBeGreaterThan(6000)
  })

  it("is the closest general one for a kvart, not the fastest", () => {
    const trips = [
      { osmId: AKROMION.osmId, km: 1, minutes: 5 },
      { osmId: REBRO, km: 7, minutes: 50 },
      { osmId: MERKUR, km: 6.6, minutes: 53 },
    ]
    expect(hospitalForKvart(trips)).toEqual({
      name: "KB Merkur",
      km: 6.6,
      minutes: 53,
    })
    expect(hospitalForKvart([])).toBeNull()
  })

  it("has a distance and a travel time on every kvart page", () => {
    const kvarts = loadKvartIndex()
    expect(kvarts).toHaveLength(17)
    for (const { slug } of kvarts) {
      const data = loadKvart(slug)
      expect(data?.hospital?.km).toBeGreaterThan(0)
      expect(data?.hospital?.minutes).toBeGreaterThan(0)
      expect(data?.poi.find((c) => c.key === "hospital")?.nearestName).toBe(
        data?.hospital?.name
      )
    }
  })

  it("replaces Akromion in Novi Zagreb - istok", () => {
    const hospital = loadKvart("novi-zagreb-istok")?.poi.find(
      (c) => c.key === "hospital"
    )
    expect(hospital?.nearestName).toBe("KB Merkur")
    expect(hospital?.count).toBe(0)
  })
})
