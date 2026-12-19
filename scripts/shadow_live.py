"""Read-only probes of Doseg's public planner and published boarding stops."""

import json
import re
from http.client import HTTPException
from urllib.parse import urlencode
from urllib.request import Request, urlopen


PROBES = {
    "8": ("08:00", 45.84168, 15.97472, 45.76436, 16.00708),
    "35": ("23:20", 45.81495, 15.99728, 45.76436, 16.00708),
    "269": ("08:00", 45.8147, 16.01838, 45.81268, 16.18283),
    "rail": ("07:05", 45.804451, 15.978812, 45.824845, 16.109908),
}
RAIL = {"mode": "RAIL", "from": "Zagreb Glavni kolodvor", "to": "Sesvete"}


def _get(path):
    request = Request("https://doseg.hr" + path, headers={"User-Agent": "Doseg-Shadow/1.0"})
    with urlopen(request, timeout=10) as response:
        return response.read().decode()


def _page(number):
    html = _get("/linije/" + number)
    text = re.sub(r"<!--.*?-->", "", html)
    mode = re.search(r"</h1>\s*<p\b[^>]*>(noćni )?(tramvaj|autobus)\b", text)
    if not mode:
        raise ValueError("missing line mode")
    for raw in re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S):
        data = json.loads(raw)
        if isinstance(data, dict) and data.get("name") == f"Stanice linije {number}":
            stops = data["itemListElement"]
            if len(stops) < 2 or len(stops) != data["numberOfItems"]:
                raise ValueError("incomplete stop list")
            return {
                "mode": "TRAM" if mode[2] == "tramvaj" else "BUS",
                "night": bool(mode[1]),
                "from": _name(stops[0]),
                "to": _name(stops[-1]),
            }
    raise ValueError("missing published stop list")


def _name(place):
    name = place["name"]
    if not isinstance(name, str) or not name.strip():
        raise ValueError("missing stop name")
    return name.strip()


def _planner(probe):
    query = urlencode(dict(zip(("time", "originLat", "originLon", "destLat", "destLon"), probe)))
    legs = json.loads(_get("/api/route?" + query))["legs"]
    if not isinstance(legs, list) or not legs:
        raise ValueError("missing itinerary")
    result = []
    for leg in legs:
        mode = leg["mode"]
        if not isinstance(mode, str) or not mode:
            raise ValueError("missing leg mode")
        if mode in ("WALK", "BIKE"):
            result.append({"mode": mode})
        else:
            result.append({"mode": mode, "route": leg.get("route"),
                           "from": _name(leg["from"]), "to": _name(leg["to"])})
    return result


def inspect_live():
    unknown, discrepancies, evidence = [], [], {}

    def read(label, fetch, *args):
        try:
            return fetch(*args)
        except (OSError, HTTPException, ValueError, KeyError, TypeError, IndexError) as error:
            unknown.append(f"{label}: {error}")

    def health():
        commit = json.loads(_get("/api/health"))["commit"]
        if not isinstance(commit, str) or not re.fullmatch("[0-9a-f]{40}", commit):
            raise ValueError("invalid commit")
        return commit

    commit = read("health", health)
    for number, probe in PROBES.items():
        rail = number == "rail"
        expected = RAIL if rail else read(f"{number} page", _page, number)
        legs = read(f"{number} planner", _planner, probe)
        evidence[number] = {"time": probe[0], "expected" if rail else "page": expected,
                            "planner": legs}
        if not expected or not legs:
            continue
        transit = [leg for leg in legs if "from" in leg]
        if not rail and any(not leg["route"] for leg in transit):
            unknown.append(f"{number}: missing planner line number")
            continue
        if len(transit) == 1:
            leg = transit[0]
            mode = "RAIL" if rail and leg["mode"] == "TRAIN" else leg["mode"]
            if (mode == expected["mode"] and (rail or str(leg["route"]) == number)
                    and all(leg[key] == expected[key] for key in ("from", "to"))):
                continue
        observed = " + ".join(
            f"{leg['mode']} {leg['route'] or ''} {leg['from']} → {leg['to']}" for leg in transit
        ) or "no transit"
        discrepancies.append(
            f"{number}: expected direct {expected['mode']} {expected['from']} → {expected['to']}; "
            f"planner returned {observed}"
        )
    return {"commit": commit, "discrepancies": discrepancies, "unknown": unknown,
            "evidence": evidence}
