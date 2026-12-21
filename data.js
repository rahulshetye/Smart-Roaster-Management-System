/* data.js - data model, seed data, storage, calendar helpers. Global: Data
 * Dates are 'YYYY-MM-DD'. dow: 0=Sun..6=Sat. Months are 1-12.
 * Calendar codes: D365 = every day incl. Sundays & holidays
 *                 NOHOL = every day except public holidays
 *                 SUNHOL = Sundays & public holidays off
 * Entities: pods, employees, brands, requirements (brand x process rule),
 * assignments (employee -> requirement, role PRIMARY|BACKUP), leaves, holidays, rules.
 */
const Data = (() => {
  const KEY = 'roster_db_v1';
  const CAL = {
    D365: '365 days (incl. Sundays & holidays)',
    NOHOL: 'Daily except public holidays',
    SUNHOL: 'Sundays & public holidays off',
  };
  const SHIFTS = { Morning: '07:00-16:00', General: '09:00-18:00', Evening: '12:00-21:00' };
  const PREFIX = { employees: 'E', brands: 'B', assignments: 'A', leaves: 'L', pods: 'P', requirements: 'R' };

  // ---------- seed ----------
  // [brand, pod, employee, [[process, calendar], ...]]  (one employee handles all processes)
  const SINGLES = [
    ['Glowkart', 'P1', 'Priya Nair', [['CS', 'D365'], ['ACC', 'SUNHOL']]],
    ['Nutrika', 'P1', 'Karan Singh', [['CS', 'NOHOL'], ['NDR', 'NOHOL']]],
    ['Urbanloom', 'P1', 'Ananya Rao', [['CS', 'SUNHOL'], ['ACC', 'SUNHOL']]],
    ['Pawsome', 'P1', 'Vikram Joshi', [['CS', 'SUNHOL'], ['RET', 'SUNHOL']]],
    ['Brewbox', 'P1', 'Meera Pillai', [['CS', 'SUNHOL']]],
    ['Fitnest', 'P2', 'Arjun Reddy', [['CS', 'D365'], ['RET', 'SUNHOL']]],
    ['Veda Naturals', 'P2', 'Isha Gupta', [['CS', 'NOHOL'], ['ACC', 'NOHOL'], ['NDR', 'SUNHOL']]],
    ['Stylo', 'P2', 'Rahul Verma', [['CS', 'SUNHOL'], ['ACC', 'SUNHOL']]],
    ['Kidzoo', 'P2', 'Tanvi Shah', [['CS', 'SUNHOL']]],
    ['Homely', 'P2', 'Siddharth Bose', [['CS', 'SUNHOL'], ['NDR', 'SUNHOL']]],
    ['Gadgetly', 'P3', 'Kavya Menon', [['CS', 'D365'], ['NDR', 'SUNHOL']]],
    ['Spicebay', 'P3', 'Dev Malhotra', [['CS', 'NOHOL'], ['ACC', 'NOHOL']]],
    ['Luxe Leather', 'P3', 'Pooja Desai', [['CS', 'SUNHOL'], ['RET', 'SUNHOL']]],
    ['Bloomify', 'P3', 'Nikhil Chawla', [['CS', 'SUNHOL'], ['ACC', 'SUNHOL']]],
    ['TeaTrunk', 'P3', 'Riya Sen', [['CS', 'SUNHOL']]],
    ['Snapgear', 'P4', 'Aditya Kulkarni', [['CS', 'D365'], ['ACC', 'SUNHOL']]],
    ['Cleanora', 'P4', 'Shreya Ghosh', [['CS', 'NOHOL'], ['RET', 'NOHOL']]],
    ['Yogaverse', 'P4', 'Manish Yadav', [['CS', 'SUNHOL'], ['ACC', 'SUNHOL']]],
    ['Ferncraft', 'P4', 'Divya Patil', [['CS', 'SUNHOL'], ['NDR', 'SUNHOL']]],
    ['Boltwear', 'P4', 'Harsh Vora', [['CS', 'SUNHOL'], ['ACC', 'SUNHOL']]],
  ];
  // [brand, pod, [[process, calendar, min, minByDow]], [[employee, [processes]], ...]]
  const MULTI = [
    ['Shopverse', 'P1', [['CS', 'D365', 2], ['ACC', 'NOHOL', 1], ['NDR', 'SUNHOL', 1]],
      [['Farhan Ali', ['CS']], ['Lakshmi Iyer', ['CS', 'ACC']], ['Gaurav Sinha', ['CS', 'ACC', 'NDR']]]],
    ['Dailyfresh', 'P2', [['CS', 'D365', 1], ['RET', 'NOHOL', 1]],
      [['Nisha Thomas', ['CS']], ['Yash Kapadia', ['RET']], ['Zoya Merchant', ['CS', 'RET']]]],
    ['Urban Nest', 'P3', [['CS', 'NOHOL', 1], ['ACC', 'SUNHOL', 1]],
      [['Abhishek Das', ['CS']], ['Bhavna Joshi', ['CS', 'ACC']]]],
    ['Trendora', 'P4', [['CS', 'D365', 1], ['NDR', 'NOHOL', 1]],
      [['Chirag Parekh', ['CS', 'NDR']], ['Dhara Mistry', ['CS', 'NDR']]]],
    ['Medimart', 'P1', [['CS', 'D365', 2, { 0: 1, 6: 1 }], ['ACC', 'NOHOL', 1]],
      [['Esha Bansal', ['CS']], ['Faizan Qureshi', ['CS', 'ACC']], ['Gitanjali Roy', ['CS', 'ACC']]]],
  ];

  function seed() {
    const db = {
      version: 1,
      rules: { weeklyOffsPerWeek: 1, maxConsecutiveWorkDays: 6, weekStartsOn: 1, backupMaxBrandsPerDay: 1 },
      processes: [
        { id: 'CS', name: 'Customer Support' }, { id: 'ACC', name: 'Abandoned Cart Conversion' },
        { id: 'RET', name: 'Retention' }, { id: 'NDR', name: 'NDR Management' },
      ],
      pods: [], employees: [], brands: [], requirements: [], assignments: [], leaves: [], holidays: [],
    };
    let e = 0, b = 0, a = 0;
    const PREF = [[0], [6], [1], [2], [3], [4], [5], [0, 6]]; // preferred weekly-off days (soft)
    const SH = ['Morning', 'General', 'Evening'];
    const pad3 = n => String(n).padStart(3, '0');
    const emp = (name, podId, role = 'AGENT') => {
      const n = e++;
      const o = { id: 'E' + pad3(n + 1), name, podId, role, shift: SH[n % 3], prefOff: PREF[n % PREF.length], active: true };
      db.employees.push(o);
      return o;
    };
    const brand = (name, podId, procs) => {
      const id = 'B' + String(++b).padStart(2, '0');
      db.brands.push({ id, name, podId });
      procs.forEach(([p, cal, min = 1, minByDow]) =>
        db.requirements.push({ id: id + '-' + p, brandId: id, processId: p, calendar: cal, min, minByDow: minByDow || {}, minByDate: {} }));
      return id;
    };
    const assign = (empId, brandId, procs, role = 'PRIMARY') =>
      procs.forEach(p => db.assignments.push({ id: 'A' + (++a), empId, reqId: brandId + '-' + p, role }));

    [['P1', 'Alpha', 'Aarav Mehta'], ['P2', 'Bravo', 'Neha Kapoor'], ['P3', 'Charlie', 'Rohan Iyer'], ['P4', 'Delta', 'Sana Khan']]
      .forEach(([id, name, lead]) => { const l = emp(lead, id, 'LEAD'); db.pods.push({ id, name, leadId: l.id }); });

    const singleIds = new Set();
    SINGLES.forEach(([name, pod, who, procs]) => {
      const id = brand(name, pod, procs); singleIds.add(id);
      assign(emp(who, pod).id, id, procs.map(p => p[0]));
    });
    MULTI.forEach(([name, pod, procs, staff]) => {
      const id = brand(name, pod, procs);
      staff.forEach(([who, ps]) => assign(emp(who, pod).id, id, ps));
    });

    // Floaters: back up (all processes of) single-employee brands that must run on Sundays/holidays
    const f1 = emp('Omkar Jadhav', 'P1', 'FLOATER'), f2 = emp('Rekha Naidu', 'P3', 'FLOATER');
    const needBackup = new Set(db.requirements.filter(r => singleIds.has(r.brandId) && r.calendar !== 'SUNHOL').map(r => r.brandId));
    db.requirements.filter(r => needBackup.has(r.brandId)).forEach(r => {
      const pod = db.brands.find(x => x.id === r.brandId).podId;
      db.assignments.push({ id: 'A' + (++a), empId: (pod === 'P1' || pod === 'P2' ? f1 : f2).id, reqId: r.id, role: 'BACKUP' });
    });

    db.holidays = [
      ['2026-12-25', 'Christmas'], ['2027-01-01', "New Year's Day"], ['2027-01-14', 'Makar Sankranti'],
      ['2027-01-26', 'Republic Day'], ['2027-03-22', 'Holi'], ['2027-08-15', 'Independence Day'],
    ].map(([date, name]) => ({ date, name }));

    const id = n => db.employees.find(x => x.name === n).id;
    [
      ['Priya Nair', '2027-01-11', 'LEAVE'], ['Priya Nair', '2027-01-12', 'LEAVE'], // single-resource D365 brand
      ['Omkar Jadhav', '2027-01-12', 'LEAVE'], // backup also away -> unresolved gap (demo)
      ['Farhan Ali', '2027-01-05', 'LEAVE'], ['Lakshmi Iyer', '2027-01-05', 'LEAVE'], // Shopverse CS min 2
      ['Zoya Merchant', '2027-01-18', 'LEAVE'], ['Zoya Merchant', '2027-01-19', 'LEAVE'],
      ['Karan Singh', '2027-01-20', 'LEAVE'], ['Esha Bansal', '2027-01-25', 'COMPOFF'],
    ].forEach(([n, date, type], i) => db.leaves.push({ id: 'L' + (i + 1), empId: id(n), date, type, status: 'APPROVED' }));
    return db;
  }

  // ---------- storage ----------
  let db = null;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* no storage */ } };
  const load = () => {
    if (db) return db;
    try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) { db = null; }
    if (!db) { db = seed(); save(); }
    return db;
  };
  const reset = () => { db = seed(); save(); return db; };

  // ---------- calendar helpers ----------
  const pad = n => String(n).padStart(2, '0');
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const monthDates = (y, m) => Array.from({ length: daysInMonth(y, m) }, (_, i) => `${y}-${pad(m)}-${pad(i + 1)}`);
  const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
  const holidayOf = d => load().holidays.find(h => h.date === d) || null;
  const isOperating = (req, d) =>
    req.calendar === 'D365' || (!holidayOf(d) && (req.calendar === 'NOHOL' || dow(d) !== 0));
  // minimum staff needed for a requirement on a date (date override > weekday override > default)
  const required = (req, d) =>
    !isOperating(req, d) ? 0 : (req.minByDate?.[d] ?? req.minByDow?.[dow(d)] ?? req.min);
  const leaveOf = (empId, d) =>
    load().leaves.find(l => l.empId === empId && l.date === d && l.status === 'APPROVED') || null;

  // ---------- queries & CRUD (no code change needed to add/edit/remove) ----------
  const byId = (coll, id) => load()[coll].find(x => x.id === id);
  const assigneesOf = reqId => load().assignments.filter(a => a.reqId === reqId);
  const assignmentsOfEmp = empId => load().assignments.filter(a => a.empId === empId);
  const nextId = coll => PREFIX[coll] + (Math.max(0, ...load()[coll].map(x => +String(x.id).replace(/\D/g, '') || 0)) + 1);
  const upsert = (coll, item) => {
    const c = load()[coll];
    if (!item.id) item.id = nextId(coll);
    const i = c.findIndex(x => x.id === item.id);
    if (i < 0) c.push(item); else c[i] = item;
    save();
    return item;
  };
  const remove = (coll, id) => {
    const d = load();
    d[coll] = d[coll].filter(x => x.id !== id);
    if (coll === 'employees') {
      d.assignments = d.assignments.filter(a => a.empId !== id);
      d.leaves = d.leaves.filter(l => l.empId !== id);
    }
    if (coll === 'requirements') d.assignments = d.assignments.filter(a => a.reqId !== id);
    if (coll === 'brands') {
      const rs = d.requirements.filter(r => r.brandId === id).map(r => r.id);
      d.requirements = d.requirements.filter(r => r.brandId !== id);
      d.assignments = d.assignments.filter(a => !rs.includes(a.reqId));
    }
    save();
  };

  return {
    CAL, SHIFTS, load, save, reset, byId, assigneesOf, assignmentsOfEmp, upsert, remove,
    pad, daysInMonth, monthDates, dow, holidayOf, isOperating, required, leaveOf,
  };
})();
if (typeof module !== 'undefined') module.exports = Data;
