//! Picks the dates that stand for the ordinary timetable, from ZET's own feed.
//!
//! ZET publishes one service per kind of day and lists its dates, so a public
//! holiday, a holiday eve or a school-holiday weekday runs a different set of
//! services than the days around it. The ordinary schedule is the set that runs
//! on the most dates of its day type over [`WINDOW_DAYS`]: long enough to outvote
//! the winter holidays, short enough that a summer timetable wins in summer.
//!
//! `scripts/regen-data-gate.py` checks the published dates against the same rule.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;

const WINDOW_DAYS: i64 = 56;

/// Weekday numbers, 0 = Sunday … 6 = Saturday.
pub const WEEKDAYS: &[i64] = &[1, 2, 3, 4, 5];

type Services = BTreeSet<String>;

/// Tram and bus services running on each date (epoch days) of a feed.
pub struct ServiceDays(HashMap<i64, Services>);

pub fn weekday_of(day: i64) -> i64 {
    // 1970-01-01 was a Thursday.
    (day + 4).rem_euclid(7)
}

/// YYYYMMDD to days since the Unix epoch.
fn parse_day(yyyymmdd: &str) -> Option<i64> {
    let n: i64 = yyyymmdd.parse().ok().filter(|_| yyyymmdd.len() == 8)?;
    let (y, m, d) = (n / 10000, n / 100 % 100, n % 100);
    let y = if m <= 2 { y - 1 } else { y };
    let year_of_era = y.rem_euclid(400);
    let day_of_year = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    Some(
        y.div_euclid(400) * 146_097 + year_of_era * 365 + year_of_era / 4 - year_of_era / 100
            + day_of_year
            - 719_468,
    )
}

fn rows(
    archive: &mut zip::ZipArchive<std::fs::File>,
    name: &str,
) -> Option<Vec<HashMap<String, String>>> {
    let entry = archive.by_name(name).ok()?;
    csv::Reader::from_reader(entry)
        .deserialize()
        .collect::<Result<_, _>>()
        .ok()
}

impl ServiceDays {
    /// Read the calendar of `data_dir`'s ZET feed. Panics when it is missing or
    /// unreadable: guessing a date here publishes the wrong timetable.
    pub fn load(data_dir: &Path) -> Self {
        let path = data_dir.join("gtfs/zet.zip");
        Self::read(&path)
            .unwrap_or_else(|| panic!("Cannot read the ZET calendar from {}", path.display()))
    }

    fn read(path: &Path) -> Option<Self> {
        const COLUMNS: [&str; 7] = [
            "sunday",
            "monday",
            "tuesday",
            "wednesday",
            "thursday",
            "friday",
            "saturday",
        ];
        let mut archive = zip::ZipArchive::new(std::fs::File::open(path).ok()?).ok()?;
        let routes: HashSet<String> = rows(&mut archive, "routes.txt")?
            .into_iter()
            .filter(|r| matches!(r["route_type"].as_str(), "0" | "3"))
            .map(|mut r| r.remove("route_id").unwrap_or_default())
            .collect();
        let services: HashSet<String> = rows(&mut archive, "trips.txt")?
            .into_iter()
            .filter(|t| routes.contains(&t["route_id"]))
            .map(|mut t| t.remove("service_id").unwrap_or_default())
            .collect();

        let mut days: HashMap<i64, Services> = HashMap::new();
        for row in rows(&mut archive, "calendar.txt").unwrap_or_default() {
            if !services.contains(&row["service_id"]) || !COLUMNS.iter().any(|c| row[*c] == "1") {
                continue;
            }
            for day in parse_day(&row["start_date"])?..=parse_day(&row["end_date"])? {
                if row[COLUMNS[weekday_of(day) as usize]] == "1" {
                    days.entry(day)
                        .or_default()
                        .insert(row["service_id"].clone());
                }
            }
        }
        for row in rows(&mut archive, "calendar_dates.txt").unwrap_or_default() {
            if !services.contains(&row["service_id"]) {
                continue;
            }
            let running = days.entry(parse_day(&row["date"])?).or_default();
            if row["exception_type"] == "1" {
                running.insert(row["service_id"].clone());
            } else {
                running.remove(&row["service_id"]);
            }
        }
        days.retain(|_, running| !running.is_empty());
        (!days.is_empty()).then_some(Self(days))
    }

    pub fn first(&self) -> i64 {
        *self.0.keys().min().expect("a loaded feed has service")
    }

    pub fn last(&self) -> i64 {
        *self.0.keys().max().expect("a loaded feed has service")
    }

    pub fn runs(&self, day: i64) -> bool {
        self.0.contains_key(&day)
    }

    /// Every date from the first to the last, grouped by the services running
    /// then, in order of first use. Dates without service form a group too.
    pub fn groups(&self) -> Vec<Vec<i64>> {
        let mut groups: Vec<(Option<&Services>, Vec<i64>)> = Vec::new();
        for day in self.first()..=self.last() {
            let running = self.0.get(&day);
            match groups.iter_mut().find(|(services, _)| *services == running) {
                Some((_, dates)) => dates.push(day),
                None => groups.push((running, vec![day])),
            }
        }
        groups.into_iter().map(|(_, dates)| dates).collect()
    }

