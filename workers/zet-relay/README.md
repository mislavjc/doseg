# ZET relay

ZET's host does not answer most networks outside Croatia, including the
production server and GitHub. This Worker fetches ZET's two open-data files and
returns the same bytes. Everything asks ZET directly first and uses this only
when that fails.

`https://doseg-zet-relay.mislavjc.workers.dev`

| path | source | kept for |
| --- | --- | --- |
| `/gtfs-rt-protobuf` | `https://www.zet.hr/gtfs-rt-protobuf` | 25 s |
| `/gtfs-scheduled/latest` | `https://zet.hr/gtfs-scheduled/latest` | 5 min |

GET and HEAD only, and callers cannot name a URL. `X-Fetched-At` is the Unix time
the bytes came from ZET. Errors from ZET are passed on and kept for 15 s.

The Worker is public and holds no secret. The free plan allows 100,000 requests a
day for the whole account.

## Deploying

Nothing in CI deploys it. Merge the change, then from the repository root:

```sh
bunx wrangler@4 deploy -c workers/zet-relay/wrangler.jsonc
```

Deleting the Worker is safe: callers go back to asking only ZET.
