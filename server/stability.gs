/* ================= Stability pack (10 Dec 2026) =================
   Nightly at 3 AM: backup -> monthly summary -> archive old rows -> photo/video retention -> storage check.
   Live sheets keep the last 90 days. Older rows move to "Bowlin Team Hub Archive <year>" in the backup folder.
   Install once from the editor: installStability().  Turn off: removeStability(). */
var KEEP_DAYS_ = 90, VIDEO_KEEP_DAYS_ = 60, BACKUP_DAYS_ = 30, BACKUP_MONTHS_ = 12;
var BACKUP_FOLDER_ = '1sZZ7wpg9b9t3cEWepHoUzqfWCwQtLaAz';
var ARCH_SHEETS_ = ['checkins', 'tasklogs', 'hashes', 'moods', 'kudos', 'counts', 'problems', 'leave', 'posts', 'feed', 'videos'];

function backupFolder_() { return DriveApp.getFolderById(BACKUP_FOLDER_); }
function health_() { try { return JSON.parse(P_().getProperty('HEALTH') || '{}'); } catch (e) { return {}; } }
function setHealth_(h) { P_().setProperty('HEALTH', JSON.stringify(h).slice(0, 8000)); }

/* 1. trim every tab to the columns it uses (cells never run out) */
function trimColumns_() {
  var n = 0;
  ss_().getSheets().forEach(function (sh) {
    var keep = Math.max(sh.getLastColumn(), 4), max = sh.getMaxColumns();
    if (max > keep) { sh.deleteColumns(keep + 1, max - keep); n += max - keep; }
  });
  return n;
}

/* 2. nightly backup: full sheet copy + config JSON; keep 30 daily and 12 monthly */
function backup_() {
  var f = backupFolder_(), today = dayOf_(new Date()), monthly = today.slice(8) === '01';
  var name = monthly ? 'Team Hub monthly backup ' + today.slice(0, 7) : 'Team Hub nightly backup ' + today;
  var it = f.getFilesByName(name); while (it.hasNext()) it.next().setTrashed(true);
  var copy = DriveApp.getFileById(P_().getProperty('SS')).makeCopy(name, f);
  var cn = 'Team Hub config ' + today + '.json', ic = f.getFilesByName(cn); while (ic.hasNext()) ic.next().setTrashed(true);
  f.createFile(cn, JSON.stringify(getConfig_()), MimeType.PLAIN_TEXT);
  prune_(f, 'Team Hub nightly backup ', BACKUP_DAYS_);
  prune_(f, 'Team Hub monthly backup ', BACKUP_MONTHS_);
  prune_(f, 'Team Hub config ', BACKUP_DAYS_);
  return { name: name, id: copy.getId() };
}
function prune_(folder, prefix, keep) {
  var list = [], it = folder.getFiles();
  while (it.hasNext()) { var x = it.next(); if (x.getName().indexOf(prefix) === 0) list.push(x); }
  list.sort(function (a, b) { return a.getName() < b.getName() ? 1 : -1; });
  list.slice(keep).forEach(function (x) { x.setTrashed(true); });
}

/* 3. monthly summary per person (kept forever in the live "summary" tab) */
function monthSummary_(mon) {
  var cfg = getConfig_(), grace = (cfg.rules || {}).graceMin || 10, S = {};
  var get = function (id) { var st = staffOf_(cfg, id); return S[id] || (S[id] = { id: mon + '_' + id, day: mon + '-01', staffId: id, mon: mon, name: st ? st.name : id, daysIn: 0, lateDays: 0, lateMin: 0, jobs: 0, rejected: 0, kudos: 0, points: 0 }); };
  var inM = function (o) { return String(o.day).slice(0, 7) === mon; };
  rows_('checkins').filter(inM).forEach(function (c) { var o = get(c.staffId); o.daysIn++; if ((c.lateMin || 0) > grace) { o.lateDays++; o.lateMin += c.lateMin; } if (c.review && c.review.status === 'rejected') o.rejected++; else o.points += (c.lateMin || 0) > grace ? 1 : 2; });
  rows_('tasklogs').filter(inM).forEach(function (t) { var o = get(t.staffId); if (t.review && t.review.status === 'rejected') { o.rejected++; return; } o.jobs++; o.points += 1; });
  rows_('kudos').filter(inM).forEach(function (k) { if (k.toId) { var o = get(k.toId); o.kudos++; o.points += 2; } });
  rows_('feed').filter(inM).forEach(function (f) { if (f.staffId && !f.deleted) get(f.staffId).points += 3 + (f.likes || []).length; });
  rows_('videos').filter(inM).forEach(function (v) { if (v.stars) get(v.staffId).points += v.stars * 2; });
  var n = 0, sh = sheet_('summary');
  Object.keys(S).forEach(function (k) { var o = S[k]; if (findRow_(sh, o.id)) upd_('summary', o.id, o); else put_('summary', o); n++; });
  return n;
}

