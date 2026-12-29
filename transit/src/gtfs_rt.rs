//! GTFS-RT (realtime) trip delay data — fetched from ZET's protobuf feed.
//!
//! The background task fetches every 30 seconds and stores parsed delay data
//! in a shared `HashMap<tripId, TripRT>` behind an `RwLock`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use prost::Message;

const ZET_RT_URL: &str = "https://www.zet.hr/gtfs-rt-protobuf";
/// workers/zet-relay: the same bytes for servers ZET's host does not answer.
const RELAY_RT_URL: &str = "https://doseg-zet-relay.mislavjc.workers.dev/gtfs-rt-protobuf";
/// While the relay works, how long to leave a ZET that did not answer alone.
const DIRECT_RETRY: Duration = Duration::from_secs(600);
/// Ten missed polls. Past this the timetable is the better guess, and ZET reuses
/// trip ids from day to day, so old delays would land on today's trips. Mirrors
/// `LIVE_MAX_AGE_MS` in lib/gtfs-rt.ts.
const LIVE_MAX_AGE_SEC: i64 = 300;
const REFRESH_INTERVAL: Duration = Duration::from_secs(30);
/// Without limits a connection ZET stops answering holds the refresh loop until
/// a restart. The total covers DNS, connect and the whole body.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const FETCH_TIMEOUT: Duration = Duration::from_secs(20);

/// Plausibility bounds for RT delay values fed to the isochrone. ZET's feed
/// intermittently emits garbage after trip reassignments (observed live:
/// -2846s "early", +5628s "late"); such values corrupt travel times far more
/// than they inform, so out-of-bounds entries are dropped and the static
/// schedule wins.
const MIN_PLAUSIBLE_DELAY: i32 = -300;
const MAX_PLAUSIBLE_DELAY: i32 = 1800;

// --- Minimal GTFS-RT protobuf types (hand-written subset, matches the spec) ---

#[derive(Clone, Message)]
pub struct FeedMessage {
    #[prost(message, optional, tag = "1")]
    pub header: Option<FeedHeader>,
    #[prost(message, repeated, tag = "2")]
    pub entity: Vec<FeedEntity>,
}

#[derive(Clone, Message)]
pub struct FeedHeader {
    #[prost(string, tag = "1")]
    pub gtfs_realtime_version: String,
    // tag 2: Incrementality enum (skipped)
    #[prost(uint64, optional, tag = "3")]
    pub timestamp: Option<u64>,
}

#[derive(Clone, Message)]
pub struct FeedEntity {
    #[prost(string, tag = "1")]
    pub id: String,
    #[prost(bool, optional, tag = "2")]
    pub is_deleted: Option<bool>,
    #[prost(message, optional, tag = "3")]
    pub trip_update: Option<TripUpdate>,
    #[prost(message, optional, tag = "4")]
    pub vehicle: Option<VehiclePosition>,
    #[prost(message, optional, tag = "5")]
    pub alert: Option<Alert>,
}

#[derive(Clone, Message)]
pub struct VehiclePosition {
    #[prost(message, optional, tag = "1")]
    pub trip: Option<TripDescriptor>,
    #[prost(message, optional, tag = "2")]
    pub position: Option<Position>,
    #[prost(int32, optional, tag = "9")]
    pub occupancy_status: Option<i32>,
}

#[derive(Clone, Message)]
pub struct Position {
    #[prost(float, tag = "1")]
    pub latitude: f32,
    #[prost(float, tag = "2")]
    pub longitude: f32,
    #[prost(float, optional, tag = "3")]
    pub bearing: Option<f32>,
    #[prost(float, optional, tag = "5")]
    pub speed: Option<f32>,
}

#[derive(Clone, Message)]
pub struct TripUpdate {
    #[prost(message, optional, tag = "1")]
    pub trip: Option<TripDescriptor>,
    #[prost(message, repeated, tag = "2")]
    pub stop_time_update: Vec<StopTimeUpdate>,
    // tag 3: uint64 timestamp (skipped)
    // tag 4: StopTimeUpdate delay (skipped)
}

