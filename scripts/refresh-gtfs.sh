#!/usr/bin/env bash
# Rebuild the OTP graph and restart the isochrone server from the GTFS feed in
# data/gtfs/, with validation, health-gated startup, and rollback. Run this ON
# THE SERVER (in /opt/doseg) after a GTFS feed update, or with --download to
# pull the latest ZET feed first for an emergency out-of-band refresh.
#
# --sync compares both gitignored graph inputs with the runner's validated feeds.
# A page-data merge alone does not update OTP.
#
# Every mode holds the lock shared with regen-data.sh and deploy.yml. While new
# feeds are being applied, data/gtfs/applying exists and the previous files are
# kept as .bak: a run that finds it was interrupted and goes back to them first.
set -euo pipefail
cd "$(dirname "$0")/.."

GTFS="data/gtfs/zet.zip"
RAIL="data/gtfs/hzpp-zagreb.zip"
APPLYING="data/gtfs/applying"

validate() {
  python3 scripts/zet_service.py "$1"
}

health() {
  docker compose exec -T isochrone curl -sf --max-time 10 http://localhost:3001/health
}

# A replacement cut off half way leaves two OTP containers, and Compose then fails.
interrupted=
rebuild() {
  if [ -n "$interrupted" ]; then docker compose rm -sf isochrone otp; fi
  docker compose up -d --force-recreate --wait --wait-timeout 600 otp isochrone
}

roll_service_day() {
  local status
  if [ -e "$APPLYING" ]; then
    rebuild
    rm -f "$APPLYING"
  fi
  status=$(health)
  if ! python3 scripts/gtfs_roll.py service <<< "$status"; then
    echo "Refreshing isochrone for today's Zagreb service without rebuilding OTP."
    docker compose up -d --no-deps --force-recreate --wait --wait-timeout 600 isochrone
    health | python3 scripts/gtfs_roll.py service
  fi
}

roll_on_disk() {
  echo "::warning::No usable new timetable from $1; rolling the service day on the on-disk feed."
  validate "$GTFS"
  roll_service_day
}

restore() {
  for path in "$GTFS" "$RAIL"; do
    if [ -f "$path.bak" ]; then mv -f "$path.bak" "$path"; fi
  done
}

# Also runs when the SSH session is cut, so it must not write to a closed stdout.
undo() {
  { interrupted=1 && restore && rebuild && rm -f "$APPLYING"; } > /dev/null 2>&1 || true
}

apply() {
  rm -f "$GTFS.bak" "$RAIL.bak"
  for path in "$@"; do
    if [ -f "$path" ]; then cp -p "$path" "$path.bak"; fi
  done
  touch "$APPLYING"
  trap undo EXIT
  for path in "$@"; do
    mv -f "$path.new" "$path"
  done
  rebuild
  health | python3 scripts/gtfs_roll.py service
  trap - EXIT
  rm -f "$APPLYING"
  rm -f "$GTFS.bak" "$RAIL.bak"
}

# The two below are called as conditions, where set -e is off: keep every step chained.
fetch_zet() {
  python3 scripts/fetch_zet.py "$GTFS.new" &&
    { [ -z "${ZET_SHA:-}" ] || echo "$ZET_SHA  $GTFS.new" | sha256sum -c -; } &&
    validate "$GTFS.new" &&
    { [ ! -f "$GTFS" ] || python3 scripts/zet_service.py "$GTFS.new" --replaces "$GTFS"; }
}

fetch_rail() {
  local raw ok=0
  raw="$(mktemp)"
  curl -fsSL --retry 3 -o "$raw" https://www.hzpp.hr/GTFS_files.zip &&
    python3 scripts/filter-hzpp-gtfs.py "$raw" "$RAIL.new" --require-active &&
    test "$(python3 scripts/gtfs-content.py "$RAIL.new")" = "$RAIL_SHA" || ok=1
  rm -f "$raw"
  return "$ok"
}

keep_current() {
  rm -f "$GTFS.new" "$RAIL.new"
  roll_on_disk "the server"
  echo "::error::New timetable not applied; only the service day was rolled." >&2
  exit 1
}

exec 9>"${REGEN_LOCK:-/opt/doseg.lock}"
flock -w 1800 9

if [ "${1:-}" = "--sync" ]; then
  test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
fi

if [ -e "$APPLYING" ]; then
  echo "::warning::The last refresh was interrupted; going back to the previous feeds first."
  restore
  interrupted=1
fi

case "${1:-}" in
  --sync)
    if [ "${ZET_UNREACHABLE:-}" = true ]; then
      roll_on_disk "the runner"
      exit 0
    fi
    changes=()
    if [ -n "${DEFER_UNTIL:-}" ]; then
      if ! echo "$ZET_SHA  $GTFS" | sha256sum -c - ||
        ! python3 scripts/zet_service.py "$GTFS" --until "$DEFER_UNTIL"; then
        keep_current
      fi
    elif ! echo "$ZET_SHA  $GTFS" | sha256sum -c --status; then
      fetch_zet || keep_current
      changes+=("$GTFS")
    fi
    if [ ! -f "$RAIL" ] || [ "$(python3 scripts/gtfs-content.py "$RAIL")" != "$RAIL_SHA" ]; then
      fetch_rail || keep_current
      changes+=("$RAIL")
    fi
    if [ "${#changes[@]}" = 0 ]; then
      roll_service_day
    else
      apply "${changes[@]}"
    fi
    ;;
  --download)
    if ! ZET_SHA="" fetch_zet; then
      echo "New feed refused, keeping the current one." >&2
      rm -f "$GTFS.new"
      exit 1
    fi
    apply "$GTFS"
    health
    ;;
  *)
    validate "$GTFS" || { echo "On-disk feed invalid; aborting." >&2; exit 1; }
    rebuild
    rm -f "$APPLYING"
    health
    ;;
esac
