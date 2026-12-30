use std::collections::HashMap;

use graphql_client::GraphQLQuery;
use serde::Deserialize;

use crate::geo::fast_dist_km;
use crate::transit_graph::{
    Mode, NearbyStopIndex, PatternData, StopNode, StopPattern, TransitGraphJson,
};

const TRANSFER_MAX_KM: f64 = 0.3;

/// OTP's Polyline scalar — we just need it as a String for the "has geometry" check.
type Polyline = String;

// --- GraphQL codegen: two queries (with/without serviceDate) ---

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "schema.json",
    query_path = "src/queries/patterns.graphql",
    response_derives = "Debug"
)]
pub struct GetPatterns;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "schema.json",
    query_path = "src/queries/patterns_for_date.graphql",
    response_derives = "Debug"
)]
pub struct GetPatternsForDate;

/// A raw pattern from either query variant (unified for processing).
struct RawPattern {
    route_mode: String,
    route_short_name: String,
    route_long_name: String,
    geometry_points: Option<String>,
    stops: Vec<RawStop>,
    trips: Vec<RawTrip>,
}

struct RawStop {
    name: String,
    lat: f64,
    lon: f64,
    closed: bool,
}

/// lib/suspensions.json, whose fields lib/changes.ts describes.
#[derive(Deserialize)]
struct ChangeList {
    changes: Vec<Change>,
}

#[derive(Deserialize)]
struct Change {
    first: String,
    last: Option<String>,
    lines: Vec<ChangedLine>,
}

#[derive(Deserialize)]
struct ChangedLine {
    broj: String,
    #[serde(default)]
    suspended: bool,
    partial: Option<Closure>,
    notice: Option<Closure>,
}

/// What a change does to one line that the feed does not say.
pub struct Suspension {
    broj: String,
    first: String,
    last: Option<String>,
    /// None when the line does not run at all.
    closure: Option<Closure>,
}

#[allow(dead_code)]
pub fn read_suspensions(json: &str) -> Result<Vec<Suspension>, serde_json::Error> {
    let list: ChangeList = serde_json::from_str(json)?;
    let mut suspensions = Vec::new();
    for change in list.changes {
        for line in change.lines {
            let closure = line.partial.or(line.notice);
            if line.suspended || closure.is_some() {
                suspensions.push(Suspension {
                    broj: line.broj,
                    first: change.first.clone(),
                    last: change.last.clone(),
                    closure,
                });
            }
        }
    }
    Ok(suspensions)
}

#[derive(Deserialize)]
struct Closure {
    unserved: Vec<ClosedStop>,
}

#[derive(Deserialize)]
struct ClosedStop {
    stop: String,
    toward: Option<String>,
}

/// Drops the trips of lines suspended on a service date and marks the stops
/// that a shortened or diverted line does not serve.
fn suspend(patterns: &mut [RawPattern], date: &str, suspensions: &[Suspension]) {
    for pattern in patterns {
        let end = pattern.stops.last().map(|s| s.name.clone());
        for s in suspensions.iter().filter(|s| {
            s.broj == pattern.route_short_name
                && s.first.as_str() <= date
                && s.last.as_deref().is_none_or(|last| date <= last)
        }) {
            let Some(closure) = &s.closure else {
                pattern.trips.clear();
                continue;
            };
            for stop in &mut pattern.stops {
                stop.closed |= closure
                    .unserved
                    .iter()
                    .any(|u| u.stop == stop.name && (u.toward.is_none() || u.toward == end));
            }
        }
    }
}

struct RawTrip {
    gtfs_id: String,
    stoptimes: Vec<Option<i64>>, // scheduledDeparture (seconds), None if missing
}

fn mode_speed(mode: &str) -> f64 {
    match mode {
        "BUS" => 16.0,
        "TRAM" => 18.0,
        "RAIL" => 40.0,
        "SUBWAY" => 35.0,
        "FERRY" => 15.0,
        _ => 16.0,
    }
}

