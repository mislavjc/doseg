# Outage fallback

Keeps doseg.hr pages loading while the server is off. The Worker
`doseg-fallback` asks the server for every request and hands its answer over
untouched. When the server answers 502-504 or 520-530, or says nothing for
3 seconds (10 for addresses without a copy), that request gets a copy saved
beforehand.

A Cloudflare location also remembers an outage, so only its first visitor waits:

- **Down:** a request fails or stays silent, and two separate checks of `/linije`,
  a second apart, fail too. That takes 1 to 4 seconds. One slow or failed answer
  never counts.
- **While down:** copies at once. Every request still asks the server in the
  background.
- **Up:** the first good answer from the server itself. Files from Cloudflare's
  cache do not count. The request that finds out still gets a copy.
- A location with no visitors forgets after 15 minutes.

The lookup runs beside the request to the server, so normal answers do not wait
for it.

It is **not attached** to doseg.hr. Attach it just before planned downtime and
detach it afterwards.

| request while the server is off | answer |
| --- | --- |
| every page in the sitemap except `/karta`, with its scripts, fonts and images | saved copy, 200 |
| `/karta`, address pages, unknown paths | notice in Croatian, 503 with `Retry-After: 600` |
| in-app navigation (RSC) | 503, which makes Next.js load the full page |
| `/api/build`, `/api/search-index`, `/api/line-stops` | saved copy |
| the rest of `/api/*` | not routed here, so Cloudflare's own error |

Copies and notices are `no-store` and carry `X-Doseg-Fallback`. Nothing the
server answers gets that header. Phones that keep pages of their own
(`docs/stored-pages.md`) ask `/api/build` first: a stored page of the same build
shows in full, any other is replaced by the copy. Pages hold the whole timetable and the browser
picks the day, so a copy stays right past midnight. It goes out of date when the
site is **deployed**: refresh it then.

`save.ts` crawls the live site and bundles the Worker, `upload.ts` sends the
files, `deploy.js` publishes. `GET /__doseg-fallback` on an attached Worker says
which commit it holds and whether the location it ran in knows the server is
down (`serverKnownDown`).

## Runbook

Each block is one Capy `execute` program. Run them in order: 1 (only if a deploy
happened), 2, 3, restart, 6, 4. Block 5 at any moment.

### 1. Refresh the copies

Two programs, about 3 minutes. Safe while attached. Needed when block 3 says
`stale`.

**1a. Save the site.** The program stops at `waitFor` and the result arrives as
the next turn.

```js
const r = await tools.capy.bash({ timeout: 900, command: `
tree=/home/user/.capy/work/doseg-fallback-src; out=/home/user/.capy/work/doseg-fallback-out
cd /workspace/doseg && git fetch -q origin main \
&& { test -d $tree || git worktree add -f --detach $tree origin/main; } \
&& cd $tree && git checkout -q --detach origin/main \
&& { bun install --frozen-lockfile > /dev/null 2>&1; bun workers/outage-fallback/save.ts $out; } && echo SAVED` })
if (r.pending) await waitFor(r.pending)
return r.output
```

Good: a line with about 1,400 pages, then `SAVED`. Anything else: run it again.
The Worker has not changed yet.

**1b. Publish.** Only after `SAVED`.

```js
const folder = "/home/user/.capy/work/doseg-fallback-out"
const source = "/home/user/.capy/work/doseg-fallback-src/workers/outage-fallback"
const program = (await tools.capy.read({ path: source + "/deploy.js" })).content
const Program = (async () => {}).constructor
return await new Program("tools", "folder", "source", "targets", program)(
  tools, folder, source, [["doseg-fallback", null]])
```

Do this at least 10 minutes before the server goes off: right after a publish,
some files took up to a second or were missed.

Good: `doseg-fallback` with `workersDev: false`. On an error the Worker keeps its
old copies: run 1b again.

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
    { pattern: "doseg.hr/api/build", script, request_limit_fail_open: true },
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

Good: `attached` with five routes, `request_limit_fail_open: true` on the four
that name the Worker. `doseg.hr/api/*` has no script on purpose.

### 3. Check they are on

Wait about 30 seconds after block 2. Use it again during the outage.

```js
const routes = await tools.cloudflare.execute({ account_id: "4b193c5e8516cbd44815cc1b7ce108c6", code: `async () =>
  (await cloudflare.request({ method: "GET", path: "/zones/c67206394de11c49cb0e04fa46279d8c/workers/routes" })).result
    .map((r) => [r.pattern, r.script ?? "none", r.request_limit_fail_open])` })
const check = await tools.capy.bash({ timeout: 200, yield_seconds: 60, command: `
w=$(curl -s -m 20 https://doseg.hr/__doseg-fallback | grep -o '"commit":"[0-9a-f]*"'); h=$(curl -s -m 20 https://doseg.hr/api/health | grep -o '"commit":"[0-9a-f]*"')
echo "worker \${w:-NOT ATTACHED}"; echo "server \${h:-NO ANSWER}"
[ -n "$h" ] && [ -n "$w" ] && { [ "$w" = "$h" ] && echo "copies current" || echo "copies stale: run block 1"; }
for p in / /linije /linije/109 /linije/8 /stanice/kvaternikov-trg /api/build /karta /robots.txt /doseg-mark.png; do
  curl -s -m 30 -o /dev/null -D /tmp/h -H 'Accept: text/html' -w "$p %{http_code} %{time_total}s " "https://doseg.hr$p"
  f=$(grep -i '^x-doseg-fallback' /tmp/h | tr -d '\\r'); echo "\${f:-from the server}"
done` })
return { routes, check: check.output }
```

- Server on: `copies current`, every line 200 and `from the server`.
- Server off: `server NO ANSWER`, every line under about 0.3 s after the first few
  seconds, 200 with `x-doseg-fallback: copy`,
  `/karta` 503 with `notice`.

### 4. Detach everything

Run block 6 first. Deletes only the five routes above.

```js
return await tools.cloudflare.execute({ account_id: "4b193c5e8516cbd44815cc1b7ce108c6", code: `async () => {
  const routes = "/zones/c67206394de11c49cb0e04fa46279d8c/workers/routes"
  const ours = ["doseg.hr/*", "doseg.hr/api/build", "doseg.hr/api/line-stops", "doseg.hr/api/search-index", "doseg.hr/api/*"]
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

A precaution: errors are sent with `no-store`, so Cloudflare should not have kept
any. Purge once the server answers, while the Worker still covers visitors. It has
to be everything: pages ask for the icons with a query string
(`/icon.png?icon.<hash>.png`), which Cloudflare caches apart from `/icon.png`.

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
