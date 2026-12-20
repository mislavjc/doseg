"""Observe a week of transit publication. Only local files and GET requests."""

import argparse
import hashlib
import json
import os
import re
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from gtfs_roll import ZAGREB
from shadow_live import inspect_live
from shadow_review import api, checks, manifest, review, run
from shadow_service import inspect_service

START = date(2026, 12, 19)
END = START + timedelta(days=6)
SHADOW = "shadow-transit.yml"


def scheduled(workflow, day):
    runs = api(f"actions/workflows/{workflow}/runs?event=schedule&branch=main&created={day}")
    return [{k: row[k] for k in ("id", "created_at", "head_sha", "conclusion", "status", "run_attempt")}
            for row in runs["workflow_runs"]]


def recent(workflow, now, main, report):
    rows = scheduled(workflow, now.date())
    report["runs"][workflow] = rows
    if not rows:
        report["reasons"].append(f"{workflow}: missed scheduled run")
        return None
    job = rows[0]
    started = datetime.fromisoformat(job["created_at"].replace("Z", "+00:00"))
    age = now - started
    if job["conclusion"] != "success":
        report["reasons"].append(f"{workflow}: {job['conclusion'] or job['status']}")
    if job["head_sha"] != main or age > timedelta(hours=16 if workflow == "update-data.yml" else 8):
        report["reasons"].append(f"{workflow}: stale run or revision")
    return job


def graph(job, day, report):
    logs = run("gh", "run", "view", str(job["id"]), "--log")
    health = re.search(r"Z health: (\{.*\})", logs)
    if health:
        feed = json.loads(health[1])["feed"]
        report["graph"] = feed
        if feed["serviceDate"] != str(day) or feed["fallback"] is not False:
            report["discrepancies"].append("stale service day or fallback")
    else:
        report["reasons"].append("graph service day unknown")
    mismatch = re.search(r"GTFS mismatch: live=.*", logs)
    if mismatch:
        hashes = re.findall("[a-f0-9]{64}", mismatch[0])
        if len(hashes) != 6:
            raise ValueError("incomplete graph manifest")
        report["graphFeeds"] = hashes[:2]
        report["deployedFeeds"] = hashes[4:]
    elif "GTFS: live graph inputs match main and deployed pages" in logs:
        report["graphFeeds"] = report["deployedFeeds"] = list(report["mainFeeds"])
    else:
        report["reasons"].append("graph manifest unknown")


def official(tmp, refresh, today, report):
    zet, rail = tmp / "zet.zip", tmp / "hzpp-zagreb.zip"
    for url, dest in (("https://zet.hr/gtfs-scheduled/latest", zet),
                      ("https://www.hzpp.hr/GTFS_files.zip", tmp / "rail.zip")):
        run("curl", "-fsSL", "--max-time", "90", "--retry", "1", url, "-o", str(dest))
    digest = hashlib.sha256(zet.read_bytes()).hexdigest()
    report["railFilter"] = run("python3", "scripts/filter-hzpp-gtfs.py", str(tmp / "rail.zip"),
                               str(rail), "--require-active")
    feeds = digest, run("python3", "scripts/gtfs-content.py", str(rail))
    report["officialFeeds"] = feeds
    service = inspect_service(zet, rail, today)
    report["isolated"] = service
    report["reasons"].extend(service["reasons"])
    for day, sample in service["days"].items():
        for mode, floor in (("tram", 1000), ("bus", 2000), ("train", 100)):
            if sample["trips"][mode] < floor:
                report["reasons"].append(f"{day}: fewer than {floor} {mode} trips")
    effective = date.fromisoformat(service["effective"])
    if effective > today:
        report["reasons"].append(f"future ZET held until {effective}")
        if refresh:
            name = f"zet-from-{effective:%Y%m%d}-{refresh['run_attempt']}"
            staged = tmp / "staged"
            run("gh", "run", "download", str(refresh["id"]), "-n", name, "-D", str(staged))
            report["staged"] = hashlib.sha256((staged / "zet.zip").read_bytes()).hexdigest()
            if report["staged"] != digest:
                report["reasons"].append("staged ZET differs from latest")
        return None
    return feeds


def decide(report, previous):
    reasons = report["reasons"]
    issues = report["discrepancies"]
    report["wouldRollback"] = bool(issues) if issues or not reasons else None
    report["lastKnownGood"] = next(
        ({"at": r["at"], "commit": r["main"], "feeds": r["mainFeeds"]}
         for r in reversed(previous) if r["decision"] == "no changes"), None)
    if issues or reasons:
        report["decision"] = "hold"
    elif report["officialFeeds"] == report["mainFeeds"]:
        report["decision"] = "no changes"
    elif not report["review"].get("files"):
        reasons.append("generated tree not verified")
        report["decision"] = "hold"
    else:
        report["decision"] = "would publish"