/// Fetch patterns from OTP and build the transit graph.
pub fn fetch_and_build_graph(otp_url: &str, service_date: Option<&str>) -> TransitGraphJson {
    let raw_patterns = if let Some(date) = service_date {
        fetch_patterns_for_date(otp_url, date)
    } else {
        fetch_patterns(otp_url)
    };

    build_graph(&raw_patterns)
}

const DAY_SECONDS: i64 = 86_400;

/// The transit graph of a calendar day, or None when nothing runs on it.
/// `dates` are the day before, the day and the day after. ZET keeps the trips
/// after midnight (24:00 to 29:59) under the day before, and a late trip can
/// change to the first departures of the next one. Times count from the day's
/// midnight: below 0 the evening before, from 86400 on the day after.
#[allow(dead_code)]
pub fn fetch_calendar_day_graph(
    otp_url: &str,
    dates: [&str; 3],
    suspensions: &[Suspension],
) -> Option<TransitGraphJson> {
    let [before, day, after] = dates.map(|date| {
        let mut patterns = fetch_patterns_for_date(otp_url, date);
        suspend(&mut patterns, date, suspensions);
        patterns
    });
    let any_trip = day.iter().any(|p| !p.trips.is_empty());
    any_trip.then(|| build_graph(&join_days(before, day, after)))
}

fn join_days(
    before: Vec<RawPattern>,
    mut day: Vec<RawPattern>,
    after: Vec<RawPattern>,
) -> Vec<RawPattern> {
    for (patterns, shift) in [(before, -DAY_SECONDS), (after, DAY_SECONDS)] {
        // OTP lists every pattern on every date, in the same order.
        assert_eq!(patterns.len(), day.len(), "OTP patterns changed");
        for (pattern, other) in day.iter_mut().zip(patterns) {
            assert_eq!(pattern.stops.len(), other.stops.len());
            for mut trip in other.trips {
                for time in trip.stoptimes.iter_mut().flatten() {
                    *time += shift;
                }
                if trip.stoptimes.iter().flatten().any(|&time| time >= 0) {
                    pattern.trips.push(trip);
                }
            }
        }
    }
    day
}

pub fn is_hrelic_tram(number: &str, name: &str) -> bool {
    number == "35" && name.contains("Hrelić")
}

/// Build a `RawPattern` from extracted common fields.
fn build_raw_pattern(
    route_mode: Option<String>,
    route_short_name: Option<String>,
    route_long_name: Option<String>,
    geometry_points: Option<String>,
    stops: Vec<RawStop>,
    trips: Vec<RawTrip>,
) -> RawPattern {
    let route_short_name = route_short_name.unwrap_or_default();
    let route_long_name = route_long_name.unwrap_or_default();
    let geometry_points = crate::route_lines::correct(&route_short_name, geometry_points);
    let mut route_mode = route_mode.unwrap_or_else(|| "BUS".into());
    if is_hrelic_tram(&route_short_name, &route_long_name) {
        route_mode = "TRAM".into();
    }
    RawPattern {
        route_mode,
        route_short_name,
        route_long_name,
        geometry_points,
        stops,
        trips,
    }
}

/// ureq caps response bodies at 10 MiB by default. The all-patterns query
/// outgrew that on ZET's 2026-11 feed, so allow a generous ceiling instead.
const OTP_BODY_LIMIT: u64 = 256 * 1024 * 1024;

/// OTP base URL from `OTP_URL`, defaulting to a local instance.
pub fn otp_url_from_env() -> String {
    std::env::var("OTP_URL").unwrap_or_else(|_| "http://localhost:8080".into())
}

pub fn post_json<B: serde::Serialize, R: serde::de::DeserializeOwned>(
    otp_url: &str,
    body: &B,
) -> Result<R, ureq::Error> {
    ureq::post(&format!("{otp_url}/otp/gtfs/v1"))
        .header("Content-Type", "application/json")
        .send_json(body)?
        .body_mut()
        .with_config()
        .limit(OTP_BODY_LIMIT)
        .read_json()
}

