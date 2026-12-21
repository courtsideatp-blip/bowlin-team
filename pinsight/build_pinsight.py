#!/usr/bin/env python3
"""Pinsight builder: FunSquare backup + Spare Call sent log -> pinsight.json

Reads only. Never connects to FunSquare, never sends a message.

  python build_pinsight.py --source <es_*.sql | folder of CSVs> --sent-log sent_log.csv --out pinsight.json

The output holds customer names and phone numbers: keep it private.
Needs only the Python standard library.
"""
import argparse, csv, json, os, re, sys, tempfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
csv.field_size_limit(10 ** 8)

GROUP_GAMES = 4      # bowling games bought in one day that count as a group visit
LEADER_DAYS = 3      # group visits needed to be a squad leader
STRIKE_DAYS = 14     # a comeback counts within this many days after the message
QUIET_DAYS = 30      # Spare Call: no second message inside this many days
MONTH_CAP = 2        # Spare Call: messages per customer per calendar month
AWAY_DAYS = 14       # Spare Call: only customers away at least this long
ZONES = ("bowling", "arcade", "cricket")

# FunSquare tables are recognised by their columns, so table names don't matter.
SIGNATURES = {
    "sales": {"id", "customer_name", "customer_phone", "qty_count", "is_returned", "created_at"},
    "items": {"customer_quick_sale_id", "item_name", "item_qty"},
    "swipes": {"log_game", "phone", "name", "is_refund", "created_at", "customer_main_amount_used"},
}


class SourceError(Exception):
    pass


# ---------- reading ----------
_TOKEN = re.compile(r"'((?:[^'\\]|\\.|'')*)'|([^,()']+)|([(),])", re.S)
_ESC = {"n": "\n", "r": "\r", "t": "\t", "0": "\0", "Z": "\x1a"}


def _unescape(s):
    return re.sub(r"\\(.)", lambda m: _ESC.get(m.group(1), m.group(1)), s.replace("''", "'"), flags=re.S)


def _rows(values):
    """Yield each (...) tuple of a VALUES list as a list of text cells."""
    row, cell = None, ""
    for quoted, raw, mark in (m.groups() for m in _TOKEN.finditer(values)):
        if mark == "(" and row is None:
            row, cell = [], ""
        elif mark == ")" and row is not None:
            row.append(cell)
            yield row
            row = None
        elif mark == "," and row is not None:
            row.append(cell)
            cell = ""
        elif row is not None:
            if quoted is not None:
                cell = _unescape(quoted)
            elif raw and raw.strip():
                cell = "" if raw.strip().upper() == "NULL" else raw.strip()


def _statements(f):
    """Split a dump into statements; ';' inside quotes does not end one."""
    buf, quotes = [], 0
    for line in f:
        if not buf and (not line.strip() or line.startswith("--")):
            continue
        buf.append(line)
        # odd number of real quotes so far means we are inside a text value
        quotes += re.sub(r"\\.", "", line, flags=re.S).count("'")
        if quotes % 2 == 0 and line.rstrip().endswith(";"):
            yield "".join(buf)
            buf, quotes = [], 0


def read_sql(path):
    columns, out, found = {}, defaultdict(list), {}
    with open(path, encoding="utf-8", errors="replace", newline="") as f:
        for st in _statements(f):
            head = st.lstrip()[:12].upper()
            if head.startswith("CREATE TABLE"):
                m = re.match(r"\s*CREATE TABLE (?:IF NOT EXISTS )?`?([^`\s(]+)`?", st, re.I)
                cols = re.findall(r"^\s*`([^`]+)`", st, re.M)
                columns[m.group(1)] = cols
                for kind, sig in SIGNATURES.items():
                    if sig <= set(cols):
                        found[m.group(1)] = kind
            elif head.startswith("INSERT INTO"):
                m = re.match(r"\s*INSERT INTO `?([^`\s(]+)`?\s*(\([^)]*\))?\s*VALUES\s*", st, re.I)
                if not m or m.group(1) not in found:
                    continue
                cols = re.findall(r"`?([\w]+)`?", m.group(2)) if m.group(2) else columns[m.group(1)]
                for row in _rows(st[m.end():]):
                    if len(row) != len(cols):
                        raise SourceError("A row in %s has %d values for %d columns" % (m.group(1), len(row), len(cols)))
                    out[found[m.group(1)]].append(dict(zip(cols, row)))
    kinds = Counter(found.values())
    twice = [k for k, n in kinds.items() if n > 1]
    if twice:
        raise SourceError("More than one table looks like: %s (%s)" % (", ".join(twice), ", ".join(found)))
    return out