#[derive(Clone, Message)]
pub struct TripDescriptor {
    #[prost(string, optional, tag = "1")]
    pub trip_id: Option<String>,
    #[prost(string, optional, tag = "5")]
    pub route_id: Option<String>,
    // tag 2: string route_id, tag 3: uint32 direction_id, tag 4: string start_time, etc.
}

#[derive(Clone, Message)]
pub struct StopTimeUpdate {
    #[prost(uint32, optional, tag = "1")]
    pub stop_sequence: Option<u32>,
    #[prost(message, optional, tag = "2")]
    pub arrival: Option<StopTimeEvent>,
    #[prost(message, optional, tag = "3")]
    pub departure: Option<StopTimeEvent>,
    #[prost(string, optional, tag = "4")]
    pub stop_id: Option<String>,
}

#[derive(Clone, Message)]
pub struct StopTimeEvent {
    #[prost(int32, optional, tag = "1")]
    pub delay: Option<i32>,
    #[prost(int64, optional, tag = "2")]
    pub time: Option<i64>,
    #[prost(int32, optional, tag = "3")]
    pub uncertainty: Option<i32>,
}

#[derive(Clone, Message)]
pub struct Alert {
    #[prost(message, repeated, tag = "1")]
    pub active_period: Vec<TimeRange>,
    #[prost(message, repeated, tag = "5")]
    pub informed_entity: Vec<EntitySelector>,
    #[prost(int32, optional, tag = "6")]
    pub cause: Option<i32>,
    #[prost(int32, optional, tag = "7")]
    pub effect: Option<i32>,
    #[prost(message, optional, tag = "10")]
    pub header_text: Option<TranslatedString>,
    #[prost(message, optional, tag = "11")]
    pub description_text: Option<TranslatedString>,
}

#[derive(Clone, Message)]
pub struct TimeRange {
    #[prost(uint64, optional, tag = "1")]
    pub start: Option<u64>,
    #[prost(uint64, optional, tag = "2")]
    pub end: Option<u64>,
}

#[derive(Clone, Message)]
pub struct EntitySelector {
    #[prost(string, optional, tag = "1")]
    pub agency_id: Option<String>,
    #[prost(string, optional, tag = "2")]
    pub route_id: Option<String>,
    #[prost(int32, optional, tag = "3")]
    pub route_type: Option<i32>,
    #[prost(message, optional, tag = "4")]
    pub trip: Option<TripDescriptor>,
    #[prost(string, optional, tag = "5")]
    pub stop_id: Option<String>,
}

#[derive(Clone, Message)]
pub struct TranslatedString {
    #[prost(message, repeated, tag = "1")]
    pub translation: Vec<Translation>,
}

#[derive(Clone, Message)]
pub struct Translation {
    #[prost(string, tag = "1")]
    pub text: String,
    #[prost(string, optional, tag = "2")]
    pub language: Option<String>,
}

// --- Snapshot types for SQLite persistence ---

pub struct RtSnapshot {
    pub timestamp: i64,
    pub trips: Vec<SnapshotTrip>,
    pub alerts: Vec<SnapshotAlert>,
    pub vehicles: Vec<SnapshotVehicle>,
}

pub struct SnapshotVehicle {
    pub trip_id: String,
    pub route_id: String,
    /// (latitude, longitude)
    pub position: Option<(f32, f32)>,
    pub speed_mps: Option<f32>,
    pub occupancy_status: Option<i32>,
}

pub struct SnapshotTrip {
    pub trip_id: String,
    pub route_id: String,
    pub stop_times: Vec<SnapshotStopTime>,
}

pub struct SnapshotStopTime {
    pub stop_sequence: u16,
    pub delay: i32,
    /// Absolute predicted arrival/departure time (Unix seconds).
    /// Used for stale-trip detection and headway computation.
    pub time: Option<i64>,
}