/// Run a codegen'd GraphQL query against OTP, panicking on any failure.
pub fn query<Q: GraphQLQuery>(otp_url: &str, variables: Q::Variables) -> Q::ResponseData {
    let resp: graphql_client::Response<Q::ResponseData> =
        post_json(otp_url, &Q::build_query(variables))
            .unwrap_or_else(|e| panic!("OTP request failed: {e}"));
    resp.data.expect("OTP returned no data")
}

fn fetch_patterns(otp_url: &str) -> Vec<RawPattern> {
    query::<GetPatterns>(otp_url, get_patterns::Variables {})
        .patterns
        .unwrap_or_default()
        .into_iter()
        .flatten()
        .map(|p| {
            let route = p.route;
            let geom_points = p.pattern_geometry.and_then(|g| g.points);
            build_raw_pattern(
                route.mode.map(|m| format!("{m:?}")),
                route.short_name,
                route.long_name,
                geom_points,
                p.stops
                    .unwrap_or_default()
                    .into_iter()
                    .map(|s| RawStop {
                        name: s.name,
                        lat: s.lat.unwrap_or(0.0),
                        lon: s.lon.unwrap_or(0.0),
                        closed: false,
                    })
                    .collect(),
                p.trips
                    .unwrap_or_default()
                    .into_iter()
                    .map(|t| RawTrip {
                        gtfs_id: t.gtfs_id,
                        stoptimes: t
                            .stoptimes
                            .unwrap_or_default()
                            .into_iter()
                            .map(|st| st.and_then(|s| s.scheduled_departure))
                            .collect(),
                    })
                    .collect(),
            )
        })
        .collect()
}

fn fetch_patterns_for_date(otp_url: &str, service_date: &str) -> Vec<RawPattern> {
    let vars = get_patterns_for_date::Variables {
        service_date: service_date.to_string(),
    };
    let data = query::<GetPatternsForDate>(otp_url, vars);

    data.patterns
        .unwrap_or_default()
        .into_iter()
        .flatten()
        .map(|p| {
            let route = p.route;
            let geom_points = p.pattern_geometry.and_then(|g| g.points);
            build_raw_pattern(
                route.mode.map(|m| format!("{m:?}")),
                route.short_name,
                route.long_name,
                geom_points,
                p.stops
                    .unwrap_or_default()
                    .into_iter()
                    .map(|s| RawStop {
                        name: s.name,
                        lat: s.lat.unwrap_or(0.0),
                        lon: s.lon.unwrap_or(0.0),
                        closed: false,
                    })
                    .collect(),
                p.trips_for_date
                    .unwrap_or_default()
                    .into_iter()
                    .map(|t| RawTrip {
                        gtfs_id: t.gtfs_id,
                        stoptimes: t
                            .stoptimes
                            .unwrap_or_default()
                            .into_iter()
                            .map(|st| st.and_then(|s| s.scheduled_departure))
                            .collect(),
                    })
                    .collect(),
            )
        })
        .collect()
}

