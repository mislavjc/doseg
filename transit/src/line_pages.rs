//! Per-line page data for the /linije/[broj] pSEO pages.
//!
//! Queries OTP for three representative service dates (weekday / Saturday /
//! Sunday, see `service_days`), picks the dominant pattern per direction, and
//! writes one JSON per line plus an index under data/linije/. Run with `cargo run --release --bin transit-scorer -- --line-pages`.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use graphql_client::GraphQLQuery;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::districts::polygon_area_km2;
use crate::geo::{KM_PER_DEG_LAT, fast_dist_km};
use crate::route_stats::{
    compute_headway, decode_polyline, format_time, polyline_distance_km, round1,
};
use crate::service_days::{ServiceDays, WEEKDAYS, weekday_of};

/// OTP's Polyline scalar — only needed as an opaque String.
type Polyline = String;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "schema.json",
    query_path = "src/queries/line_patterns.graphql",
    response_derives = "Debug"
)]
pub struct GetLinePatterns;

pub(crate) const DAY_RADNI: usize = 0;
pub(crate) const DAY_SUBOTA: usize = 1;
pub(crate) const DAY_NEDJELJA: usize = 2;

/// Interchange radius — stops this close count as the same boarding place.
const NEAR_KM: f64 = 0.15;
/// Terminal clustering radius (matches the hub clustering in `route_stats`).
const TERMINAL_NEAR_KM: f64 = 0.2;
/// Max points in a simplified shape polyline.
const MAX_SHAPE_POINTS: usize = 200;
/// A "via" hub must be served by at least this many other lines.
const VIA_MIN_LINES: usize = 3;

// ---------------------------------------------------------------------------
// Output types (exported to TypeScript via ts-rs)
// ---------------------------------------------------------------------------

/// Transit mode of a line, exported to TS as the union "tram" | "bus".
#[derive(Serialize, Deserialize, TS, Clone, Copy, PartialEq)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "lowercase")]
pub enum LineMode {
    Tram,
    Bus,
}

impl LineMode {
    pub(crate) fn from_otp(mode: &str) -> Self {
        if mode == "TRAM" {
            LineMode::Tram
        } else {
            LineMode::Bus
        }
    }
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct LinePageData {
    pub broj: String,
    pub mode: LineMode,
    /// Night line (service concentrated between 23:00 and 04:00)
    pub is_night: bool,
    /// [origin, destination] — endpoints of direction 0
    pub terminals: Vec<String>,
    /// Up to two intermediate hub stop names ("preko X i Y")
    pub via: Vec<String>,
    pub one_way: bool,
    pub directions: Vec<LineDirection>,
    /// [minLon, minLat, maxLon, maxLat] over shapes + stops
    pub bbox: Vec<f64>,
    /// Weekday departures per clock hour (index 0–23, both directions summed)
    pub histogram: Vec<u32>,
    pub timetable: LineTimetable,
    pub special_days: SpecialDays,
    pub stop_times: StopTimes,
    pub related: RelatedLines,
    pub prev_broj: Option<String>,
    pub next_broj: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reach: Option<LineReach>,
    pub stats: LineStats,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct LineDirection {
    pub headsign: String,
    pub stops: Vec<LineStop>,
    /// [lon, lat] pairs, Douglas–Peucker simplified
    #[ts(type = "[number, number][]")]
    pub shape: Vec<(f64, f64)>,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct LineStop {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    /// Median travel time from the terminal, minutes
    pub offset_min: u32,
    /// Tram lines boarding within 150 m (empty for most stops)
    pub tram_interchange: Vec<String>,
}

/// One timetable row: GTFS hour (kept verbatim, may be ≥24 for night service)
/// and the departure minutes within it.
#[derive(Serialize, Deserialize, TS, Clone, PartialEq)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct HourRow {
    pub hour: u32,
    pub minutes: Vec<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dubrava_depot: Option<Vec<u32>>,
}

/// Departures grouped per day type, then per direction (parallel to `directions`).
#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct LineTimetable {
    pub radni_dan: Vec<Vec<HourRow>>,
    pub subota: Vec<Vec<HourRow>>,
    pub nedjelja: Vec<Vec<HourRow>>,
}

impl LineTimetable {
    /// Which ordinary table `rows` repeats, by its JSON name, trying the one
    /// `weekday` normally runs first.
    fn key_of(&self, rows: &[Vec<HourRow>], weekday: i64) -> Option<&'static str> {
        let mut tables = [
            ("radniDan", &self.radni_dan),
            ("subota", &self.subota),
            ("nedjelja", &self.nedjelja),
        ];
        tables.sort_by_key(|&(key, _)| key != ordinary_key(weekday));
        tables
            .into_iter()
            .find(|(_, table)| table.as_slice() == rows)
            .map(|(key, _)| key)
    }
}

fn ordinary_key(weekday: i64) -> &'static str {
    match weekday {
        0 => "nedjelja",
        6 => "subota",
        _ => "radniDan",
    }
}

/// Dates on which a line does not run the ordinary table of that weekday.
#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct SpecialDays {
    /// Date to what runs then: a `LineTimetable` key (a holiday on the Sunday
    /// table) or an index into `variants`
    pub dates: BTreeMap<String, String>,
    /// Distinct departures no ordinary table has, per direction
    pub variants: Vec<Vec<Vec<HourRow>>>,
}

/// A stop only some trips call at: short, depot and diverted workings.
#[derive(Serialize, Deserialize, TS, PartialEq, Debug)]
#[ts(export, export_to = "../../lib/generated/")]
pub struct ExtraStop {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
}