/* 4. archive rows older than 90 days (+ photo retention on the rows that leave) */
function keepRow_(name, o, cutoff, latestCount) {
  var d = String(o.day || '');
  if (name === 'counts') return d >= cutoff || latestCount[o.itemId] === o.id;
  if (name === 'problems') return d >= cutoff || o.status === 'open';
  if (name === 'leave') { var ds = o.dates || [d]; return o.status === 'pending' || String(ds[ds.length - 1]) >= cutoff; }
  if (name === 'videos') return d >= cutoff || (o.stars || 0) >= 1 && d >= addD_(cutoff, -275);
  return d >= cutoff;
}
function keepFile_(o) {
  if (o.review && o.review.status === 'rejected') return true;
  if ((o.flags || []).indexOf('similar-to-other') >= 0) return true;
  if (o.vid || o.stars) return true; // videos follow their own rule
  return false;
}
function archBook_(year) {
  var p = P_(), k = 'ARCH_' + year, id = p.getProperty(k);
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { } }
  var s = SpreadsheetApp.create('Bowlin Team Hub Archive ' + year);
  DriveApp.getFileById(s.getId()).moveTo(backupFolder_());
  p.setProperty(k, s.getId()); return s;
}
function archive_() {
  var today = dayOf_(new Date()), cutoff = addD_(today, -KEEP_DAYS_), moved = 0, trashed = 0, out = {};
  ARCH_SHEETS_.forEach(function (name) {
    var sh = sheet_(name), last = sh.getLastRow(); if (last < 2) return;
    var v = sh.getRange(2, 1, last - 1, 4).getValues(), keep = [], go = [], latest = {}, lts = {};
    if (name === 'counts') v.forEach(function (r) { try { var o = JSON.parse(r[3]); if (!lts[o.itemId] || o.ts > lts[o.itemId]) { lts[o.itemId] = o.ts; latest[o.itemId] = String(r[0]); } } catch (e) { } });
    v.forEach(function (r) {
      var o; try { o = JSON.parse(r[3]); } catch (e) { keep.push(r); return; }
      o.id = String(r[0]);
      if (keepRow_(name, o, cutoff, latest)) keep.push(r); else go.push({ r: r, o: o });
    });
    if (!go.length) return;
    // photo retention: originals of archived rows go to Drive trash (Drive empties trash after 30 days)
    go.forEach(function (g) {
      var o = g.o;
      var drop = name === 'videos' ? !((o.stars || 0) >= 1) : !keepFile_(o);
      if (o.fileId && !o.fileGone && drop) {
        try { DriveApp.getFileById(o.fileId).setTrashed(true); trashed++; } catch (e) { }
        o.fileGone = true; g.r = [g.r[0], g.r[1], g.r[2], JSON.stringify(o)];
      }
    });
    // write to the archive first, check it, only then shrink the live tab
    var byYear = {};
    go.forEach(function (g) { var y = String(g.o.day || today).slice(0, 4) || today.slice(0, 4); (byYear[y] = byYear[y] || []).push(g.r); });
    Object.keys(byYear).forEach(function (y) {
      var book = archBook_(y), ash = book.getSheetByName(name);
      if (!ash) { ash = book.insertSheet(name); ash.appendRow(['id', 'day', 'staffId', 'json']); }
      var before = ash.getLastRow(), rows = byYear[y];
      ash.getRange(before + 1, 1, rows.length, 4).setValues(rows);
      SpreadsheetApp.flush();
      if (ash.getLastRow() !== before + rows.length) throw new Error('Archive check failed on ' + name + ' ' + y);
    });
    sh.getRange(2, 1, last - 1, 4).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, 4).setValues(keep);
    var max = sh.getMaxRows(), lr = Math.max(sh.getLastRow(), 1);
    if (max > lr + 300) sh.deleteRows(lr + 201, max - lr - 200);
    delete RC_[name];
    moved += go.length; out[name] = go.length;
  });
  return { moved: moved, trashed: trashed, bySheet: out, cutoff: cutoff };
}

/* 5. videos: files of unrated videos are removed after 60 days; rated ones are kept */
function videoRetention_() {
  var cut = addD_(dayOf_(new Date()), -VIDEO_KEEP_DAYS_), n = 0;
  rows_('videos').forEach(function (v) {
    if (v.day >= cut || (v.stars || 0) >= 1 || v.fileGone || !v.fileId) return;
    try { DriveApp.getFileById(v.fileId).setTrashed(true); } catch (e) { }
    upd_('videos', v.id, { fileGone: true }); n++;
  });
  if (n) rows_('feed').forEach(function (f) { if (f.kind === 'video' && f.day < cut && !f.fileGone) { var vv = rows_('videos').filter(function (x) { return x.id === f.vid; })[0]; if (vv && vv.fileGone) upd_('feed', f.id, { fileGone: true }); } });
  return n;
}

