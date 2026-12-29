/**
 * Sends the saved files to Cloudflare.
 *
 *   bun workers/outage-fallback/upload.ts <out folder> <session.json>
 *
 * The session is the answer to Cloudflare's assets-upload-session call. Writes
 * done.json with the token that attaches the files to a Worker version.
 */
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

import { z } from "zod"

const [out, sessionFile] = process.argv.slice(2)
if (!out || !sessionFile) {
  throw new Error("usage: bun upload.ts <out folder> <session.json>")
}
const Session = z.object({
  account: z.string(),
  jwt: z.string(),
  buckets: z.array(z.array(z.string())),
})
const Uploaded = z.object({
  result: z.object({ jwt: z.string().optional() }).nullish(),
})
const session = Session.parse(JSON.parse(await readFile(sessionFile, "utf8")))
const { buckets } = session

async function send(bucket: Array<string>): Promise<string | undefined> {
  const form = new FormData()
  for (const hash of bucket) {
    // oxlint-disable-next-line no-await-in-loop -- one bucket is one request
    const bytes = await readFile(join(out, "assets", hash))
    form.append(
      hash,
      new File([bytes.toString("base64")], hash, {
        type: "application/octet-stream",
      })
    )
  }
  for (let attempt = 1; ; attempt++) {
    // oxlint-disable-next-line no-await-in-loop -- retries
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${session.account}/workers/assets/upload?base64=true`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${session.jwt}` },
        body: form,
      }
    )
    if (response.ok) {
      // oxlint-disable-next-line no-await-in-loop -- returns
      return Uploaded.parse(await response.json()).result?.jwt
    }
    if (attempt === 5) {
      throw new Error(`upload answered ${response.status}`)
    }
    // oxlint-disable-next-line no-await-in-loop -- retries
    await sleep(attempt * 2000)
  }
}

// With nothing new to send, the session token is already the final one.
let done = buckets.length === 0 ? session.jwt : undefined
const waiting = [...buckets]
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      // oxlint-disable-next-line no-await-in-loop -- four at a time
      done = (await send(next)) ?? done
    }
  })
)
if (!done) {
  throw new Error("Cloudflare did not confirm the upload")
}
await writeFile(join(out, "done.json"), JSON.stringify({ jwt: done }))
// oxlint-disable-next-line no-console -- the result
console.log(`${buckets.flat().length} files sent`)