/// Every scheduled call of every trip on every date of the feed. The lists are
/// packed into strings because the page ships them to the browser, which
/// decodes them in `app/linije/stop-times.ts`.
#[derive(Serialize, Deserialize, TS, PartialEq, Debug)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct StopTimes {
    /// Stop names, each once: those of `directions` in order, then `extra_stops`
    pub stops: Vec<String>,
    pub extra_stops: Vec<ExtraStop>,
    /// "direction:stop stop …", indexes into `directions` and `stops`
    pub patterns: Vec<String>,
    /// "pattern:gap gap …", minutes between consecutive stops
    pub runs: Vec<String>,
    /// "run:start gap gap …;run:…": first departure of the first trip in
    /// service-day minutes, then the gap to each next trip
    pub tables: Vec<String>,
    /// Table of each date from the feed's first to its last, one base-36 digit
    pub days: String,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct RelatedLine {
    pub broj: String,
    pub mode: LineMode,
    pub is_night: bool,
    /// Which of this line's terminals it departs from
    pub terminal: String,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct TramCrossing {
    pub broj: String,
    pub stop_name: String,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct RelatedLines {
    pub shared_terminal: Vec<RelatedLine>,
    pub tram_crossings: Vec<TramCrossing>,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct LineReach {
    pub area_km2: f64,
    pub stop_name: String,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct LineStats {
    /// Weekday departures, both directions
    pub daily_departures: u32,
    /// First/last weekday departure from the direction-0 terminal ("HH:MM", may be ≥24)
    pub first_departure: String,
    pub last_departure: String,
    pub peak_headway_min: Option<f64>,
    pub avg_headway_min: Option<f64>,
    pub travel_time_min: f64,
    pub distance_km: f64,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct LineIndexEntry {
    pub broj: String,
    pub mode: LineMode,
    pub is_night: bool,
    pub terminals: Vec<String>,
    pub daily_departures: u32,
    pub peak_headway_min: Option<f64>,
    pub avg_headway_min: Option<f64>,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ServiceDates {
    pub radni_dan: String,
    pub subota: String,
    pub nedjelja: String,
}

/// First and last date the feed schedules tram and bus service on.
#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct FeedDates {
    pub first: String,
    pub last: String,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct LinePagesIndex {
    pub generated_at: String,
    pub service_dates: ServiceDates,
    pub feed_dates: FeedDates,
    pub lines: Vec<LineIndexEntry>,
}

// ---------------------------------------------------------------------------
// OTP fetch + merge
// ---------------------------------------------------------------------------

pub(crate) struct MergedStop {
    pub(crate) name: String,
    pub(crate) lat: f64,
    pub(crate) lon: f64,
}

pub(crate) struct MergedPattern {
    pub(crate) mode: String, // "TRAM" | "BUS" (uppercase, from OTP)
    pub(crate) broj: String,
    pub(crate) direction: usize, // 0 or 1 (missing directionId → 0)
    pub(crate) headsign: Option<String>,
    pub(crate) stops: Vec<MergedStop>,
    pub(crate) geometry: Option<String>,
    /// Per day type: per trip, scheduledDeparture seconds parallel to stops
    pub(crate) trips: [Vec<Vec<Option<i64>>>; 3],
}

fn fetch_patterns(otp_url: &str, date: &str) -> Vec<get_line_patterns::GetLinePatternsPatterns> {
    let vars = get_line_patterns::Variables {
        service_date: date.to_string(),
    };
    crate::otp::query::<GetLinePatterns>(otp_url, vars)
        .patterns
        .unwrap_or_default()
        .into_iter()
        .flatten()
        .collect()
}

fn total_trips(patterns: &[get_line_patterns::GetLinePatternsPatterns]) -> usize {
    patterns
        .iter()
        .map(|p| p.trips_for_date.as_ref().map_or(0, Vec::len))
        .sum()
}

pub(crate) fn epoch_days_today() -> i64 {
    (std::time::SystemTime::now()
        .duration_since(std::time::SystemTime::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        / 86400) as i64
}

pub(crate) fn format_epoch_days(days: i64) -> String {
    let (y, m, d) = crate::days_to_ymd(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Fetch one day type on the date that stands for its ordinary schedule. Panics
/// when OTP has no trips then: its graph was built from another feed.
fn fetch_ordinary_day(
    otp_url: &str,
    days: &ServiceDays,
    label: &str,
    weekdays: &[i64],
) -> (String, Vec<get_line_patterns::GetLinePatternsPatterns>) {
    let Some(day) = days.ordinary(weekdays, epoch_days_today()) else {
        eprintln!("  {label}: no service in the feed!");
        return (String::new(), Vec::new());
    };
    let date = format_epoch_days(day);
    let patterns = fetch_patterns(otp_url, &date);
    let n = total_trips(&patterns);
    eprintln!("  {label}: {date} ({n} trips)");
    assert!(
        n > 0,
        "OTP has no trips on {date}; is its graph built from zet.zip?"
    );
    (date, patterns)
}

/// Refuse to bake reach measured on another day than the published weekday: the
/// live server routes on today, which may be a holiday. An unreachable server is
/// left to the per-page calls, which then omit reach.
pub(crate) fn assert_reach_day(isochrone_url: &str, weekday: &str) {
    let Ok(mut resp) = ureq::get(format!("{isochrone_url}/health")).call() else {
        return;
    };
    let health: serde_json::Value = resp.body_mut().read_json().unwrap_or_default();
    let served = health["feed"]["serviceDate"].as_str().unwrap_or("unknown");
    assert!(
        served == weekday,
        "Isochrone server routes on {served}, pages publish {weekday}. Start it with SERVICE_DATE={weekday}."
    );
}

/// Merge the three per-date fetches into one pattern map keyed by OTP code.
pub(crate) fn merge_patterns(
    fetches: [Vec<get_line_patterns::GetLinePatternsPatterns>; 3],
) -> indexmap::IndexMap<String, MergedPattern> {
    let mut merged: indexmap::IndexMap<String, MergedPattern> = indexmap::IndexMap::new();

    for (day_idx, patterns) in fetches.into_iter().enumerate() {
        for p in patterns {
            let get_line_patterns::GetLinePatternsPatterns {
                code,
                direction_id,
                headsign,
                route,
                pattern_geometry,
                stops,
                trips_for_date,
            } = p;

            let mut mode = route
                .mode
                .as_ref()
                .map_or_else(|| "BUS".into(), |m| format!("{m:?}"));
            if mode != "TRAM" && mode != "BUS" {
                continue;
            }
            let broj = route.short_name.unwrap_or_default();
            if crate::otp::is_hrelic_tram(&broj, route.long_name.as_deref().unwrap_or_default()) {
                mode = "TRAM".into();
            }
            if broj.is_empty() {
                continue;
            }
            let stops: Vec<MergedStop> = stops
                .unwrap_or_default()
                .into_iter()
                .map(|s| MergedStop {
                    name: s.name,
                    lat: s.lat.unwrap_or(0.0),
                    lon: s.lon.unwrap_or(0.0),
                })
                .collect();
            if stops.len() < 2 {
                continue;
            }

            let geometry =
                crate::route_lines::correct(&broj, pattern_geometry.and_then(|g| g.points));
            let entry = merged.entry(code).or_insert_with(|| MergedPattern {
                mode,
                broj,
                direction: direction_id.map_or(0, |d| usize::from(d == 1)),
                headsign,
                stops,
                geometry,
                trips: [Vec::new(), Vec::new(), Vec::new()],
            });

            entry.trips[day_idx] = trips_for_date
                .unwrap_or_default()
                .into_iter()
                .map(|t| {
                    t.stoptimes
                        .unwrap_or_default()
                        .into_iter()
                        .map(|st| st.and_then(|s| s.scheduled_departure))
                        .collect()
                })
                .collect();
        }
    }

    merged
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

fn perp_dist(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len2 = dx * dx + dy * dy;
    let t = if len2 == 0.0 {
        0.0
    } else {
        (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len2).clamp(0.0, 1.0)
    };
    let (ex, ey) = (p.0 - (a.0 + t * dx), p.1 - (a.1 + t * dy));
    (ex * ex + ey * ey).sqrt()
}

fn douglas_peucker(points: &[(f64, f64)], tol: f64) -> Vec<(f64, f64)> {
    let n = points.len();
    if n <= 2 {
        return points.to_vec();
    }
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let mut stack = vec![(0usize, n - 1)];
    while let Some((a, b)) = stack.pop() {
        if b <= a + 1 {
            continue;
        }
        let mut max_d = 0.0;
        let mut max_i = a;
        for (i, &pt) in points.iter().enumerate().take(b).skip(a + 1) {
            let d = perp_dist(pt, points[a], points[b]);
            if d > max_d {
                max_d = d;
                max_i = i;
            }
        }
        if max_d > tol {
            keep[max_i] = true;
            stack.push((a, max_i));
            stack.push((max_i, b));
        }
    }
    points
        .iter()
        .zip(&keep)
        .filter(|&(_, &k)| k)
        .map(|(p, _)| *p)
        .collect()
}

fn simplify_shape(points: Vec<(f64, f64)>) -> Vec<(f64, f64)> {
    if points.len() <= MAX_SHAPE_POINTS {
        return points;
    }
    let mut tol = 1e-5;
    loop {
        let s = douglas_peucker(&points, tol);
        if s.len() <= MAX_SHAPE_POINTS {
            return s;
        }
        tol *= 2.0;
    }
}

pub(crate) fn round5(v: f64) -> f64 {
    (v * 1e5).round() / 1e5
}

/// Sum a GeoJSON MultiPolygon's area: outer ring minus holes, per polygon.
fn multipolygon_area_km2(coords: &serde_json::Value) -> f64 {
    let mut total = 0.0;
    for polygon in coords.as_array().into_iter().flatten() {
        for (ring_idx, ring) in polygon.as_array().into_iter().flatten().enumerate() {
            let pts: Vec<(f64, f64)> = ring
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|c| Some((c[0].as_f64()?, c[1].as_f64()?)))
                .collect();
            let area = polygon_area_km2(&pts);
            if ring_idx == 0 {
                total += area;
            } else {
                total -= area;
            }
        }
    }
    total.max(0.0)
}

// ---------------------------------------------------------------------------
// Spatial index over all dominant-pattern stops
// ---------------------------------------------------------------------------

struct GlobalStop {
    lat: f64,
    lon: f64,
    line_idx: usize,
    is_terminal: bool,
}

struct StopGrid {
    cell: f64,
    map: HashMap<(i32, i32), Vec<usize>>,
}

impl StopGrid {
    fn build(stops: &[GlobalStop]) -> Self {
        // Cell ≥ the largest query radius so a 3×3 neighborhood always covers it.
        let cell = (TERMINAL_NEAR_KM * 1.5) / KM_PER_DEG_LAT;
        let mut map: HashMap<(i32, i32), Vec<usize>> = HashMap::new();
        for (i, s) in stops.iter().enumerate() {
            let key = ((s.lon / cell).floor() as i32, (s.lat / cell).floor() as i32);
            map.entry(key).or_default().push(i);
        }
        StopGrid { cell, map }
    }

    fn near(&self, lat: f64, lon: f64) -> impl Iterator<Item = usize> + '_ {
        let cx = (lon / self.cell).floor() as i32;
        let cy = (lat / self.cell).floor() as i32;
        (-1..=1).flat_map(move |dx| {
            (-1..=1).flat_map(move |dy| {
                self.map
                    .get(&(cx + dx, cy + dy))
                    .into_iter()
                    .flatten()
                    .copied()
            })
        })
    }
}

// ---------------------------------------------------------------------------
// Per-line assembly
// ---------------------------------------------------------------------------

pub(crate) struct LineBuild {
    pub(crate) broj: String,
    pub(crate) mode: String,
    pub(crate) is_night: bool,
    /// Dominant pattern (index into merged values) per direction, direction 0 first.
    pub(crate) dominant: Vec<usize>,
    /// Every pattern of this line (all variants, both directions).
    pub(crate) pattern_idxs: Vec<usize>,
}

/// Night line = departures concentrated between 23:00 and 04:00.
pub(crate) fn line_is_night(patterns: &[&MergedPattern], pattern_idxs: &[usize]) -> bool {
    let mut night = 0u32;
    let mut day = 0u32;
    for &pi in pattern_idxs {
        for trips in &patterns[pi].trips {
            for st in trips {
                if let Some(Some(dep)) = st.first() {
                    let h = (dep / 3600) % 24;
                    if (4..23).contains(&h) {
                        day += 1;
                    } else {
                        night += 1;
                    }
                }
            }
        }
    }
    night > day
}

/// Fetch the three representative service dates and merge them into one pattern
/// map.
pub(crate) fn fetch_and_merge(
    otp_url: &str,
    data_dir: &Path,
) -> (ServiceDates, indexmap::IndexMap<String, MergedPattern>) {
    let days = ServiceDays::load(data_dir);
    let (date_radni, p_radni) = fetch_ordinary_day(otp_url, &days, "radni dan", WEEKDAYS);
    let (date_sub, p_sub) = fetch_ordinary_day(otp_url, &days, "subota", &[6]);
    let (date_ned, p_ned) = fetch_ordinary_day(otp_url, &days, "nedjelja", &[0]);
    let merged = merge_patterns([p_radni, p_sub, p_ned]);
    eprintln!("  {} tram/bus patterns merged", merged.len());
    (
        ServiceDates {
            radni_dan: date_radni,
            subota: date_sub,
            nedjelja: date_ned,
        },
        merged,
    )
}

/// Dates that share one set of services, with the patterns running on them.
struct ServiceGroup {
    dates: Vec<i64>,
    patterns: indexmap::IndexMap<String, MergedPattern>,
}

/// Fetch every distinct service set of the feed once.
fn fetch_service_groups(otp_url: &str, days: &ServiceDays) -> Vec<ServiceGroup> {
    days.groups()
        .into_iter()
        .map(|dates| {
            let date = format_epoch_days(dates[0]);
            let patterns = fetch_patterns(otp_url, &date);
            let trips = total_trips(&patterns);
            eprintln!(
                "  {date} and {} more dates ({trips} trips)",
                dates.len() - 1
            );
            assert!(
                trips > 0 || !days.runs(dates[0]),
                "OTP has no trips on {date}; is its graph built from zet.zip?"
            );
            ServiceGroup {
                dates,
                patterns: merge_patterns([patterns, Vec::new(), Vec::new()]),
            }
        })
        .collect()
}

/// What one line runs on every date that differs from its ordinary timetable.
/// `dominant` are the patterns that define the page's directions.
fn special_days(
    groups: &[ServiceGroup],
    line: &LineBuild,
    dominant: &[&MergedPattern],
    timetable: &LineTimetable,
) -> SpecialDays {
    let mut special = SpecialDays {
        dates: BTreeMap::new(),
        variants: Vec::new(),
    };
    for group in groups {
        let patterns: Vec<&MergedPattern> = group
            .patterns
            .values()
            .filter(|p| p.broj == line.broj && p.mode == line.mode)
            .collect();
        let rows: Vec<Vec<HourRow>> = dominant
            .iter()
            .map(|d| direction_rows(&patterns, d, DAY_RADNI))
            .collect();
        for &date in &group.dates {
            let weekday = weekday_of(date);
            let key = match timetable.key_of(&rows, weekday) {
                Some(key) if key == ordinary_key(weekday) => continue,
                Some(key) => key.to_string(),
                None => {
                    let seen = special.variants.iter().position(|v| *v == rows);
                    let variant = seen.unwrap_or_else(|| {
                        special.variants.push(rows.clone());
                        special.variants.len() - 1
                    });
                    variant.to_string()
                }
            };
            special.dates.insert(format_epoch_days(date), key);
        }
    }
    special
}

fn join<T: ToString>(items: impl IntoIterator<Item = T>, separator: &str) -> String {
    let items: Vec<String> = items.into_iter().map(|i| i.to_string()).collect();
    items.join(separator)
}

/// Differences between consecutive values.
fn gaps(values: &[i64]) -> impl Iterator<Item = i64> {
    values.windows(2).map(|w| w[1] - w[0])
}

/// A pattern id and the minutes between its stops, to the trips' departures.
type RunTable = BTreeMap<(usize, Vec<i64>), Vec<i64>>;

/// Pack every call of one line. `dominant` are the patterns that define the
/// page's directions. Times are cut to the minute, as in the timetable.
fn stop_times(groups: &[ServiceGroup], line: &LineBuild, dominant: &[&MergedPattern]) -> StopTimes {
    let mut stops: indexmap::IndexSet<&str> = dominant
        .iter()
        .flat_map(|d| d.stops.iter().map(|s| s.name.as_str()))
        .collect();
    let direction_of = |p: &MergedPattern| {
        (p.broj == line.broj && p.mode == line.mode && !p.trips[DAY_RADNI].is_empty())
            .then(|| dominant.iter().position(|d| d.direction == p.direction))
            .flatten()
    };
    let mut variants: Vec<&MergedPattern> = groups
        .iter()
        .flat_map(|g| g.patterns.values())
        .filter(|p| direction_of(p).is_some())
        .collect();
    variants.sort_by_cached_key(|p| {
        let names: Vec<String> = p.stops.iter().map(|s| s.name.clone()).collect();
        (p.direction, std::cmp::Reverse(names.len()), names)
    });
    let mut extra_stops = Vec::new();
    for stop in variants.iter().flat_map(|p| &p.stops) {
        if stops.insert(&stop.name) {
            extra_stops.push(ExtraStop {
                name: stop.name.clone(),
                lat: round5(stop.lat),
                lon: round5(stop.lon),
            });
        }
    }

    // One table per distinct set of runs, keyed by pattern then by gaps, so
    // the output does not depend on the order OTP returns patterns in.
    let mut pattern_ids: indexmap::IndexSet<(usize, Vec<usize>)> = indexmap::IndexSet::new();
    let mut key_of = |direction: usize, p: &MergedPattern| {
        let calls = p
            .stops
            .iter()
            .map(|s| stops.get_index_of(s.name.as_str()).expect("indexed above"))
            .collect();
        pattern_ids.insert_full((direction, calls)).0
    };
    for p in &variants {
        key_of(direction_of(p).expect("filtered above"), p);
    }
    let mut runs: BTreeMap<(usize, Vec<i64>), usize> = BTreeMap::new();
    let mut tables: indexmap::IndexSet<RunTable> = indexmap::IndexSet::new();
    let mut days: BTreeMap<i64, usize> = BTreeMap::new();
    for group in groups {
        let mut table = RunTable::new();
        for p in group.patterns.values() {
            let Some(direction) = direction_of(p) else {
                continue;
            };
            let pattern = key_of(direction, p);
            for trip in &p.trips[DAY_RADNI] {
                let minutes: Vec<i64> = trip.iter().flatten().map(|sec| sec / 60).collect();
                assert_eq!(
                    minutes.len(),
                    p.stops.len(),
                    "linija {}: a trip without a time at every stop",
                    line.broj
                );
                let run = (pattern, gaps(&minutes).collect());
                runs.insert(run.clone(), 0);
                table.entry(run).or_default().push(minutes[0]);
            }
        }
        for starts in table.values_mut() {
            starts.sort_unstable();
        }
        let id = tables.insert_full(table).0;
        days.extend(group.dates.iter().map(|&date| (date, id)));
    }
    for (id, slot) in runs.values_mut().enumerate() {
        *slot = id;
    }

    StopTimes {
        stops: stops.iter().map(|s| (*s).to_string()).collect(),
        extra_stops,
        patterns: pattern_ids
            .iter()
            .map(|(direction, calls)| format!("{direction}:{}", join(calls, " ")))
            .collect(),
        runs: runs
            .keys()
            .map(|(pattern, gaps)| format!("{pattern}:{}", join(gaps, " ")))
            .collect(),
        tables: tables
            .iter()
            .map(|table| {
                join(
                    table.iter().map(|(run, starts)| {
                        let first = std::iter::once(starts[0]);
                        format!("{}:{}", runs[run], join(first.chain(gaps(starts)), " "))
                    }),
                    ";",
                )
            })
            .collect(),
        days: days
            .values()
            .map(|&id| char::from_digit(id as u32, 36).expect("fewer than 36 timetables"))
            .collect(),
    }
}

/// Group patterns by line and pick the dominant (busiest) pattern per direction,
/// numerically sorted. Shared by the line- and stop-page generators so both agree
/// on each line's canonical directions and night classification.
pub(crate) fn dominant_lines(patterns: &[&MergedPattern]) -> Vec<LineBuild> {
    let mut by_line: indexmap::IndexMap<(String, String), Vec<usize>> = indexmap::IndexMap::new();
    for (pi, p) in patterns.iter().enumerate() {
        by_line
            .entry((p.mode.clone(), p.broj.clone()))
            .or_default()
            .push(pi);
    }

    let mut lines: Vec<LineBuild> = Vec::new();
    for ((mode, broj), pattern_idxs) in &by_line {
        let mut dominant: Vec<usize> = Vec::new();
        for direction in 0..2 {
            let best = pattern_idxs
                .iter()
                .copied()
                .filter(|&pi| patterns[pi].direction == direction)
                .max_by_key(|&pi| {
                    let p = patterns[pi];
                    (
                        p.trips[DAY_RADNI].len(),
                        p.trips.iter().map(Vec::len).sum::<usize>(),
                        p.stops.len(),
                    )
                });
            if let Some(pi) = best {
                dominant.push(pi);
            }
        }
        if dominant.is_empty() {
            continue;
        }
        lines.push(LineBuild {
            broj: broj.clone(),
            mode: mode.clone(),
            is_night: line_is_night(patterns, pattern_idxs),
            dominant,
            pattern_idxs: pattern_idxs.clone(),
        });
    }
    lines.sort_by_cached_key(|l| numeric_sort_key(&l.broj));
    lines
}

/// Median cumulative stoptime offsets (seconds) from the terminal, per stop.
pub(crate) fn stop_offsets_sec(pattern: &MergedPattern) -> Vec<f64> {
    let n = pattern.stops.len();
    let mut offsets = vec![0.0f64; n];
    // Prefer weekday trips; fall back to whichever day has service.
    let trips = [DAY_RADNI, DAY_SUBOTA, DAY_NEDJELJA]
        .into_iter()
        .map(|d| &pattern.trips[d])
        .find(|t| !t.is_empty());
    let Some(trips) = trips else {
        return offsets;
    };
    for i in 1..n {
        let mut samples: Vec<f64> = trips
            .iter()
            .filter(|st| st.len() == n)
            .filter_map(|st| match (st[0], st[i]) {
                (Some(base), Some(dep)) if dep >= base => Some((dep - base) as f64),
                _ => None,
            })
            .collect();
        offsets[i] = if samples.is_empty() {
            offsets[i - 1]
        } else {
            samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
            crate::median(&samples)
        };
    }
    offsets
}

/// Terminal departures (seconds) for one (route, direction, day type), pooling
/// every pattern variant that departs from the dominant terminal cluster.
pub(crate) fn direction_departures(
    patterns: &[&MergedPattern],
    dominant_first: (f64, f64),
    direction: usize,
    day: usize,
) -> Vec<i64> {
    let mut deps: Vec<i64> = Vec::new();
    for p in patterns {
        if p.direction != direction {
            continue;
        }
        let first = &p.stops[0];
        if fast_dist_km(first.lat, first.lon, dominant_first.0, dominant_first.1) > NEAR_KM {
            continue;
        }
        deps.extend(
            p.trips[day]
                .iter()
                .filter_map(|st| st.first().copied().flatten()),
        );
    }
    deps.sort_unstable();
    deps
}

fn hour_rows(departures: &[i64], depot: &[i64]) -> Vec<HourRow> {
    let mut by_hour: indexmap::IndexMap<u32, Vec<u32>> = indexmap::IndexMap::new();
    for &dep in departures {
        let hour = (dep / 3600) as u32;
        let minute = ((dep % 3600) / 60) as u32;
        by_hour.entry(hour).or_default().push(minute);
    }
    let mut rows: Vec<HourRow> = by_hour
        .into_iter()
        .map(|(hour, minutes)| {
            let marked: Vec<_> = depot
                .iter()
                .filter(|&&t| (t / 3600) as u32 == hour)
                .map(|&t| ((t % 3600) / 60) as u32)
                .collect();
            HourRow {
                hour,
                minutes,
                dubrava_depot: (!marked.is_empty()).then_some(marked),
            }
        })
        .collect();
    rows.sort_by_key(|r| r.hour);
    rows
}

/// Timetable rows of the direction `dominant` stands for, on one day.
fn direction_rows(
    patterns: &[&MergedPattern],
    dominant: &MergedPattern,
    day: usize,
) -> Vec<HourRow> {
    let depot_patterns: Vec<_> = patterns
        .iter()
        .copied()
        .filter(|p| p.headsign.as_deref() == Some("Spr.Dubrava"))
        .collect();
    let first = (dominant.stops[0].lat, dominant.stops[0].lon);
    let departures = |of| direction_departures(of, first, dominant.direction, day);
    hour_rows(&departures(patterns), &departures(&depot_patterns))
}

pub(crate) fn numeric_sort_key(broj: &str) -> (u32, String) {
    (broj.parse::<u32>().unwrap_or(u32::MAX), broj.to_string())
}

enum ReachError {
    /// Server unreachable / broken — trips the circuit breaker.
    Transport(String),
    /// Valid response without a usable 30-min polygon (e.g. stop outside
    /// walk-graph coverage) — only this line goes without `reach`.
    NoData(&'static str),
}

/// Fetch the 30-minute reach polygon area for a stop from the isochrone server.
fn fetch_reach_km2(isochrone_url: &str, lat: f64, lon: f64) -> Result<f64, ReachError> {
    let url = format!(
        "{isochrone_url}/api/isochrone?lat={lat:.5}&lon={lon:.5}&time=08:00&routing=0&realtime=0"
    );
    let mut resp = ureq::get(&url)
        .call()
        .map_err(|e| ReachError::Transport(e.to_string()))?;
    let json: serde_json::Value = resp
        .body_mut()
        .read_json()
        .map_err(|e| ReachError::Transport(e.to_string()))?;
    let features = json["walkArea"]["features"]
        .as_array()
        .ok_or(ReachError::NoData("no walkArea features"))?;
    let feature = features
        .iter()
        .find(|f| f["properties"]["time"].as_f64() == Some(1800.0))
        .ok_or(ReachError::NoData("no 1800s feature"))?;
    Ok(multipolygon_area_km2(&feature["geometry"]["coordinates"]))
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
// Terminal display names
// ---------------------------------------------------------------------------

/// Full names for abbreviated ZET headsigns that no stop in the feed spells
/// out (or whose matching stop is a platform, not the place riders search
/// for). Checked against the "naziv linije" on ZET's timetable sheets.
const TERMINAL_NAMES: &[(&str, &str)] = &[
    ("Žitnjak-okr.", "Žitnjak"),
    ("Špansko-Jank.", "Jankomir"),
    ("Podsus-most", "Podsused most"),
    ("Per.-Borčec", "Donji Borčec"),
    ("G.Breg-Brezo.", "Brezovica"),
    ("G. Trpuci", "Gornji Trpuci"),
    ("G. Bistra", "Gornja Bistra"),
    ("Hru. Kupljenski", "Hruševec Kupljenski"),
    ("D.Dragonožec", "Donji Dragonožec"),
    ("Gran. Novaki", "Granešinski Novaki"),
    ("Glavnica D.", "Glavnica Donja"),
    ("Sopnica-škola", "Sesvetska Sopnica"),
    ("Ses.Selnica", "Sesvetska Selnica"),
    ("Cerov. vrh", "Cerovski Vrh"),
];

/// Lowercased name words, each flagged when a "." abbreviates it.
fn name_words(name: &str) -> Vec<(String, bool)> {
    let mut words = Vec::new();
    let mut word = String::new();
    for c in name.chars() {
        if c.is_alphanumeric() {
            word.extend(c.to_lowercase());
        } else if !word.is_empty() {
            words.push((std::mem::take(&mut word), c == '.'));
        }
    }
    if !word.is_empty() {
        words.push((word, false));
    }
    words
}

/// Whether `full` spells out `short` word for word ("Kvat. trg" →
/// "Kvaternikov trg"): abbreviated words are prefixes, the rest match exactly.
fn spells_out(short: &[(String, bool)], full: &[(String, bool)]) -> bool {
    short.len() == full.len()
        && short.iter().zip(full).all(|((s, abbreviated), (f, _))| {
            if *abbreviated {
                f.starts_with(s.as_str())
            } else {
                f == s
            }
        })
}

/// Display name for a terminal headsign. GTFS headsigns are sign-length
/// abbreviations ("Ses.Kraljev.", "Gl.kolodvor"); expand them to a stop name
/// from the feed that spells them out, preferring the line's own end stop and
/// the least abbreviated candidate, with `TERMINAL_NAMES` for the rest.
pub(crate) fn terminal_name(headsign: &str, end_stop: &str, stop_names: &[String]) -> String {
    if let Some(&(_, full)) = TERMINAL_NAMES.iter().find(|(short, _)| *short == headsign) {
        return full.to_string();
    }
    if !headsign.contains('.') {
        return headsign.to_string();
    }
    let short = name_words(headsign);
    std::iter::once(end_stop)
        .chain(stop_names.iter().map(String::as_str))
        .filter_map(|name| {
            let words = name_words(name);
            spells_out(&short, &words).then(|| {
                (
                    words.iter().filter(|(_, abbreviated)| *abbreviated).count(),
                    name,
                )
            })
        })
        .min_by_key(|&(abbreviations, _)| abbreviations)
        .map_or_else(
            || headsign.to_string(),
            |(_, name)| name.split_whitespace().collect::<Vec<_>>().join(" "),
        )
}

/// Re-derive terminal and headsign display names in the committed
/// data/linije from the headsigns and stop names already there, so a naming
/// fix ships without a full OTP regeneration (which would also roll the
/// service dates). Run with `--line-terminals`.
pub fn rename_terminals(data_dir: &Path) {
    let dir = data_dir.join("linije");
    let read = |name: &str| std::fs::read_to_string(dir.join(name)).expect("Cannot read line JSON");
    let mut index: LinePagesIndex =
        serde_json::from_str(&read("index.json")).expect("Invalid index.json");
    let mut pages: Vec<LinePageData> = index
        .lines
        .iter()
        .map(|e| {
            serde_json::from_str(&read(&format!("{}.json", e.broj))).expect("Invalid line JSON")
        })
        .collect();

    let mut stop_names: Vec<String> = pages
        .iter()
        .flat_map(|p| {
            p.directions
                .iter()
                .flat_map(|d| d.stops.iter().map(|s| s.name.clone()))
        })
        .collect();
    stop_names.sort();
    stop_names.dedup();

    for (page, entry) in pages.iter_mut().zip(index.lines.iter_mut()) {
        let first = page.directions[0].stops[0].name.clone();
        let last = page.directions[0].stops.last().unwrap().name.clone();
        let renamed = [
            terminal_name(&page.terminals[0], &first, &stop_names),
            terminal_name(&page.terminals[1], &last, &stop_names),
        ];
        for related in &mut page.related.shared_terminal {
            if let Some(i) = page.terminals.iter().position(|t| *t == related.terminal) {
                related.terminal.clone_from(&renamed[i]);
            }
        }
        for direction in &mut page.directions {
            let end = direction.stops.last().unwrap().name.clone();
            direction.headsign = terminal_name(&direction.headsign, &end, &stop_names);
        }
        page.terminals = renamed.to_vec();
        entry.terminals = renamed.to_vec();

        let json = serde_json::to_string_pretty(page).expect("JSON serialization failed");
        std::fs::write(dir.join(format!("{}.json", page.broj)), json)
            .expect("Cannot write line JSON");
    }
    let json = serde_json::to_string_pretty(&index).expect("JSON serialization failed");
    std::fs::write(dir.join("index.json"), json).expect("Cannot write index JSON");
    eprintln!("Renamed terminals in {} line files", pages.len());
}

// ---------------------------------------------------------------------------

pub fn generate(
    otp_url: &str,
    isochrone_url: &str,
    skip_isochrone: bool,
    line_filter: Option<&str>,
    data_dir: &Path,
) {
    eprintln!("Fetching line patterns from OTP ({otp_url})...");
    let (service_dates, merged) = fetch_and_merge(otp_url, data_dir);
    if !skip_isochrone {
        assert_reach_day(isochrone_url, &service_dates.radni_dan);
    }
    let patterns: Vec<&MergedPattern> = merged.values().collect();

    let lines = dominant_lines(&patterns);
    eprintln!("  {} lines", lines.len());

    let days = ServiceDays::load(data_dir);
    let groups = fetch_service_groups(otp_url, &days);

    // Global stop index across dominant patterns (for interchange/via/related).
    let mut global_stops: Vec<GlobalStop> = Vec::new();
    for (li, line) in lines.iter().enumerate() {
        for &pi in &line.dominant {
            let stops = &patterns[pi].stops;
            for (si, s) in stops.iter().enumerate() {
                global_stops.push(GlobalStop {
                    lat: s.lat,
                    lon: s.lon,
                    line_idx: li,
                    is_terminal: si == 0 || si == stops.len() - 1,
                });
            }
        }
    }
    let grid = StopGrid::build(&global_stops);

    let mut stop_names: Vec<String> = patterns
        .iter()
        .flat_map(|p| p.stops.iter().map(|s| s.name.clone()))
        .collect();
    stop_names.sort();
    stop_names.dedup();

    // Isochrone circuit breaker: first failure disables reach for the rest.
    let mut isochrone_alive = !skip_isochrone;

    let out_dir = data_dir.join("linije");
    std::fs::create_dir_all(&out_dir).expect("Cannot create data/linije");

    let mut index_entries: Vec<LineIndexEntry> = Vec::new();
    let mut written = 0usize;

    for (li, line) in lines.iter().enumerate() {
        let prev_broj = li.checked_sub(1).map(|i| lines[i].broj.clone());
        let next_broj = lines.get(li + 1).map(|l| l.broj.clone());

        let line_patterns: Vec<&MergedPattern> =
            line.pattern_idxs.iter().map(|&pi| patterns[pi]).collect();

        // Directions from dominant patterns
        let mut directions: Vec<LineDirection> = Vec::new();
        let mut bbox = [
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        ];
        let mut timetable_days: [Vec<Vec<HourRow>>; 3] = [Vec::new(), Vec::new(), Vec::new()];
        let mut histogram = vec![0u32; 24];

        let mut dir_offsets: Vec<Vec<f64>> = Vec::new();
        for &pi in &line.dominant {
            let p = patterns[pi];
            let offsets = stop_offsets_sec(p);

            let stops: Vec<LineStop> = p
                .stops
                .iter()
                .enumerate()
                .map(|(si, s)| {
                    // Daytime tram connections only — night trams (31–34) run
                    // while the rest of the network sleeps, so they aren't an
                    // interchange in the usual sense.
                    let mut trams: Vec<String> = grid
                        .near(s.lat, s.lon)
                        .filter(|&gi| {
                            let g = &global_stops[gi];
                            lines[g.line_idx].mode == "TRAM"
                                && !lines[g.line_idx].is_night
                                && lines[g.line_idx].broj != line.broj
                                && fast_dist_km(s.lat, s.lon, g.lat, g.lon) <= NEAR_KM
                        })
                        .map(|gi| lines[global_stops[gi].line_idx].broj.clone())
                        .collect();
                    trams.sort_by_cached_key(|b| numeric_sort_key(b));
                    trams.dedup();
                    LineStop {
                        name: s.name.clone(),
                        lat: round5(s.lat),
                        lon: round5(s.lon),
                        offset_min: (offsets[si] / 60.0).round() as u32,
                        tram_interchange: trams,
                    }
                })
                .collect();

            let shape_latlon = match &p.geometry {
                Some(encoded) => decode_polyline(encoded),
                None => p.stops.iter().map(|s| (s.lat, s.lon)).collect(),
            };
            let shape: Vec<(f64, f64)> =
                simplify_shape(shape_latlon.iter().map(|&(lat, lon)| (lon, lat)).collect())
                    .into_iter()
                    .map(|(lon, lat)| (round5(lon), round5(lat)))
                    .collect();

            for &(lon, lat) in &shape {
                bbox[0] = bbox[0].min(lon);
                bbox[1] = bbox[1].min(lat);
                bbox[2] = bbox[2].max(lon);
                bbox[3] = bbox[3].max(lat);
            }
            for s in &stops {
                bbox[0] = bbox[0].min(s.lon);
                bbox[1] = bbox[1].min(s.lat);
                bbox[2] = bbox[2].max(s.lon);
                bbox[3] = bbox[3].max(s.lat);
            }

            for (day, day_rows) in timetable_days.iter_mut().enumerate() {
                let rows = direction_rows(&line_patterns, p, day);
                if day == DAY_RADNI {
                    for row in &rows {
                        histogram[(row.hour % 24) as usize] += row.minutes.len() as u32;
                    }
                }
                day_rows.push(rows);
            }

            let end_stop = &p.stops.last().unwrap().name;
            directions.push(LineDirection {
                headsign: terminal_name(
                    p.headsign.as_deref().unwrap_or(end_stop),
                    end_stop,
                    &stop_names,
                ),
                stops,
                shape,
            });
            dir_offsets.push(offsets);
        }

        // Stats from the direction-0 dominant pattern + weekday departures
        let dir0 = patterns[line.dominant[0]];
        let dir0_first = (dir0.stops[0].lat, dir0.stops[0].lon);
        let dir0_deps = direction_departures(&line_patterns, dir0_first, dir0.direction, DAY_RADNI);
        let dir0_deps_f: Vec<f64> = dir0_deps.iter().map(|&d| d as f64).collect();
        let daily_departures: u32 = timetable_days[DAY_RADNI]
            .iter()
            .flat_map(|dir| dir.iter())
            .map(|row| row.minutes.len() as u32)
            .sum();
        let offsets0 = &dir_offsets[0];
        let distance_km = match &dir0.geometry {
            Some(encoded) => polyline_distance_km(encoded),
            None => dir0
                .stops
                .windows(2)
                .map(|w| fast_dist_km(w[0].lat, w[0].lon, w[1].lat, w[1].lon))
                .sum(),
        };
        let stats = LineStats {
            daily_departures,
            first_departure: format_time(dir0_deps_f.first().copied().unwrap_or(0.0)),
            last_departure: format_time(dir0_deps_f.last().copied().unwrap_or(0.0)),
            peak_headway_min: compute_headway(&dir0_deps_f, Some(7.0 * 3600.0), Some(9.0 * 3600.0))
                .map(round1),
            avg_headway_min: compute_headway(&dir0_deps_f, None, None).map(round1),
            travel_time_min: round1(offsets0.last().copied().unwrap_or(0.0) / 60.0),
            distance_km: round1(distance_km),
        };

        // Terminal display names from headsigns when available — GTFS often
        // names the last platform differently from the terminal everyone uses
        // (e.g. 109 ends at stop "Kauzlarićev prilaz" but heads to "Dugave").
        let dir1 = line.dominant.get(1).map(|&pi| patterns[pi]);
        let first_stop = &dir0.stops[0].name;
        let last_stop = &dir0.stops.last().unwrap().name;
        let terminals = vec![
            terminal_name(
                dir1.and_then(|p| p.headsign.as_deref())
                    .unwrap_or(first_stop),
                first_stop,
                &stop_names,
            ),
            terminal_name(
                dir0.headsign.as_deref().unwrap_or(last_stop),
                last_stop,
                &stop_names,
            ),
        ];

        // Via: intermediate hub stops on direction 0 served by the most other lines.
        let n0 = dir0.stops.len();
        let mut via_candidates: Vec<(usize, usize)> = dir0
            .stops
            .iter()
            .enumerate()
            .skip(1)
            .take(n0.saturating_sub(2))
            .map(|(si, s)| {
                let mut others: Vec<usize> = grid
                    .near(s.lat, s.lon)
                    .filter(|&gi| {
                        let g = &global_stops[gi];
                        g.line_idx != li && fast_dist_km(s.lat, s.lon, g.lat, g.lon) <= NEAR_KM
                    })
                    .map(|gi| global_stops[gi].line_idx)
                    .collect();
                others.sort_unstable();
                others.dedup();
                (si, others.len())
            })
            .collect();
        via_candidates.retain(|&(_, count)| count >= VIA_MIN_LINES);
        via_candidates.sort_by_key(|&(_, count)| std::cmp::Reverse(count));
        let mut via_idxs: Vec<usize> = Vec::new();
        for &(si, _) in &via_candidates {
            if via_idxs.len() >= 2 {
                break;
            }
            if via_idxs.iter().all(|&v| si.abs_diff(v) >= n0 / 4) {
                via_idxs.push(si);
            }
        }
        via_idxs.sort_unstable();
        let via: Vec<String> = via_idxs
            .into_iter()
            .map(|si| dir0.stops[si].name.clone())
            .collect();

        // Related: lines whose terminal sits at one of our terminals.
        let our_terminals: Vec<(&MergedStop, &str)> = vec![
            (&dir0.stops[0], terminals[0].as_str()),
            (dir0.stops.last().unwrap(), terminals[1].as_str()),
        ];
        let mut shared_terminal: Vec<RelatedLine> = Vec::new();
        for (term_stop, term_name) in &our_terminals {
            for gi in grid.near(term_stop.lat, term_stop.lon) {
                let g = &global_stops[gi];
                if !g.is_terminal || g.line_idx == li {
                    continue;
                }
                if fast_dist_km(term_stop.lat, term_stop.lon, g.lat, g.lon) > TERMINAL_NEAR_KM {
                    continue;
                }
                let other = &lines[g.line_idx];
                if shared_terminal.iter().any(|r| r.broj == other.broj) {
                    continue;
                }
                shared_terminal.push(RelatedLine {
                    broj: other.broj.clone(),
                    mode: LineMode::from_otp(&other.mode),
                    is_night: other.is_night,
                    terminal: term_name.to_string(),
                });
            }
        }
        shared_terminal
            .sort_by_cached_key(|r| (r.mode != LineMode::Tram, numeric_sort_key(&r.broj)));

        // Tram crossings mid-route (first stop where each tram line appears).
        let mut tram_crossings: Vec<TramCrossing> = Vec::new();
        for stop in directions[0]
            .stops
            .iter()
            .skip(1)
            .take(n0.saturating_sub(2))
        {
            for tram in &stop.tram_interchange {
                if !tram_crossings.iter().any(|c| &c.broj == tram) {
                    tram_crossings.push(TramCrossing {
                        broj: tram.clone(),
                        stop_name: stop.name.clone(),
                    });
                }
            }
        }
        tram_crossings.sort_by_cached_key(|c| numeric_sort_key(&c.broj));

        // Reach: 30-minute isochrone area from the mid-route stop.
        let mid = &dir0.stops[n0 / 2];
        let reach = if isochrone_alive {
            match fetch_reach_km2(isochrone_url, mid.lat, mid.lon) {
                Ok(area_km2) => Some(LineReach {
                    area_km2: round1(area_km2),
                    stop_name: mid.name.clone(),
                    lat: round5(mid.lat),
                    lon: round5(mid.lon),
                }),
                Err(ReachError::NoData(why)) => {
                    eprintln!("  linija {}: no reach ({})", line.broj, why);
                    None
                }
                Err(ReachError::Transport(e)) => {
                    eprintln!("  isochrone unreachable ({e}), omitting reach for remaining lines");
                    isochrone_alive = false;
                    None
                }
            }
        } else {
            None
        };

        let [radni_dan, subota, nedjelja] = timetable_days;
        let timetable = LineTimetable {
            radni_dan,
            subota,
            nedjelja,
        };
        let dominant: Vec<&MergedPattern> = line.dominant.iter().map(|&pi| patterns[pi]).collect();
        let data = LinePageData {
            broj: line.broj.clone(),
            mode: LineMode::from_otp(&line.mode),
            is_night: line.is_night,
            terminals: terminals.clone(),
            via,
            one_way: directions.len() == 1,
            directions,
            bbox: bbox.iter().map(|v| round5(*v)).collect(),
            histogram,
            special_days: special_days(&groups, line, &dominant, &timetable),
            stop_times: stop_times(&groups, line, &dominant),
            timetable,
            related: RelatedLines {
                shared_terminal,
                tram_crossings,
            },
            prev_broj,
            next_broj,
            reach,
            stats,
        };

        index_entries.push(LineIndexEntry {
            broj: line.broj.clone(),
            mode: LineMode::from_otp(&line.mode),
            is_night: line.is_night,
            terminals,
            daily_departures,
            peak_headway_min: data.stats.peak_headway_min,
            avg_headway_min: data.stats.avg_headway_min,
        });

        if let Some(filter) = line_filter
            && filter != line.broj
        {
            continue;
        }
        let path = out_dir.join(format!("{}.json", line.broj));
        let json = serde_json::to_string_pretty(&data).expect("JSON serialization failed");
        std::fs::write(&path, json).expect("Cannot write line JSON");
        written += 1;
    }

    if line_filter.is_none() {
        let index = LinePagesIndex {
            generated_at: crate::chrono_now_iso(),
            service_dates,
            feed_dates: FeedDates {
                first: format_epoch_days(days.first()),
                last: format_epoch_days(days.last()),
            },
            lines: index_entries,
        };
        let json = serde_json::to_string_pretty(&index).expect("JSON serialization failed");
        std::fs::write(out_dir.join("index.json"), json).expect("Cannot write index JSON");
        eprintln!("  index.json written ({} lines)", lines.len());

        // Drop pages for lines that left the feed so they don't linger as stale,
        // unlinked URLs.
        let mut keep: std::collections::HashSet<String> = index
            .lines
            .iter()
            .map(|e| format!("{}.json", e.broj))
            .collect();
        keep.insert("index.json".to_string());
        keep.insert("hero-meta.json".to_string());
        let pruned = crate::prune_orphan_json(&out_dir, &keep);
        if pruned > 0 {
            eprintln!("  pruned {pruned} orphan line page(s) no longer in the feed");
        }
    } else {
        eprintln!("  (single-line filter active — index.json not rewritten)");
    }

    eprintln!(
        "Done: {} line files written to {}",
        written,
        out_dir.display()
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pattern(departures: &[i64]) -> MergedPattern {
        let stop = |name: &str, lat| MergedStop {
            name: name.into(),
            lat,
            lon: 16.0,
        };
        MergedPattern {
            mode: "BUS".into(),
            broj: "1".into(),
            direction: 0,
            headsign: None,
            stops: vec![stop("A", 45.0), stop("B", 45.1)],
            geometry: None,
            trips: [
                departures.iter().map(|d| vec![Some(d * 3600)]).collect(),
                Vec::new(),
                Vec::new(),
            ],
        }
    }

    #[test]
    fn special_days_keep_only_what_differs_from_the_ordinary_timetable() {
        // Epoch day 0 was a Thursday, so 2 is a Saturday and 3 a Sunday.
        let group = |dates: &[i64], departures: &[i64]| ServiceGroup {
            dates: dates.to_vec(),
            patterns: std::iter::once(("p".to_string(), pattern(departures))).collect(),
        };
        let groups = [
            group(&[0, 2], &[5, 6]),
            group(&[1, 3], &[9]),
            group(&[4, 5], &[5]),
            group(&[6], &[]),
            group(&[7, 9], &[5]),
        ];
        let rows = |departures| vec![direction_rows(&[&pattern(departures)], &pattern(&[]), 0)];
        let timetable = LineTimetable {
            radni_dan: rows(&[5, 6]),
            subota: rows(&[5, 6]),
            nedjelja: rows(&[9]),
        };
        let line = LineBuild {
            broj: "1".into(),
            mode: "BUS".into(),
            is_night: false,
            dominant: vec![0],
            pattern_idxs: vec![0],
        };
        let special = special_days(&groups, &line, &[&pattern(&[5])], &timetable);
        let dates: Vec<_> = special
            .dates
            .iter()
            .map(|(d, k)| (&d[8..], k.as_str()))
            .collect();
        assert_eq!(
            dates,
            [
                ("02", "nedjelja"),
                ("05", "0"),
                ("06", "0"),
                ("07", "1"),
                ("08", "0"),
                ("10", "0")
            ]
        );
        assert!(special.variants == [rows(&[5]), rows(&[])]);
    }

    #[test]
    fn stop_times_pack_every_call_of_every_date() {
        let stop = |name: &str| MergedStop {
            name: name.into(),
            lat: 45.0,
            lon: 16.0,
        };
        let run = |names: &[&str], trips: &[&[i64]]| MergedPattern {
            stops: names.iter().map(|n| stop(n)).collect(),
            trips: [
                trips
                    .iter()
                    .map(|t| t.iter().map(|&sec| Some(sec)).collect())
                    .collect(),
                Vec::new(),
                Vec::new(),
            ],
            ..pattern(&[])
        };
        let full = || run(&["A", "B", "C"], &[&[660, 725, 840], &[60, 125, 240]]);
        let depot = || run(&["B", "D"], &[&[86_400, 86_520]]);
        let group = |dates: &[i64], patterns: Vec<MergedPattern>| ServiceGroup {
            dates: dates.to_vec(),
            patterns: patterns
                .into_iter()
                .enumerate()
                .map(|(i, p)| (i.to_string(), p))
                .collect(),
        };
        let groups = [
            group(&[0, 2], vec![depot(), full()]),
            group(&[1], vec![full()]),
            group(&[3], Vec::new()),
            group(&[4], vec![full(), depot()]),
        ];
        let line = LineBuild {
            broj: "1".into(),
            mode: "BUS".into(),
            is_night: false,
            dominant: vec![0],
            pattern_idxs: vec![0],
        };
        let packed = |items: &[&str]| items.iter().map(|s| (*s).to_string()).collect::<Vec<_>>();
        assert_eq!(
            stop_times(&groups, &line, &[&full()]),
            StopTimes {
                stops: packed(&["A", "B", "C", "D"]),
                extra_stops: vec![ExtraStop {
                    name: "D".into(),
                    lat: 45.0,
                    lon: 16.0,
                }],
                patterns: packed(&["0:0 1 2", "0:1 3"]),
                runs: packed(&["0:1 2", "1:2"]),
                tables: packed(&["0:1 10;1:1440", "0:1 10", ""]),
                days: "01020".into(),
            }
        );
    }

    fn stops(names: &[&str]) -> Vec<String> {
        names.iter().map(|n| (*n).to_string()).collect()
    }

    #[test]
    fn expands_headsign_from_the_end_stop() {
        assert_eq!(
            terminal_name("Kvat. trg", "Kvaternikov trg", &[]),
            "Kvaternikov trg"
        );
        assert_eq!(
            terminal_name("Gl.kolodvor", "Glavni kolodvor", &[]),
            "Glavni kolodvor"
        );
    }

    #[test]
    fn expands_headsign_from_any_stop_in_the_feed() {
        let names = stops(&["Iver", "Kraljevec", "Sesvetski Kraljevec"]);
        assert_eq!(
            terminal_name("Ses.Kraljev.", "Iver", &names),
            "Sesvetski Kraljevec"
        );
    }

    #[test]
    fn prefers_the_least_abbreviated_match_and_tidies_spaces() {
        let names = stops(&["Trg bana J. Jelačića"]);
        assert_eq!(
            terminal_name("T.b.J.Jelačića", "Trg bana J. Jelačića", &names),
            "Trg bana J. Jelačića"
        );
        assert_eq!(
            terminal_name("Dom Sv.Josipa", "Dom  Svetog Josipa", &[]),
            "Dom Svetog Josipa"
        );
    }

    #[test]
    fn uses_the_checked_table_when_no_stop_spells_it_out() {
        assert_eq!(
            terminal_name("Žitnjak-okr.", "Žitnjak - okretište", &[]),
            "Žitnjak"
        );
        assert_eq!(
            terminal_name("Cerov. vrh", "Žužić Brdo", &[]),
            "Cerovski Vrh"
        );
    }

    #[test]
    fn keeps_full_and_unmatched_names() {
        assert_eq!(terminal_name("Dugave", "Kauzlarićev prilaz", &[]), "Dugave");
        assert_eq!(terminal_name("Xy. trg", "Kvaternikov trg", &[]), "Xy. trg");
    }
}