def observe(now, previous):
    today = now.astimezone(ZAGREB).date()
    main = run("git", "rev-parse", "origin/main")
    report = dict(at=now.isoformat(), main=main, runs={}, reasons=[], discrepancies=[])
    reasons = report["reasons"]

    def attempt(label, fn, *args):
        try:
            return fn(*args)
        except (Exception, SystemExit) as exc:
            reasons.append(f"{label} unknown: {type(exc).__name__}: {str(exc)[:180]}")

    def probe():
        live = inspect_live()
        report["live"] = live
        reasons.extend(live["unknown"])
        report["discrepancies"].extend(live["discrepancies"])
        if live["commit"] != main:
            reasons.append("deployed commit differs from main")

    attempt("live", probe)
    report["mainFeeds"] = attempt("manifest", manifest, main)
    refresh = attempt("refresh", recent, "update-data.yml", now, main, report)
    watchdog = attempt("watchdog", recent, "health-watchdog.yml", now, main, report)
    if watchdog:
        attempt("graph", graph, watchdog, today, report)
    with tempfile.TemporaryDirectory() as tmp:
        feeds = attempt("official service", official, Path(tmp), refresh, today, report)
    if report.get("deployedFeeds") != list(report["mainFeeds"] or ()):
        reasons.append("deployed schedule differs from main or unknown")
    if report.get("graphFeeds") != list(feeds or ()):
        reasons.append("graph inputs not verified against latest schedules")
        if report.get("graphFeeds") and report.get("deployedFeeds"):
            for i, name in enumerate(("ZET", "HŽPP")):
                if report["graphFeeds"][i] != report["deployedFeeds"][i]:
                    reasons.append(f"{name}: graph and deployed pages differ")
    report["review"] = {}
    if feeds and feeds != report["mainFeeds"]:
        if today.weekday() >= 5 or today == END:
            reasons.append("weekend or Christmas: no weekday reach generation")
        reasons.extend(attempt("review", review, main, feeds, today, refresh, report["review"]) or [])
    elif feeds:
        reasons.extend(attempt("main CI", checks, main, "push", "main", report["review"]) or [])
    if (attempt("main", api, "commits/main") or {}).get("sha") != main:
        reasons.append("main changed during observation or unknown")
    decide(report, previous)
    return report


def history(folder, today):
    previous = []
    for i in range((today - START).days):
        day = START + timedelta(days=i)
        path = folder / f"{day}.json"
        if not path.exists() and day > START and os.getenv("GITHUB_ACTIONS"):
            for job in scheduled(SHADOW, day):
                if job["conclusion"] == "success":
                    run("gh", "run", "download", str(job["id"]), "-n",
                        f"transit-{day}-{job['run_attempt']}", "-D", str(folder))
                    break
        if path.exists():
            previous.append(json.loads(path.read_text()))
    return previous


def audit(now):
    failed = []
    for name in ("update-data.yml", "health-watchdog.yml", SHADOW):
        try:
            if name == SHADOW:
                if now.date() == START:
                    print(name, "local baseline; first schedule Dec 20")
                    continue
                if not run("git", "ls-tree", "--name-only", "origin/main", ".github/workflows/" + name):
                    print(name, "not on main; collect locally")
                    failed.append(name)
                    continue
            rows = scheduled(name, now.date())
            print(name, rows or "MISSED")
            if not rows or rows[0]["conclusion"] != "success":
                failed.append(name)
            elif name == SHADOW:
                job = rows[0]
                expected = f"transit-{now.date()}-{job['run_attempt']}"
                artifacts = api(f"actions/runs/{job['id']}/artifacts")["artifacts"]
                if not any(a["name"] == expected and not a["expired"] for a in artifacts):
                    print(name, "missing observation artifact")
                    failed.append(name)
        except Exception:
            print(name, "UNKNOWN")
            failed.append(name)
    if failed:
        raise SystemExit("Investigate: " + ", ".join(failed))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--audit", action="store_true")
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    today = now.date()
    if not START <= today <= END or now.astimezone(ZAGREB).date() != today:
        raise SystemExit("Outside trial dates")
    if args.audit:
        return audit(now)
    args.folder.mkdir(parents=True, exist_ok=True)
    try:
        previous = history(args.folder, today)
    except Exception as exc:
        print("Previous reports unavailable:", type(exc).__name__)
        previous = []
    report = observe(now, previous)
    report["missingDays"] = [str(START + timedelta(days=i)) for i in range((today - START).days)
                             if not any(r["at"][:10] == str(START + timedelta(days=i)) for r in previous)]
    path = args.folder / f"{today}.json"
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    rows = previous + [report]
    summary = [f"{label}: {sum(r['decision'] == label for r in rows)}"
               for label in ("would publish", "hold", "no changes")]
    summary += [" | ".join([r["at"][:10], r["decision"], *r["reasons"], *r["discrepancies"]])
                for r in rows]
    summary.append("Missing observations: " + (", ".join(report["missingDays"]) or "none"))
    summary.append("Would rollback: " + json.dumps(report["wouldRollback"]))
    summary.append("Last known good: " + json.dumps(report["lastKnownGood"]))
    text = "\n".join("    " + line.replace("\n", " ") for line in summary)
    print(text)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        Path(os.environ["GITHUB_STEP_SUMMARY"]).write_text(text + "\n")


if __name__ == "__main__":
    main()
