"""Writes demo/ with made-up customers, as CSVs and as a mysqldump-style file.
Every name and number here is invented."""
import csv, os, random
from datetime import date, timedelta

SALES = "id guid customer_name customer_phone qty_count total_amount created_at is_deleted is_returned".split()
ITEMS = "id customer_quick_sale_id item_id item_name item_qty item_price created_at".split()
SWIPES = "id rfid amount created_at log_game name phone is_deleted customer_main_amount_used is_refund".split()
SENT = ["When", "Phone", "Group", "Action", "Type", "Variant", "Balance", "Spend", "Recharges", "Last visit", "Visits", "Send day"]


def make(out, today=date(2027, 1, 10)):
    rnd = random.Random(7)
    os.makedirs(os.path.join(out, "csv"), exist_ok=True)
    sales, items, swipes, sent = [], [], [], []

    def visit(i, d, bowl=0, cricket=0, arcade=0):
        name, phone = "Demo %03d" % i, "90000%05d" % (10000 + i)
        if i == 3:
            name = "O'Demo; (x), \\ <b>3</b>\nline"   # awkward text the reader must survive
        if bowl or cricket:
            sid = str(len(sales) + 1)
            sales.append([sid, "g" + sid, name, phone, str(bowl + cricket), "0", "%s 18:00:00" % d, "0", "0"])
            for n, q in (("BOWLING", bowl), ("CRICKET", cricket)):
                if q:
                    items.append([str(len(items) + 1), sid, "1", n, str(q), "0", "%s 18:00:00" % d])
        for _ in range(arcade):
            swipes.append([str(len(swipes) + 1), "r%d" % i, "0", "%s 19:00:00" % d, "Arcade", name, phone, "NO", "0", "NO"])

    start = date(2026, 7, 1)
    for i in range(1, 26):                       # squad leaders
        for k in range(rnd.randint(3, 9)):
            visit(i, start + timedelta(rnd.randint(0, 185)), bowl=rnd.randint(4, 9), arcade=k % 2)
    for i in range(26, 46):                      # festival only
        for f in (date(2026, 10, 20), date(2026, 11, 8), date(2026, 12, 31))[:2 + i % 2]:
            visit(i, f + timedelta(rnd.randint(-3, 3)), arcade=2, cricket=i % 2)
    for i in range(46, 320):
        for k in range(rnd.randint(1, 5)):
            visit(i, start + timedelta(rnd.randint(0, 190)), bowl=rnd.choice([0, 1, 2]), cricket=rnd.choice([0, 0, 1]), arcade=1 + i % 2)
    kinds = [("balance_reminder", v) for v in ("A-original", "B-friends", "C-short")] + [("whats_new", "A-news"), ("weekday_offer", "A-offer")]
    for n in range(200):
        d = date(2026, 12, 20) + timedelta(n // 20)
        t, v = kinds[n % 5]
        sent.append([str(d), "90000%05d" % (10046 + n), "Daily", "emailed", t, v, "", "", "", "", "", str(d)])
    sent.append([str(today), "9000010030", "STOP", "", "STOP", "", "", "", "", "", "", str(today)])

    def put(path, head, rows):
        with open(path, "w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows([head] + rows)
    for name, head, rows in (("sales", SALES, sales), ("items", ITEMS, items), ("swipes", SWIPES, swipes)):
        put(os.path.join(out, "csv", name + ".csv"), head, rows)
    # the staff file looks like customer swipes and must be ignored
    put(os.path.join(out, "csv", "staff_techcard.csv"), SWIPES, [])
    put(os.path.join(out, "sent_log.csv"), SENT, sent)

    def q(v):
        return "'" + v.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n") + "'"
    with open(os.path.join(out, "es_demo.sql"), "w", encoding="utf-8") as f:
        f.write("-- demo dump\n/*!40101 SET NAMES utf8 */;\n")
        for name, head, rows in (("t_sale", SALES, sales), ("t_item", ITEMS, items), ("t_log", SWIPES, swipes),
                                 ("users", ["id", "password"], [["1", "never read"]])):
            f.write("CREATE TABLE `%s` (\n%s,\n  PRIMARY KEY (`id`)\n) ENGINE=InnoDB;\n" % (
                name, ",\n".join("  `%s` varchar(99) DEFAULT NULL" % c for c in head)))
            for k in range(0, len(rows), 50):
                f.write("INSERT INTO `%s` VALUES %s;\n" % (name, ",".join("(%s)" % ",".join(map(q, r)) for r in rows[k:k + 50])))


if __name__ == "__main__":
    make(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "demo"))
