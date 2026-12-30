#!/usr/bin/env bash
# Regenerate the committed pSEO page data (data/linije, data/stanice [+ optional
# district/network scores]) from the freshly-rebuilt OTP graph, validate it, and
# — if it materially changed — commit it to a branch and push, so the normal
# deploy bakes fresh pages. Runs ON THE SERVER (in /opt/doseg) right AFTER
# scripts/refresh-gtfs.sh has rebuilt OTP + isochrone on a valid feed.
#
# Why this exists: refresh-gtfs.sh fixes the LIVE map/isochrone, but the
# line/stop/kvart PAGES are SSG-baked from committed JSON — they stay stale
# until the JSON is regenerated and redeployed. This closes that gap.
#
# Determinism: the scorer asks the isochrone for schedule-only reach
# (`realtime=0`, handled in isochrone_server.rs) and we pin GENERATED_AT, so an
# UNCHANGED feed regenerates byte-identical output → empty diff → no commit, no
# deploy. The gate (regen-data-gate.py) is fail-closed: a degraded run (collapsed
# counts or walk-only reach) aborts before anything is committed.
#
# Everything is generated in a separate checkout (/opt/doseg-regen). The app reads
# /opt/doseg/data while it runs and deploys build from that folder, so files the
# gate has not passed must never be there. Pages come from a second OTP that serves
# the new feeds, while live routing stays on the old ones until deploy.yml moves both.
# The run holds a flock shared with deploy.yml and refresh-gtfs.sh.
set -euo pipefail
cd "$(dirname "$0")/.."

# Baked reach (areaKm2 / stationsNN) no longer depends on the run day: it comes
# from a second isochrone server pinned to the ordinary weekday the pages publish
# (see below), so a holiday or school-holiday run is safe. The daily workflow
# still defers regeneration on weekends and this guard matches it. Override with
# ALLOW_WEEKEND_REGEN=1.
DOW="$(TZ=Europe/Zagreb date +%u)" # 1=Mon .. 7=Sun
if [ "$DOW" -ge 6 ] && [ "${ALLOW_WEEKEND_REGEN:-0}" != "1" ]; then
  echo "regen: refusing to run on a weekend (Zagreb day $DOW) — page generation is deferred to Monday. Set ALLOW_WEEKEND_REGEN=1 to override." >&2
  exit 1
fi

LOCK="${REGEN_LOCK:-/opt/doseg.lock}"
BRANCH="${REGEN_BRANCH:?set a unique branch for this schedule}"
ISOCHRONE_HEALTH_URL="${ISOCHRONE_HEALTH_URL:-http://localhost:3001/health}"

exec 9>"$LOCK"
if ! flock -w 1800 9; then
  echo "regen: could not acquire $LOCK within 30m — another deploy/regen is running" >&2
  exit 1
fi

if [ -e data/gtfs/applying ]; then
  echo "regen: the last routing refresh was interrupted, so OTP may not match the feeds on disk" >&2
  exit 1
fi

git fetch origin main
test "$(git rev-parse origin/main)" = "${GITHUB_SHA:-$(git rev-parse origin/main)}"
LIVE="$PWD"
WORK="${REGEN_WORK:-$LIVE-regen}"
echo "==> Checking out origin/main in $WORK"
clean() {
  cd "$LIVE"
  docker rm -f "$REACH" "$OTP" >/dev/null 2>&1 || true
  rm -rf "$WORK"
  git worktree prune
}
REACH=doseg-regen-reach
OTP=doseg-regen-otp
trap clean EXIT
clean
git worktree add --force --detach "$WORK" origin/main
# Hard links: the same feeds for the whole run. By hand, without shas, the live ones.
FEEDS="$LIVE/data/gtfs/feeds"
if [ -n "${RAIL_SHA:-}" ]; then
  ln "$FEEDS/zet-$ZET_SHA.zip" "$WORK/data/gtfs/zet.zip"
  ln "$FEEDS/rail-$RAIL_SHA.zip" "$WORK/data/gtfs/hzpp-zagreb.zip"
else
  ln "$LIVE"/data/gtfs/{zet,hzpp-zagreb}.zip "$WORK/data/gtfs/"