    /// The date that stands for the ordinary schedule on `weekdays`: the first
    /// one from `today` on, or the last one before it when the feed is running
    /// out. `None` when the feed has no service on those weekdays.
    pub fn ordinary(&self, weekdays: &[i64], today: i64) -> Option<i64> {
        let last = *self.0.keys().max()?;
        let start = today.min(last - WINDOW_DAYS + 1);
        let mut dates: Vec<i64> = (start..start + WINDOW_DAYS)
            .filter(|d| weekdays.contains(&weekday_of(*d)) && self.0.contains_key(d))
            .collect();
        let mut counts: HashMap<&Services, usize> = HashMap::new();
        for d in &dates {
            *counts.entry(&self.0[d]).or_default() += 1;
        }
        // Earliest date wins a tie, so the pick never depends on map order.
        let usual = dates
            .iter()
            .max_by_key(|d| (counts[&self.0[d]], -**d))
            .map(|d| &self.0[d])?;
        dates.retain(|d| &self.0[d] == usual);
        dates
            .iter()
            .find(|d| **d >= today)
            .or(dates.last())
            .copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn day(s: &str) -> i64 {
        parse_day(s).unwrap()
    }

    /// ZET's feed 000400, Dec 21 to Mar 31, as (service, first, last, weekdays).
    fn winter() -> ServiceDays {
        let mut days = HashMap::new();
        let mut run = |service: &str, from: &str, to: &str, on: &[i64]| {
            for d in day(from)..=day(to) {
                if on.contains(&weekday_of(d)) {
                    days.insert(d, Services::from([service.to_string()]));
                }
            }
        };
        let all = &[0, 1, 2, 3, 4, 5, 6];
        run("ordinary", "20261221", "20270331", WEEKDAYS);
        run("saturday", "20261221", "20270331", &[6]);
        run("sunday", "20261221", "20270331", &[0]);
        run("christmas eve", "20261224", "20261224", all);
        run("christmas", "20261225", "20261226", all);
        run("school holiday", "20261228", "20270105", WEEKDAYS);
        run("holiday eve", "20261231", "20261231", all);
        run("holiday saturday", "20270102", "20270102", all);
        run("holiday eve", "20270105", "20270105", all);
        run("sunday", "20270101", "20270101", all);
        run("sunday", "20270106", "20270106", all);
        run("easter", "20270328", "20270328", all);
        run("sunday", "20270329", "20270329", all);
        ServiceDays(days)
    }

    #[test]
    fn calendar_arithmetic() {
        assert_eq!(day("19700101"), 0);
        assert_eq!(day("20261227"), 20_814);
        assert_eq!(day("20280301") - day("20280228"), 2);
        assert_eq!(weekday_of(day("20261227")), 0);
        assert_eq!(parse_day("2026-12-27"), None);
    }

    #[test]
    fn skips_holidays_school_holidays_and_their_eves() {
        let feed = winter();
        for today in day("20261224")..=day("20270106") {
            let pick = |on: &[i64]| feed.ordinary(on, today).unwrap();
            assert_eq!(pick(WEEKDAYS), day("20270107"));
            assert_eq!(pick(&[1]), day("20270111"));
            assert_eq!(pick(&[3]), day("20270113"));
            assert_eq!(pick(&[6]), day("20270109"));
        }
    }

    #[test]
    fn groups_cover_every_date_once() {
        let mut feed = winter();
        feed.0.remove(&day("20270110"));
        let groups = feed.groups();
        let mut dates = groups.concat();
        dates.sort_unstable();
        assert_eq!(
            dates,
            (day("20261221")..=day("20270331")).collect::<Vec<_>>()
        );
        assert!(groups.contains(&vec![day("20270110")]));
        assert!(groups.contains(&vec![day("20261225"), day("20261226")]));
        assert!(!feed.runs(day("20270110")));
    }

    #[test]
    fn feed_running_out_over_easter_uses_the_last_ordinary_sunday() {
        let feed = winter();
        assert_eq!(feed.ordinary(&[0], day("20270326")), Some(day("20270321")));
        assert_eq!(
            feed.ordinary(WEEKDAYS, day("20270329")),
            Some(day("20270330"))
        );
    }

    #[test]
    fn a_season_that_fills_the_window_is_ordinary() {
        let mut days = HashMap::new();
        for d in day("20270616")..=day("20271231") {
            let service = if d < day("20270906") {
                "summer"
            } else {
                "school"
            };
            days.insert(d, Services::from([service.to_string()]));
        }
        let feed = ServiceDays(days);
        assert_eq!(
            feed.ordinary(WEEKDAYS, day("20270701")),
            Some(day("20270701"))
        );
        assert_eq!(
            feed.ordinary(WEEKDAYS, day("20270830")),
            Some(day("20270906"))
        );
    }

    #[test]
    fn reads_calendar_exceptions_and_ignores_rail() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("gtfs")).unwrap();
        let file = std::fs::File::create(dir.path().join("gtfs/zet.zip")).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        for (name, body) in [
            ("routes.txt", "route_id,route_type\n6,0\nR,2\n"),
            ("trips.txt", "route_id,service_id\n6,wk\n6,eve\nR,rail\n"),
            (
                "calendar.txt",
                "service_id,start_date,end_date,monday,tuesday,wednesday,thursday,friday,saturday,sunday\n\
                 wk,20270104,20270108,1,1,1,1,1,0,0\neve,20270104,20270108,0,0,0,0,0,0,0\n\
                 rail,20270101,20270131,1,1,1,1,1,1,1\n",
            ),
            (
                "calendar_dates.txt",
                "service_id,date,exception_type\nwk,20270105,2\neve,20270105,1\n",
            ),
        ] {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();

        let feed = ServiceDays::load(dir.path());
        assert_eq!(feed.0.len(), 5);
        assert_eq!(
            feed.0[&day("20270105")],
            Services::from(["eve".to_string()])
        );
        assert_eq!(
            feed.ordinary(WEEKDAYS, day("20270105")),
            Some(day("20270106"))
        );
        assert_eq!(feed.ordinary(&[0], day("20270105")), None);
    }
}
