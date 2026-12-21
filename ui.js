/* ui.js - rendering and interaction. Needs Data, Engine, Validator. */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const D = () => Data.load();
const CODE = { W: 'Work', WO: 'Weekly off', PH: 'Public holiday', L: 'Leave', C: 'Comp-off' };
const VIEWS = [['company', 'Company'], ['pod', 'Pod'], ['brand', 'Brand'], ['process', 'Process'], ['employee', 'Employee'], ['issues', 'Conflicts'], ['team', 'Team & Rules']];
const S = { y: 2027, m: 1, roster: null, report: null, cov: {}, bk: {}, view: 'company', sel: {}, filter: 'ALL', open: null, sug: {}, edit: null, openEd: {}, stale: false };
const fmt = d => new Date(d + 'T00:00:00Z').toUTCString().slice(0, 11);
const dn = d => ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][Data.dow(d)];
const nameOf = (c, id) => Data.byId(c, id)?.name ?? id;
const reqLabel = id => { const r = Data.byId('requirements', id); return r ? `${nameOf('brands', r.brandId)} · ${r.processId}` : id; };
const uniq = a => [...new Set(a)];

// ---------- state ----------
function analyse() {
  const r = S.roster; S.cov = {}; S.bk = {};
  r.dates.forEach(d => {
    const items = Engine.coverage(r, d); S.cov[d] = items; S.bk[d] = {};
    items.forEach(it => it.backup.forEach(id => (S.bk[d][id] ||= new Set()).add(nameOf('brands', it.brandId))));
  });
  S.report = Validator.validate(r);
}
function refresh() { analyse(); chrome(); view(); $('#stale').hidden = !S.stale; }
function loadMonth() {
  [S.y, S.m] = $('#month').value.split('-').map(Number);
  S.note = null; S.roster = Engine.getStored(S.y, S.m) || Engine.store(Engine.generate(S.y, S.m));
  refresh();
}
const hasLocks = () => Object.values(S.roster.locked || {}).some(o => Object.keys(o).length);

function chrome() {
  const c = S.report.counts;
  $('#tabs').innerHTML = VIEWS.map(([k, t]) => `<button data-view="${k}" class="${S.view === k ? 'on' : ''}">${t}${k === 'issues' ? ` <span class="pill">${c.ERROR}</span>` : ''}</button>`).join('');
  $('#bar').innerHTML = `<span class="b err">${c.ERROR} errors</span><span class="b warn">${c.WARN} warnings</span><span class="b info">${c.INFO} notes</span>`
    + `<button id="pub" class="pri" ${S.report.canPublish ? '' : 'disabled'} title="${S.report.canPublish ? '' : 'Fix coverage errors first'}">Publish roster</button>`
    + (S.roster.published ? `<span class="b info">Published${S.roster.modified ? ' · changed since' : ''}</span>` : '<span class="b warn">Draft</span>')
    + Object.entries(CODE).map(([k, t]) => `<span class="lg c-${k}">${k} ${t}</span>`).join('') + '<span class="lg cov">brand = backup cover</span><span class="lg lock">manual</span>';
}