pub struct SnapshotAlert {
    pub cause: String,
    pub effect: String,
    pub header: Option<String>,
    pub description: Option<String>,
    pub route_ids: Vec<String>,
    pub stop_ids: Vec<String>,
}

pub struct FeedParseResult {
    pub trips: HashMap<String, TripRT>,
    pub vehicles: HashMap<String, VehicleRT>,
    pub snapshot: RtSnapshot,
}

// --- Parsed trip RT data ---

#[derive(Clone)]
pub struct StopTimeRT {
    pub stop_sequence: u16,
    pub arrival_delay: i32,
}

#[derive(Clone)]
pub struct TripRT {
    pub stop_times: Vec<StopTimeRT>, // sorted by stop_sequence
}

/// Shared realtime data store.
pub type RtStore = Arc<RwLock<HashMap<String, TripRT>>>;

pub fn new_rt_store() -> RtStore {
    Arc::new(RwLock::new(HashMap::new()))
}

/// Live vehicle data for speed/occupancy queries.
#[derive(Clone)]
pub struct VehicleRT {
    pub route_id: String,
    pub speed_mps: Option<f32>,
    pub occupancy_status: Option<i32>,
}

/// Shared vehicle position store.
pub type VehicleStore = Arc<RwLock<HashMap<String, VehicleRT>>>;

pub fn new_vehicle_store() -> VehicleStore {
    Arc::new(RwLock::new(HashMap::new()))
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RtSource {
    Direct,
    Relay,
}

impl RtSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Direct => "direct",
            Self::Relay => "relay",
        }
    }
}

/// Shared time and source of the last successful GTFS-RT refresh.
pub type RtLastRefresh = Arc<RwLock<Option<(Instant, RtSource)>>>;

pub fn new_rt_last_refresh() -> RtLastRefresh {
    Arc::new(RwLock::new(None))
}

/// Health information about the GTFS-RT feed.
pub struct RtHealth {
    pub trip_count: usize,
    pub stale_sec: Option<u64>,
    pub source: Option<RtSource>,
}

/// Get health info: trip count + seconds since last successful refresh.
pub fn get_rt_health(store: &RtStore, last_refresh: &RtLastRefresh) -> RtHealth {
    let trip_count = store.read().unwrap().len();
    let last = *last_refresh.read().unwrap();
    RtHealth {
        trip_count,
        stale_sec: last.map(|(at, _)| at.elapsed().as_secs()),
        source: last.map(|(_, source)| source),
    }
}

/// Find the delay for a given stop index in a trip's RT data.
/// GTFS-RT `stop_sequence` is 1-based; pattern stopIdx is 0-based.
/// Per spec, delays propagate forward until overridden.
pub fn get_stop_delay(trip: &TripRT, stop_idx: usize) -> i32 {
    let seq = (stop_idx + 1) as u16; // 0-based → 1-based
    let mut delay = 0i32;
    for st in &trip.stop_times {
        if st.stop_sequence > seq {
            break;
        }
        delay = st.arrival_delay;
    }
    delay
}

/// Strip OTP feed prefix: "1:something" → "something"
fn strip_prefix(s: &str) -> &str {
    s.find(':').map_or(s, |i| &s[i + 1..])
}

fn cause_str(v: i32) -> &'static str {
    match v {
        2 => "OTHER_CAUSE",
        3 => "TECHNICAL_PROBLEM",
        4 => "STRIKE",
        5 => "DEMONSTRATION",
        6 => "ACCIDENT",
        7 => "HOLIDAY",
        8 => "WEATHER",
        9 => "MAINTENANCE",
        10 => "CONSTRUCTION",
        11 => "POLICE_ACTIVITY",
        12 => "MEDICAL_EMERGENCY",
        _ => "UNKNOWN_CAUSE",
    }
}