/// Build the transit graph from raw OTP patterns — 1:1 port of TS buildGraph.
fn build_graph(raw_patterns: &[RawPattern]) -> TransitGraphJson {
    let mut patterns: Vec<PatternData> = Vec::new();
    // Ordered map preserving insertion order (like JS Map)
    let mut stops_map: indexmap::IndexMap<String, StopNode> = indexmap::IndexMap::new();

    for p in raw_patterns {
        if p.stops.len() < 2 {
            continue;
        }

        let pattern_idx = patterns.len();
        let mut stop_indices = Vec::with_capacity(p.stops.len());

        for (stop_idx, s) in p.stops.iter().enumerate() {
            let key = format!("{:.5},{:.5}", s.lat, s.lon);
            let entry = stops_map.entry(key);
            let idx = entry.index();
            stop_indices.push(idx);
            let stop = entry.or_insert_with_key(|key| StopNode {
                lat: s.lat,
                lon: s.lon,
                key: key.clone(),
                name: s.name.clone(),
                idx,
                patterns: Vec::new(),
                nearby_stop_indices: Vec::new(),
            });
            if !s.closed {
                stop.patterns.push(StopPattern {
                    pattern_idx,
                    stop_idx,
                });
            }
        }

        // Extract departures from first stoptime of each trip
        let mut trip_deps: Vec<(f64, String)> = Vec::new();
        for trip in &p.trips {
            if let Some(Some(dep)) = trip.stoptimes.first() {
                // Strip OTP feed prefix: "1:tripId" → "tripId"
                let raw_id = trip
                    .gtfs_id
                    .find(':')
                    .map_or(trip.gtfs_id.as_str(), |i| &trip.gtfs_id[i + 1..]);
                trip_deps.push((*dep as f64, raw_id.to_string()));
            }
        }
        trip_deps.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        let (departures, trip_ids) = trip_deps.into_iter().unzip();

        // Compute cumulative stop offsets (median of sampled trip stoptimes)
        let n_stops = p.stops.len();
        let mode_str = &p.route_mode;
        let speed = mode_speed(mode_str);
        let mut stop_offsets = vec![0.0f64];

        let mut offset_samples: Vec<Vec<f64>> = (0..n_stops).map(|_| Vec::new()).collect();
        let sample_count = p.trips.len().min(5);
        let trip_sample: Vec<&RawTrip> = if sample_count == p.trips.len() {
            p.trips.iter().collect()
        } else {
            (0..sample_count)
                .map(|i| &p.trips[i * p.trips.len() / sample_count])
                .collect()
        };

        for trip in &trip_sample {
            if trip.stoptimes.len() != n_stops {
                continue;
            }
            let base = match trip.stoptimes[0] {
                Some(v) => v as f64,
                None => continue,
            };
            for (stoptime, samples) in trip.stoptimes.iter().zip(offset_samples.iter_mut()).skip(1)
            {
                if let Some(dep) = stoptime {
                    let offset = *dep as f64 - base;
                    if offset >= 0.0 {
                        samples.push(offset);
                    }
                }
            }
        }

        for i in 1..n_stops {
            let samples = &mut offset_samples[i];
            if samples.is_empty() {
                // Fallback: distance-based estimate
                let prev = &p.stops[i - 1];
                let curr = &p.stops[i];
                let d = fast_dist_km(prev.lat, prev.lon, curr.lat, curr.lon);
                stop_offsets.push(stop_offsets[i - 1] + (d / speed) * 3600.0);
            } else {
                samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
                let mid = samples.len() / 2;
                let median = if samples.len() % 2 == 1 {
                    samples[mid]
                } else {
                    f64::midpoint(samples[mid - 1], samples[mid])
                };
                stop_offsets.push(median);
            }
        }

        let route = if p.route_short_name.is_empty() {
            p.route_long_name.clone()
        } else {
            p.route_short_name.clone()
        };

        patterns.push(PatternData {
            stop_indices,
            mode: mode_str.clone(),
            mode_enum: Mode::from_str(mode_str),
            route,
            departures,
            stop_offsets,
            geometry_encoded: p.geometry_points.clone(),
            trip_ids,
            closed: (0..n_stops).filter(|&i| p.stops[i].closed).collect(),
        });
    }

    // Pre-compute nearby stops using spatial grid
    let cell_size = TRANSFER_MAX_KM / crate::geo::KM_PER_DEG_LAT;
    let mut stops: Vec<StopNode> = stops_map.into_values().collect();
    let mut grid: HashMap<(i32, i32), Vec<usize>> = HashMap::new();

    for stop in &stops {
        let cx = (stop.lon / cell_size).floor() as i32;
        let cy = (stop.lat / cell_size).floor() as i32;
        grid.entry((cx, cy)).or_default().push(stop.idx);
    }

    for si in 0..stops.len() {
        let stop = &stops[si];
        let mut nearby = Vec::new();
        let cx = (stop.lon / cell_size).floor() as i32;
        let cy = (stop.lat / cell_size).floor() as i32;

        for dx in -1..=1 {
            for dy in -1..=1 {
                if let Some(neighbors) = grid.get(&(cx + dx, cy + dy)) {
                    for &other_si in neighbors {
                        if other_si == si {
                            continue;
                        }
                        let other = &stops[other_si];
                        let d = fast_dist_km(stop.lat, stop.lon, other.lat, other.lon);
                        if d <= TRANSFER_MAX_KM {
                            nearby.push(NearbyStopIndex {
                                idx: other_si,
                                dist_km: d,
                            });
                        }
                    }
                }
            }
        }
        stops[si].nearby_stop_indices = nearby;
    }

    let stop_count = stops.len();

    let mut graph = TransitGraphJson {
        stops,
        patterns,
        stop_count,
        bajs_stations: Vec::new(),
        stop_grid: HashMap::new(),
    };
    graph.build_stop_grid();
    graph
}

