"""Read-only review of the generated tree. Never check out or run its code."""

import json
import re
import subprocess
from datetime import date, datetime

from gtfs_roll import ZAGREB, branch

REPO = "mislavjc/doseg"
CHECKS = {"typecheck", "lint", "knip", "e2e", "rust-check", "rust-audit"}
GENERATED = re.compile(
    r"data/(?:linije|stanice)/[\w-]+\.json|data/kvart/hero-meta\.json|"
    r"public/(?:linije|stanice|kvart)/hero-[\w-]+\.png|"
    r"data/gtfs/(?:checksums|hzpp-content)\.sha256|"
    r"data/(?:district-scores(?:-monday|-wednesday|-saturday|-rust)?|"
    r"route-stats|network-stats|centrality-stats|accessibility-profile)\.json"
)


def run(*args):
    return subprocess.check_output(args, text=True, timeout=120).strip()


def api(path):
    return json.loads(run("gh", "api", f"repos/{REPO}/{path}"))


def manifest(sha):
    def rows(file):
        text = run("git", "show", f"{sha}:data/gtfs/{file}.sha256")
        return [line.split() for line in text.splitlines()]

    sums = {name: digest for digest, name in rows("checksums")}
    return sums["zet.zip"], dict(rows("hzpp-content"))[sums["hzpp-zagreb.zip"]]


def checks(sha, event, ref, evidence):
    runs = api(f"actions/workflows/ci.yml/runs?event={event}&head_sha={sha}")["workflow_runs"]
    if not runs:
        return ["missing CI on " + sha]
    ci = runs[0]
    jobs = api(f"actions/runs/{ci['id']}/jobs?per_page=100")
    evidence["ci"] = {"run": ci["id"], "sha": ci["head_sha"], "result": ci["conclusion"],
                      "jobs": [[j["name"], j["conclusion"]] for j in jobs["jobs"]]}
    if (ci["head_sha"] != sha or ci["head_branch"] != ref or ci["event"] != event
            or ci["head_repository"]["full_name"] != REPO or ci["conclusion"] != "success"
            or jobs["total_count"] != len(CHECKS) or {j["name"] for j in jobs["jobs"]} != CHECKS
            or any(j["conclusion"] != "success" or j["head_sha"] != sha for j in jobs["jobs"])):
        return ["blocked, stale, incomplete or failed CI on " + sha]
    return []


def contexts(sha, evidence):
    runs = api(f"commits/{sha}/check-runs?per_page=100")
    statuses = api(f"commits/{sha}/status")
    evidence["contexts"] = [[r["name"], r["conclusion"]] for r in runs["check_runs"]]
    evidence["statuses"] = [[s["context"], s["state"]] for s in statuses["statuses"]]
    if (not CHECKS.issubset({r["name"] for r in runs["check_runs"]})
            or runs["total_count"] != len(runs["check_runs"])
            or any(r["head_sha"] != sha or r["conclusion"] != "success" for r in runs["check_runs"])
            or (statuses["total_count"] and statuses["state"] != "success")):
        return ["missing or non-green check/status on " + sha]
    return []


def pages(lines, stops, baseline, today, evidence):
    reasons = []
    modes = {line["broj"]: line["mode"] for line in lines["lines"]}
    evidence["pages"] = {"lines": len(modes), "stops": len(stops["stops"]),
                         "dates": lines["serviceDates"]}
    if len(modes) < 150 or len({s["slug"] for s in stops["stops"]}) < 1200:
        reasons.append("page count below generation gate")
    for line in baseline["lines"]:
        number = line["broj"]
        if modes.get(number) != line["mode"]:
            reasons.append(f"line {number}: {line['mode']} → {modes.get(number)}")
    if lines["serviceDates"] != stops["serviceDates"]:
        reasons.append("line and stop service dates disagree")
    for key, days in (("radniDan", range(5)), ("subota", [5]), ("nedjelja", [6])):
        day = date.fromisoformat(lines["serviceDates"][key])
        if day.weekday() not in days or not 0 <= (day - today).days <= 14:
            reasons.append(f"invalid {key} service date: {day}")
    return reasons


def review(main, feeds, today, refresh, evidence):
    ref = branch(*feeds)
    prs = api(f"pulls?base=main&head=mislavjc:{ref}&state=open")
    if len(prs) != 1:
        return ["no unique open review for " + ref]
    pr = api(f"pulls/{prs[0]['number']}")
    sha = pr["head"]["sha"]
    evidence.update(pr=pr["html_url"], head=sha)
    if (pr["draft"] or pr["mergeable"] is not True or pr["mergeable_state"] != "clean"
            or pr["user"]["login"] != "github-actions[bot]" or pr["base"]["sha"] != main
            or pr["head"]["repo"]["full_name"] != REPO or pr["head"]["ref"] != ref):
        return ["untrusted, blocked or stale refresh review"]
    reasons = checks(sha, "pull_request", ref, evidence)
    if reasons:
        return reasons
    commit = api(f"git/commits/{sha}")
    stamp = datetime.fromisoformat(commit["committer"]["date"].replace("Z", "+00:00"))
    if ([p["sha"] for p in commit["parents"]] != [main] or stamp.astimezone(ZAGREB).date() != today
            or today.weekday() >= 5 or commit["author"]["email"] != "bot@doseg.hr"
            or not refresh or refresh["head_sha"] != main or refresh["conclusion"] != "success"):
        return ["not a fresh weekday generation from current main"]
    logs = run("gh", "run", "view", str(refresh["id"]), "--log")
    generated = re.search(r"\[[^]\n]+ ([0-9a-f]{7,40})\] data: regenerate pSEO pages", logs)
    if (f"Committing + pushing regen to '{ref}'" not in logs or pr["html_url"] not in logs
            or not generated or not sha.startswith(generated[1])):
        return ["generation provenance unknown"]
    run("git", "fetch", "--no-tags", "origin", sha)
    diff = run("git", "diff", "--raw", "--no-renames", "-z", main, sha).rstrip("\0").split("\0")
    paths = diff[1::2]
    evidence["files"] = len(paths)
    for header, path in zip(diff[::2], paths):
        if not GENERATED.fullmatch(path) or header.split()[1] != "100644":
            reasons.append("unexpected change or deletion: " + path)
    if reasons:
        return reasons

    def read(path, rev=sha):
        return run("git", "show", f"{rev}:data/{path}")

    if manifest(sha) != feeds:
        reasons.append("review manifest differs from official schedules")
    lines = json.loads(read("linije/index.json"))
    reasons += pages(lines, json.loads(read("stanice/index.json")),
                     json.loads(read("linije/index.json", main)), today, evidence)
    for line in lines["lines"]:
        leaf = json.loads(read(f"linije/{line['broj']}.json"))
        if any(leaf[k] != line[k] for k in ("broj", "mode", "terminals")):
            reasons.append(f"line {line['broj']} page differs from index")
    reasons += contexts(sha, evidence)
    current = api(f"pulls/{pr['number']}")
    if (current["head"]["sha"] != sha or current["state"] != "open" or current["draft"]
            or current["mergeable_state"] != "clean"):
        reasons.append("review changed during observation")
    return reasons