fn effect_str(v: i32) -> &'static str {
    match v {
        1 => "NO_SERVICE",
        2 => "REDUCED_SERVICE",
        3 => "SIGNIFICANT_DELAYS",
        4 => "DETOUR",
        5 => "ADDITIONAL_SERVICE",
        6 => "MODIFIED_SERVICE",
        7 => "OTHER_EFFECT",
        9 => "STOP_MOVED",
        10 => "NO_EFFECT",
        11 => "ACCESSIBILITY_ISSUE",
        _ => "UNKNOWN_EFFECT",
    }
}

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

/// Fetch and parse the GTFS-RT feed.
fn fetch_and_parse(url: &str, timeout: Duration) -> Option<FeedParseResult> {
    let request = ureq::get(url)
        .config()
        .timeout_connect(Some(CONNECT_TIMEOUT))
        .timeout_global(Some(timeout))
        .build();
    let mut resp = match request.call() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("GTFS-RT: fetch failed: {e}");
            return None;
        }
    };
    let mut buf = Vec::new();
    if let Err(e) = resp.body_mut().as_reader().read_to_end(&mut buf) {
        eprintln!("GTFS-RT: read failed: {e}");
        return None;
    }
    let feed = match FeedMessage::decode(buf.as_slice()) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("GTFS-RT: protobuf decode failed: {e}");
            return None;
        }
    };

    // An empty body decodes too; only a real feed carries the required header.
    let Some(header) = feed.header.as_ref() else {
        eprintln!("GTFS-RT: response has no feed header");
        return None;
    };
    let timestamp = header.timestamp.map_or(0, |t| t as i64);
    if (unix_now() - timestamp).abs() > LIVE_MAX_AGE_SEC {
        eprintln!("GTFS-RT: {url} is undated or stale: {timestamp}");
        return None;
    }

    let mut rt = HashMap::new();
    let mut snapshot_trips = Vec::new();
    let mut snapshot_alerts = Vec::new();
    let mut snapshot_vehicles = Vec::new();
    let mut vehicles = HashMap::new();

    for entity in &feed.entity {
        // Parse vehicle positions (speed + occupancy)
        if let Some(vp) = &entity.vehicle {
            let trip_id = vp.trip.as_ref().and_then(|t| t.trip_id.as_ref());
            let route_id = vp.trip.as_ref().and_then(|t| t.route_id.as_ref());
            if let (Some(tid), Some(rid)) = (trip_id, route_id) {
                let raw_tid = strip_prefix(tid).to_string();
                let raw_rid = strip_prefix(rid).to_string();
                let speed_mps = vp.position.as_ref().and_then(|p| p.speed);
                let occupancy = vp.occupancy_status;

                vehicles.insert(
                    raw_tid.clone(),
                    VehicleRT {
                        route_id: raw_rid.clone(),
                        speed_mps,
                        occupancy_status: occupancy,
                    },
                );

                snapshot_vehicles.push(SnapshotVehicle {
                    trip_id: raw_tid,
                    route_id: raw_rid,
                    position: vp.position.as_ref().map(|p| (p.latitude, p.longitude)),
                    speed_mps,
                    occupancy_status: occupancy,
                });
            }
        }

        // Parse trip updates
        if let Some(tu) = &entity.trip_update {
            let Some(trip_id) = tu.trip.as_ref().and_then(|t| t.trip_id.as_ref()) else {
                continue;
            };
            if tu.stop_time_update.is_empty() {
                continue;
            }

            let mut stop_times: Vec<StopTimeRT> = tu
                .stop_time_update
                .iter()
                .filter_map(|stu| {
                    // ZET sends 0 when it has not measured the trip, never for
                    // "on time".
                    let measured = |e: &Option<StopTimeEvent>| {
                        e.as_ref().and_then(|e| e.delay).filter(|&d| d != 0)
                    };
                    let delay = measured(&stu.arrival).or_else(|| measured(&stu.departure))?;
                    if !(MIN_PLAUSIBLE_DELAY..=MAX_PLAUSIBLE_DELAY).contains(&delay) {
                        return None;
                    }
                    Some(StopTimeRT {
                        stop_sequence: stu.stop_sequence.unwrap_or(0) as u16,
                        arrival_delay: delay,
                    })
                })
                .collect();
            stop_times.sort_by_key(|s| s.stop_sequence);

            let raw_id = strip_prefix(trip_id);
            if !stop_times.is_empty() {
                rt.insert(raw_id.to_string(), TripRT { stop_times });
            }

            // Build snapshot trip
            let route_id = tu
                .trip
                .as_ref()
                .and_then(|t| t.route_id.as_ref())
                .map_or_default(|r| strip_prefix(r).to_string());

            snapshot_trips.push(SnapshotTrip {
                trip_id: raw_id.to_string(),
                route_id,
                stop_times: tu
                    .stop_time_update
                    .iter()
                    .map(|stu| {
                        let delay = stu
                            .arrival
                            .as_ref()
                            .and_then(|a| a.delay)
                            .or_else(|| stu.departure.as_ref().and_then(|d| d.delay))
                            .unwrap_or(0);
                        let time = stu
                            .arrival
                            .as_ref()
                            .and_then(|a| a.time)
                            .filter(|&t| t != 0)
                            .or_else(|| {
                                stu.departure
                                    .as_ref()
                                    .and_then(|d| d.time)
                                    .filter(|&t| t != 0)
                            });
                        SnapshotStopTime {
                            stop_sequence: stu.stop_sequence.unwrap_or(0) as u16,
                            delay,
                            time,
                        }
                    })
                    .collect(),
            });
        }

        // Parse alerts
        if let Some(alert) = &entity.alert {
            let mut route_ids = Vec::new();
            let mut stop_ids = Vec::new();
            for ie in &alert.informed_entity {
                if let Some(ref rid) = ie.route_id {
                    route_ids.push(strip_prefix(rid).to_string());
                }
                if let Some(ref sid) = ie.stop_id {
                    stop_ids.push(strip_prefix(sid).to_string());
                }
            }

            snapshot_alerts.push(SnapshotAlert {
                cause: cause_str(alert.cause.unwrap_or(1)).to_string(),
                effect: effect_str(alert.effect.unwrap_or(8)).to_string(),
                header: alert
                    .header_text
                    .as_ref()
                    .and_then(|t| t.translation.first())
                    .map(|t| t.text.clone()),
                description: alert
                    .description_text
                    .as_ref()
                    .and_then(|t| t.translation.first())
                    .map(|t| t.text.clone()),
                route_ids,
                stop_ids,
            });
        }
    }

    Some(FeedParseResult {
        trips: rt,
        vehicles,
        snapshot: RtSnapshot {
            timestamp,
            trips: snapshot_trips,
            alerts: snapshot_alerts,
            vehicles: snapshot_vehicles,
        },
    })
}

