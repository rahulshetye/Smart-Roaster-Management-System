/* engine.js - deterministic roster generator + shared coverage calc. Global: Engine (needs Data)
 * Status codes per employee/day: W work, WO weekly off, PH public holiday off, L leave, C comp-off.
 * Hard constraints (cost 1000/gap): minimum coverage per requirement/day.
 * Soft (small costs): preferred off day, max consecutive days, spreading offs, stability vs old roster.
 * Rest rules: natural off (brand closed), leave and comp-off count as the week's rest; PH does not.
 * Backups count only when a primary is short; a backup covers max rules.backupMaxBrandsPerDay brands/day.
 */
const Engine = (() => {
  const REST = new Set(['WO', 'L', 'C']);
  const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

  function makeCtx(db) {
    const byReq = new Map();
    db.assignments.forEach(a => { if (!byReq.has(a.reqId)) byReq.set(a.reqId, []); byReq.get(a.reqId).push(a); });
    return { db, byReq, cap: db.rules.backupMaxBrandsPerDay ?? 1 };
  }

  // coverage of every requirement on one date -> [{reqId, brandId, need, primary[], backup[], gap}]
  function cov(ctx, status, date) {
    const res = [], used = new Map(), works = id => status[id]?.[date] === 'W';
    for (const r of ctx.db.requirements) {
      const need = Data.required(r, date);
      if (!need) continue;
      const prim = (ctx.byReq.get(r.id) || []).filter(a => a.role !== 'BACKUP' && works(a.empId)).map(a => a.empId);
      res.push({ reqId: r.id, brandId: r.brandId, need, primary: prim, backup: [], gap: Math.max(0, need - prim.length) });
    }
    for (const it of res) {
      for (const a of ctx.byReq.get(it.reqId) || []) {
        if (!it.gap) break;
        if (a.role !== 'BACKUP' || !works(a.empId)) continue;
        const s = used.get(a.empId) || new Set();
        if (!s.has(it.brandId) && s.size >= ctx.cap) continue;
        s.add(it.brandId); used.set(a.empId, s); it.backup.push(a.empId); it.gap--;
      }
    }
    return res;
  }

  function generate(year, month, opts = {}) {
    const db = Data.load(), ctx = makeCtx(db), dates = Data.monthDates(year, month);
    const ws = db.rules.weekStartsOn ?? 1, perWeek = db.rules.weeklyOffsPerWeek ?? 1, maxRun = db.rules.maxConsecutiveWorkDays ?? 6;
    const locked = opts.locked || {}, base = opts.baseline?.status || {};
    const emps = db.employees.filter(e => e.active !== false);
    const reqOf = id => db.requirements.find(r => r.id === id);
    const prim = new Map(emps.map(e => [e.id, db.assignments.filter(a => a.empId === e.id && a.role !== 'BACKUP').map(a => reqOf(a.reqId)).filter(Boolean)]));
    const peers = new Map(emps.map(e => {
      const mine = new Set(db.assignments.filter(a => a.empId === e.id).map(a => a.reqId));
      return [e.id, [...new Set(db.assignments.filter(a => mine.has(a.reqId) && a.empId !== e.id).map(a => a.empId))]];
    }));

    // 1) initial status: leave / holiday / natural off / working
    const status = {};
    for (const e of emps) {
      const s = status[e.id] = {}, rs = prim.get(e.id);
      // floaters (no primary work) work holidays when a brand they back up operates
      const hrs = rs.length ? rs : db.assignments.filter(a => a.empId === e.id).map(a => reqOf(a.reqId)).filter(Boolean);
      for (const d of dates) {
        const lv = Data.leaveOf(e.id, d), operates = rs.some(r => Data.isOperating(r, d));
        if (lv) s[d] = lv.type === 'COMPOFF' ? 'C' : 'L';
        else if (Data.holidayOf(d)) s[d] = hrs.some(r => Data.isOperating(r, d)) ? 'W' : 'PH';
        else if (e.role === 'LEAD' ? Data.dow(d) === 0 : rs.length && !operates) s[d] = 'WO';
        else s[d] = 'W';
        if (locked[e.id]?.[d]) s[d] = locked[e.id][d];
      }
    }
    const frags = {}, fragOf = {};
    dates.forEach(d => (frags[shift(d, -((Data.dow(d) - ws + 7) % 7))] ||= []).push(d));
    Object.values(frags).forEach(f => f.forEach(d => (fragOf[d] = f)));
    const gapsOn = d => cov(ctx, status, d).reduce((n, x) => n + x.gap, 0);
    const placed = new Set(), load = {};

    // 2) place weekly offs week by week (agents, then floaters, then leads)
    const rank = e => (e.role === 'LEAD' ? 2 : e.role === 'FLOATER' ? 1 : 0) * 10 + (prim.get(e.id).every(r => r.calendar === 'SUNHOL') ? 1 : 0);
    const order = [...emps].sort((a, b) => rank(a) - rank(b));
    for (const frag of Object.values(frags)) {
      for (const e of order) {
        const s = status[e.id];
        let n = Math.round(frag.length * perWeek / 7) - frag.filter(d => REST.has(s[d])).length;
        while (n-- > 0) {
          const cand = frag.filter(d => s[d] === 'W' && !locked[e.id]?.[d]);
          if (!cand.length) break;
          let best = null, bc = Infinity;
          for (const d of cand) {
            const b = gapsOn(d); s[d] = 'WO'; const a = gapsOn(d); s[d] = 'W';
            let run = 0; for (let i = dates.indexOf(d) - 1; i >= 0 && s[dates[i]] === 'W'; i--) run++;
            const c = 1000 * (a - b) + ((e.prefOff || []).includes(Data.dow(d)) ? 0 : 6) + (run > maxRun ? 300 + 100 * (run - maxRun) : 0)
              + 4 * peers.get(e.id).filter(p => status[p][d] === 'WO').length + 0.5 * (load[d] || 0)
              - (base[e.id]?.[d] === 'WO' ? 25 : 0);
            if (c < bc) { bc = c; best = d; }
          }
          s[best] = 'WO'; placed.add(e.id + '|' + best); load[best] = (load[best] || 0) + 1;
        }
      }
    }

    // 3) repair: move a placed weekly off within its week if that reduces coverage gaps
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const d of dates) {
        for (const g of cov(ctx, status, d).filter(x => x.gap)) {
          for (const a of ctx.byReq.get(g.reqId) || []) {
            const k = a.empId + '|' + d, s = status[a.empId];
            if (!placed.has(k) || s[d] !== 'WO') continue;
            let best = null, gain = 0;
            for (const d2 of fragOf[d]) {
              if (d2 === d || s[d2] !== 'W' || locked[a.empId]?.[d2]) continue;
              const before = gapsOn(d) + gapsOn(d2);
              s[d] = 'W'; s[d2] = 'WO';
              const after = gapsOn(d) + gapsOn(d2);
              s[d] = 'WO'; s[d2] = 'W';
              if (before - after > gain) { gain = before - after; best = d2; }
            }
            if (best) { s[d] = 'W'; s[best] = 'WO'; placed.delete(k); placed.add(a.empId + '|' + best); moved = true; break; }
          }
        }
      }
      if (!moved) break;
    }

    // 4) comp-offs earned for working public holidays on a brand that operates that day
    const compOffsEarned = {};
    for (const e of emps) {
      compOffsEarned[e.id] = dates.filter(d => Data.holidayOf(d) && status[e.id][d] === 'W' && prim.get(e.id).some(r => Data.isOperating(r, d))).length;
    }
    return { year, month, dates, status, placed: [...placed], locked, compOffsEarned, generatedAt: new Date().toISOString() };
  }

  const coverage = (roster, date) => cov(makeCtx(Data.load()), roster.status, date);
  // all coverage gaps in the month: [{date, reqId, brandId, need, have, gap}]
  const gaps = roster => {
    const ctx = makeCtx(Data.load()), out = [];
    for (const d of roster.dates) for (const x of cov(ctx, roster.status, d))
      if (x.gap) out.push({ date: d, reqId: x.reqId, brandId: x.brandId, need: x.need, have: x.primary.length + x.backup.length, gap: x.gap });
    return out;
  };
  // manual edit: set a cell and lock it so regeneration keeps it
  const setStatus = (roster, empId, date, code) => {
    roster.status[empId][date] = code;
    (roster.locked[empId] ||= {})[date] = code;
    roster.placed = roster.placed.filter(k => k !== empId + '|' + date);
    return roster;
  };
  const unlock = (roster, empId, date) => { if (roster.locked[empId]) delete roster.locked[empId][date]; return roster; };
  // re-run after leave/availability/rule changes: keeps locked cells, prefers previous off days (minimal churn)
  const regenerate = roster => generate(roster.year, roster.month, { locked: roster.locked, baseline: roster });
  const store = roster => { const db = Data.load(); (db.rosters ||= {})[roster.year + '-' + roster.month] = roster; Data.save(); return roster; };
  const getStored = (y, m) => Data.load().rosters?.[y + '-' + m] || null;

  return { generate, regenerate, coverage, gaps, setStatus, unlock, store, getStored };
})();
if (typeof module !== 'undefined') { global.Data = require('./data.js'); module.exports = Engine; }
