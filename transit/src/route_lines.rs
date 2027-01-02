//! Stretches where ZET's feed draws a line through the wrong streets, listed by
//! hand in lib/route-lines.json (docs/route-lines.md). `scripts/watch_vehicles.py`
//! applies the same list by the same rule.

use std::sync::LazyLock;

use serde::Deserialize;

use crate::geo::{KM_PER_DEG_LAT, KM_PER_DEG_LON};
use crate::route_stats::decode_polyline;

/// ZET's line counts as unchanged within this distance.
const SAME_LINE_M: f64 = 25.0;

type LatLon = (f64, f64);

#[derive(Deserialize)]
struct WrongStretch {
    lines: Vec<String>,
    /// [lon, lat], as drawn in the feed and as driven.
    feed: Vec<LatLon>,
    driven: Vec<LatLon>,
}

static LIST: LazyLock<Result<Vec<WrongStretch>, String>> = LazyLock::new(|| {
    let path = std::env::var("ROUTE_LINES").unwrap_or_else(|_| {
        let from_root = "lib/route-lines.json";
        if std::path::Path::new(from_root).exists() {
            from_root.into()
        } else {
            format!("../{from_root}")
        }
    });
    std::fs::read_to_string(&path)
        .map_err(|e| e.to_string())
        .and_then(|json| read(&json).map_err(|e| e.to_string()))
        .map_err(|e| format!("{path}: {e}"))
});

fn read(json: &str) -> serde_json::Result<Vec<WrongStretch>> {
    let mut list: Vec<WrongStretch> = serde_json::from_str(json)?;
    for point in list
        .iter_mut()
        .flat_map(|w| w.feed.iter_mut().chain(&mut w.driven))
    {
        *point = (point.1, point.0);
    }
    Ok(list)
}

/// Why the list cannot be used, if so. Without it ZET's lines stay as they are.
pub fn problem() -> Option<&'static str> {
    LIST.as_ref().err().map(String::as_str)
}

/// The line's encoded geometry, with the streets the buses take where it is wrong.
pub fn correct(line: &str, geometry: Option<String>) -> Option<String> {
    let list = LIST.as_deref().unwrap_or_default();
    correct_with(list, line, geometry)
}

fn correct_with(list: &[WrongStretch], line: &str, geometry: Option<String>) -> Option<String> {
    let mut encoded = geometry?;
    for wrong in list.iter().filter(|w| w.lines.iter().any(|l| l == line)) {
        if let Some(path) = replace(&decode_polyline(&encoded), wrong) {
            encoded = encode_polyline(&path);
        }
    }
    Some(encoded)
}

/// None when the path does not have the wrong stretch.
fn replace(path: &[LatLon], wrong: &WrongStretch) -> Option<Vec<LatLon>> {
    let (&from, &to) = (wrong.feed.first()?, wrong.feed.last()?);
    let (_, start, first) = nearest(from, path)?;
    let rest = [&[first], &path[start + 1..]].concat();
    let (_, length, last) = nearest(to, &rest)?;
    let end = start + length;
    let stretch = [&[first], &path[start + 1..=end], &[last]].concat();
    let near = |points: &[LatLon], line: &[LatLon]| {
        points
            .iter()
            .all(|&p| nearest(p, line).is_some_and(|(m, ..)| m <= SAME_LINE_M))
    };
    (near(&stretch, &wrong.feed) && near(&wrong.feed, &stretch))
        .then(|| [&path[..=start], &wrong.driven, &path[end + 1..]].concat())
}

fn metres(a: LatLon, b: LatLon) -> (f64, f64) {
    (
        (b.1 - a.1) * KM_PER_DEG_LON * 1000.0,
        (b.0 - a.0) * KM_PER_DEG_LAT * 1000.0,
    )
}

/// Where on the path a point falls: how far, the corner before it, and the place.
fn nearest(point: LatLon, path: &[LatLon]) -> Option<(f64, usize, LatLon)> {
    path.windows(2)
        .enumerate()
        .map(|(i, pair)| {
            let (a, b) = (pair[0], pair[1]);
            let ((x1, y1), (x2, y2)) = (metres(point, a), metres(point, b));
            let (dx, dy) = (x2 - x1, y2 - y1);
            let length = dx.mul_add(dx, dy * dy);
            let along = if length == 0.0 {
                0.0
            } else {
                (-(x1 * dx + y1 * dy) / length).clamp(0.0, 1.0)
            };
            let place = (a.0 + along * (b.0 - a.0), a.1 + along * (b.1 - a.1));
            ((x1 + along * dx).hypot(y1 + along * dy), i, place)
        })
        .min_by(|a, b| a.0.total_cmp(&b.0))
}

fn encode_polyline(path: &[LatLon]) -> String {
    let mut out = String::new();
    let (mut lat, mut lon) = (0i64, 0i64);
    for &point in path {
        let next = [point.0, point.1].map(|degrees| (degrees * 1e5).round() as i64);
        for delta in [next[0] - lat, next[1] - lon] {
            let mut rest = (delta << 1) ^ (delta >> 63);
            while rest >= 0x20 {
                out.push(char::from((0x20 | (rest & 0x1f)) as u8 + 63));
                rest >>= 5;
            }
            out.push(char::from(rest as u8 + 63));
        }
        [lat, lon] = next;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list() -> Vec<WrongStretch> {
        read(include_str!("../../lib/route-lines.json")).unwrap()
    }

    /// The feed's stretch with a kilometre of road before and after it.
    fn feed_line(wrong: &WrongStretch) -> Vec<LatLon> {
        let (first, last) = (wrong.feed[0], *wrong.feed.last().unwrap());
        let mut path = vec![(first.0, first.1 - 0.01)];
        path.extend(&wrong.feed);
        path.push((last.0 - 0.01, last.1));
        path
    }

    #[test]
    fn polylines_survive_encoding() {
        let path = vec![
            (45.79708, 15.89221),
            (45.79674, 15.8922),
            (-1.0, -179.98321),
        ];
        assert_eq!(decode_polyline(&encode_polyline(&path)), path);
    }

    #[test]
    fn every_listed_stretch_is_replaced_on_its_lines_only() {
        for wrong in list() {
            let path = feed_line(&wrong);
            let fixed = replace(&path, &wrong).unwrap();
            assert_eq!(fixed.first(), path.first());
            assert_eq!(fixed.last(), path.last());
            assert!(wrong.driven.iter().all(|p| fixed.contains(p)));

            let encoded = encode_polyline(&path);
            let line = &wrong.lines[0];
            let changed = correct_with(&list(), line, Some(encoded.clone()));
            assert_ne!(changed.as_ref(), Some(&encoded));
            assert_eq!(correct_with(&list(), line, changed.clone()), changed);
            assert_eq!(
                correct_with(&list(), "1", Some(encoded.clone())),
                Some(encoded)
            );
        }
        assert_eq!(correct_with(&list(), "120", None), None);
    }

    #[test]
    fn the_feed_wins_once_it_changes() {
        for wrong in list() {
            let mut path = feed_line(&wrong);
            path.reverse();
            assert!(replace(&path, &wrong).is_none());
            path.reverse();
            let middle = path.len() / 2;
            path[middle].0 += 0.001;
            assert!(replace(&path, &wrong).is_none());
        }
    }
}