// --- BAJS station fetching ---

#[derive(serde::Deserialize)]
struct GbfsStationInfoFeed {
    data: Option<GbfsStationInfoData>,
}

#[derive(serde::Deserialize)]
struct GbfsStationInfoData {
    stations: Option<Vec<GbfsStationInfo>>,
}

#[derive(serde::Deserialize)]
struct GbfsStationInfo {
    station_id: String,
    name: String,
    lat: f64,
    lon: f64,
    is_virtual_station: Option<bool>,
    capacity: Option<i32>,
}

const STATION_INFORMATION_URL: &str =
    "https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_hd/hr/station_information.json";
#[allow(dead_code)]
const STATION_STATUS_URL: &str =
    "https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_hd/hr/station_status.json";

/// Fetch BAJS stations and return idealized `BajsStation`s (1 bike, 1 dock each).
pub fn fetch_bajs_stations() -> Vec<crate::bajs::BajsStation> {
    let feed: GbfsStationInfoFeed = ureq::get(STATION_INFORMATION_URL)
        .call()
        .unwrap_or_else(|e| panic!("BAJS feed request failed: {e}"))
        .body_mut()
        .read_json()
        .expect("Failed to parse BAJS feed");

    let stations = feed
        .data
        .and_then(|d| d.stations)
        .expect("BAJS feed returned no station data");

    stations
        .into_iter()
        .filter(|s| !s.is_virtual_station.unwrap_or(false))
        .map(|s| crate::bajs::BajsStation {
            key: format!("bajs:{}", s.station_id),
            station_id: s.station_id,
            name: s.name,
            lat: s.lat,
            lon: s.lon,
            capacity: s.capacity.unwrap_or(10),
        })
        .collect()
}

// --- BAJS station status (live availability) ---

#[allow(dead_code)]
#[derive(serde::Deserialize)]
struct GbfsStationStatusFeed {
    data: Option<GbfsStationStatusData>,
}

#[allow(dead_code)]
#[derive(serde::Deserialize)]
struct GbfsStationStatusData {
    stations: Option<Vec<GbfsStationStatus>>,
}

#[allow(dead_code)]
#[derive(Clone, serde::Deserialize)]
pub struct GbfsStationStatus {
    pub station_id: String,
    pub num_bikes_available: i32,
    pub num_docks_available: i32,
    pub is_installed: bool,
    pub is_renting: bool,
}

#[allow(dead_code)]
pub fn fetch_station_status() -> Option<Vec<GbfsStationStatus>> {
    let mut resp = match ureq::get(STATION_STATUS_URL).call() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("BAJS status: fetch failed: {e}");
            return None;
        }
    };
    let feed: GbfsStationStatusFeed = match resp.body_mut().read_json() {
        Ok(f) => f,
        Err(e) => {
            eprintln!("BAJS status: parse failed: {e}");
            return None;
        }
    };
    feed.data.and_then(|d| d.stations)
}

// --- BAJS free bike status (individual bike tracking) ---

#[allow(dead_code)]
const FREE_BIKE_STATUS_URL: &str =
    "https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_hd/hr/free_bike_status.json";

#[allow(dead_code)]
#[derive(serde::Deserialize)]
struct GbfsFreeBikeStatusFeed {
    data: Option<GbfsFreeBikeStatusData>,
}

#[allow(dead_code)]
#[derive(serde::Deserialize)]
struct GbfsFreeBikeStatusData {
    bikes: Option<Vec<GbfsFreeBike>>,
}

