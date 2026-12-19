import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, it, vi } from "vitest"

import { fileDigest, writeHero } from "../scripts/lib/hero-cache"

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "hero-cache-"))
  const path = join(root, "public", "hero-8.png")
  const render = vi
    .fn<() => Promise<Buffer>>()
    .mockResolvedValue(Buffer.from("new map"))
  const build = (source: string, previous?: string, cutoff = 80) =>
    writeHero(path, previous, { source, params: [cutoff] }, render, root)
  return {
    root,
    path,
    render,
    build,
    [Symbol.dispose]() {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

it("restores a verified render after a git reset, even with legacy metadata", async () => {
  using f = fixture()
  const sig = await f.build("osm-a")
  expect(await f.build("osm-a", sig)).toBe(sig)
  writeFileSync(f.path, "old map")
  expect(await f.build("osm-a", "legacy")).toBe(sig)
  expect(readFileSync(f.path, "utf8")).toBe("new map")
  expect(f.render).toHaveBeenCalledOnce()
})

it("invalidates on option changes and different PBF bytes with identical size and mtime", async () => {
  using f = fixture()
  const pbf = join(f.root, "croatia.osm.pbf")
  const source = (bytes: string) => {
    writeFileSync(pbf, bytes)
    utimesSync(pbf, 1000, 1000)
    return fileDigest(pbf)
  }
  const first = await f.build(await source("abc"))
  const changed = await source("abd")
  const second = await f.build(changed, first)
  expect(second).not.toBe(first)
  expect(await f.build(changed, second, 81)).not.toBe(second)
  expect(f.render).toHaveBeenCalledTimes(3)
})

it("rerenders when both the PNG and its cached copy are damaged", async () => {
  using f = fixture()
  const sig = await f.build("osm-a")
  const cache = join(f.root, ".cache", "hero-crops")
  const copy = readdirSync(cache).find((name) => !name.endsWith(".sig"))
  writeFileSync(join(cache, copy!), "damaged")
  writeFileSync(f.path, "damaged")
  expect(await f.build("osm-a", sig)).toBe(sig)
  expect(f.render).toHaveBeenCalledTimes(2)
  expect(readFileSync(f.path, "utf8")).toBe("new map")
})
