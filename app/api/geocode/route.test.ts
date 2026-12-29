import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import { GET } from "./route"

type Reply = () => Promise<Response>

const json = (body: unknown) => () => Promise.resolve(Response.json(body))
/** What geoportal.dgu.hr sent with status 200 while its service was off. */
const xml = () =>
  Promise.resolve(new Response('<?xml version="1.0"?><ows:ExceptionReport/>'))
const down = () => Promise.reject(new TypeError("fetch failed"))

const photonHit = json({
  features: [
    {
      properties: { name: "Muzej Mimara", city: "Zagreb", osm_key: "tourism" },
      geometry: { coordinates: [15.967, 45.808] },
    },
  ],
})
const nominatimHit = json([
  { display_name: "Muzej Mimara, Zagreb", lat: "45.808", lon: "15.967" },
])

function stubSources(photon: Reply, nominatim: Reply) {
  const hosts: Array<string> = []
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const { host } = new URL(url)
    hosts.push(host)
    const reply = host.includes("photon") ? photon : nominatim
    return Promise.race([
      reply(),
      new Promise<never>((_, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("timed out", "TimeoutError"))
        )
      }),
    ])
  })
  return hosts
}

async function search(q: string) {
  const res = await GET(
    new NextRequest(
      `http://localhost/api/geocode?${new URLSearchParams({ q })}`
    )
  )
  const body: unknown = await res.json()
  return { status: res.status, body }
}

const never: Reply = () => new Promise(() => {})

describe("/api/geocode", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("answers a street address from the committed register, never from the state service", async () => {
    const hosts = stubSources(photonHit, nominatimHit)
    const { status, body } = await search("ilica 5")
    expect(status).toBe(200)
    expect(body).toHaveProperty("0.kind", "address")
    expect(body).toHaveProperty("0.display_name", "Ilica 5, Donji grad")
    expect(hosts.toSorted()).toEqual([
      "nominatim.openstreetmap.org",
      "photon.komoot.io",
    ])
  })

  it("suggests the kvart before a street with a similar name", async () => {
    const kvart = json({
      features: [
        {
          properties: {
            name: "Trešnjevka - jug",
            city: "Zagreb",
            osm_key: "boundary",
          },
          geometry: { coordinates: [15.9249, 45.7887] },
        },
      ],
    })
    stubSources(kvart, down)
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { body } = await search("Trešnjevka")
    expect(body).toMatchObject([
      { display_name: "Park Stara Trešnjevka, Trešnjevka - sjever" },
      { display_name: "Trešnjevka - jug, Zagreb" },
      { display_name: "Trešnjevac, Trešnjevka - sjever" },
      { display_name: "Trešnjevački trg, Trešnjevka - sjever" },
    ])
  })

  it.each<[string, Reply]>([
    ["replies with XML", xml],
    ["is unreachable", down],
    ["answers 500", () => Promise.resolve(new Response("", { status: 500 }))],
    ["changes its format", json({ features: "none" })],
  ])("keeps the other source when one %s", async (_, broken) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    stubSources(broken, nominatimHit)
    expect(await search("mimara muzej")).toMatchObject({
      status: 200,
      body: [{ display_name: "Muzej Mimara, Zagreb" }],
    })
    stubSources(photonHit, broken)
    expect(await search("mimara muzej")).toMatchObject({
      status: 200,
      body: [{ display_name: "Muzej Mimara, Zagreb" }],
    })
  })

  it("still finds an address when both sources hang, within 2 s", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    stubSources(never, never)
    const started = Date.now()
    const { status, body } = await search("ilica 5")
    expect(status).toBe(200)
    expect(body).toHaveProperty("0.display_name", "Ilica 5, Donji grad")
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it("reports an outage instead of an empty list when nothing could answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    stubSources(down, xml)
    expect((await search("mimara muzej")).status).toBe(503)
  })

  it("answers an empty list when the sources work and find nothing", async () => {
    stubSources(json({ features: [] }), json([]))
    expect(await search("qwxqwx")).toEqual({ status: 200, body: [] })
  })
})

const nominatimItem = (
  name: string,
  address: Record<string, string>,
  lat: string
) => ({
  name,
  display_name: `${name}, Mjesni odbor Lanište, Grad Zagreb, 10173, Hrvatska`,
  address: { city_district: "Zagreb", city: "Grad Zagreb", ...address },
  lat,
  lon: "15.94",
})

it("shortens Nominatim's names to place, street and town", async () => {
  stubSources(
    json({ features: [] }),
    json([
      nominatimItem("Arena Zagreb", { road: "Ulica Vice Vukova" }, "45.771"),
      nominatimItem("Gradska četvrt Trešnjevka - jug", {}, "45.788"),
      nominatimItem("", { road: "Lanište", house_number: "1" }, "45.775"),
    ])
  )
  const { body } = await search("arena zagreb")
  vi.unstubAllGlobals()
  expect(body).toMatchObject([
    { display_name: "Arena Zagreb, Ulica Vice Vukova, Zagreb" },
    { display_name: "Trešnjevka - jug, Zagreb" },
    { display_name: "Lanište 1, Zagreb" },
  ])
})
