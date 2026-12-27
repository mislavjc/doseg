"""Merge the data PR this run generated, then prove the site serves it.

Every doubt leaves the PR open and fails the run. Runbook: docs/data-publishing.md.
"""

import json
import os
import re
import subprocess
import sys
import time

from gtfs_roll import branch, gh, main_feeds, output

REPO = "mislavjc/doseg"
HEALTH = "https://doseg.hr/api/health"
FIELDS = "number,url,state,isDraft,isCrossRepository,author,headRefName,headRefOid"
PAGES = re.compile(r"data/(?:linije|stanice)/(?!(?:index|hero-meta)\.json$)[\w-]+\.json|"
                   r"public/(?:linije|stanice|kvart)/hero-[\w-]+\.png")
TOTALS = re.compile(r"data/(?:linije|stanice)/(?:index|hero-meta)\.json|data/kvart/hero-meta\.json|"
                    r"data/gtfs/(?:checksums|hzpp-content)\.sha256|"
                    r"data/(?:district-scores(?:-monday|-wednesday|-saturday|-rust)?|"
                    r"route-stats|network-stats|centrality-stats|accessibility-profile)\.json")


def refuse(reason):
    sys.exit(f"::error::Data PR not published: {reason}")


def git(*args):
    return subprocess.check_output(["git", *args], text=True)


def review(head):
    prs = [pr for pr in json.loads(gh("pr", "list", "--base", "main", "--head", head,
                                      "--state", "open", "--json", FIELDS))
           if not pr["isCrossRepository"] and pr["headRefName"] == head]
    if len(prs) != 1:
        refuse(f"expected one open same-repo PR for the selected feeds on {head}, found {len(prs)}")
    pr = prs[0]
    if pr["author"]["login"] != "app/github-actions":
        refuse(f"{pr['url']} was opened by {pr['author']['login']}, not the refresh bot")
    if pr["isDraft"]:
        refuse(f"{pr['url']} is a draft")
    return pr


def wait_for_ci(pr, attempts=60):
    sha = pr["headRefOid"]
    for attempt in range(attempts):
        if attempt:
            time.sleep(30)
        try:
            runs = json.loads(gh("run", "list", "--workflow", "ci.yml", "--commit", sha,
                                 "--json", "status,conclusion,headSha,url"))
        except subprocess.CalledProcessError:
            continue
        # GITHUB_TOKEN pull requests also get a jobless run that waits for approval.
        runs = [run for run in runs if run["conclusion"] != "action_required"]
        done = [run for run in runs if run["status"] == "completed"]
        for run in done:
            if run["conclusion"] != "success" or run["headSha"] != sha:
                refuse(f"CI did not succeed on {sha}: {run}")
        if done and len(done) == len(runs):
            return
    refuse(f"CI did not finish on {sha}")


def inspect(sha, feeds, base):
    """The commit must be the bot's single data-only commit on the main this run started from."""
    git("fetch", "--quiet", "--no-tags", "--depth=2", "origin", sha)
    parents, email = git("show", "-s", "--format=%P%n%ae", sha).splitlines()
    if parents != base or email != "bot@doseg.hr":
        refuse(f"{sha} is not a single refresh commit on {base}")
    diff = git("diff", "--raw", "--no-renames", "-z", base, sha).rstrip("\0").split("\0")
    for header, path in zip(diff[::2], diff[1::2]):
        mode, status = header.split()[1], header.split()[4]
        page = PAGES.fullmatch(path)
        if not (page and status == "D" or (page or TOTALS.fullmatch(path)) and mode == "100644"):
            refuse(f"{path} ({status}, mode {mode}) is not generated timetable data")
    if main_feeds(lambda name: git("show", f"{sha}:data/gtfs/{name}")) != feeds:
        refuse(f"{sha} was not generated from the selected feeds")


def served():
    """The commit the public site reports, or None when it is unhealthy or unreachable."""
    probe = subprocess.run(["curl", "-fsS", "--max-time", "15", HEALTH], capture_output=True, text=True)
    try:
        health = json.loads(probe.stdout)
        commit = health["commit"]
        return commit if health["status"] == "ok" and re.fullmatch(r"[0-9a-f]{40}", commit) else None
    except (ValueError, KeyError, TypeError):
        return None


def summary(text):
    print(text)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
        print(text + "\n", file=out)


def merge(feeds, sync, regen, base):
    if sync != "success":
        refuse(f"the live routing sync did not succeed in this run ({sync or 'missing'})")
    if regen != "success":
        refuse("this run did not generate the PR and pass regen-data-gate.py "
               f"({regen or 'missing'}). Merge it by hand, or close it and delete its branch to regenerate")
    head = branch(*feeds)
    pr = review(head)
    sha = pr["headRefOid"]
    wait_for_ci(pr)
    inspect(sha, feeds, base)
    previous = served()
    if not previous:
        refuse("the public site is unhealthy, so there is no previous commit to record")
    output(previous=previous)
    summary(f"Previous published commit: {previous} (main was {base})")
    if review(head) != pr:
        refuse(f"{pr['url']} changed while CI ran")
    if git("ls-remote", "origin", "refs/heads/main").split()[:1] != [base]:
        refuse(f"main moved past {base}, so CI did not test what would be published")
    try:
        merged = json.loads(gh("api", "-X", "PUT", f"repos/{REPO}/pulls/{pr['number']}/merge",
                               "-f", f"sha={sha}", "-f", "merge_method=squash"))["sha"]
    except subprocess.CalledProcessError:
        refuse(f"GitHub did not confirm the merge of {pr['url']} at {sha}. "
               "If it did merge, run the Deploy workflow on main")
    output(merged=merged)
    summary(f"Merged {pr['url']} at {sha} as {merged}")


def contains(merged, live):
    try:
        return gh("api", f"repos/{REPO}/compare/{merged}...{live}", "--jq", ".status") == "ahead"
    except subprocess.CalledProcessError:
        return False


def verify(merged, previous, attempts=100):
    live = None
    for attempt in range(attempts):
        if attempt:
            time.sleep(15)
        live = served()
        # A code merge landing meanwhile cancels this deploy and ships both.
        if live == merged or live and live != previous and contains(merged, live):
            summary(f"Published: {HEALTH} reports {live}")
            return
    sys.exit(f"::error::{merged} is on main but the site reports {live or 'no healthy commit'}. "
             "Check the Deploy run, then docs/data-publishing.md")


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    if command == "merge":
        merge(tuple(args), os.environ.get("SYNC"), os.environ.get("REGEN"), os.environ["GITHUB_SHA"])
    elif command == "verify":
        verify(*args)
    else:
        sys.exit("Unknown command")
