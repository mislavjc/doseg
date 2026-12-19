import { createHash } from "node:crypto"
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, relative } from "node:path"
import { pipeline } from "node:stream/promises"

function digest(bytes: string | Buffer) {
  return createHash("sha256").update(bytes).digest("hex")
}

export async function fileDigest(path: string) {
  const hash = createHash("sha256")
  await pipeline(createReadStream(path), hash)
  return hash.digest("hex")
}

export async function writeHero(
  output: string,
  previous: string | undefined,
  inputs: { source: string; params: ReadonlyArray<unknown> },
  render: () => Promise<Buffer>,
  root = process.cwd()
) {
  const prefix = `${inputs.source}:${digest(JSON.stringify(inputs.params))}:`
  const cached = join(
    root,
    ".cache",
    "hero-crops",
    digest(relative(root, output))
  )
  const signature = `${cached}.sig`
  if (
    previous?.startsWith(prefix) &&
    existsSync(output) &&
    previous === prefix + digest(readFileSync(output))
  ) {
    return previous
  }

  mkdirSync(dirname(output), { recursive: true })
  if (existsSync(signature) && existsSync(cached)) {
    const sig = readFileSync(signature, "utf8")
    if (sig.startsWith(prefix)) {
      const bytes = readFileSync(cached)
      if (sig === prefix + digest(bytes)) {
        writeFileSync(output, bytes)
        return sig
      }
    }
  }

  const bytes = await render()
  const sig = prefix + digest(bytes)
  mkdirSync(dirname(cached), { recursive: true })
  writeFileSync(cached, bytes)
  writeFileSync(signature, sig)
  writeFileSync(output, bytes)
  return sig
}