#[allow(dead_code)]
#[derive(serde::Deserialize)]
struct GbfsFreeBike {
    bike_id: String,
    /// Present while the bike sits at a station. Bikes out on a ride are
    /// absent from the feed entirely rather than listed without a station.
    station_id: Option<String>,
    #[serde(default)]
    is_reserved: bool,
    #[serde(default)]
    is_disabled: bool,
}

/// One bike currently docked at a station.
#[allow(dead_code)]
#[derive(Clone, Debug)]
pub struct DockedBike {
    pub bike_id: String,
    pub station_id: String,
}

#[allow(dead_code)]
pub struct FreeBikeSnapshot {
    /// Every bike the feed places at a station, identity included.
    pub docked: Vec<DockedBike>,
    /// Count of bikes available for rent (!reserved && !disabled)
    pub available_count: usize,
}

/// Fetch individual bike records from the `free_bike_status` feed.
#[allow(dead_code)]
pub fn fetch_free_bike_status() -> Option<FreeBikeSnapshot> {
    let mut resp = match ureq::get(FREE_BIKE_STATUS_URL).call() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("BAJS free bikes: fetch failed: {e}");
            return None;
        }
    };
    let feed: GbfsFreeBikeStatusFeed = match resp.body_mut().read_json() {
        Ok(f) => f,
        Err(e) => {
            eprintln!("BAJS free bikes: parse failed: {e}");
            return None;
        }
    };
    feed.data.and_then(|d| d.bikes).map(|bikes| {
        let mut available_count = 0usize;
        let mut docked = Vec::with_capacity(bikes.len());
        for b in bikes {
            let is_rentable = !b.is_reserved && !b.is_disabled;
            if is_rentable {
                available_count += 1;
            }
            if let Some(station_id) = b.station_id {
                docked.push(DockedBike {
                    bike_id: b.bike_id,
                    station_id,
                });
            }
        }
        FreeBikeSnapshot {
            docked,
            available_count,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stop(name: &str, lat: f64) -> RawStop {
        RawStop {
            name: name.into(),
            lat,
            lon: 16.0,
            closed: false,
        }
    }

    #[test]
    fn graph_keeps_first_seen_indices_across_loops_and_transfers() {
        let pattern = |stops| build_raw_pattern(None, None, None, None, stops, vec![]);
        let graph = build_graph(&[
            pattern(vec![stop("Skipped", 45.9)]),
            pattern(vec![stop("A", 45.8), stop("B", 45.81), stop("A", 45.8)]),
            pattern(vec![stop("C", 45.801), stop("Alias", 45.800_001)]),
        ]);
        assert_eq!(graph.stop_count, 3);
        assert_eq!(graph.patterns[0].stop_indices, [0, 1, 0]);
        assert_eq!(graph.patterns[1].stop_indices, [2, 0]);
        let a = &graph.stops[0];
        assert_eq!(a.name, "A");
        assert_eq!(
            a.patterns
                .iter()
                .map(|p| (p.pattern_idx, p.stop_idx))
                .collect::<Vec<_>>(),
            [(0, 0), (0, 2), (1, 1)]
        );
        for (i, s) in graph.stops.iter().enumerate() {
            assert_eq!(s.idx, i);
            if i == 1 {
                assert!(s.nearby_stop_indices.is_empty());
            } else {
                assert_eq!(s.nearby_stop_indices.len(), 1);
                let link = &s.nearby_stop_indices[0];
                assert_eq!(link.idx, 2 - i);
                assert!((link.dist_km - 0.11132).abs() < 1e-9);
            }
        }
    }

    #[test]
    fn graph_keeps_trip_ids_aligned_across_midnight_and_ties() {
        let trip = |id: &str, departure| RawTrip {
            gtfs_id: id.into(),
            stoptimes: vec![departure, None],
        };
        let graph = build_graph(&[build_raw_pattern(
            Some("BUS".into()),
            Some("35".into()),
            Some("Kvatern.trg - Hrelić".into()),
            None,
            vec![stop("A", 45.8), stop("B", 45.81)],
            vec![
                trip("zet:late", Some(90_000)),
                trip("zet:first", Some(85_200)),
                trip("missing", None),
                trip("second", Some(85_200)),
            ],
        )]);
        let pattern = &graph.patterns[0];
        assert_eq!(pattern.mode, "TRAM");
        assert_eq!(pattern.departures, [85_200.0, 85_200.0, 90_000.0]);
        assert_eq!(pattern.trip_ids, ["first", "second", "late"]);
    }

    #[test]
    fn a_calendar_day_has_the_night_before_and_the_next_morning() {
        let day = |trips: &[(&str, i64)]| {
            let trips = trips
                .iter()
                .map(|&(id, dep)| RawTrip {
                    gtfs_id: id.into(),
                    stoptimes: vec![Some(dep), Some(dep + 600)],
                })
                .collect();
            let stops = vec![stop("A", 45.8), stop("B", 45.81)];
            vec![build_raw_pattern(None, None, None, None, stops, trips)]
        };
        let graph = build_graph(&join_days(
            day(&[
                ("evening", 80_000),
                ("under way", 86_100),
                ("night", 90_000),
            ]),
            day(&[("noon", 43_200)]),
            day(&[("morning", 16_000)]),
        ));
        let pattern = &graph.patterns[0];
        assert_eq!(pattern.departures, [-300.0, 3_600.0, 43_200.0, 102_400.0]);
        assert_eq!(pattern.trip_ids, ["under way", "night", "noon", "morning"]);
        assert_eq!(pattern.stop_offsets, [0.0, 600.0]);
    }

    #[test]
    fn suspended_lines_and_closed_stops_are_left_out_on_their_days() {
        let list = read_suspensions(
            r#"{"checked": "2026-12-29T14:35", "changes": [
              {"first": "2026-12-24", "last": "2027-01-05",
               "lines": [{"broj": "236", "suspended": true}]},
              {"first": "2026-12-05", "last": null, "lines": [
               {"broj": "128", "partial": {"unserved": [{"stop": "C"}]}},
               {"broj": "229", "notice": {"unserved": [{"stop": "B", "toward": "A"}]}}]},
              {"first": "2026-12-05", "last": null, "lines": [{"broj": "6"}]},
              {"first": "2026-12-29", "last": "2026-12-29", "all": true, "lines": []}
            ]}"#,
        )
        .unwrap();
        let on = |date: &str, line: &str| {
            let stops = vec![stop("A", 45.8), stop("B", 45.81), stop("C", 45.82)];
            let trips = vec![RawTrip {
                gtfs_id: "t".into(),
                stoptimes: vec![Some(0), Some(60), Some(120)],
            }];
            let mut patterns = [build_raw_pattern(
                None,
                Some(line.into()),
                None,
                None,
                stops,
                trips,
            )];
            suspend(&mut patterns, date, &list);
            let graph = build_graph(&patterns);
            let boardable: Vec<bool> = graph.stops.iter().map(|s| !s.patterns.is_empty()).collect();
            let pattern = &graph.patterns[0];
            (pattern.departures.len(), pattern.closed.clone(), boardable)
        };
        let ordinary = (1, vec![], vec![true; 3]);
        assert_eq!(on("2026-12-23", "236"), ordinary);
        assert_eq!(on("2026-12-24", "236").0, 0);
        assert_eq!(on("2027-01-05", "236").0, 0);
        assert_eq!(on("2027-01-06", "236"), ordinary);
        assert_eq!(on("2026-12-04", "128"), ordinary);
        assert_eq!(
            on("2027-03-01", "128"),
            (1, vec![2], vec![true, true, false])
        );
        // Closed only toward A, and this trip goes toward C.
        assert_eq!(on("2026-12-29", "229"), ordinary);
        assert_eq!(on("2026-12-29", "6"), ordinary);
    }

    #[test]
    fn reads_the_list_the_site_uses() {
        let list = read_suspensions(include_str!("../../lib/suspensions.json")).unwrap();
        assert!(!list.is_empty());
    }
}
