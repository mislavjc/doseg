# Outage fallback

Keeps doseg.hr pages loading while the server is off. The Worker
`doseg-fallback` asks the server first for every request and hands its answer
over untouched. Only when the server answers 502-504 or 520-530, or says nothing
for 3 seconds, does it serve a copy saved beforehand.

It is **not attached** to doseg.hr. Attach it just before planned downtime and
detach it afterwards.

| request while the server is off | answer |
| --- | --- |
| every page in the sitemap except `/karta`, with its scripts, fonts and images | saved copy, 200 |
| `/karta`, address pages, unknown paths | notice in Croatian, 503 with `Retry-After: 600` |
| in-app navigation (RSC) | 503, which makes Next.js load the full page |
| `/api/search-index`, `/api/line-stops` | saved copy |
| the rest of `/api/*` | not routed here, so Cloudflare's own error |

Copies and notices are `no-store` and carry `X-Doseg-Fallback`. Nothing the
server answers gets that header. Pages hold the whole timetable and the browser
picks the day, so a copy stays right past midnight. It goes out of date when the
site is **deployed**: refresh it then.

`save.ts` crawls the live site and bundles the Worker, `upload.ts` sends the
files, `deploy.js` publishes. `GET /__doseg-fallback` on an attached Worker says
which commit it holds.

## Runbook

Each block is one Capy `execute` program. Run them in order: 1 (only if a deploy
happened), 2, 3, restart, 6, 4. Block 5 at any moment.

### 1. Refresh the copies

Takes 2 to 4 minutes. Safe while attached. Needed when block 3 says `stale`.

```js
const tree = "/home/user/.capy/work/doseg-fallback-src"
const folder = "/home/user/.capy/work/doseg-fallback-out"
const source = tree + "/workers/outage-fallback"
const sh = async (command) => {
  let r = await tools.capy.bash({ command, timeout: 900 })
  if (r.pending) { await waitFor(r.pending) }
  return r.output
}
await sh(`cd /workspace/doseg && git fetch -q origin feat/outage-fallback && (test -d ${tree} || git worktree add -f --detach ${tree} origin/feat/outage-fallback) && cd ${tree} && git checkout -q --detach origin/feat/outage-fallback && bun install --frozen-lockfile > /dev/null 2>&1; echo ready`)
await sh(`rm -rf ${folder}; cd ${tree} && bun workers/outage-fallback/save.ts ${folder} > /tmp/fallback-save.txt 2>&1`)
const saved = (await tools.capy.read({ path: "/tmp/fallback-save.txt" })).content
if (!saved.startsWith('{"commit"')) return { failed: saved.slice(0, 2000) }
const program = (await tools.capy.read({ path: source + "/deploy.js" })).content
const Program = (async () => {}).constructor
const deployed = await new Program("tools", "waitFor", "folder", "source", "targets", program)(
  tools, waitFor, folder, source, [["doseg-fallback", null]])
return { saved, deployed }
```

Good: `saved` shows about 1,400 pages and `deployed` names `doseg-fallback` with
`workersDev: false`. On `failed`, the Worker is unchanged: run it again.

### 2. Attach the routes

Removes its own routes again if any is not set to fail open.

```js
return await tools.cloudflare.execute({ account_id: "4b193c5e8516cbd44815cc1b7ce108c6", code: `async () => {
  const routes = "/zones/c67206394de11c49cb0e04fa46279d8c/workers/routes"
  const script = "doseg-fallback"
  await cloudflare.request({ method: "GET", path: "/accounts/" + accountId + "/workers/scripts/" + script + "/settings" })
  const before = (await cloudflare.request({ method: "GET", path: routes })).result
  if (before.length > 0) return { stopped: "routes exist already", before }
  const wanted = [
    { pattern: "doseg.hr/api/*" },
    { pattern: "doseg.hr/api/search-index", script, request_limit_fail_open: true },
    { pattern: "doseg.hr/api/line-stops", script, request_limit_fail_open: true },
    { pattern: "doseg.hr/*", script, request_limit_fail_open: true },
  ]
  let problem = null
  try {
    for (const body of wanted) {
      const { result } = await cloudflare.request({ method: "POST", path: routes, body })
      if (body.script && !result.request_limit_fail_open) {
        await cloudflare.request({ method: "PUT", path: routes + "/" + result.id, body })
      }
    }
  } catch (error) { problem = error.message }
  const after = (await cloudflare.request({ method: "GET", path: routes })).result
  if (!problem && after.some((r) => r.script && !r.request_limit_fail_open)) problem = "a route is not fail open"
  if (!problem && after.length === wanted.length) return { attached: after }
  for (const r of after) await cloudflare.request({ method: "DELETE", path: routes + "/" + r.id })
  return { removedAgain: true, problem, after }
}` })
```