/// Asks ZET first and the relay second. Once the relay has stood in for ZET it
/// goes first until `DIRECT_RETRY` passes, so a long block does not cost every
/// poll a timeout. Both are still tried whenever the first one fails.
struct RtFetcher {
    direct: String,
    relay: String,
    timeout: Duration,
    direct_paused_until: Option<Instant>,
}

impl RtFetcher {
    fn new(direct: &str, relay: &str, timeout: Duration) -> Self {
        Self {
            direct: direct.into(),
            relay: relay.into(),
            timeout,
            direct_paused_until: None,
        }
    }

    fn fetch(&mut self) -> Option<(FeedParseResult, RtSource)> {
        let paused = self.direct_paused_until.is_some_and(|t| Instant::now() < t);
        if paused && let Some(feed) = self.fetch_relay() {
            return Some((feed, RtSource::Relay));
        }
        if let Some(feed) = fetch_and_parse(&self.direct, self.timeout) {
            self.direct_paused_until = None;
            return Some((feed, RtSource::Direct));
        }
        if paused {
            return None;
        }
        let feed = self.fetch_relay()?;
        self.direct_paused_until = Some(Instant::now() + DIRECT_RETRY);
        Some((feed, RtSource::Relay))
    }

    fn fetch_relay(&self) -> Option<FeedParseResult> {
        fetch_and_parse(&self.relay, self.timeout)
    }
}

