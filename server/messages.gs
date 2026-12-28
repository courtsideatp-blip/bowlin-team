/* ================= Messages to staff (28 Dec 2026) =================
   The owner or the manager writes to one person or more. The message stays on top of their link until they tap "I have read it".
   Sheet "msgs": one row for each message. Sheet "msgread": one row for each person who read it, with the answer. Rows are only added, so two people can read at the same moment.
   Hooks: api -> msg, msgRead, msgDel; sync_ -> msgSync_(w, r) as the last step. */
var MSG_DAYS_ = 30;
function msgLive_() { var since = Date.now() - MSG_DAYS_ * 864e5; return rows_('msgs').filter(function (m) { return !m.deleted && m.ts > since; }); }
function msg_(w, a) {
  if (w.role !== 'owner' && w.role !== 'manager') return { ok: false, error: 'No access.' };
  var cfg = getConfig_(), text = String(a.text || '').trim().slice(0, 2000), seen = {};
  if (!text) return { ok: false, error: 'Write something first.' };
  var to = (Array.isArray(a.to) ? a.to : []).map(String).filter(function (id) {
    if (seen[id] || id === w.staffId) return false; seen[id] = 1;
    var s = staffOf_(cfg, id); return !!s && s.active !== false && !s.noPhone;
  });
  if (!to.length) return { ok: false, error: 'Choose a person first.' };
  var me = w.role === 'manager' && w.staffId ? staffOf_(cfg, w.staffId) : null;
  var m = { id: 'M' + rid_(8), day: dayOf_(new Date()), staffId: w.role, ts: Date.now(), by: w.role, byId: w.staffId || '', byName: w.role === 'owner' ? '' : me ? me.name : 'the manager', to: to, text: text };
  put_('msgs', m);
  var buzz = 0, line = text.replace(/\s+/g, ' ');
  if (line.length > 100) line = line.slice(0, 97) + '...';
  if (pushOn_()) to.forEach(function (id) { try { if (pushTo_(id, '💬 Message from ' + (w.role === 'owner' ? 'the owner' : m.byName), line, m.id)) buzz++; } catch (e) { } });
  return { ok: true, buzz: buzz, msg: { id: m.id, ts: m.ts, by: m.by, byName: m.byName, to: to, text: text, read: {}, ans: {} } };
}
function msgRead_(w, a) {
  if (!w.staffId) return { ok: false, error: 'Open your own staff link first.' };
  var m = msgLive_().filter(function (x) { return x.id === String(a.id) && x.to.indexOf(w.staffId) >= 0; })[0];
  if (!m) return { ok: false, error: 'This message is not there any more.' };
  var k = m.id + '_' + w.staffId, old = rows_('msgread').filter(function (r) { return r.id === k; })[0];
  if (old) return { ok: true, ts: old.ts };
  var ts = Date.now(); put_('msgread', { id: k, day: dayOf_(new Date()), staffId: w.staffId, msg: m.id, ts: ts, ans: String(a.ans || '').trim().slice(0, 300) });
  return { ok: true, ts: ts };
}
/** the owner may take back every message, the manager his own */
function msgDel_(w, a) {
  var m = w.role === 'owner' || w.role === 'manager' ? msgLive_().filter(function (x) { return x.id === String(a.id) && msgMineSent_(w, x); })[0] : null;
  if (!m) return { ok: false, error: 'This message is not there any more.' };
  upd_('msgs', m.id, { deleted: true }); return { ok: true };
}
function msgMineSent_(w, m) { return w.role === 'owner' || w.role === 'manager' && m.by === 'manager' && (m.byId || '') === (w.staffId || ''); }
/** staff get only their own messages, the manager what he sent and what was sent to him, the owner everything */
function msgSync_(w, r) {
  var L = msgLive_(), rd = {}; if (!L.length) { r.msgs = []; if (r.my) r.my.msgs = []; return; }
  rows_('msgread').forEach(function (x) { (rd[x.msg] || (rd[x.msg] = {}))[x.staffId] = x; });
  var own = w.staffId ? L.filter(function (m) { return m.to.indexOf(w.staffId) >= 0; }).slice(-15).map(function (m) { var x = (rd[m.id] || {})[w.staffId]; return { id: m.id, ts: m.ts, by: m.by, byName: m.byName, text: m.text, read: x ? x.ts : 0, ans: x ? x.ans : '' }; }) : [];
  if (w.role === 'staff') { r.msgs = own; return; }
  r.msgs = L.filter(function (m) { return msgMineSent_(w, m); }).slice(-30).map(function (m) {
    var a = {}, b = {}; m.to.forEach(function (i) { var x = (rd[m.id] || {})[i]; if (x) { a[i] = x.ts; if (x.ans) b[i] = x.ans; } });
    return { id: m.id, ts: m.ts, by: m.by, byName: m.byName, to: m.to, text: m.text, read: a, ans: b };
  });
  if (r.my) r.my.msgs = own;
}
/** the week for everybody, with the messages. A fault here must never stop the app */
function msgSyncAll_(w, a) { var r = sync_(w, a); try { msgSync_(w, r); } catch (e) { r.msgErr = String(e).slice(0, 200); } return r; }