Good: `attached` with four routes, `request_limit_fail_open: true` on the three
that name the Worker. `doseg.hr/api/*` has no script on purpose.

### 3. Check they are on

Wait about 30 seconds after block 2. Use it again during the outage.

```js
const routes = await tools.cloudflare.execute({ account_id: "4b193c5e8516cbd44815cc1b7ce108c6", code: `async () =>
  (await cloudflare.request({ method: "GET", path: "/zones/c67206394de11c49cb0e04fa46279d8c/workers/routes" })).result
    .map((r) => [r.pattern, r.script ?? "none", r.request_limit_fail_open])` })
const check = await tools.capy.bash({ timeout: 200, yield_seconds: 60, command: `
w=$(curl -s -m 20 https://doseg.hr/__doseg-fallback | grep -o '"commit":"[0-9a-f]*"'); h=$(curl -s -m 20 https://doseg.hr/api/health | grep -o '"commit":"[0-9a-f]*"')
echo "worker ${w:-NOT ATTACHED}"; echo "server ${h:-NO ANSWER}"
[ -n "$h" ] && [ -n "$w" ] && { [ "$w" = "$h" ] && echo "copies current" || echo "copies stale: run block 1"; }
for p in / /linije /linije/109 /linije/8 /stanice/kvaternikov-trg /karta /robots.txt /doseg-mark.png; do
  curl -s -m 30 -o /dev/null -D /tmp/h -H 'Accept: text/html' -w "$p %{http_code} %{time_total}s " "https://doseg.hr$p"
  grep -i '^x-doseg-fallback' /tmp/h | tr -d '\\r' || echo "from the server"
done` })
return { routes, check: check.output }
```

- Server on: `copies current`, every line 200 and `from the server`.
- Server off: `server NO ANSWER`, every line 200 with `x-doseg-fallback: copy`,
  `/karta` 503 with `notice`.

### 4. Detach everything

Run block 6 first. Deletes only the four routes above.

```js
return await tools.cloudflare.execute({ account_id: "4b193c5e8516cbd44815cc1b7ce108c6", code: `async () => {
  const routes = "/zones/c67206394de11c49cb0e04fa46279d8c/workers/routes"
  const ours = ["doseg.hr/*", "doseg.hr/api/line-stops", "doseg.hr/api/search-index", "doseg.hr/api/*"]
  const list = async () => (await cloudflare.request({ method: "GET", path: routes })).result
  const on = await list()
  for (const pattern of ours)
    for (const r of on.filter((r) => r.pattern === pattern))
      await cloudflare.request({ method: "DELETE", path: routes + "/" + r.id })
  return { left: await list() }
}` })
```

Good: `left` is empty. Block 3 then says `NOT ATTACHED`.

### 5. Roll back at once

Block 4, straight away, without block 6. All traffic goes directly to the server
again within seconds. If the server is off at that moment, visitors get
Cloudflare's error page until it is back.

### 6. After the restart, before detaching

The Caddyfile puts long cache headers on scripts and images even when the app
behind it is still starting, so Cloudflare can keep a 502 for them. Purge once
the server answers, while the Worker still covers visitors.

```js
const health = await tools.capy.bash({ timeout: 100, command: `for i in 1 2 3 4 5; do curl -s -m 10 -o /dev/null -w '%{http_code} ' https://doseg.hr/api/health; sleep 3; done` })
if (health.output.trim() !== "200 200 200 200 200") return { wait: health.output }
return await tools.cloudflare.execute({ account_id: "4b193c5e8516cbd44815cc1b7ce108c6", code: `async () =>
  (await cloudflare.request({ method: "POST", path: "/zones/c67206394de11c49cb0e04fa46279d8c/purge_cache", body: { purge_everything: true } })).success` })
```

Good: `true`. On `wait`, run it again in a minute. Then block 3 (all `from the
server`), then block 4, then block 3 again.

## Limits

The free plan gives the whole account 100,000 Worker requests a day, reset at
00:00 UTC. Every page, script and image counts while attached; most of `/api/*`
does not. The busiest hour on Dec 28 2026 had 23,605 requests to the site, so do
not leave it attached for a day. Over the limit, fail-open routes send requests
straight to the server.

## Trying it without doseg.hr

Deploy with a target like `["doseg-fallback-test-down", "https://doseg.hr:8443"]`.
Nothing listens on that port, so Cloudflare answers a real 522 and the Worker's
workers.dev address shows the outage. With `"https://doseg.hr"` it shows normal
operation. Delete test Workers afterwards: they are public copies of the site.