fi
ln "$LIVE/data/walk-graph.bin" "$WORK/data/"
ln "$LIVE"/data/osm/*.osm.pbf "$WORK/data/osm/"
mkdir -p "$LIVE/.cache" "$LIVE/node_modules"
cd "$WORK"
# Same project, so the scorer joins the network of the running otp and isochrone.
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-doseg}"
if [ -n "${RAIL_SHA:-}" ]; then
  echo "$ZET_SHA  data/gtfs/zet.zip" | sha256sum -c -
  test "$(python3 scripts/gtfs-content.py data/gtfs/hzpp-zagreb.zip)" = "$RAIL_SHA"
  archive=$(echo "$CHECKSUMS" | grep '  hzpp-zagreb.zip$' | cut -d' ' -f1)
  if ! grep -q "^$archive  $RAIL_SHA$" data/gtfs/hzpp-content.sha256; then
    printf '%s  %s\n' "$archive" "$RAIL_SHA" >> data/gtfs/hzpp-content.sha256
  fi
fi

echo "==> Checking isochrone is healthy and transit-backed (not walk-only fallback)"
HEALTH="$(docker compose exec -T isochrone curl -sf "$ISOCHRONE_HEALTH_URL")"
echo "    $HEALTH"
python3 scripts/gtfs_roll.py service <<< "$HEALTH"

echo "==> Building the scorer image (cached)"
docker compose --profile tools build scorer

# Pin the timestamp so an unchanged feed yields byte-identical output. Day
# granularity: a regen for a given feed change is internally consistent; the gate
# reverts any residual timestamp-only diff.
export GENERATED_AT="$(date -u +%Y-%m-%dT00:00:00.000Z)"
scorer() {
  docker compose --profile tools run --rm -e "GENERATED_AT=$GENERATED_AT" \
    -e "ISOCHRONE_URL=http://$REACH:3001" -e "OTP_URL=http://$OTP:8080" scorer "$@"
}

echo "==> Starting a second OTP on the new feeds"
docker compose run -d --name "$OTP" otp
for _ in $(seq 120); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$OTP")" = healthy ] && break
  sleep 5
done
test "$(docker inspect -f '{{.State.Health.Status}}' "$OTP")" = healthy

# The live server routes on today, which may be a holiday. RT_DB_DIR keeps this
# one's realtime observations out of the production database.
WEEKDAY="$(docker compose --profile tools run --rm -T scorer --ordinary-weekday)"
echo "==> Starting a reach server for the ordinary weekday $WEEKDAY"
docker compose --profile tools run -d --name "$REACH" --entrypoint isochrone-server \
  -e "SERVICE_DATE=$WEEKDAY" -e "OTP_URL=http://$OTP:8080" -e DATA_DIR=/app/data -e RT_DB_DIR=/tmp -e PORT=3001 scorer
for _ in $(seq 60); do
  docker exec "$REACH" curl -sf http://localhost:3001/health && break
  sleep 5
done
docker exec "$REACH" curl -sf http://localhost:3001/health | grep -q "\"serviceDate\":\"$WEEKDAY\""

echo "==> Regenerating line pages (data/linije)"
scorer --line-pages
echo "==> Regenerating stop pages (data/stanice)"
scorer --stop-pages

# Heavier district/network/route + per-day scores need OSM + walk-graph (present
# on the server). On by default since the 2026-07-12 dry run validated the
# multi-day recipe (all passes + gate green); disable with REGEN_DISTRICTS=0.
if [ "${REGEN_DISTRICTS:-1}" = "1" ]; then
  echo "==> Regenerating district/network/route stats + centrality"
  scorer --centrality
  for d in monday wednesday saturday; do
    echo "==> Regenerating district scores for $d"
    scorer --day "$d"
  done
fi

echo "==> Baking heroes (geometry-gated → near no-op unless a route/stop moved)"
# --ignore-scripts: the bun image has no Python/build toolchain, so a native
# postinstall (better-sqlite3 → node-gyp) would abort the install. The hero
# scripts only need JS + sharp's prebuilt binary (no build step), so skipping
# lifecycle scripts is safe and avoids the gyp failure.
docker run --rm -v "$PWD:/app" -v "$LIVE/.cache:/app/.cache" -v "$LIVE/node_modules:/app/node_modules" -w /app oven/bun:latest \
  sh -c "bun install --frozen-lockfile --ignore-scripts && bun scripts/build-line-heroes.ts && bun scripts/build-stop-heroes.ts && bun scripts/build-kvart-heroes.ts"

# Record the feed checksum the runner computed (audit trail), if it was passed in.
if [ -n "${CHECKSUMS:-}" ]; then
  printf '%s\n' "$CHECKSUMS" > data/gtfs/checksums.sha256
fi

echo "==> Validation gate (fail-closed)"
python3 scripts/regen-data-gate.py

echo "==> Staging regenerated artifacts"
# Stage each artifact independently: a single `git add` over all paths aborts
# all-or-nothing if ANY pathspec matches nothing (e.g. accessibility-profile.json
# or the district-scores glob when REGEN_DISTRICTS is off), which would silently
# stage nothing and skip the commit. The `[ -e ]` guard tolerates absent paths;
# `-A` per path still stages deletions (pruned orphan pages).
for p in data/linije data/stanice data/kvart \
  public/linije public/stanice public/kvart \
  data/gtfs/checksums.sha256 data/gtfs/hzpp-content.sha256 \
  data/district-scores*.json data/route-stats.json data/network-stats.json \
  data/centrality-stats.json data/accessibility-profile.json; do
  [ -e "$p" ] && git add -A -- "$p"
done

if git diff --cached --quiet; then
  echo "==> No material change — nothing to commit (feed schedule unchanged)."
  exit 0
fi

echo "==> Committing + pushing regen to '$BRANCH'"
git -c user.name="doseg-bot" -c user.email="bot@doseg.hr" \
  commit -m "data: regenerate pSEO pages from refreshed GTFS ($(date -u +%Y-%m-%d))"

if [ -n "${GH_TOKEN:-}" ]; then
  # owner/repo for the authenticated push URL. In CI it's GITHUB_REPOSITORY;
  # fall back to deriving it from origin (handles https or git@ remotes) for
  # manual server runs.
  slug="${GITHUB_REPOSITORY:-$(git remote get-url origin | sed -E 's#^git@github.com:#https://github.com/#; s#^https://[^/]*@#https://#; s#\.git$##; s#^https://github.com/##')}"
  git push "https://x-access-token:${GH_TOKEN}@github.com/${slug}.git" "HEAD:refs/heads/${BRANCH}"
else
  git push origin "HEAD:refs/heads/${BRANCH}"
fi

echo "==> Done. Open/merge the '$BRANCH' PR to deploy the refreshed pages."
