/* validator.js - conflict detection, explanations, fix suggestions, change-impact check.
 * Global: Validator (needs Data, Engine). Severity:
 *   ERROR = mandatory constraint broken (client coverage / config) -> blocks publishing
 *   WARN  = labour rule or risky config (max consecutive days, missing weekly rest, shift clash)
 *   INFO  = soft preference or note (off day not preferred, holiday work -> comp-off)
 * Mandatory coverage always outranks preferences. Issues have a stable `key` for before/after diffs.
 */
const Validator = (() => {
  const nm = id => Data.byId('employees', id)?.name || id;
  const bnm = id => Data.byId('brands', id)?.name || id;
  const pnm = id => Data.load().processes.find(p => p.id === id)?.name || id;
  const fmt = d => new Date(d + 'T00:00:00Z').toUTCString().slice(0, 11);
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const WHY = { L: 'is on approved leave', C: 'is on comp-off', WO: 'is on weekly off', PH: 'is off for the public holiday' };
  const CAUSE = { L: 'LEAVE', C: 'LEAVE', WO: 'WEEKLY_OFF', PH: 'HOLIDAY' };
  const clone = o => JSON.parse(JSON.stringify(o));

  function weeks(roster) {
    const ws = Data.load().rules.weekStartsOn ?? 1, m = {};
    roster.dates.forEach(d => (m[addDays(d, -((Data.dow(d) - ws + 7) % 7))] ||= []).push(d));
    return Object.values(m);
  }

  // ---- configuration checks (independent of the roster) ----
  function configIssues() {
    const db = Data.load(), out = [];
    for (const r of db.requirements) {
      const label = bnm(r.brandId) + ' ' + pnm(r.processId), asg = Data.assigneesOf(r.id), ids = new Set(asg.map(a => a.empId));
      const peak = Math.max(r.min, ...Object.values(r.minByDow || {}), ...Object.values(r.minByDate || {}));
      if (!ids.size) out.push({ key: 'CFG|NOASSIGN|' + r.id, severity: 'ERROR', type: 'NO_ASSIGNEE', brandId: r.brandId, reqIds: [r.id], message: `${label} has no employee assigned, so it can never be covered.` });
      else if (ids.size < peak) out.push({ key: 'CFG|UNDER|' + r.id, severity: 'ERROR', type: 'UNDERSTAFFED', brandId: r.brandId, reqIds: [r.id], message: `${label} needs ${peak} people on peak days but only ${ids.size} assigned.` });
      else if (r.calendar !== 'SUNHOL' && ids.size < Math.ceil(peak * 7 / 6))
        out.push({ key: 'CFG|THIN|' + r.id, severity: 'WARN', type: 'THIN_COVERAGE', brandId: r.brandId, reqIds: [r.id], message: `${label} runs ${r.calendar === 'D365' ? '365 days' : 'on Sundays'} with ${ids.size} assigned: weekly offs cannot all be given while keeping ${peak} on duty.` });
      for (const a of asg) { const e = Data.byId('employees', a.empId);
        if (r.shift && e && e.shift !== r.shift) out.push({ key: `CFG|SHIFT|${r.id}|${e.id}`, severity: 'WARN', type: 'SHIFT_CLASH', empId: e.id, reqIds: [r.id], message: `${e.name} works ${e.shift} shift but ${label} requires ${r.shift}.` }); }
    }
    for (const e of db.employees) {
      const brands = new Set(db.assignments.filter(a => a.empId === e.id && a.role !== 'BACKUP').map(a => Data.byId('requirements', a.reqId)?.brandId));
      if (brands.size > 1) out.push({ key: 'CFG|MULTI|' + e.id, severity: 'WARN', type: 'MULTI_BRAND', empId: e.id, message: `${e.name} is primary on ${brands.size} brands at once; check workload overlap.` });
    }
    return out;
  }

  // ---- roster checks ----
  function coverageIssues(roster) {
    const out = [];
    for (const d of roster.dates) {
      const byBrand = {};
      for (const it of Engine.coverage(roster, d)) if (it.gap) (byBrand[it.brandId] ||= []).push(it);
      for (const [bid, items] of Object.entries(byBrand)) {
        const lines = new Set(), emps = new Set(); let cause = 'NO_STAFF';
        const order = ['LEAVE', 'WEEKLY_OFF', 'HOLIDAY', 'BACKUP_BUSY', 'NO_STAFF'], causes = [];
        for (const it of items) for (const a of Data.assigneesOf(it.reqId)) {
          const st = roster.status[a.empId]?.[d], tag = a.role === 'BACKUP' ? ' (backup)' : '';
          if (st === 'W' && a.role === 'BACKUP' && !it.backup.includes(a.empId)) { lines.add(`${nm(a.empId)}${tag} is working but already covering another brand`); causes.push('BACKUP_BUSY'); emps.add(a.empId); }
          else if (st && st !== 'W') { lines.add(`${nm(a.empId)}${tag} ${WHY[st]}`); causes.push(CAUSE[st]); emps.add(a.empId); }
        }
        cause = order.find(c => causes.includes(c)) || 'NO_STAFF';
        const detail = items.map(it => `${pnm(Data.byId('requirements', it.reqId).processId)} ${it.primary.length + it.backup.length}/${it.need}`).join(', ');
        out.push({ key: `GAP|${d}|${bid}`, severity: 'ERROR', type: 'COVERAGE_GAP', date: d, brandId: bid, reqIds: items.map(i => i.reqId), cause, empIds: [...emps],
          message: `${bnm(bid)} is short on ${fmt(d)} (${detail}): ${[...lines].join('; ') || 'no assigned employee available'}.` });
      }
    }
    return out;
  }

  function personIssues(roster) {
    const db = Data.load(), maxRun = db.rules.maxConsecutiveWorkDays ?? 6, out = [], wk = weeks(roster);
    for (const e of db.employees.filter(x => x.active !== false)) {
      const s = roster.status[e.id]; if (!s) continue;
      let run = 0, start = null;
      roster.dates.forEach((d, i) => {
        if (s[d] === 'W') { if (!run) start = d; run++; }
        if (s[d] !== 'W' || i === roster.dates.length - 1) {
          if (run > maxRun) out.push({ key: `MAXC|${e.id}|${start}`, severity: 'WARN', type: 'MAX_CONSECUTIVE', empId: e.id, date: start, message: `${e.name} works ${run} days in a row from ${fmt(start)} (limit ${maxRun}).` });
          if (s[d] !== 'W') run = 0;
        }
      });
      for (const w of wk) if (w.length >= 7 && !w.some(d => ['WO', 'L', 'C'].includes(s[d])))
        out.push({ key: `REST|${e.id}|${w[0]}`, severity: 'WARN', type: 'NO_WEEKLY_REST', empId: e.id, date: w[0], message: `${e.name} has no rest day in the week of ${fmt(w[0])}.` });
      const mine = (roster.placed || []).filter(k => k.startsWith(e.id + '|')), off = mine.filter(k => !(e.prefOff || []).includes(Data.dow(k.split('|')[1])));
      if (off.length) out.push({ key: 'PREF|' + e.id, severity: 'INFO', type: 'PREFERENCE', empId: e.id, message: `${e.name}: ${off.length} of ${mine.length} weekly offs are not on preferred days (coverage takes priority).` });
      const hw = roster.compOffsEarned?.[e.id] || 0;
      if (hw) out.push({ key: 'HOL|' + e.id, severity: 'INFO', type: 'HOLIDAY_WORK', empId: e.id, message: `${e.name} works ${hw} public holiday(s): ${hw} comp-off(s) owed.` });
    }
    return out;
  }

  const RANK = { ERROR: 0, WARN: 1, INFO: 2 };
  function validate(roster) {
    const issues = [...configIssues(), ...coverageIssues(roster), ...personIssues(roster)]
      .sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.date || '').localeCompare(b.date || ''));
    const counts = { ERROR: 0, WARN: 0, INFO: 0 }; issues.forEach(i => counts[i.severity]++);
    return { issues, counts, canPublish: counts.ERROR === 0 };
  }

  // ---- fix suggestions for a coverage gap (each verified by simulating the whole month) ----
  const totalGaps = r => Engine.gaps(r).reduce((n, g) => n + g.gap, 0);
  const sim = (roster, mut, extra = []) => {
    const t = { dates: roster.dates, status: clone(roster.status) }, db = Data.load(), n = db.assignments.length;
    db.assignments.push(...extra);
    try { mut(t); return totalGaps(t); } finally { db.assignments.length = n; }
  };

  function suggest(roster, issue) {
    if (issue.type !== 'COVERAGE_GAP') return [];
    const db = Data.load(), date = issue.date, base = totalGaps(roster), out = [], S = roster.status;
    const reqs = issue.reqIds.map(id => Data.byId('requirements', id));
    const frag = weeks(roster).find(w => w.includes(date));
    const assigned = [...new Set(reqs.flatMap(r => Data.assigneesOf(r.id).map(a => a.empId)))];
    for (const id of assigned) {
      const st = S[id][date];
      if (st === 'WO' && !roster.locked?.[id]?.[date]) {
        let best = null;
        for (const d2 of frag) if (d2 !== date && S[id][d2] === 'W') {
          const g = sim(roster, t => { t.status[id][date] = 'W'; t.status[id][d2] = 'WO'; });
          if (g < base && (!best || g < best.g)) best = { d2, g };
        }
        if (best) out.push({ kind: 'MOVE_WEEKLY_OFF', rank: 0, empId: id, from: date, to: best.d2, delta: best.g - base, text: `Move ${nm(id)}'s weekly off from ${fmt(date)} to ${fmt(best.d2)}.` });
        else { const g = sim(roster, t => { t.status[id][date] = 'W'; });
          if (g < base) out.push({ kind: 'WORK_ON_OFF', rank: 3, empId: id, date, delta: g - base, text: `Ask ${nm(id)} to work on the weekly off on ${fmt(date)} (comp-off owed).` }); }
      } else if (st === 'L' || st === 'C')
        out.push({ kind: 'DEFER_LEAVE', rank: 4, manual: true, empId: id, date, delta: 0, text: `Ask ${nm(id)} to reschedule the ${st === 'L' ? 'leave' : 'comp-off'} on ${fmt(date)} (needs manager approval).` });
    }
    const brand = Data.byId('brands', issue.brandId), cands = [];
    for (const e of db.employees) {
      if (e.active === false || assigned.includes(e.id)) continue;
      const st = S[e.id]?.[date];
      const busy = db.assignments.some(a => a.empId === e.id && a.role !== 'BACKUP' && Data.isOperating(Data.byId('requirements', a.reqId), date));
      if (st === 'WO' || (st === 'W' && !busy)) cands.push({ e, st, pri: (e.podId === brand.podId ? 0 : 2) + (e.role === 'FLOATER' ? 0 : e.role === 'LEAD' ? 2 : 1) + (st === 'WO' ? 3 : 0) });
    }
    cands.sort((a, b) => a.pri - b.pri).slice(0, 8).forEach(({ e, st }) => {
      const extra = issue.reqIds.map(r => ({ empId: e.id, reqId: r, role: 'BACKUP' }));
      const g = sim(roster, t => { t.status[e.id][date] = 'W'; }, extra);
      if (g < base) out.push({ kind: 'ADD_BACKUP', rank: st === 'WO' ? 2 : 1, empId: e.id, date, reqIds: issue.reqIds, wasOff: st === 'WO', delta: g - base,
        text: `Borrow ${e.name} (${e.role.toLowerCase()}, pod ${e.podId}) to cover ${brand.name} on ${fmt(date)}${st === 'WO' ? ' by working the weekly off (comp-off owed)' : ''}.` });
    });
    return out.sort((a, b) => a.rank - b.rank || a.delta - b.delta).slice(0, 6);
  }

  function applyFix(roster, f) {
    const comp = id => { roster.compOffsOwed ||= {}; roster.compOffsOwed[id] = (roster.compOffsOwed[id] || 0) + 1; };
    if (f.kind === 'MOVE_WEEKLY_OFF') { Engine.setStatus(roster, f.empId, f.from, 'W'); Engine.setStatus(roster, f.empId, f.to, 'WO'); }
    else if (f.kind === 'WORK_ON_OFF') { Engine.setStatus(roster, f.empId, f.date, 'W'); comp(f.empId); }
    else if (f.kind === 'ADD_BACKUP') {
      f.reqIds.forEach(r => { if (!Data.assigneesOf(r).some(a => a.empId === f.empId)) Data.upsert('assignments', { empId: f.empId, reqId: r, role: 'BACKUP' }); });
      if (f.wasOff) { Engine.setStatus(roster, f.empId, f.date, 'W'); comp(f.empId); }
    } else return false;
    return roster;
  }

  // ---- manual-edit validation: what breaks / gets fixed if this cell changes? ----
  function checkChange(roster, empId, date, code) {
    const before = validate(roster), tmp = clone(roster);
    Engine.setStatus(tmp, empId, date, code);
    const after = validate(tmp), bk = new Set(before.issues.map(i => i.key)), ak = new Set(after.issues.map(i => i.key));
    const introduced = after.issues.filter(i => !bk.has(i.key) && i.severity !== 'INFO'), resolved = before.issues.filter(i => !ak.has(i.key) && i.severity !== 'INFO');
    const brands = [...new Set(introduced.filter(i => i.type === 'COVERAGE_GAP').map(i => i.brandId))];
    return { ok: !introduced.some(i => i.severity === 'ERROR'), introduced, resolved, brandsAffected: brands.map(bnm),
      errorsBefore: before.counts.ERROR, errorsAfter: after.counts.ERROR,
      summary: introduced.length ? `This change creates ${introduced.length} issue(s)${brands.length > 1 ? ' across ' + brands.length + ' brands (' + brands.map(bnm).join(', ') + ')' : ''}.` : 'No new issues.' };
  }

  return { validate, suggest, applyFix, checkChange };
})();
if (typeof module !== 'undefined') { global.Data = require('./data.js'); global.Engine = require('./engine.js'); module.exports = Validator; }
