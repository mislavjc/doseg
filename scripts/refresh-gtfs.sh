#!/usr/bin/env bash
# Move live routing (OTP and the isochrone server) between timetables. Runs ON THE
# SERVER, in /opt/doseg.
#
#   --sync            daily: check and store the feeds the runner selected, then roll
#                     the service day. Routing stays on its feeds until their pages
#                     are published, unless those feeds are about to run out.
#   --activate <rev>  deploy.yml: route on the feeds the pages of <rev> were made from.
#   --download        by hand: fetch ZET's newest feed and route on it right away.
#   (none)            by hand: rebuild on the feeds already in use.
#
# Checked feeds are kept in data/gtfs/feeds, and data/gtfs/next names the newest pair.
# While feeds are being switched, data/gtfs/applying exists and the previous files are
# kept as .bak: a run that finds it was interrupted and goes back to them first.
set -euo pipefail
cd "$(dirname "$0")/.."

GTFS="data/gtfs/zet.zip"
RAIL="data/gtfs/hzpp-zagreb.zip"
APPLYING="data/gtfs/applying"
FEEDS="data/gtfs/feeds"
NEXT="data/gtfs/next"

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

stored() {
  echo "$FEEDS/$1-$2.zip"
}

store() {
  local to
  to="$(stored "$1" "$2")"
  if [ ! -f "$to" ]; then cp -p "$3" "$to.part" && mv -f "$to.part" "$to"; fi
}

zet_id() {
  sha256sum "$1" | cut -d' ' -f1
}

rail_id() {
  python3 scripts/gtfs-content.py "$1"
}

# Keep what is in use too, so that a rolled back deploy or a revert can return to it.
store_live() {
  mkdir -p "$FEEDS"
  find "$FEEDS" -type f -mtime +90 -delete
  store zet "$(zet_id "$GTFS")" "$GTFS"
  if [ -f "$RAIL" ]; then store rail "$(rail_id "$RAIL")" "$RAIL"; fi
}

# Queue a stored feed in `changes` when live routing uses another one.
queue() {
  local kind="$1" id="$2" live="$3" from
  from="$(stored "$kind" "$id")"
  if [ "$id" = "$("${kind}_id" "$live" 2> /dev/null)" ]; then return; fi
  if [ ! -f "$from" ]; then
    echo "::warning::No stored $kind feed $id; routing keeps the one it has."
    return
  fi
  if [ "$4" = running-out ]; then
    if [ -f "$live" ] && ! python3 scripts/zet_service.py "$live" --running-out; then return; fi
    echo "::warning::The $kind feed in use is about to run out; routing moves on before its pages."
  elif python3 scripts/zet_service.py "$from" --running-out; then
    echo "::warning::The $kind feed of these pages is about to run out; routing keeps the one it has."
    return
  fi
  cp -p "$from" "$live.new"
  changes+=("$live")
}

# Pages may be held for days. Routing must not wait past the last day it can serve.
roll_or_move_on() {
  local zet rail
  changes=()
  if [ -f "$NEXT" ]; then
    read -r zet rail < "$NEXT"
    queue zet "$zet" "$GTFS" running-out
    queue rail "$rail" "$RAIL" running-out
  fi
  if [ "${#changes[@]}" = 0 ]; then
    validate "$GTFS"
    roll_service_day
  else
    apply "${changes[@]}"
  fi
}

roll_on_disk() {
  echo "::warning::No usable new timetable from $1; rolling the service day on the on-disk feed."
  roll_or_move_on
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
    store zet "$(zet_id "$GTFS.new")" "$GTFS.new"
}

# The newest feed accepted so far, which routing may not have moved to yet.
not_older() {
  local newest="$GTFS" zet
  if [ -f "$NEXT" ]; then
    read -r zet _ < "$NEXT"
    if [ -f "$(stored zet "$zet")" ]; then newest="$(stored zet "$zet")"; fi
  fi
  [ ! -f "$newest" ] || python3 scripts/zet_service.py "$1" --replaces "$newest"
}

fetch_rail() {
  local raw ok=0
  raw="$(mktemp)"
  curl -fsSL --retry 3 -o "$raw" https://www.hzpp.hr/GTFS_files.zip &&
    python3 scripts/filter-hzpp-gtfs.py "$raw" "$RAIL.new" --require-active &&
    test "$(rail_id "$RAIL.new")" = "$RAIL_SHA" &&
    store rail "$RAIL_SHA" "$RAIL.new" || ok=1
  rm -f "$raw"
  return "$ok"
}

keep_current() {
  rm -f "$GTFS.new" "$RAIL.new"
  roll_on_disk "the server"
  echo "::error::New timetable not accepted; routing stays on the ones it already had." >&2
  exit 1
}

# deploy.yml already holds the lock when it calls --activate.
if [ "${1:-}" != "--activate" ]; then
  exec 9>"${REGEN_LOCK:-/opt/doseg.lock}"
  flock -w 1800 9
fi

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
    store_live
    zet="$(stored zet "$ZET_SHA")"
    if [ -n "${DEFER_UNTIL:-}" ]; then
      if [ ! -f "$zet" ] || ! python3 scripts/zet_service.py "$zet" --until "$DEFER_UNTIL"; then
        keep_current
      fi
    elif [ ! -f "$zet" ]; then
      fetch_zet || keep_current
    fi
    not_older "$zet" || keep_current
    if [ ! -f "$(stored rail "$RAIL_SHA")" ]; then
      fetch_rail || keep_current
    fi
    rm -f "$GTFS.new" "$RAIL.new"
    echo "$ZET_SHA $RAIL_SHA" > "$NEXT"
    roll_or_move_on
    ;;
  --activate)
    feeds="$(python3 scripts/gtfs_roll.py feeds "$2")"
    read -r zet rail <<< "$feeds"
    store_live
    changes=()
    queue zet "$zet" "$GTFS" pages
    queue rail "$rail" "$RAIL" pages
    if [ "${#changes[@]}" != 0 ]; then
      apply "${changes[@]}"
    elif [ -e "$APPLYING" ]; then
      roll_service_day
    fi
    ;;
  --download)
    store_live
    if ! ZET_SHA="" fetch_zet || ! not_older "$GTFS.new"; then
      echo "New feed refused, keeping the current one." >&2
      rm -f "$GTFS.new"
      exit 1
    fi
    echo "$(zet_id "$GTFS.new") $(rail_id "$RAIL")" > "$NEXT"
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