def read_csvs(folder):
    out = {}
    for name in sorted(os.listdir(folder)):
        # the staff tech-card file has the same columns as customer swipes
        if not name.lower().endswith(".csv") or "techcard" in name.lower():
            continue
        with open(os.path.join(folder, name), encoding="utf-8-sig", newline="") as f:
            r = csv.DictReader(f)
            for kind, sig in SIGNATURES.items():
                if sig <= set(r.fieldnames or []):
                    out[kind] = [{k: ("" if v in (None, "NULL") else v) for k, v in row.items()} for row in r]
                    break
    return out


def read_source(path):
    data = read_csvs(path) if os.path.isdir(path) else read_sql(path)
    missing = [k for k in SIGNATURES if not data.get(k)]
    if missing:
        raise SourceError("Could not find these FunSquare tables: " + ", ".join(missing))
    return data


# ---------- helpers ----------
def phone10(v):
    p = re.sub(r"\D", "", v or "")
    p = p[-10:] if len(p) in (10, 11, 12) else ""
    return p if len(p) == 10 and p[0] in "6789" and len(set(p)) > 2 else ""


def day(v):
    v = (v or "").strip()
    for text, fmt in ((v[:10], "%Y-%m-%d"), (v, "%d-%b-%Y"), (v, "%d/%m/%Y")):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            pass
    return None


def pct(a, b):
    return round(100.0 * a / b, 1) if b else None


def games_in(item, qty):
    """Bowling games in one bill line ('2 BOWLING 500 WEDNESDAY' is two each)."""
    n = item.upper()
    if "BOWLING" not in n:
        return 0
    return qty * (2 if re.match(r"\s*2\s+BOWLING", n) else 1)


# ---------- customers ----------
def customers(data, exclude=()):
    C = {}

    def get(phone, name):
        p = phone10(phone)
        nm = " ".join((name or "").split())
        if not p or p in exclude or nm.lower() == "bowlin":
            return None
        c = C.setdefault(p, {"names": Counter(), "days": set(), "games": Counter(), "zones": set()})
        if nm:
            c["names"][nm] += 1
        return c

    sale = {}
    for s in data["sales"]:
        if s.get("is_deleted", "0") in ("0", "NO", "") and s["is_returned"] in ("0", "NO", ""):
            sale[s["id"]] = s
            c, d = get(s["customer_phone"], s["customer_name"]), day(s["created_at"])
            if c is not None and d:
                c["days"].add(d)
    for i in data["items"]:
        s = sale.get(i["customer_quick_sale_id"])
        c = s and get(s["customer_phone"], "")
        d = s and day(s["created_at"])
        if not c or not d:
            continue
        n = games_in(i["item_name"], int(float(i["item_qty"] or 0)))
        if n:
            c["games"][d] += n
            c["zones"].add("bowling")
        elif "CRICKET" in i["item_name"].upper():
            c["zones"].add("cricket")
    for g in data["swipes"]:
        if g["is_refund"].upper() == "YES" or g.get("is_deleted", "NO").upper() in ("YES", "1"):
            continue
        c, d = get(g["phone"], g["name"]), day(g["created_at"])
        if c is None or not d:
            continue
        c["days"].add(d)
        z = g["log_game"].strip().lower()
        c["zones"].add(z if z in ("cricket", "bowling") else "arcade")
    return {p: c for p, c in C.items() if c["days"]}


def person(p, c):
    return {"name": c["names"].most_common(1)[0][0] if c["names"] else "", "phone": p,
            "visits": len(c["days"]), "last": max(c["days"]).isoformat()}


# ---------- the cards ----------
def squad_leaders(C):
    rows = []
    for p, c in C.items():
        groups = {d: n for d, n in c["games"].items() if n >= GROUP_GAMES}
        if len(groups) < LEADER_DAYS:
            continue
        first, last = min(c["days"]), max(c["days"])
        gap = round((last - first).days / (len(c["days"]) - 1)) if len(c["days"]) > 1 else None
        rows.append(dict(person(p, c), group_visits=len(groups), every_days=gap,
                         games_avg=round(sum(groups.values()) / len(groups), 1), games_max=max(groups.values())))
    rows.sort(key=lambda r: (-r["group_visits"], -r["games_avg"], r["phone"]))
    return {"rows": rows, "group_games": GROUP_GAMES, "min_days": LEADER_DAYS}


