import json, os, sys, tempfile, unittest
from datetime import date, timedelta
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import build_pinsight as B
from make_demo import make

T = date(2027, 1, 10)
CFG = {"window_days": 5, "queue_lead_days": 7, "festivals": [
    {"name": "Dasara", "date": "2026-10-20", "queue": False}, {"name": "Diwali", "date": "2026-11-08", "queue": False},
    {"name": "Sankranti", "date": "2027-01-15", "queue": True}]}


def cust(days, zones=("arcade",), games=None):
    return {"names": B.Counter({"Demo": 1}), "days": set(days), "zones": set(zones), "games": B.Counter(games or {})}


class Tests(unittest.TestCase):
    def test_sql_and_csv_agree(self):
        with tempfile.TemporaryDirectory() as t:
            make(t)
            a, b = B.read_source(t + "/csv"), B.read_source(t + "/es_demo.sql")
            self.assertEqual({k: [dict(r) for r in v] for k, v in a.items()}, {k: [dict(r) for r in v] for k, v in b.items()})
            self.assertNotIn("users", b)
            out = t + "/p.json"
            args = ["--source", t + "/es_demo.sql", "--sent-log", t + "/sent_log.csv", "--out", out, "--today", "2027-01-10"]
            self.assertEqual(B.main(args), 0)
            with open(out, encoding="utf-8") as f:
                p = json.load(f)
            self.assertGreater(len(p["squad_leaders"]["rows"]), 0)
            known = {(m["type"], m["variant"]) for m in p["spare_call"]["messages"]}
            for d in p["spare_call"]["days"]:
                self.assertEqual(sum(v["count"] for v in d["variants"]), sum(d["types"].values()))
                self.assertLessEqual({(v["type"], v["variant"]) for v in d["variants"]}, known)

    def test_failure_keeps_old_file(self):
        with tempfile.TemporaryDirectory() as t:
            for name, text in (("bad.sql", "CREATE TABLE `x` (\n `id` int\n);\n"), ("p.json", "old")):
                with open(os.path.join(t, name), "w") as f:
                    f.write(text)
            self.assertEqual(B.main(["--source", t + "/bad.sql", "--out", t + "/p.json"]), 1)
            with open(t + "/p.json") as f:
                self.assertEqual(f.read(), "old")

    def test_phone(self):
        self.assertEqual(B.phone10("+91 90000-12345"), "9000012345")
        for bad in ("", None, "12345", "9999999999", "1234567890", "90000123451234"):
            self.assertEqual(B.phone10(bad), "")

    def test_games(self):
        self.assertEqual(B.games_in("2 BOWLING 500 WEDNESDAY", 3), 6)
        self.assertEqual(B.games_in("280 BOWLING MONDAY", 3), 3)
        self.assertEqual(B.games_in("SOCKS", 3), 0)

    def test_leader_needs_three_group_days(self):
        d = [T - timedelta(10 * i) for i in range(4)]
        C = {"a": cust(d, games={d[0]: 4, d[1]: 4, d[2]: 3}), "b": cust(d, games={d[0]: 4, d[1]: 6, d[2]: 5})}
        r = B.squad_leaders(C)["rows"]
        self.assertEqual([(x["phone"], x["games_avg"], x["games_max"], x["every_days"]) for x in r], [("b", 5.0, 6, 10)])

    def test_returned_bill_and_refund_ignored(self):
        s = dict(id="1", customer_name="D", customer_phone="9000012345", is_returned="1", created_at="2026-10-01")
        g = dict(phone="9000012345", name="D", is_refund="YES", created_at="2026-10-01", log_game="Car")
        self.assertEqual(B.customers({"sales": [s], "items": [], "swipes": [g]}), {})

    def test_strike_window(self):
        d0 = date(2026, 12, 1)
        send = lambda p, d: {"phone": p, "day": d, "type": "x", "variant": "A"}
        old = date(2026, 10, 1)
        C = {"same": cust([old, d0]), "d14": cust([old, d0 + timedelta(14)]), "d15": cust([old, d0 + timedelta(15)]),
             "ctl1": cust([old]), "ctl2": cust([old, d0 + timedelta(3)]), "new": cust([old, d0 + timedelta(31)])}
        r = B.strike_rate(C, [send(p, d0) for p in ("same", "d14", "d15")] + [send("new", d0 + timedelta(30))], d0 + timedelta(31))
        row = r["rows"][0]
        self.assertEqual((row["sent"], row["ready"], row["back"], row["back_so_far"]), (4, 3, 1, 2))
        self.assertEqual(r["first_full_result"], "2026-12-15")
        # alike and not messaged: d15, ctl1, new did not come back, ctl2 did ("same" is in another band)
        row = B.strike_rate(C, [send("d14", d0)], d0 + timedelta(31))["rows"][0]
        self.assertEqual((row["rate"], row["usual"]), (100.0, 25.0))
        # messaging ctl1 five days later must not remove them from the comparison
        later = dict(send("ctl1", d0 + timedelta(5)), type="y")
        rows = B.strike_rate(C, [send("d14", d0), later], d0 + timedelta(31))["rows"]
        self.assertEqual(rows[0]["usual"], 25.0)

    def test_holiday(self):
        das, diw = date(2026, 10, 20), date(2026, 11, 8)
        C = {"only": cust([das, diw + timedelta(5)]), "one": cust([das]), "far": cust([das, diw + timedelta(6)]),
             "more": cust([das, diw, date(2026, 9, 1)]), "stop": cust([das, diw]), "recent": cust([das, diw])}
        run = lambda t: B.holiday_regulars(C, [{"phone": "recent", "day": T - timedelta(29)}], {"stop"}, CFG, t, date(2026, 9, 1), date(2026, 12, 31))
        h = run(T)
        self.assertEqual({r["phone"]: r["only"] for r in h["rows"]}, {"only": True, "more": False, "stop": True, "recent": True})
        self.assertEqual((h["next"]["opens"], h["next"]["open"], h["next"]["ready"]), ("2027-01-08", True, 2))
        self.assertFalse(run(date(2027, 1, 7))["next"]["open"])
        self.assertIsNone(run(date(2027, 1, 16))["next"])


if __name__ == "__main__":
    unittest.main()
