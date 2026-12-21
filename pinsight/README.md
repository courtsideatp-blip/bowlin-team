# Pinsight

A read-only section for Bowlin Command: squad leaders, cross-sell, Strike Rate, holiday regulars and Spare Call messages by type.

**This repository is public. Never commit real customer data.** `.gitignore` blocks CSV, SQL and `pinsight.json`. All names and numbers in `tests/` are invented.

| File | Job |
|---|---|
| `build_pinsight.py` | Reads the newest FunSquare backup and the Spare Call sent log, writes `pinsight.json`. Python standard library only. |
| `festivals.json` | Festival dates. Add next year's here, after checking them. |
| `messages.json` | Copy of the approved Spare Call wording, for the previews. Update it when wording changes; it does not change what is sent. |
| `pinsight.js`, `pinsight.css` | The section. All styles sit under `.pin`. |
| `tests/` | Made-up customers, tests and a preview page. |

## Build the numbers

    python build_pinsight.py --source es_YYYY-MM-DD_2330.sql --sent-log sent_log.csv --exclude exclude_phones.txt --out pinsight.json

- `--source` may also be a folder of FunSquare CSV exports.
- `sent_log.csv` is the Sent log tab, headings included. Without it, Strike Rate and the pie chart are empty.
- `exclude_phones.txt` is optional: staff and house card phones, one per line.
- If anything fails, it exits with code 1 and leaves the old `pinsight.json` in place.

`pinsight.json` holds names and phone numbers. Serve it only where the owner alone can open it.

## Add it to a page

    <link rel="stylesheet" href="pinsight.css">
    <section id="pinsight" data-src="pinsight.json"></section>
    <script src="pinsight.js" defer></script>

## How each number is made

- **Squad leader:** 4+ bowling games paid for in one day, on 3+ days. FunSquare counts games, not people.
- **Cross-sell:** bowling and cricket come from counter bills and game swipes, arcade from swipes. Café bills are not included because they carry no phone number.
- **Strike Rate:** came back 1 to 14 days after the message. Only messages with all 14 days in the data count. "Without a message" is the rate for customers with similar visits and time away who had not been messaged by that day.
- **Holiday regulars:** visited within 5 days of 2+ different festivals. A festival with `"queue": true` opens its list 7 days before. Pinsight only shows the list; it never sends.

## Test

    python tests/test_build.py
    python tests/make_demo.py
    python build_pinsight.py --source demo/es_demo.sql --sent-log demo/sent_log.csv --out demo/pinsight.json --today 2027-01-10
    python -m http.server 8123     # open /tests/preview.html

The `.sql` reader is tested on a made-up dump. Compare its counts with FunSquare the first time it reads a real one.