def cross_sell(C):
    pairs = []
    for a in ZONES:
        for b in ZONES:
            if a == b:
                continue
            has = [p for p in C if a in C[p]["zones"]]
            rows = [person(p, C[p]) for p in has if b not in C[p]["zones"]]
            rows.sort(key=lambda r: (-r["visits"], r["last"], r["phone"]))
            pairs.append({"plays": a, "never": b, "count": len(rows), "of": len(has), "rows": rows})
    pairs.sort(key=lambda x: -x["count"])
    return {"pairs": pairs, "waiting": ["Bakeside", "Bowl In Café"]}


def read_sent_log(path):
    sends, stops = [], set()
    if not path:
        return sends, stops
    with open(path, encoding="utf-8-sig", newline="") as f:
        r = csv.DictReader(f)
        need = {"When", "Phone", "Group", "Type", "Variant", "Send day"}
        if not need <= set(r.fieldnames or []):
            raise SourceError("Sent log is missing columns: " + ", ".join(sorted(need - set(r.fieldnames or []))))
        for row in r:
            p = phone10(row["Phone"])
            if "STOP" in ((row["Group"] or "").strip().upper(), (row["Type"] or "").strip().upper()):
                if p:
                    stops.add(p)
                continue
            d = day(row["Send day"]) or day(row["When"])
            if p and d and (row["Type"] or "").strip():
                sends.append({"phone": p, "day": d, "type": row["Type"].strip(), "variant": (row["Variant"] or "").strip()})
    return sends, stops


def _band(days, at):
    before = [d for d in days if d <= at]
    if not before:
        return None
    away, n = (at - max(before)).days, len(before)
    return (0 if away < 14 else 1 if away < 60 else 2 if away < 120 else 3, 1 if n == 1 else 2 if n < 4 else 3)


def _back(days, at):
    return any(at < d <= at + timedelta(STRIKE_DAYS) for d in days)


def strike_rate(C, sends, through):
    first_msg = {}
    for s in sends:
        first_msg[s["phone"]] = min(s["day"], first_msg.get(s["phone"], s["day"]))
    base = {}

    def usual(at, band):
        """Comeback rate of similar customers not messaged by that day.

        People messaged later stay in, counted up to their own message. They were
        picked because they had not come back, so dropping them would flatter this rate.
        """
        if at not in base:
            t = defaultdict(lambda: [0, 0])
            for p, c in C.items():
                m = first_msg.get(p, date.max)
                b = _band(c["days"], at) if m > at else None
                if b:
                    t[b][0] += 1
                    t[b][1] += _back([d for d in c["days"] if d <= m], at)
            base[at] = t
        n, k = base[at][band] if band in base[at] else (0, 0)
        return k / n if n else None

    agg = {}
    for s in sends:
        c = C.get(s["phone"])
        ready = s["day"] + timedelta(STRIKE_DAYS) <= through
        for key in ((s["type"], ""), (s["type"], s["variant"])):
            a = agg.setdefault(key, {"sent": 0, "ready": 0, "back": 0, "back_so_far": 0, "usual": [], "last": s["day"]})
            a["sent"] += 1
            a["last"] = max(a["last"], s["day"])
            back = bool(c) and _back(c["days"], s["day"])
            a["back_so_far"] += back
            if ready:
                a["ready"] += 1
                a["back"] += back
                band = c and _band(c["days"], s["day"])
                u = usual(s["day"], band) if band else None
                if u is not None:
                    a["usual"].append(u)
    rows = []
    for (t, v), a in sorted(agg.items()):
        rows.append({"type": t, "variant": v, "sent": a["sent"], "ready": a["ready"], "back": a["back"],
                     "back_so_far": a["back_so_far"], "rate": pct(a["back"], a["ready"]),
                     "usual": round(100 * sum(a["usual"]) / len(a["usual"]), 1) if a["usual"] else None})
    first = min((s["day"] for s in sends), default=None)
    return {"days": STRIKE_DAYS, "rows": rows,
            "first_full_result": (first + timedelta(STRIKE_DAYS)).isoformat() if first else None}


