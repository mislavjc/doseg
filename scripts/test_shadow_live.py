import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs

import shadow_live


class LiveTests(unittest.TestCase):
    def setUp(self):
        self.pages = {}
        self.routes = {}
        for number, mode, start, end in (
            ("8", "TRAM", "Mihaljevac", "Kamenarka"),
            ("35", "TRAM", "Kvaternikov trg", "Kamenarka"),
            ("269", "BUS", "Borongaj", "Iver"),
            ("rail", "RAIL", "Zagreb Glavni kolodvor", "Sesvete"),
        ):
            stops = [{"name": start}, {"name": end}]
            self.routes[number] = [{"mode": mode, "route": number, "from": stops[0], "to": stops[1]}]
            if number == "rail":
                continue
            label = "tramvaj" if mode == "TRAM" else "autobus"
            if number == "35":
                label = "noćni <!-- -->tramvaj"
            data = {"name": f"Stanice linije {number}", "numberOfItems": 2, "itemListElement": stops}
            self.pages[f"/linije/{number}"] = (
                f"<h1>Linija {number}</h1><p>{label} preko ...</p>"
                f'<script type="application/ld+json">{json.dumps(data)}</script>'
            )
        self.pages["/api/health"] = json.dumps({"commit": "a" * 40})
        getter = patch.object(shadow_live, "_get", side_effect=self.get)
        getter.start()
        self.addCleanup(getter.stop)

    def get(self, path):
        if path.startswith("/api/route?"):
            query = parse_qs(path.split("?")[1])
            for number, probe in shadow_live.PROBES.items():
                if query["originLat"] == [str(probe[1])]:
                    self.assertEqual(query["time"], [probe[0]])
                    return json.dumps({"legs": self.routes[number]})
        if path not in self.pages:
            self.fail(path)
        return self.pages[path]

    def test_matching_direct_services(self):
        report = shadow_live.inspect_live()
        self.assertEqual(report["commit"], "a" * 40)
        self.assertEqual(report["unknown"], [])
        self.assertEqual(report["discrepancies"], [])
        self.assertTrue(report["evidence"]["35"]["page"]["night"])
        self.assertNotIn("page", report["evidence"]["rail"])

    def test_observed_alternatives(self):
        self.routes["8"][0]["to"]["name"] = "Different stop"
        self.routes["35"][0]["route"] = "8"
        self.routes["269"][0]["mode"] = "TRAM"
        self.routes["rail"] = [{"mode": "WALK"}, *self.routes["269"], *self.routes["35"]]
        report = shadow_live.inspect_live()
        self.assertEqual(len(report["discrepancies"]), 4)
        self.assertEqual(report["unknown"], [])

    def test_missing_evidence_does_not_invent_mismatches(self):
        self.pages["/api/health"] = "{}"
        self.pages["/linije/35"] = "<html></html>"
        self.routes["rail"] = []
        self.routes["269"][0].pop("route")
        report = shadow_live.inspect_live()
        self.assertIsNone(report["commit"])
        self.assertEqual(len(report["unknown"]), 4)
        self.assertEqual(report["discrepancies"], [])
        self.assertEqual(report["evidence"]["35"]["planner"][0]["to"], "Kamenarka")

    def test_outage(self):
        with patch.object(shadow_live, "_get", side_effect=TimeoutError("timeout")):
            report = shadow_live.inspect_live()
        self.assertEqual(len(report["unknown"]), 8)
        self.assertEqual(report["discrepancies"], [])