/// Empties the stores once the last good feed is too old to call live, so
/// routing falls back to the timetable.
fn drop_expired(store: &RtStore, vehicles: &VehicleStore, last_refresh: &RtLastRefresh) {
    let live = last_refresh
        .read()
        .unwrap()
        .is_some_and(|(at, _)| at.elapsed().as_secs() <= LIVE_MAX_AGE_SEC as u64);
    if !live {
        store.write().unwrap().clear();
        vehicles.write().unwrap().clear();
    }
}

/// Spawn a background task that refreshes RT data every 30 seconds.
/// If `db_tx` is provided, snapshots are sent to the SQLite writer thread.
pub fn spawn_refresh_task(
    store: RtStore,
    vehicle_store: VehicleStore,
    last_refresh: RtLastRefresh,
    db_tx: Option<std::sync::mpsc::SyncSender<RtSnapshot>>,
) {
    let fetcher = Arc::new(Mutex::new(RtFetcher::new(
        ZET_RT_URL,
        RELAY_RT_URL,
        FETCH_TIMEOUT,
    )));
    tokio::spawn(async move {
        loop {
            let fetcher = Arc::clone(&fetcher);
            let result = tokio::task::spawn_blocking(move || fetcher.lock().unwrap().fetch()).await;
            match result {
                Ok(Some((feed_result, source))) => {
                    let trip_count = feed_result.trips.len();
                    let vehicle_count = feed_result.vehicles.len();
                    *store.write().unwrap() = feed_result.trips;
                    *vehicle_store.write().unwrap() = feed_result.vehicles;
                    // A feed can be minutes old when it arrives; count from its own time.
                    let age = (unix_now() - feed_result.snapshot.timestamp).max(0) as u64;
                    let live_at = Instant::now().checked_sub(Duration::from_secs(age));
                    *last_refresh.write().unwrap() =
                        Some((live_at.unwrap_or_else(Instant::now), source));
                    eprintln!(
                        "GTFS-RT: refreshed {trip_count} trip updates, {vehicle_count} vehicle positions ({})",
                        source.as_str()
                    );

                    if let Some(ref tx) = db_tx {
                        let _ = tx.try_send(feed_result.snapshot);
                    }
                }
                Ok(None) => {
                    // Error already logged in fetch_and_parse
                }
                Err(e) => {
                    eprintln!("GTFS-RT: spawn_blocking failed: {e}");
                }
            }
            drop_expired(&store, &vehicle_store, &last_refresh);
            tokio::time::sleep(REFRESH_INTERVAL).await;
        }
    });
}