// ---------- grid ----------
function sel(key, opts) {
  if (!S.sel[key] || !opts.some(o => o[0] === S.sel[key])) S.sel[key] = opts[0]?.[0];
  return `<select data-sel="${key}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === S.sel[key] ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}
function grid(groups, covReqs = [], totals = false) {
  const r = S.roster, ds = r.dates, hol = d => Data.holidayOf(d);
  let h = '<div class="scroll"><table class="grid"><thead><tr><th class="n">Employee</th>' + ds.map(d => `<th class="${Data.dow(d) === 0 ? 'sun' : ''} ${hol(d) ? 'hol' : ''}" title="${esc(hol(d)?.name || '')}">${d.slice(8)}<br><small>${dn(d)}</small></th>`).join('') + '<th>Wk</th></tr></thead><tbody>';
  if (totals) h += '<tr class="covrow"><td class="n">Coverage gaps (all brands)</td>' + ds.map(d => { const g = S.cov[d].reduce((n, x) => n + x.gap, 0); return `<td class="${g ? 'bad' : 'ok'}">${g || '✓'}</td>`; }).join('') + '<td></td></tr>';
  covReqs.forEach(id => {
    h += `<tr class="covrow"><td class="n">${esc(reqLabel(id))}</td>` + ds.map(d => {
      const it = S.cov[d].find(x => x.reqId === id);
      if (!it) return '<td class="na">·</td>';
      const have = it.primary.length + it.backup.length;
      return `<td class="${it.gap ? 'bad' : 'ok'}" title="${esc([...it.primary, ...it.backup].map(e => nameOf('employees', e)).join(', ') || 'nobody')}">${have}/${it.need}</td>`;
    }).join('') + '<td></td></tr>';
  });
  groups.forEach(g => {
    if (g.title) h += `<tr class="grp"><td colspan="${ds.length + 2}">${esc(g.title)}</td></tr>`;
    g.ids.forEach(id => {
      const e = Data.byId('employees', id); if (!e) return;
      const s = r.status[id] || {};
      h += `<tr><td class="n"><a data-emp="${id}">${esc(e.name)}</a> <small>${e.role.toLowerCase()}</small></td>` + ds.map(d => {
        const c = s[d], b = S.bk[d]?.[id], lock = r.locked?.[id]?.[d];
        const txt = c === 'W' && b ? [...b][0].slice(0, 3) : (c || '·');
        return `<td data-e="${id}" data-d="${d}" class="c-${c || 'NA'} ${c === 'W' && b ? 'cov' : ''} ${lock ? 'lock' : ''}" title="${esc(e.name + ' · ' + fmt(d) + ' · ' + (CODE[c] || 'not rostered') + (b ? ' · covering ' + [...b].join(', ') : ''))}">${esc(txt)}</td>`;
      }).join('') + `<td>${ds.filter(d => s[d] === 'W').length}</td></tr>`;
    });
  });
  return h + '</tbody></table></div>';
}

// ---------- views ----------
const empsOf = pid => D().employees.filter(e => e.podId === pid && e.active !== false).sort((a, b) => (a.role === 'LEAD' ? 0 : 1) - (b.role === 'LEAD' ? 0 : 1)).map(e => e.id);
const assignedTo = reqs => uniq(D().assignments.filter(a => reqs.includes(a.reqId)).map(a => a.empId));

function view() {
  const v = S.view, db = D(), el = $('#main');
  if (v === 'company') el.innerHTML = grid(db.pods.map(p => ({ title: `Pod ${p.name} · lead ${nameOf('employees', p.leadId)}`, ids: empsOf(p.id) })), [], true);
  else if (v === 'pod') {
    const row = sel('pod', db.pods.map(p => [p.id, `${p.name} (lead ${nameOf('employees', p.leadId)})`]));
    const bids = db.brands.filter(b => b.podId === S.sel.pod).map(b => b.id);
    el.innerHTML = `<div class="row">Pod ${row}</div>` + grid([{ title: '', ids: empsOf(S.sel.pod) }], db.requirements.filter(r => bids.includes(r.brandId)).map(r => r.id), true);
  } else if (v === 'brand') {
    const row = sel('brand', db.brands.map(b => [b.id, b.name])), reqs = db.requirements.filter(r => r.brandId === S.sel.brand);
    const info = reqs.map(r => `<div><b>${esc(r.processId)}</b> · ${esc(Data.CAL[r.calendar])} · min ${r.min}${Object.keys(r.minByDow || {}).length ? ' (weekday overrides ' + esc(JSON.stringify(r.minByDow)) + ')' : ''}: ${Data.assigneesOf(r.id).map(a => `<a data-emp="${a.empId}">${esc(nameOf('employees', a.empId))}</a> <small>${a.role.toLowerCase()}</small>`).join(', ') || '<span class="bad">no one assigned</span>'}</div>`).join('');
    el.innerHTML = `<div class="row">Brand ${row} <small>pod ${esc(nameOf('pods', Data.byId('brands', S.sel.brand)?.podId))}</small></div><div class="card">${info}</div>` + grid([{ title: '', ids: assignedTo(reqs.map(r => r.id)) }], reqs.map(r => r.id));
  } else if (v === 'process') {
    const row = sel('process', db.processes.map(p => [p.id, `${p.id} · ${p.name}`])), reqs = db.requirements.filter(r => r.processId === S.sel.process).map(r => r.id);
    el.innerHTML = `<div class="row">Process ${row}</div>` + grid([{ title: '', ids: assignedTo(reqs) }], reqs);
  } else if (v === 'employee') employeeView(el, db);
  else if (v === 'issues') issuesView(el);
  else teamView(el);
}

function employeeView(el, db) {
  const row = sel('emp', db.employees.map(e => [e.id, e.name])), e = Data.byId('employees', S.sel.emp), r = S.roster, s = r.status[e.id] || {};
  const cnt = c => r.dates.filter(d => s[d] === c).length;
  const first = r.dates[0], off = (Data.dow(first) + 6) % 7;
  const cal = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(x => `<div class="h">${x}</div>`).join('') + '<div style="visibility:hidden"></div>'.repeat(off)
    + r.dates.map(d => `<div data-e="${e.id}" data-d="${d}" class="c-${s[d] || 'NA'} ${r.locked?.[e.id]?.[d] ? 'lock' : ''}" style="cursor:pointer"><b>${+d.slice(8)}</b><br>${CODE[s[d]] || '·'}${Data.holidayOf(d) ? '<br><small>' + esc(Data.holidayOf(d).name) + '</small>' : ''}</div>`).join('');
  const asg = Data.assignmentsOfEmp(e.id).map(a => `${esc(reqLabel(a.reqId))} <small>${a.role.toLowerCase()}</small>`).join('<br>') || 'No assignments';
  const lv = D().leaves.filter(l => l.empId === e.id).map(l => `${fmt(l.date)} ${l.type.toLowerCase()} (${l.status.toLowerCase()})`).join('<br>') || 'None';
  el.innerHTML = `<div class="row">Employee ${row}<span class="b info">${esc(e.role)} · pod ${esc(nameOf('pods', e.podId))} · ${esc(e.shift)} shift</span></div>
    <div class="card">Working <b>${cnt('W')}</b> · weekly off <b>${cnt('WO')}</b> · public holiday <b>${cnt('PH')}</b> · leave <b>${cnt('L')}</b> · comp-off <b>${cnt('C')}</b> · comp-offs earned <b>${r.compOffsEarned?.[e.id] || 0}</b><br><small>Preferred off days: ${(e.prefOff || []).map(x => dn2(x)).join(', ') || 'none'}</small></div>
    <div class="row" style="align-items:flex-start"><div class="card"><b>Assignments</b><br>${asg}<br><br><b>Leaves</b><br>${lv}</div><div class="cal">${cal}</div></div>`;
}
const dn2 = n => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][n];

function issuesView(el) {
  const iss = S.report.issues.filter(i => S.filter === 'ALL' || i.severity === S.filter);
  const f = ['ALL', 'ERROR', 'WARN', 'INFO'].map(k => `<button data-filter="${k}" class="${S.filter === k ? 'pri' : ''}">${k}</button>`).join(' ');
  el.innerHTML = (S.note || '') + `<div class="row">${f}<small>${S.report.canPublish ? 'No mandatory conflicts: roster can be published.' : 'Mandatory coverage conflicts must be resolved or accepted before publishing.'}</small></div><ul class="issues">`
    + (iss.map(i => {
      let sug = '';
      if (S.open === i.key) {
        const list = S.sug[i.key] = Validator.suggest(S.roster, i);
        sug = `<div class="sug">${list.length ? list.map((f, n) => `<div><span>${esc(f.text)} <small>${f.delta ? 'gaps ' + f.delta : ''}</small></span>${f.manual ? '' : `<button data-apply="${esc(i.key)}|${n}">Apply</button>`}</div>`).join('') : 'No automatic resolution found: add staff or relax the requirement.'}</div>`;
      }
      return `<li class="${i.severity}"><b>${i.severity}</b> · ${esc(i.type.replace(/_/g, ' ').toLowerCase())}${i.cause ? ' · cause: ' + esc(i.cause.replace('_', ' ').toLowerCase()) : ''}<br>${esc(i.message)}${i.type === 'COVERAGE_GAP' ? `<br><button data-sug="${esc(i.key)}">${S.open === i.key ? 'Hide' : 'Suggest fixes'}</button>` : ''}${sug}</li>`;
    }).join('') || '<li class="INFO">Nothing to show.</li>') + '</ul>';
}

// ---------- team & rules editor ----------
const SCHEMA = {
  employees: { title: 'Employees', cols: [['name', 'text'], ['podId', 'pod'], ['role', ['AGENT', 'LEAD', 'FLOATER']], ['shift', ['Morning', 'General', 'Evening']], ['prefOff', 'days'], ['active', 'bool']], blank: () => ({ name: 'New employee', podId: D().pods[0]?.id, role: 'AGENT', shift: 'General', prefOff: [], active: true }) },
  pods: { title: 'Pods', cols: [['name', 'text'], ['leadId', 'emp']], blank: () => ({ name: 'New pod', leadId: D().employees[0]?.id }) },
  brands: { title: 'Brands', cols: [['name', 'text'], ['podId', 'pod']], blank: () => ({ name: 'New brand', podId: D().pods[0]?.id }) },
  requirements: { title: 'Brand-process rules (calendar & minimum staff)', cols: [['brandId', 'brand'], ['processId', 'process'], ['calendar', 'cal'], ['min', 'num'], ['minByDow', 'map'], ['minByDate', 'map']], blank: () => ({ brandId: D().brands[0]?.id, processId: D().processes[0]?.id, calendar: 'SUNHOL', min: 1, minByDow: {}, minByDate: {} }) },
  assignments: { title: 'Assignments (employee → brand-process)', cols: [['empId', 'emp'], ['reqId', 'req'], ['role', ['PRIMARY', 'BACKUP']]], blank: () => ({ empId: D().employees[0]?.id, reqId: D().requirements[0]?.id, role: 'PRIMARY' }) },
  leaves: { title: 'Leaves & comp-offs', cols: [['empId', 'emp'], ['date', 'date'], ['type', ['LEAVE', 'COMPOFF']], ['status', ['APPROVED', 'PENDING']]], blank: () => ({ empId: D().employees[0]?.id, date: `${S.y}-${Data.pad(S.m)}-01`, type: 'LEAVE', status: 'APPROVED' }) },
};
function opts(t) {
  const db = D();
  if (t === 'pod') return db.pods.map(p => [p.id, p.name]);
  if (t === 'brand') return db.brands.map(b => [b.id, b.name]);
  if (t === 'process') return db.processes.map(p => [p.id, p.id + ' · ' + p.name]);
  if (t === 'emp') return db.employees.map(e => [e.id, e.name]);
  if (t === 'req') return db.requirements.map(r => [r.id, reqLabel(r.id)]);
  if (t === 'cal') return Object.entries(Data.CAL).map(([k, v]) => [k, k + ' · ' + v]);
  return Array.isArray(t) ? t.map(x => [x, x]) : null;
}
function field(c, o, k, t) {
  const at = `data-c="${c}" data-id="${esc(o.id)}" data-k="${k}" data-t="${Array.isArray(t) ? 'sel' : t}"`, o2 = opts(t);
  if (o2) return `<select ${at}>${o2.map(([v, l]) => `<option value="${esc(v)}" ${v === o[k] ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  if (t === 'bool') return `<input type="checkbox" ${at} ${o[k] ? 'checked' : ''}>`;
  if (t === 'num') return `<input type="number" min="0" ${at} value="${esc(o[k])}">`;
  if (t === 'date') return `<input type="date" ${at} value="${esc(o[k])}">`;
  if (t === 'days') return `<input ${at} value="${esc((o[k] || []).join(','))}" title="0=Sun … 6=Sat">`;
  if (t === 'map') return `<input ${at} value="${esc(Object.entries(o[k] || {}).map(([a, b]) => a + ':' + b).join(', '))}" title="${k === 'minByDow' ? 'weekday:min e.g. 0:1, 6:1' : 'date:min e.g. 2027-01-10:2'}">`;
  return `<input ${at} value="${esc(o[k])}">`;
}
function editor(c) {
  const sc = SCHEMA[c], rows = D()[c];
  return `<details data-ed="${c}" ${S.openEd[c] ? 'open' : ''}><summary>${sc.title} (${rows.length})</summary><table class="ed"><tr>${sc.cols.map(([k]) => `<th>${k}</th>`).join('')}<th></th></tr>`
    + rows.map(o => `<tr>${sc.cols.map(([k, t]) => `<td>${field(c, o, k, t)}</td>`).join('')}<td><button class="x" data-del="${c}|${esc(o.id)}">✕</button></td></tr>`).join('')
    + `</table><button data-add="${c}">+ Add</button></details>`;
}
function teamView(el) {
  const db = D(), r = db.rules;
  const rules = [['weeklyOffsPerWeek', 'Weekly offs per week'], ['maxConsecutiveWorkDays', 'Max consecutive work days'], ['backupMaxBrandsPerDay', 'Brands a backup can cover per day'], ['weekStartsOn', 'Week starts on (0=Sun, 1=Mon)']]
    .map(([k, l]) => `<label>${l} <input type="number" min="0" style="width:64px" data-rule="${k}" value="${r[k]}"></label>`).join(' ');
  const hol = `<details data-ed="holidays" ${S.openEd.holidays ? 'open' : ''}><summary>Public holidays (${db.holidays.length})</summary><table class="ed"><tr><th>date</th><th>name</th><th></th></tr>`
    + db.holidays.map((h, i) => `<tr><td><input type="date" data-hol="${i}" data-k="date" value="${esc(h.date)}"></td><td><input data-hol="${i}" data-k="name" value="${esc(h.name)}"></td><td><button class="x" data-delhol="${i}">✕</button></td></tr>`).join('')
    + '</table><button data-addhol>+ Add</button></details>';
  el.innerHTML = '<div class="card"><b>Rules</b><br><div class="row">' + rules + '</div><small>Edits save instantly. Press Regenerate afterwards to rebuild the roster (manual edits are kept).</small></div>'
    + Object.keys(SCHEMA).map(editor).join('') + hol;
}
const touch = () => { S.stale = true; $('#stale').hidden = false; };

// ---------- modal: edit one cell with impact check ----------
function modal(html) { $('#modal').innerHTML = `<div class="box">${html}</div>`; $('#modal').hidden = false; }
const closeModal = () => { $('#modal').hidden = true; S.edit = null; };
function editCell(id, d) {
  const r = S.roster, cur = r.status[id]?.[d], locked = r.locked?.[id]?.[d];
  S.edit = { id, d };
  modal(`<h3>${esc(nameOf('employees', id))} · ${fmt(d)}</h3><p>Now: <b>${CODE[cur] || 'not rostered'}</b>${locked ? ' (manual edit)' : ''}${Data.holidayOf(d) ? ' · ' + esc(Data.holidayOf(d).name) : ''}</p>
    <div class="btns">${Object.entries(CODE).map(([c, t]) => `<button data-set="${c}" ${c === cur ? 'disabled' : ''}>${t}</button>`).join('')}${locked ? '<button data-unlock>Remove manual lock</button>' : ''}<button data-close>Close</button></div><div id="chg"></div>`);
}

// ---------- change demo (leave after generation) ----------
function demoPanel() {
  const agents = D().employees.filter(e => e.role !== 'LEAD');
  modal(`<h3>Change after generation</h3><p>Add an approved leave to the current roster. The roster is regenerated with minimal changes, gaps are flagged and fixes suggested.</p>
    <div class="row"><select id="d-emp">${agents.map(e => `<option value="${e.id}" ${e.name === 'Kavya Menon' ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
    <input type="date" id="d-date" value="${S.y}-${Data.pad(S.m)}-20"><select id="d-type"><option value="LEAVE">Leave</option><option value="COMPOFF">Comp-off</option></select></div>
    <div class="btns"><button data-run class="pri">Apply change &amp; regenerate</button><button data-scn>Scenario: two sole-agent brands share one backup</button><button data-close>Close</button></div>`);
}
function runChange(empIds, date, type) {
  const beforeKeys = new Set(S.report.issues.map(i => i.key)), before = S.report.counts.ERROR, old = JSON.parse(JSON.stringify(S.roster.status));
  const wasPub = S.roster.published;
  empIds.forEach(id => Data.upsert('leaves', { empId: id, date, type, status: 'APPROVED' }));
  S.roster = Engine.regenerate(S.roster);
  if (wasPub) { S.roster.published = wasPub; S.roster.modified = true; }
  Engine.store(S.roster); analyse();
  const moved = new Set();
  let changed = 0;
  Object.keys(S.roster.status).forEach(id => S.roster.dates.forEach(d => {
    if (S.roster.status[id][d] !== old[id]?.[d] && !(empIds.includes(id) && d === date)) { changed++; moved.add(Data.byId('employees', id)?.podId); }
  }));
  const gaps = S.report.issues.filter(i => i.type === 'COVERAGE_GAP' && !beforeKeys.has(i.key));
  const leads = uniq([...moved].map(p => nameOf('employees', Data.byId('pods', p)?.leadId)));
  S.note = `<div class="card"><b>Change applied:</b> ${type === 'LEAVE' ? 'leave' : 'comp-off'} for ${esc(empIds.map(i => nameOf('employees', i)).join(' and '))} on ${fmt(date)}. Roster regenerated keeping manual edits and previous off days: <b>${changed}</b> other cell(s) changed. Errors ${before} → <b>${S.report.counts.ERROR}</b>. `
    + (gaps.length ? `<span class="bad">${gaps.length} new coverage gap(s) flagged below with suggested fixes.</span>` : '<span class="okmsg">No new gap: remaining staff absorb the change.</span>')
    + (wasPub ? `<br>Published roster changed: notify ${esc(leads.join(', ') || 'pod leads')}.` : '') + '</div>';
  S.view = 'issues'; S.filter = 'ERROR'; S.open = gaps[0]?.key || null; refresh();
}

// ---------- CSV export ----------
const csvCell = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
function rosterRows() {
  const r = S.roster, rows = [['Employee', 'Pod', 'Role', 'Brands', ...r.dates]];
  D().employees.filter(e => e.active !== false).forEach(e => {
    const brands = uniq(Data.assignmentsOfEmp(e.id).map(a => nameOf('brands', Data.byId('requirements', a.reqId)?.brandId))).join(' / ');
    rows.push([e.name, nameOf('pods', e.podId), e.role, brands, ...r.dates.map(d => { const c = r.status[e.id]?.[d] || ''; const b = S.bk[d]?.[e.id]; return c === 'W' && b ? `W (backup: ${[...b].join('/')})` : c; })]);
  });
  return rows;
}
const issueRows = () => [['Severity', 'Type', 'Date', 'Message'], ...S.report.issues.map(i => [i.severity, i.type, i.date || '', i.message])];
function download(name, rows) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv' }));
  a.download = name; a.click();
}

// ---------- events ----------
document.addEventListener('click', ev => {
  const t = ev.target, q = s => t.closest(s);
  let el;
  if ((el = q('[data-view]'))) { S.view = el.dataset.view; refresh(); }
  else if ((el = q('[data-emp]'))) { S.sel.emp = el.dataset.emp; S.view = 'employee'; refresh(); }
  else if ((el = q('td[data-e],div[data-e]'))) editCell(el.dataset.e, el.dataset.d);
  else if ((el = q('[data-filter]'))) { S.filter = el.dataset.filter; view(); }
  else if ((el = q('[data-sug]'))) { S.open = S.open === el.dataset.sug ? null : el.dataset.sug; view(); }
  else if ((el = q('[data-apply]')) && !el.closest('#modal')) {
    const a = el.dataset.apply, i = a.lastIndexOf('|'), fix = S.sug[a.slice(0, i)]?.[+a.slice(i + 1)];
    if (fix) { Validator.applyFix(S.roster, fix); Engine.store(S.roster); S.open = null; refresh(); }
  }
  else if (t.id === 'pub') { S.roster.published = new Date().toISOString(); S.roster.modified = false; Engine.store(S.roster); refresh(); }
  else if ((el = q('[data-add]'))) { Data.upsert(el.dataset.add, SCHEMA[el.dataset.add].blank()); S.openEd[el.dataset.add] = true; touch(); view(); }
  else if ((el = q('[data-del]'))) { const [c, id] = el.dataset.del.split('|'); Data.remove(c, id); touch(); view(); }
  else if (q('[data-addhol]')) { D().holidays.push({ date: `${S.y}-${Data.pad(S.m)}-01`, name: 'New holiday' }); Data.save(); S.openEd.holidays = true; touch(); view(); }
  else if ((el = q('[data-delhol]'))) { D().holidays.splice(+el.dataset.delhol, 1); Data.save(); touch(); view(); }
  else if (t.id === 'gen') { if (!hasLocks() || confirm('Generate from scratch and discard manual edits? (Use Regenerate to keep them)')) { S.roster = Engine.store(Engine.generate(S.y, S.m)); S.stale = false; S.note = null; refresh(); } }
  else if (t.id === 'demo') demoPanel();
  else if (t.id === 'csv1') download(`roster-${S.y}-${Data.pad(S.m)}.csv`, rosterRows());
  else if (t.id === 'csv2') download(`issues-${S.y}-${Data.pad(S.m)}.csv`, issueRows());
  else if (t.id === 'regen') { S.roster = Engine.store(Engine.regenerate(S.roster)); S.stale = false; refresh(); }
  else if (t.id === 'reset') { if (confirm('Reset all data to the sample dataset?')) { Data.reset(); S.stale = false; S.sel = {}; loadMonth(); } }
  else if (q('#modal')) {
    if (q('[data-run]')) { const id = $('#d-emp').value, d = $('#d-date').value, ty = $('#d-type').value; closeModal(); if (d) runChange([id], d, ty); }
    else if (q('[data-scn]')) { const ids = ['Kavya Menon', 'Aditya Kulkarni'].map(n => D().employees.find(e => e.name === n)?.id).filter(Boolean); closeModal(); if (ids.length) runChange(ids, `${S.y}-${Data.pad(S.m)}-20`, 'LEAVE'); }
    else if ((el = q('[data-set]'))) {
      const code = el.dataset.set, res = Validator.checkChange(S.roster, S.edit.id, S.edit.d, code); S.edit.code = code;
      $('#chg').innerHTML = `<p class="${res.ok ? 'okmsg' : 'bad'}">${esc(res.summary)}${res.resolved.length ? ` Resolves ${res.resolved.length} issue(s).` : ''}</p><ul>${res.introduced.slice(0, 5).map(i => `<li>${esc(i.message)}</li>`).join('')}</ul><button data-go class="pri">${res.ok ? 'Apply' : 'Apply anyway'}</button>`;
    } else if (q('[data-go]')) { Engine.setStatus(S.roster, S.edit.id, S.edit.d, S.edit.code); Engine.store(S.roster); closeModal(); refresh(); }
    else if (q('[data-unlock]')) { Engine.unlock(S.roster, S.edit.id, S.edit.d); Engine.store(S.roster); closeModal(); refresh(); }
    else if (q('[data-close]') || t.id === 'modal') closeModal();
  }
});
document.addEventListener('change', ev => {
  const t = ev.target, ds = t.dataset;
  if (ds.sel) { S.sel[ds.sel] = t.value; view(); }
  else if (ds.rule) { D().rules[ds.rule] = +t.value; Data.save(); touch(); }
  else if (ds.hol !== undefined) { D().holidays[+ds.hol][ds.k] = t.value; Data.save(); touch(); }
  else if (ds.c) {
    const o = Data.byId(ds.c, ds.id); if (!o) return;
    const v = ds.t === 'bool' ? t.checked : ds.t === 'num' ? +t.value
      : ds.t === 'days' ? t.value.split(',').map(x => x.trim()).filter(x => x !== '').map(Number)
      : ds.t === 'map' ? Object.fromEntries(t.value.split(',').map(p => p.trim().split(':')).filter(p => p.length === 2).map(([a, b]) => [a.trim(), +b])) : t.value;
    o[ds.k] = v; Data.upsert(ds.c, o); touch();
  }
});
document.addEventListener('toggle', ev => { const c = ev.target.dataset?.ed; if (c) S.openEd[c] = ev.target.open; }, true);
$('#month').addEventListener('change', loadMonth);
loadMonth();