def holiday_regulars(C, sends, stops, cfg, today, start, through):
    w = timedelta(cfg["window_days"])
    fests = [dict(f, d=date.fromisoformat(f["date"])) for f in cfg["festivals"]]
    seen = [f for f in fests if f["d"] - w >= start and f["d"] <= through]
    by_phone = defaultdict(list)
    for s in sends:
        by_phone[s["phone"]].append(s["day"])
    nxt = min((f for f in fests if f["queue"] and f["d"] >= today), key=lambda f: f["d"], default=None)
    opens = nxt and nxt["d"] - timedelta(cfg["queue_lead_days"])

    def can_message(p, c):
        logged = by_phone[p]
        return (p not in stops and (today - max(c["days"])).days >= AWAY_DAYS
                and not any((today - d).days < QUIET_DAYS for d in logged)
                and sum((d.year, d.month) == (today.year, today.month) for d in logged) < MONTH_CAP)

    rows = []
    for p, c in C.items():
        hit = [f["name"] for f in seen if any(abs(d - f["d"]) <= w for d in c["days"])]
        if len(hit) < 2:
            continue
        near = sum(any(abs(d - f["d"]) <= w for f in seen) for d in c["days"])
        rows.append(dict(person(p, c), festivals=hit, festival_share=round(100 * near / len(c["days"])),
                         only=near == len(c["days"]), can_message=can_message(p, c)))
    rows.sort(key=lambda r: (-r["festival_share"], -len(r["festivals"]), -r["visits"], r["phone"]))
    return {"rows": rows, "counted": [f["name"] for f in seen], "window_days": cfg["window_days"],
            "only": sum(r["only"] for r in rows),
            "next": nxt and {"name": nxt["name"], "date": nxt["date"], "opens": opens.isoformat(),
                             "open": opens <= today <= nxt["d"],
                             "ready": sum(r["can_message"] for r in rows)}}


def spare_call_days(sends):
    days = defaultdict(Counter)
    for s in sends:
        days[s["day"].isoformat()][(s["type"], s["variant"])] += 1
    out = []
    for d, c in sorted(days.items()):
        types = Counter()
        for (t, _), n in c.items():
            types[t] += n
        out.append({"day": d, "types": dict(sorted(types.items())),
                    "variants": [{"type": t, "variant": v, "count": n} for (t, v), n in sorted(c.items())]})
    return out


def build(data, sends, stops, cfg, today, exclude=(), messages=None):
    C = customers(data, exclude)
    if not C:
        raise SourceError("No customers with a usable phone number were found")
    start = min(min(c["days"]) for c in C.values())
    through = max(max(c["days"]) for c in C.values())
    return {"version": 1, "built_at": datetime.now().isoformat(timespec="minutes"),
            "data_from": start.isoformat(), "data_through": through.isoformat(), "customers": len(C),
            "squad_leaders": squad_leaders(C), "cross_sell": cross_sell(C),
            "strike_rate": strike_rate(C, sends, through),
            "holiday_regulars": holiday_regulars(C, sends, stops, cfg, today, start, through),
            "spare_call": {"days": spare_call_days(sends), "cap": 45,
                           "messages": (messages or {}).get("messages", []), "ending": (messages or {}).get("ending", "")}}


def write_private(path, obj):
    """Replace the file in one step, so Command never reads half a file."""
    folder = os.path.dirname(os.path.abspath(path))
    fd, tmp = tempfile.mkstemp(dir=folder, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def main(argv=None):
    a = argparse.ArgumentParser(description="Build pinsight.json (read-only on all sources)")
    a.add_argument("--source", required=True, help="newest es_*.sql backup, or a folder of FunSquare CSVs")
    a.add_argument("--sent-log", help="Spare Call 'Sent log' tab saved as CSV")
    a.add_argument("--festivals", default=os.path.join(HERE, "festivals.json"))
    a.add_argument("--messages", default=os.path.join(HERE, "messages.json"), help="message wording, for previews")
    a.add_argument("--exclude", help="text file of phones to leave out (staff, house cards), one per line")
    a.add_argument("--today", help="YYYY-MM-DD, for testing")
    a.add_argument("--out", required=True)
    o = a.parse_args(argv)
    try:
        with open(o.festivals, encoding="utf-8") as f:
            cfg = json.load(f)
        with open(o.messages, encoding="utf-8") as f:
            messages = json.load(f)
        exclude = set()
        if o.exclude:
            with open(o.exclude, encoding="utf-8-sig") as f:
                exclude = {phone10(x) for x in f} - {""}
        sends, stops = read_sent_log(o.sent_log)
        out = build(read_source(o.source), sends, stops, cfg,
                    date.fromisoformat(o.today) if o.today else date.today(), exclude, messages)
    except (SourceError, OSError, ValueError) as e:
        print("FAILED: %s" % e, file=sys.stderr)
        return 1
    write_private(o.out, out)
    # counts only: no names or phone numbers on screen or in task logs
    print("ok %s customers=%d leaders=%d holiday=%d (only festivals %d) messages=%d" % (
        out["data_through"], out["customers"], len(out["squad_leaders"]["rows"]),
        len(out["holiday_regulars"]["rows"]), out["holiday_regulars"]["only"], len(sends)))
    print("cross-sell " + ", ".join("%s-not-%s=%d" % (p["plays"], p["never"], p["count"]) for p in out["cross_sell"]["pairs"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
