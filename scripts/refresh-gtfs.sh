#!/usr/bin/env bash
# Rebuild the OTP graph and restart the isochrone server from the GTFS feed in
# data/gtfs/, with validation, health-gated startup, and rollback. Run this ON
# THE SERVER (in /opt/doseg) after a GTFS feed update, or with --download to
# pull the latest ZET feed first for an emergency out-of-band refresh.
#
# --sync compares both gitignored graph inputs with the runner's validated feeds.
# A page-data merge alone does not update OTP.
set -euo pipefail
cd "$(dirname "$0")/.."

DOWNLOAD=0
[ "${1:-}" = "--download" ] && DOWNLOAD=1

GTFS="data/gtfs/zet.zip"
BAK="${GTFS}.bak"

validate() {
  python3 scripts/zet_service.py "$1"
}

health() {
  docker compose exec -T isochrone curl -sf --max-time 10 http://localhost:3001/health
}

roll_service_day() {
  local status
  status=$(health)
  if ! python3 scripts/gtfs_roll.py service <<< "$status"; then
    echo "Refreshing isochrone for today's Zagreb service without rebuilding OTP."
    docker compose up -d --no-deps --force-recreate --wait --wait-timeout 600 isochrone
    health | python3 scripts/gtfs_roll.py service
  fi
}

roll_on_disk() {
  echo "::warning::ZET unreachable from $1; rolling the service day on the on-disk feed."
  validate "$GTFS"
  roll_service_day
}

if [ "${1:-}" = "--sync" ]; then
  exec 9>"${REGEN_LOCK:-/opt/doseg.lock}"
  flock -w 1800 9
  test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
  if [ "${ZET_UNREACHABLE:-}" = true ]; then
    roll_on_disk "the runner"
    exit 0
  fi
  RAIL=data/gtfs/hzpp-zagreb.zip
  changes=()
  if [ -n "${DEFER_UNTIL:-}" ]; then
    echo "$ZET_SHA  $GTFS" | sha256sum -c -
    python3 scripts/zet_service.py "$GTFS" --until "$DEFER_UNTIL"
  elif ! echo "$ZET_SHA  $GTFS" | sha256sum -c --status; then
    if ! curl -fsSL --connect-timeout 10 --max-time 300 --retry 3 -o "$GTFS.new" https://zet.hr/gtfs-scheduled/latest; then
      rm -f "$GTFS.new"
      roll_on_disk "the server"
      echo "::error::New ZET feed not applied; only the service day was rolled." >&2
      exit 1
    fi
    echo "$ZET_SHA  $GTFS.new" | sha256sum -c -
    validate "$GTFS.new"
    changes+=("$GTFS")
  fi
  if [ ! -f "$RAIL" ] || [ "$(python3 scripts/gtfs-content.py "$RAIL")" != "$RAIL_SHA" ]; then
    raw="$(mktemp)"
    trap 'rm -f "$raw"' EXIT
    curl -fsSL --retry 3 -o "$raw" https://www.hzpp.hr/GTFS_files.zip
    python3 scripts/filter-hzpp-gtfs.py "$raw" "$RAIL.new" --require-active
    test "$(python3 scripts/gtfs-content.py "$RAIL.new")" = "$RAIL_SHA"
    changes+=("$RAIL")
  fi
  if [ "${#changes[@]}" = 0 ]; then
    roll_service_day
    exit 0
  fi
  for path in "${changes[@]}"; do
    rm -f "$path.bak"
    if [ -f "$path" ]; then cp -p "$path" "$path.bak"; fi
  done
  rollback() {
    for path in "${changes[@]}"; do
      if [ -f "$path.bak" ]; then
        mv -f "$path.bak" "$path"
      else
        rm -f "$path"
      fi
    done
    docker compose up -d --force-recreate --wait --wait-timeout 600 otp isochrone || true
  }
  trap rollback ERR
  for path in "${changes[@]}"; do
    mv -f "$path.new" "$path"
  done
  docker compose up -d --force-recreate --wait --wait-timeout 600 otp isochrone
  health | python3 scripts/gtfs_roll.py service
  trap - ERR
  for path in "${changes[@]}"; do
    rm -f "$path.bak"
  done
  exit 0
fi

if [ "$DOWNLOAD" = "1" ]; then
  echo "==> Downloading latest ZET GTFS..."
  curl -fSL --retry 3 --retry-delay 5 -o "${GTFS}.new" "https://zet.hr/gtfs-scheduled/latest"
  echo "==> Validating new feed..."
  if ! validate "${GTFS}.new"; then
    echo "New feed failed validation — keeping current feed." >&2
    rm -f "${GTFS}.new"
    exit 1
  fi
  cp -f "$GTFS" "$BAK"
  mv -f "${GTFS}.new" "$GTFS"
fi

echo "==> Validating on-disk feed..."
validate "$GTFS" || { echo "On-disk feed invalid; aborting." >&2; exit 1; }

echo "==> Rebuilding OTP graph + restarting isochrone (waiting for health)..."
if docker compose up -d --force-recreate --wait --wait-timeout 600 otp isochrone; then
  echo "==> Healthy. Feed status:"
  docker compose exec -T isochrone curl -sf http://localhost:3001/health || true
  echo
  [ "$DOWNLOAD" = "1" ] && rm -f "$BAK"
  echo "==> Done."
else
  echo "Health check failed after rebuild." >&2
  if [ "$DOWNLOAD" = "1" ] && [ -f "$BAK" ]; then
    echo "Rolling back to previous feed..." >&2
    mv -f "$BAK" "$GTFS"
    docker compose up -d --force-recreate --wait --wait-timeout 600 otp isochrone || true
  fi
  exit 1
fi
