//! Public transport time from each district to the general public hospitals in
//! data/hospitals.json: door to door, trams, buses and trains, average wait.

use std::path::Path;

use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::districts::SamplePoint;
use crate::geo::{WALK_SPEED, fast_dist_km};
use crate::transit_graph::{TransitGraphJson, TransitState, compute_avg_travel_times};
use crate::walk_expand::{StopSnap, find_nearest_node, walk_seconds_from};
use crate::walk_graph::WalkGraph;

const MAX_TRIP_SECONDS: f64 = 3.0 * 3600.0;
const MAX_WALK_SECONDS: f64 = 3600.0;
const SNAP_KM_SQ: f64 = 0.25;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hospital {
    osm_id: i64,
    lat: f64,
    lon: f64,
    general: bool,
}

#[derive(Deserialize)]
struct HospitalFile {
    hospitals: Vec<Hospital>,
}

#[derive(Serialize, TS, Clone)]
#[ts(export, export_to = "../../lib/generated/")]
#[serde(rename_all = "camelCase")]
pub struct HospitalTrip {
    #[ts(type = "number")]
    pub osm_id: i64,
    /// Straight-line distance, median over the district's populated sample points.
    pub km: f64,
    /// Door-to-door time, median over the same points; null when at least half
    /// of them have no trip.
    #[ts(type = "number | null")]
    pub minutes: Option<i64>,
}

pub fn load_general(path: &Path) -> Vec<Hospital> {
    let raw = std::fs::read_to_string(path).expect("Cannot read hospitals.json");
    let file: HospitalFile = serde_json::from_str(&raw).expect("Invalid hospitals.json");
    file.hospitals.into_iter().filter(|h| h.general).collect()
}

/// Median in whole minutes; None when at least half the points have no trip.
fn median_minutes(mut seconds: Vec<f64>) -> Option<i64> {
    seconds.sort_by(f64::total_cmp);
    let median = crate::median(&seconds);
    (!seconds.is_empty() && median.is_finite()).then(|| (median / 60.0).round() as i64)
}

/// Per district, the trip to every general hospital.
pub fn trips_by_district(
    hospitals: &[Hospital],
    district_count: usize,
    points: &[SamplePoint],
    departures: &[f64],
    graph: &TransitGraphJson,
    walk_graph: &WalkGraph,
    stop_snaps: &[Option<StopSnap>],
) -> Vec<Vec<HospitalTrip>> {
    let from_hospital: Vec<Vec<f64>> = hospitals
        .iter()
        .map(|h| walk_seconds_from(walk_graph, h.lat, h.lon, MAX_WALK_SECONDS))
        .collect();
    let from_stop: Vec<Vec<(usize, f64)>> = from_hospital
        .iter()
        .map(|nodes| {
            stop_snaps
                .iter()
                .enumerate()
                .filter_map(|(si, snap)| {
                    let snap = snap.as_ref()?;
                    let walk = nodes[snap.node_idx as usize] + snap.walk_seconds;
                    walk.is_finite().then_some((si, walk))
                })
                .collect()
        })
        .collect();

    let seconds: Vec<Vec<f64>> = points
        .par_iter()
        .map_init(
            || TransitState::new(graph.stop_count),
            |state, point| {
                let origin = find_nearest_node(walk_graph, point.lat, point.lon, SNAP_KM_SQ);
                let on_foot: Vec<f64> = from_hospital
                    .iter()
                    .map(|nodes| {
                        origin.map_or(f64::INFINITY, |node| {
                            let (lat, lon) = (walk_graph.lat(node), walk_graph.lon(node));
                            let snap = fast_dist_km(point.lat, point.lon, lat, lon) / WALK_SPEED;
                            nodes[node as usize] + snap * 3600.0
                        })
                    })
                    .collect();
                let mut total = vec![0.0; hospitals.len()];
                for &departure in departures {
                    compute_avg_travel_times(
                        graph,
                        point.lat,
                        point.lon,
                        departure,
                        MAX_TRIP_SECONDS,
                        None,
                        None,
                        &mut state.best,
                        &mut state.heap,
                        &mut state.touched,
                    );
                    for (h, stops) in from_stop.iter().enumerate() {
                        total[h] += stops
                            .iter()
                            .map(|&(si, walk)| state.best[si] + walk)
                            .fold(on_foot[h], f64::min);
                    }
                    state.reset_touched();
                }
                total.iter().map(|t| t / departures.len() as f64).collect()
            },
        )
        .collect();

    (0..district_count)
        .map(|district| {
            hospitals
                .iter()
                .enumerate()
                .map(|(h, hospital)| {
                    let (mut km, own): (Vec<f64>, Vec<f64>) = points
                        .iter()
                        .zip(&seconds)
                        .filter(|(p, _)| p.district_idx == district)
                        .map(|(p, s)| {
                            (fast_dist_km(p.lat, p.lon, hospital.lat, hospital.lon), s[h])
                        })
                        .unzip();
                    km.sort_by(f64::total_cmp);
                    HospitalTrip {
                        osm_id: hospital.osm_id,
                        km: (crate::median(&km) * 10.0).round() / 10.0,
                        minutes: median_minutes(own),
                    }
                })
                .collect()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn median_minutes_needs_a_trip_from_most_points() {
        let none = f64::INFINITY;
        assert_eq!(median_minutes(vec![]), None);
        assert_eq!(median_minutes(vec![600.0, none, none]), None);
        assert_eq!(median_minutes(vec![none, 600.0, 1230.0]), Some(21));
    }

    #[test]
    fn only_general_hospitals_get_trips() {
        let general = load_general(Path::new("../data/hospitals.json"));
        assert_eq!(general.len(), 5);
        assert!(
            general.iter().all(|h| h.osm_id != 1_253_297_761),
            "Akromion"
        );
    }
}
