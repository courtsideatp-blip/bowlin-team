/* Pinsight section for Bowlin Command. Shows pinsight.json; never sends or changes anything.
   <link rel="stylesheet" href="pinsight.css">
   <section id="pinsight" data-src="pinsight.json"></section>
   <script src="pinsight.js" defer></script> */
(function () {
  "use strict";
  var PAGE = 10, FEW = 30;
  var LABEL = { balance_reminder: "Balance reminder", whats_new: "What's new", weekday_offer: "Weekday offer",
    holiday: "Festival", new_year: "New Year" };
  // Each type keeps its colour on every day. New types take the spare colours in order.
  var COLOUR = { balance_reminder: "#338ced", whats_new: "#e76624", weekday_offer: "#00a888", holiday: "#d28e05", new_year: "#e24d8b" };
  var SPARE = ["#0aac23", "#9887ef", "#eb6263"];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function add(p) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) p.appendChild(arguments[i]); return p; }
  function nice(t) { return LABEL[t] || (t.charAt(0).toUpperCase() + t.slice(1)).replace(/_/g, " "); }
  function num(n) { return Number(n).toLocaleString("en-IN"); }
  function when(iso) {
    var d = new Date(iso + "T00:00:00");
    return isNaN(d) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }
  function card(title, big, text) {
    var c = el("div", "pin-card");
    add(c, add(el("div", "pin-head"), el("h3", "", title), big === null ? null : el("span", "pin-big", big)));
    if (text) add(c, el("p", "pin-mute", text));
    return c;
  }
  function table(cols, rows, cls) {
    var t = el("table", "pin-stack"), hr = el("tr"), b = el("tbody");
    cols.forEach(function (c) { var h = el("th", c.n ? "pin-n" : "", c.h); h.scope = "col"; hr.appendChild(h); });
    rows.forEach(function (r) {
      var tr = el("tr", cls ? cls(r) : "");
      cols.forEach(function (c, i) {
        var cell = el(i ? "td" : "th", c.n ? "pin-n" : ""), v = c.v(r);
        if (i) cell.dataset.label = c.h; else cell.scope = "row";
        add(cell, v instanceof Node ? v : document.createTextNode(v));
        tr.appendChild(cell);
      });
      b.appendChild(tr);
    });
    return add(t, add(el("thead"), hr), b);
  }
  var PERSON = { h: "Customer", v: function (r) {
    return add(document.createDocumentFragment(), el("b", "", r.name || "No name"), el("span", "pin-phone", r.phone));
  } };
  var VISITS = { h: "Visits", n: 1, v: function (r) { return num(r.visits); } };
  var LAST = { h: "Last visit", n: 1, v: function (r) { return when(r.last); } };

  /* Searchable list, ten rows at a time. */
  function list(rows, cols, tools) {
    var box = el("div"), out = el("div"), shown = PAGE, find = el("input");
    find.type = "search"; find.placeholder = "Search name or phone"; find.setAttribute("aria-label", "Search name or phone");
    function draw() {
      var q = find.value.trim().toLowerCase();
      var hit = rows.filter(function (r) { return !q || (r.name + " " + r.phone).toLowerCase().indexOf(q) >= 0; });
      out.textContent = "";
      if (!hit.length) { out.appendChild(el("p", "pin-mute", q ? "No match. Try part of the name or number." : "Nobody in this list yet.")); return; }
      out.appendChild(table(cols, hit.slice(0, shown)));
      if (hit.length > shown) {
        var more = el("button", "pin-more", "Show more (" + num(hit.length - shown) + " left)");
        more.type = "button";
        more.onclick = function () { shown += 25; draw(); };
        out.appendChild(more);
      }
    }
    find.oninput = function () { shown = PAGE; draw(); };
    add(box, add(el("div", "pin-tools"), tools, find), out);
    box.setRows = function (r) { rows = r; shown = PAGE; draw(); };
    draw();
    return box;
  }

  function leaders(d) {
    return add(card("Squad leaders", num(d.rows.length),
      "People who paid for " + d.group_games + " or more bowling games in one day, on " + d.min_days +
      " or more days. FunSquare counts games, not people, so a very high number can be one keen player."),
      list(d.rows, [PERSON,
        { h: "Group visits", n: 1, v: function (r) { return num(r.group_visits); } },
        { h: "Comes about every", n: 1, v: function (r) { return r.every_days === null ? "–" : r.every_days <= 1 ? "day" : r.every_days + " days"; } },
        { h: "Games per group visit", n: 1, v: function (r) { return r.games_avg + " (most " + r.games_max + ")"; } }, LAST]));
  }

  function cross(d) {
    var pick = el("select"), box;
    pick.setAttribute("aria-label", "Which customers");
    d.pairs.forEach(function (p, i) {
      var o = el("option", "", "Plays " + p.plays + ", never " + p.never + " (" + num(p.count) + ")");
      o.value = i; pick.appendChild(o);
    });
    box = list(d.pairs[0].rows, [PERSON, VISITS, LAST], pick);
    var c = card("Cross-sell", null, "Customers who use one part of Bowlin and never another. Most regular first.");
    var note = el("p", "pin-mute");
    function say() { var p = d.pairs[pick.value]; note.textContent = num(p.count) + " of " + num(p.of) + " " + p.plays + " customers have never tried " + p.never + "."; }
    pick.onchange = function () { box.setRows(d.pairs[pick.value].rows); say(); };
    say();
    return add(c, note, box, el("p", "pin-mute", d.waiting.join(" and ") + ": not here yet. Their bills need a customer phone number first."));
  }

  function strike(d) {
    var c = card("Strike Rate", null, "How many came back within " + d.days + " days of a Spare Call message. " +
      "“Without a message” is how often similar customers came back on their own. The gap is a rough guide to what the message added, not proof.");
    if (!d.rows.length) return add(c, el("p", "", "No Spare Call messages in the log yet."));
    if (!d.rows.some(function (r) { return r.ready; }))
      add(c, el("p", "", "First full result on " + when(d.first_full_result) + ". Until then, only “so far” counts show."));
    add(c, table([
      { h: "Message", v: function (r) { return r.variant || add(document.createDocumentFragment(), el("b", "", nice(r.type))); } },
      { h: "On the list", n: 1, v: function (r) { return num(r.sent); } },
      { h: "Back so far", n: 1, v: function (r) { return num(r.back_so_far); } },
      { h: d.days + " days finished", n: 1, v: function (r) { return num(r.ready); } },
      { h: "Strike Rate", n: 1, v: function (r) { return r.rate === null ? "Waiting" : r.rate + "%" + (r.ready < FEW ? " (too few to judge)" : ""); } },
      { h: "Without a message", n: 1, v: function (r) { return r.usual === null ? "–" : r.usual + "%"; } }
    ], d.rows, function (r) { return r.variant ? "pin-sub" : ""; }));
    return add(c, el("p", "pin-mute", "“On the list” means emailed for sending. The log does not confirm each WhatsApp was sent."));
  }

  function holiday(d) {
    var c = card("Holiday regulars", num(d.rows.length), "Came within " + d.window_days + " days of two or more festivals (" +
      d.counted.join(", ") + "). " + num(d.only) + " of them came at no other time.");
    if (d.next) add(c, el("p", "", d.next.name + " is on " + when(d.next.date) + ". " +
      (d.next.open ? "The week-before window is open: " + num(d.next.ready) + " can be messaged today under Spare Call's rules."
        : "The message list opens on " + when(d.next.opens) + ".")),
      el("p", "pin-mute", "Pinsight sends nothing. Spare Call decides, inside its daily limit."));
    return add(c, list(d.rows, [PERSON,
      { h: "Type", v: function (r) { return r.only ? "Festivals only" : "Other times too"; } },
      { h: "Festivals", v: function (r) { return r.festivals.join(", "); } },
      { h: "Visits near festivals", n: 1, v: function (r) { return r.festival_share + "%"; } }, VISITS, LAST]));
  }

  /* One message, as the customer sees it. */
  function bubble(m, colour, note) {
    var k = el("i", "pin-key"), text = m.text ? m.text.replace("{first}", "[name]").replace("{bal}", "₹\u2060[balance]") : "Wording not added to messages.json yet.";
    k.style.background = colour;
    var version = (m.variant || "").split("-")[0];
    return add(el("div", "pin-msg"), add(el("div", "pin-head"),
      add(el("b"), k, document.createTextNode(nice(m.type) + (version ? " " + version : ""))), el("span", "pin-mute", note)),
      el("p", m.text ? "pin-bubble" : "pin-mute", text));
  }

  function pie(d) {
    var c = card("Spare Call messages by type", null, "Each day's list, out of at most " + d.cap + " a day.");
    var colour = Object.assign({}, COLOUR), spare = SPARE.slice(), sent = {};
    function key(m) { return m.type + "|" + m.variant; }
    d.days.forEach(function (x) { x.variants.forEach(function (v) { sent[key(v)] = 1; }); });
    var next = d.messages.filter(function (m) { return !sent[key(m)]; });
    function upcoming() {
      if (!next.length) return;
      add(c, el("h4", "", "Not sent yet"), next.reduce(function (g, m) {
        return add(g, bubble(m, colour[m.type] || "#8a959b", m.starts ? "From " + when(m.starts) : "Not used so far"));
      }, el("div", "pin-msgs")));
    }
    if (!d.days.length) { add(c, el("p", "", "No Spare Call messages in the log yet.")); upcoming(); return c; }
    d.days.forEach(function (x) { Object.keys(x.types).forEach(function (t) { if (!colour[t]) colour[t] = spare.shift() || "#8a959b"; }); });
    var order = Object.keys(colour), pick = el("select"), out = el("div", "pin-pie"), msgs = el("div", "pin-msgs"), title = el("h4");
    pick.setAttribute("aria-label", "Day");
    d.days.slice().reverse().forEach(function (x) { var o = el("option", "", when(x.day)); o.value = x.day; pick.appendChild(o); });
    function draw() {
      var x = d.days.filter(function (y) { return y.day === pick.value; })[0];
      var types = order.filter(function (t) { return x.types[t]; });
      var total = types.reduce(function (s, t) { return s + x.types[t]; }, 0);
      var NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), a = -Math.PI / 2;
      var tip = el("div", "pin-tip", num(total) + " messages");
      function share(t) { return Math.round(100 * x.types[t] / total) + "%"; }
      svg.setAttribute("viewBox", "0 0 200 200"); svg.setAttribute("role", "group");
      svg.setAttribute("aria-label", "Messages by type on " + when(x.day));
      types.forEach(function (t) {
        var f = x.types[t] / total, b = a + f * 2 * Math.PI, s, mid = (a + b) / 2;
        function pt(r, g) { return (100 + r * Math.cos(g)).toFixed(2) + " " + (100 + r * Math.sin(g)).toFixed(2); }
        if (f === 1) { s = document.createElementNS(NS, "circle"); s.setAttribute("cx", 100); s.setAttribute("cy", 100); s.setAttribute("r", 96); }
        else { s = document.createElementNS(NS, "path");
          s.setAttribute("d", "M100 100L" + pt(96, a) + "A96 96 0 " + (f > 0.5 ? 1 : 0) + " 1 " + pt(96, b) + "Z"); }
        s.setAttribute("fill", colour[t]); s.setAttribute("class", "pin-slice"); s.setAttribute("tabindex", "0");
        s.setAttribute("role", "img"); s.setAttribute("aria-label", nice(t) + ": " + x.types[t] + ", " + share(t));
        s.onpointerenter = s.onfocus = function () { tip.textContent = nice(t) + ": " + x.types[t] + " (" + share(t) + ")"; };
        s.onpointerleave = s.onblur = function () { tip.textContent = num(total) + " messages"; };
        svg.appendChild(s);
        if (f >= 0.08) {
          var at = (f === 1 ? "100 100" : pt(60, mid)).split(" "), l = document.createElementNS(NS, "text");
          l.setAttribute("x", at[0]); l.setAttribute("y", at[1]); l.setAttribute("text-anchor", "middle"); l.setAttribute("dominant-baseline", "central");
          l.setAttribute("font-size", "17"); l.setAttribute("font-weight", "700"); l.setAttribute("fill", "#111"); l.setAttribute("pointer-events", "none");
          l.textContent = x.types[t]; svg.appendChild(l);
        }
        a = b;
      });
      out.textContent = "";
      var legend = table([
        { h: "Type", v: function (t) { var k = el("i", "pin-key"); k.style.background = colour[t];
          return add(document.createDocumentFragment(), k, document.createTextNode(nice(t))); } },
        { h: "Messages", n: 1, v: function (t) { return num(x.types[t]); } }, { h: "Share", n: 1, v: share }], types);
      legend.className = "";
      add(out, add(el("div"), svg, tip), legend);
      title.textContent = "Messages on the " + when(x.day) + " list";
      msgs.textContent = "";
      x.variants.slice().sort(function (p, q) { return order.indexOf(p.type) - order.indexOf(q.type); }).forEach(function (v) {
        var m = d.messages.filter(function (y) { return key(y) === key(v); })[0] || v;
        msgs.appendChild(bubble(m, colour[v.type], num(v.count) + (v.count === 1 ? " customer" : " customers")));
      });
    }
    pick.onchange = draw; draw();
    add(c, add(el("div", "pin-tools"), pick), out, title, msgs);
    upcoming();
    return d.ending ? add(c, el("p", "pin-mute", "Every message also ends with: " + d.ending.replace(/\n/g, " "))) : c;
  }

  function show(root, d) {
    root.textContent = "";
    var top = add(el("div", "pin-top"), el("h2", "", "Pinsight"),
      el("span", "pin-mute", num(d.customers) + " customers with a phone number, " + when(d.data_from) + " to " + when(d.data_through)));
    root.appendChild(top);
    var age = Math.floor((Date.now() - new Date(d.data_through + "T00:00:00")) / 864e5);
    if (age > 2) root.appendChild(el("p", "pin-warn", "These numbers are " + age + " days old. Check that the nightly Pinsight job ran."));
    [[leaders, d.squad_leaders], [cross, d.cross_sell], [strike, d.strike_rate], [holiday, d.holiday_regulars], [pie, d.spare_call]]
      .forEach(function (x) { root.appendChild(x[0](x[1])); });
    // Kept free for the later "customer visit journeys" card.
    var slot = el("div"); slot.id = "pinsight-journeys"; slot.hidden = true; root.appendChild(slot);
  }

  function start() {
    var root = document.getElementById("pinsight");
    if (!root) return;
    root.classList.add("pin");
    root.textContent = "Loading Pinsight…";
    fetch(root.dataset.src || "pinsight.json", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) { show(root, d); })
      .catch(function (e) {
        console.error("Pinsight", e);
        root.textContent = "";
        add(root, el("h2", "", "Pinsight"), el("p", "pin-warn", "Pinsight could not load its numbers. Check that the nightly job ran and pinsight.json is there."));
      });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
