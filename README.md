# Smart Roster Manager

A browser-based monthly roster tool for an operations team that serves many D2C brands. It generates a roster, checks coverage, flags conflicts, explains them and suggests fixes. It does not just draw a calendar.

No backend, no build step, no environment variables (so no `.env.example` is needed). Everything runs in the browser and saves to `localStorage`.

## Run it

1. Open `index.html` in a browser (double-click is enough).
2. Pick a month (sample data is built around **January 2027**) and press **Generate**.

Deploy (free): push the folder to GitHub, then either drag it onto https://app.netlify.com/drop or enable GitHub Pages (Settings > Pages > main branch, root).

## What is in the sample data

- 39 employees: 4 pod leads, 33 agents and 2 floaters (backup resources shared across brands).
- 25 brands in 4 pods: 20 have one dedicated employee (80%), 5 have two or three.
- 4 processes (CS, ACC, RET, NDR) with 49 brand-process rules. Some are shared by two employees; one employee often covers several processes.
- Three calendars: 365 days, daily except public holidays, Sundays and public holidays off. Minimum staff can differ by weekday or by date.
- Holidays, approved leaves and a comp-off for January 2027, including deliberate problems to show the conflict detection (see "Try this").

## Try this

1. **Conflicts tab**: 2 coverage errors are already flagged. Press *Suggest fixes*, then *Apply*. The error count drops and the roster re-validates.
2. **Change demo** button: press *Scenario* (two sole-agent brands lose their agents on the same day and share one backup). The roster is regenerated with minimal changes, the new gap is flagged with a reason, and fixes are suggested.
3. Click any roster cell to change it. The tool previews which issues the change would create (and across how many brands) before you confirm. Manual cells are locked and survive regeneration.
4. **Team & Rules** tab: add, edit or remove employees, brands, rules, assignments, leaves, holidays and global rules. No code change is needed. Press **Regenerate**.
5. **Publish** is disabled while mandatory coverage errors exist. Export roster and issues as CSV from the header.

## Files

| File | Purpose |
|---|---|
| `data.js` | Data model, seed data, storage, calendar helpers, CRUD |
| `engine.js` | Roster generator and the shared coverage calculation |
| `validator.js` | Conflict detection, explanations, fix suggestions, change-impact check |
| `ui.js`, `index.html`, `style.css` | Views, editing, conflict panel, team editor, CSV |

## Assumptions (all configurable in Team & Rules)

- One weekly off per Monday to Sunday week; partial weeks at month edges get a proportional share (a 3-day fragment gets none).
- A day when a brand is closed (for example Sunday for a "Sundays off" brand) counts as the employee's weekly off. Approved leave and comp-off also count as that week's rest. A public holiday off does not.
- Working a public holiday on a brand that operates that day earns a comp-off (shown, not auto-scheduled).
- A backup resource only counts when the primary staff are short, and can cover one brand per day (configurable).
- Pod leads are not on brand coverage. They have Sundays off and can be suggested as cover.
- The previous month's roster is not known, so work streaks start counting at the 1st.
- One shift per employee; a requirement may optionally carry a `shift` to detect clashes.

## Tell us how you think

**1. How did you model employees, brands, processes, pods and their relationships?**
Seven flat collections: pods, employees (pod, role, shift, preferred off days), brands (pod), processes, requirements, assignments and leaves. A *requirement* is one brand-process pair carrying its calendar and minimum staff (with weekday/date overrides). An *assignment* links an employee to a requirement as PRIMARY or BACKUP. This many-to-many link is what lets one person handle all processes of a brand, several people share a process, or a floater back up many brands. Calendars live on requirements, not people, so a brand's operating calendar stays separate from an employee's schedule.

**2. How does the system generate a roster and decide it satisfies the constraints?**
A deterministic generator. It first fixes what is known (leaves, comp-offs, holidays, days a brand is closed). Then, week by week, it places each employee's weekly off on the day with the lowest cost: 1000 per coverage gap it would create, plus small costs for non-preferred days, stacking offs inside a team, long work streaks and moving away from the previous roster. A repair pass moves offs within the week to remove remaining gaps. A separate validator recomputes coverage for every brand-process and day and reports any shortfall, so validity never depends on the generator being right.

**3. Single-resource brands versus brands with multiple employees?**
Same model, different outcome. With one dedicated employee, any day the brand operates is a hard dependency, so weekly off can only fall on a closed day or be covered by a floater. In this sample, 365-day and no-holiday single-employee brands each have a floater as backup. Multi-employee brands spread offs across people (offs of teammates on the same brand are penalised) and are checked against the minimum count per process.

**4. What if an employee who runs all processes of a brand is unavailable on a required day?**
The day becomes a coverage gap (ERROR) naming the brand, the days' shortfall per process and the cause (leave, weekly off, holiday, or backup busy elsewhere). The tool then simulates options on the whole month and ranks them: move a weekly off, use the assigned backup, borrow an idle employee or someone on a weekly off (comp-off owed), or ask for the leave to be rescheduled (manual only). Each shows how many gaps it removes. Nothing is applied automatically.

**5. How are conflicts or insufficient staffing handled?**
Mandatory rules (client coverage, configuration that can never be met) are ERRORs and block publishing. Labour rules and risks (more than 6 days in a row, no weekly rest, thin staffing, shift clash) are WARNINGs. Preferences are INFO. Coverage always beats preference. If a roster cannot be valid, it is still generated but flagged with a plain-language reason rather than hidden.

**6. What did you automate and what stays with humans?**
Automated: the first roster, gap detection, explanations, ranked fix options, impact preview of manual edits, regeneration that keeps manual locks and minimises churn. Human-controlled: approving leave, choosing among fixes (Apply is a click), borrowing staff across pods (it creates comp-offs), and publishing. These involve people and policy, so the tool recommends and checks but does not decide.

**7. If the team and brand count doubled?**
Move to a real database with a backend and authentication, and run generation on the server. The cost evaluation is already local (one day at a time), so I would cache coverage per day and only recompute touched days. Replace the greedy search with a constraint solver (for example OR-Tools CP-SAT) for global optimality, add skills and language tags for suggestions, and add approval workflows and notifications.

**8. One more week?**
First, replace the greedy placement with a solver, or add backtracking, so streak and rest rules become hard constraints and fewer warnings appear. Second, carry over the previous month's roster for streaks. Third, automatic comp-off scheduling, per-employee fairness reports over months, and pod-lead approval with change notifications.

## Known limits

- The generator is greedy: valid when the data is feasible, but not guaranteed optimal. Some forced days can exceed 6 working days in a row; these are flagged as warnings.
- Data lives in the browser (`localStorage`), so it is per-device. There is no login.
