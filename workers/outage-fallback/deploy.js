// Body of a Capy `execute` program: see README.md. Expects `folder` (from
// save.ts), `source` (this folder) and `targets`: [Worker name, ORIGIN or null].
const account = "4b193c5e8516cbd44815cc1b7ce108c6"
const cf = async (code) => {
  const answer = await tools.cloudflare.execute({
    account_id: account,
    truncate: false,
    code,
  })
  return typeof answer === "string" ? JSON.parse(answer) : answer
}
const text = async (name) =>
  (await tools.capy.read({ path: `${folder}/${name}` })).content
const manifest = await text("upload.json")
const worker = await text("worker.js")
// Answers are cut at about 32,000 characters, so hashes travel shortened.
const full = new Map(
  Object.values(JSON.parse(manifest)).map((f) => [f.hash.slice(0, 9), f.hash])
)
const deployed = []
for (const [name, origin] of targets) {
  const script = `/accounts/${account}/workers/scripts/${name}`
  const session = await cf(`async () => {
    const { jwt, buckets = [] } = (await cloudflare.request({ method: "POST",
      path: "${script}/assets-upload-session", body: { manifest: ${manifest} } })).result
    return { jwt, buckets: buckets.map((b) => b.map((h) => h.slice(0, 9)).join("")) }
  }`)
  const buckets = session.buckets.map((b) =>
    (b.match(/.{9}/g) ?? []).map((h) => full.get(h))
  )
  const file = `${folder}/session.json`
  await tools.capy.write({
    path: file,
    content: JSON.stringify({ account, jwt: session.jwt, buckets }),
  })
  const sent = await tools.capy.bash({
    command: `bun ${source}/upload.ts ${folder} ${file}; code=$?; rm -f ${file}; exit $code`,
    timeout: 600,
  })
  if (sent.pending) throw new Error("the upload is still running: run this again")
  const { jwt } = JSON.parse(await text("done.json"))
  await tools.capy.bash({ command: `rm -f ${folder}/done.json` })
  const metadata = {
    main_module: "worker.js",
    compatibility_date: "2026-12-28",
    observability: { enabled: true },
    bindings: [
      { type: "assets", name: "ASSETS" },
      ...(origin ? [{ type: "plain_text", name: "ORIGIN", text: origin }] : []),
    ],
    assets: {
      jwt,
      config: {
        run_worker_first: true,
        html_handling: "none",
        not_found_handling: "none",
      },
    },
  }
  deployed.push(
    await cf(`async () => {
      const form = new FormData()
      form.append("metadata", new Blob([${JSON.stringify(JSON.stringify(metadata))}], { type: "application/json" }))
      form.append("worker.js", new Blob([${JSON.stringify(worker)}], { type: "application/javascript+module" }), "worker.js")
      const { result } = await cloudflare.request({ method: "PUT", path: "${script}", body: form })
      const address = await cloudflare.request({ method: "POST", path: "${script}/subdomain",
        body: { enabled: ${Boolean(origin)}, previews_enabled: false } })
      return { worker: result.id, workersDev: address.result.enabled }
    }`)
  )
}
return deployed