use std::io::Read;

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    #[test]
    fn a_stalled_connection_is_dropped_and_the_next_fetch_succeeds() {
        let sent_at = unix_now();
        let feed = feed_at(sent_at, Vec::new());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                feed.len()
            );
            let (silent, _) = listener.accept().unwrap();
            let (mut mid_body, _) = listener.accept().unwrap();
            mid_body.write_all(head.as_bytes()).unwrap();
            mid_body.write_all(&feed[..2]).unwrap();
            let (mut healthy, _) = listener.accept().unwrap();
            healthy.read_exact(&mut [0; 4]).unwrap();
            healthy.write_all(head.as_bytes()).unwrap();
            healthy.write_all(&feed).unwrap();
            std::thread::sleep(Duration::from_secs(30));
            drop((silent, mid_body, healthy));
        });

        for _ in 0..2 {
            let started = Instant::now();
            assert!(fetch_and_parse(&url, Duration::from_millis(300)).is_none());
            assert!(started.elapsed() < Duration::from_secs(5));
        }
        let result = fetch_and_parse(&url, Duration::from_secs(5)).unwrap();
        assert_eq!(result.snapshot.timestamp, sent_at);
    }

    #[test]
    fn a_fetch_gives_up_before_the_next_poll_is_due() {
        assert!(CONNECT_TIMEOUT < FETCH_TIMEOUT && FETCH_TIMEOUT < REFRESH_INTERVAL);
    }

    /// A server that counts requests and answers each with `reply`.
    struct Upstream {
        url: String,
        hits: Arc<Mutex<usize>>,
        reply: Arc<Mutex<(u16, Vec<u8>)>>,
    }

    impl Upstream {
        fn new(status: u16, body: Vec<u8>) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/", listener.local_addr().unwrap());
            let hits = Arc::new(Mutex::new(0));
            let reply = Arc::new(Mutex::new((status, body)));
            let (counted, answer) = (Arc::clone(&hits), Arc::clone(&reply));
            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    let mut stream = stream.unwrap();
                    let mut request = Vec::new();
                    while !request.ends_with(b"\r\n\r\n") {
                        let mut byte = [0];
                        stream.read_exact(&mut byte).unwrap();
                        request.push(byte[0]);
                    }
                    *counted.lock().unwrap() += 1;
                    let (status, body) = answer.lock().unwrap().clone();
                    let head = format!(
                        "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    stream.write_all(head.as_bytes()).unwrap();
                    stream.write_all(&body).unwrap();
                }
            });
            Self { url, hits, reply }
        }

        fn hits(&self) -> usize {
            *self.hits.lock().unwrap()
        }

        fn answer(&self, status: u16, body: Vec<u8>) {
            *self.reply.lock().unwrap() = (status, body);
        }
    }

    fn feed_at(timestamp: i64, entity: Vec<FeedEntity>) -> Vec<u8> {
        FeedMessage {
            header: Some(FeedHeader {
                gtfs_realtime_version: "2.0".into(),
                timestamp: Some(timestamp as u64),
            }),
            entity,
        }
        .encode_to_vec()
    }

    fn feed_aged(seconds: i64) -> Vec<u8> {
        feed_at(unix_now() - seconds, Vec::new())
    }

    fn fetcher(direct: &Upstream, relay: &Upstream) -> RtFetcher {
        RtFetcher::new(&direct.url, &relay.url, Duration::from_secs(5))
    }

    fn source(fetcher: &mut RtFetcher) -> Option<RtSource> {
        fetcher.fetch().map(|(_, source)| source)
    }

    #[test]
    fn a_working_zet_never_touches_the_relay() {
        let zet = Upstream::new(200, feed_aged(2));
        let relay = Upstream::new(200, feed_aged(2));
        let mut fetcher = fetcher(&zet, &relay);
        assert_eq!(source(&mut fetcher), Some(RtSource::Direct));
        assert_eq!(source(&mut fetcher), Some(RtSource::Direct));
        assert_eq!((zet.hits(), relay.hits()), (2, 0));
    }

    #[test]
    fn a_blocked_zet_is_left_alone_while_the_relay_works_then_retried() {
        let zet = Upstream::new(503, Vec::new());
        let relay = Upstream::new(200, feed_aged(20));
        let mut fetcher = fetcher(&zet, &relay);
        for _ in 0..3 {
            assert_eq!(source(&mut fetcher), Some(RtSource::Relay));
        }
        assert_eq!((zet.hits(), relay.hits()), (1, 3));

        zet.answer(200, feed_aged(2));
        fetcher.direct_paused_until = Some(Instant::now());
        assert_eq!(source(&mut fetcher), Some(RtSource::Direct));
        assert_eq!(source(&mut fetcher), Some(RtSource::Direct));
        assert_eq!((zet.hits(), relay.hits()), (3, 3));
    }

    #[test]
    fn a_relay_that_stops_sends_the_poll_back_to_zet_at_once() {
        let zet = Upstream::new(503, Vec::new());
        let relay = Upstream::new(200, feed_aged(2));
        let mut fetcher = fetcher(&zet, &relay);
        assert_eq!(source(&mut fetcher), Some(RtSource::Relay));
        relay.answer(429, Vec::new());
        assert_eq!(source(&mut fetcher), None);
        assert_eq!((zet.hits(), relay.hits()), (2, 2));
        zet.answer(200, feed_aged(2));
        assert_eq!(source(&mut fetcher), Some(RtSource::Direct));
    }

    #[test]
    fn one_relay_failure_does_not_cost_the_next_poll_a_direct_timeout() {
        let zet = Upstream::new(503, Vec::new());
        let relay = Upstream::new(200, feed_aged(2));
        let mut fetcher = fetcher(&zet, &relay);
        assert_eq!(source(&mut fetcher), Some(RtSource::Relay));
        relay.answer(429, Vec::new());
        assert_eq!(source(&mut fetcher), None);
        relay.answer(200, feed_aged(2));
        assert_eq!(source(&mut fetcher), Some(RtSource::Relay));
        assert_eq!((zet.hits(), relay.hits()), (2, 3));
    }

    #[test]
    fn garbage_empty_and_stale_relay_answers_are_refused_and_zet_stays_first() {
        let zet = Upstream::new(503, Vec::new());
        let relay = Upstream::new(200, Vec::new());
        let mut fetcher = fetcher(&zet, &relay);
        for body in [
            b"<html>blocked</html>".to_vec(),
            Vec::new(),
            feed_aged(LIVE_MAX_AGE_SEC + 60),
        ] {
            relay.answer(200, body);
            assert_eq!(source(&mut fetcher), None);
        }
        assert_eq!(zet.hits(), 3);
    }

    #[test]
    fn a_frozen_feed_from_zet_itself_is_refused_too() {
        let zet = Upstream::new(200, feed_aged(86_400));
        let relay = Upstream::new(200, feed_aged(20));
        assert_eq!(source(&mut fetcher(&zet, &relay)), Some(RtSource::Relay));
    }

    #[test]
    fn a_zero_delay_is_not_a_measurement() {
        let trip = |id: &str, delay| FeedEntity {
            id: id.into(),
            trip_update: Some(TripUpdate {
                trip: Some(TripDescriptor {
                    trip_id: Some(id.into()),
                    route_id: None,
                }),
                stop_time_update: vec![StopTimeUpdate {
                    stop_sequence: Some(3),
                    arrival: Some(StopTimeEvent {
                        delay: Some(delay),
                        time: None,
                        uncertainty: None,
                    }),
                    departure: None,
                    stop_id: None,
                }],
            }),
            ..Default::default()
        };
        let body = feed_at(unix_now(), vec![trip("unmeasured", 0), trip("late", 240)]);
        let zet = Upstream::new(200, body);
        let feed = fetch_and_parse(&zet.url, Duration::from_secs(5)).unwrap();
        assert_eq!(feed.trips.keys().collect::<Vec<_>>(), ["late"]);
        assert_eq!(feed.snapshot.trips.len(), 2);
    }

    #[test]
    fn delays_go_once_the_last_feed_is_too_old() {
        let trip = TripRT {
            stop_times: Vec::new(),
        };
        let store: RtStore = Arc::new(RwLock::new(HashMap::from([("1".into(), trip)])));
        let vehicles = new_vehicle_store();
        let aged = |sec| {
            let at = Instant::now()
                .checked_sub(Duration::from_secs(sec))
                .unwrap();
            Arc::new(RwLock::new(Some((at, RtSource::Direct))))
        };
        drop_expired(&store, &vehicles, &aged(60));
        assert_eq!(store.read().unwrap().len(), 1);
        drop_expired(&store, &vehicles, &aged(LIVE_MAX_AGE_SEC as u64 + 1));
        assert!(store.read().unwrap().is_empty());
    }
}