/* 6. storage check: warns by email at 70% and 85% (at most once a week per level) */
function storage_(withFolders) {
  var used = DriveApp.getStorageUsed(), limit = DriveApp.getStorageLimit(), pct = limit ? Math.round(used * 1000 / limit) / 10 : 0;
  var s = { used: used, limit: limit, pct: pct, ts: Date.now() }, h = health_();
  if (withFolders) {
    var sz = function (id) { var b = 0, c = 0; try { var it = DriveApp.getFolderById(id).getFiles(); while (it.hasNext()) { var f = it.next(); b += f.getSize(); c++; } } catch (e) { } return { bytes: b, files: c }; };
    s.photos = sz(P_().getProperty('FOLDER')); s.videos = sz(P_().getProperty('VFOLDER'));
  } else if (h.storage) { s.photos = h.storage.photos; s.videos = h.storage.videos; }
  var level = pct >= 85 ? 85 : pct >= 70 ? 70 : 0, last = h.alert || { level: 0, ts: 0 };
  if (level && (level > last.level || Date.now() - last.ts > 7 * 864e5)) {
    try {
      GmailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Bowlin Team Hub: Google storage ' + pct + '% full',
        'Google storage for this account is ' + pct + '% full (' + (used / 1073741824).toFixed(1) + ' GB of ' + (limit / 1073741824).toFixed(0) + ' GB).\n\nOptions: empty Drive trash, delete old videos, or upgrade to Google One 100 GB.\n\nSent automatically by the Team Hub nightly check.');
      s.alertSent = level;
    } catch (e) { s.alertErr = String(e).slice(0, 100); }
    h.alert = { level: level, ts: Date.now() };
  }
  if (!level) h.alert = { level: 0, ts: 0 };
  h.storage = s; setHealth_(h);
  return s;
}

/* nightly job */
function nightly_() {
  var lock = LockService.getScriptLock(); lock.waitLock(60000);
  var h = health_(), errs = [], t0 = Date.now(), today = dayOf_(new Date());
  try {
    try { h.backup = backup_(); h.backup.ts = Date.now(); } catch (e) { errs.push('backup: ' + e); }
    try { var prev = addD_(today.slice(0, 7) + '-01', -1).slice(0, 7); if (today.slice(8) === '01' || h.summaryMon !== prev) { monthSummary_(prev); h.summaryMon = prev; } monthSummary_(today.slice(0, 7)); } catch (e) { errs.push('summary: ' + e); }
    try { h.videos = { trashed: videoRetention_(), ts: Date.now() }; } catch (e) { errs.push('videos: ' + e); }
    if (h.backup && h.backup.ts > t0) {
      try { h.archive = archive_(); h.archive.ts = Date.now(); } catch (e) { errs.push('archive: ' + e); }
    } else errs.push('archive skipped: no fresh backup');
    setHealth_(h);
    try { storage_(new Date().getDay() === 0 || !h.storage || !h.storage.photos); } catch (e) { errs.push('storage: ' + e); }
    h = health_();
    var rc = {}; ARCH_SHEETS_.forEach(function (n) { rc[n] = Math.max(sheet_(n).getLastRow() - 1, 0); }); h.rows = rc;
    h.nightly = { ts: Date.now(), sec: Math.round((Date.now() - t0) / 1000), errors: errs };
    setHealth_(h);
    P_().setProperty('DIRTY', '1');
  } finally { lock.releaseLock(); }
  return h.nightly;
}

function installStability() {
  var cut = trimColumns_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'nightly_') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('nightly_').timeBased().atHour(3).everyDays(1).inTimezone(TZ_).create();
  var r = nightly_();
  Logger.log('Stability installed. Columns removed: ' + cut + '. Nightly: ' + JSON.stringify(r));
  return 'OK columns removed ' + cut + ' ' + JSON.stringify(r);
}
function removeStability() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'nightly_') ScriptApp.deleteTrigger(t); });
  return 'Nightly job removed';
}
function healthFor_(w) {
  if (w.role !== 'owner') return null;
  var h = health_(); h.snapTs = +P_().getProperty('SNAP_TS') || 0;
  var trig = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  h.nightlyOn = trig.indexOf('nightly_') >= 0; h.tickOn = trig.indexOf('tick_') >= 0;
  return h;
}
