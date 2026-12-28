# ZET relay

ZET's host does not answer most networks outside Croatia, including the
production server and GitHub. This Worker fetches ZET's two open-data files and
returns the same bytes. Everything asks ZET directly first and uses this only
when that fails.

`https://doseg-zet-relay.mislavjc.workers.dev`

| path | source | fresh for | held for |
| --- | --- | --- | --- |
| `/gtfs-rt-protobuf` | `https://www.zet.hr/gtfs-rt-protobuf` | 25 s | 5 min |
| `/gtfs-scheduled/latest` | `https://zet.hr/gtfs-scheduled/latest` | 5 min | 14 min |

GET and HEAD only, and callers cannot name a URL. `X-Fetched-At` is the Unix time
the bytes came from ZET.

ZET sometimes answers 429 even when asked every 30 s, probably because Workers
share outgoing addresses. A copy past its fresh time is then served with its real
`X-Fetched-At` until its held time runs out; after that ZET's error is passed on.
The same copy is served when ZET takes longer than 3 s.
Each Cloudflare location keeps its own copy and leaves 10 s between requests to
ZET. Every answer from ZET is logged with its status in Workers Logs.

The Worker is public and holds no secret. The free plan allows 100,000 requests a
day for the whole account.

## Deploying

Nothing in CI deploys it. Merge the change, then from the repository root:

```sh
bunx wrangler@4 deploy -c workers/zet-relay/wrangler.jsonc
```

Deleting the Worker is safe: callers go back to asking only ZET.
