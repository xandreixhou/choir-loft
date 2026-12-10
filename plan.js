/* Choir Loft seat rules. No DOM here, so the rules can be tested with `node --test`.
 *
 * A loft is designed per chapel (Dako ng Pagsamba) of a locale: rows of seats. A row is split by a
 * middle that is the organ or an aisle, or is not split at all. There is at most one organ; it can
 * span several consecutive rows. Seat ids come from the design: R{row}-L{n} (left of the middle,
 * n counted from the far left), R{row}-R{n}, R{row}-S{n} (a row that is not split), plus ORG.
 *
 * Adult services have every duty (organist, HVO and their reserbas). PNK (Pagsamba ng Kabataan)
 * services have only the organist; a plan's loft snapshot carries `pnk: true` for those.
 *
 * Two kinds of slot:
 *   main     – every loft seat, the organ, and the HVO. A person holds at most one.
 *   reserba  – the organist's and the HVO's backup. A person holds at most one.
 *              The HVO reserba must also sing in the loft; the organist reserba may or may not.
 * Only members tagged Organist may sit at the organ or be its reserba.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Plan = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const ORGANIST = "ORG";
  const HVO = "HVO";
  const ORG_RES = "ORG-RES";
  const HVO_RES = "HVO-RES";
  const RESERBA_SLOTS = [ORG_RES, HVO_RES];
  const REQUIRED_DUTIES = [ORGANIST, ORG_RES, HVO, HVO_RES];
  const DUTY_OF = { [ORGANIST]: "organist", [ORG_RES]: "organist", [HVO]: "hvo", [HVO_RES]: "hvo" };
  const BACKUP_OF = { [ORGANIST]: ORG_RES, [HVO]: HVO_RES };
  const MAX_SIDE = 12;
  const MAX_ROW = 24;   // seats in a row that is not split
  const GROUPS = { adult: "Adult", pnk: "PNK" };
  /** Members are "adult", "pnk" or "both". */
  const inGroup = (m, g) => { const x = (m && m.group) || "adult"; return x === "both" || x === g; };

  const VOICES = ["S1", "S2", "A", "T", "B"];
  const VOICE_NAME = { S1: "Soprano 1", S2: "Soprano 2", A: "Alto", T: "Tenor", B: "Bass" };
  const KAP = { Buk: "Buklod", Kad: "Kadiwa", Bin: "Binhi" };
  // Before sopranos were split, every soprano was plain "S"; those are the second sopranos.
  const normalizeVoice = v => (v === "S" ? "S2" : VOICES.includes(v) ? v : null);

  /** The loft this app started with: 5 · organ · 5 in front, 4 · aisle · 4 behind. */
  const DEFAULT_LOFT = { rows: [
    { name: "Primary choir", left: 5, right: 5, middle: "organ", sideRule: null },
    { name: "Secondary choir", left: 4, right: 4, middle: "aisle", sideRule: null },
  ] };
  const cloneLoft = loft => JSON.parse(JSON.stringify(loft || DEFAULT_LOFT));

  const isWhole = r => r.middle === "none";
  const rowSeats = r => (isWhole(r) ? r.seats || 0 : (r.left || 0) + (r.right || 0));

  /** Problems with a loft design, as sentences; empty when it is usable. */
  function validateLoft(loft) {
    const out = [];
    const rows = (loft && loft.rows) || [];
    if (!rows.length) return ["Add at least one row."];
    rows.forEach((r, i) => {
      if (isWhole(r)) {
        if (!Number.isInteger(r.seats) || r.seats < 1 || r.seats > MAX_ROW) out.push("Row " + (i + 1) + ": seats must be 1–" + MAX_ROW + ".");
        return;
      }
      for (const side of ["left", "right"]) {
        const n = r[side];
        if (!Number.isInteger(n) || n < 0 || n > MAX_SIDE) out.push("Row " + (i + 1) + ": " + side + " seats must be 0–" + MAX_SIDE + ".");
      }
      if (r.middle !== "organ" && r.middle !== "aisle") out.push("Row " + (i + 1) + ": the middle must be the organ, an aisle, or not split.");
      const q = r.sideRule;
      if (q && !(Number.isInteger(q.min) && Number.isInteger(q.max) && q.min >= 1 && q.min <= q.max))
        out.push("Row " + (i + 1) + ": the singers-per-side rule needs a smallest number of at least 1 and not above the largest.");
    });
    const organRows = rows.map((r, i) => (r.middle === "organ" ? i : -1)).filter(i => i >= 0);
    if (organRows.length && organRows[organRows.length - 1] - organRows[0] + 1 !== organRows.length) out.push("The organ rows must be next to each other.");
    if (!rows.some(r => rowSeats(r) > 0)) out.push("The loft needs at least one seat.");
    return out;
  }

  const layoutCache = new Map();
  /** Every slot of a loft design, with labels and the shape the screen draws. */
  function layout(loft) {
    loft = loft || DEFAULT_LOFT;
    const key = JSON.stringify(loft.rows) + (loft.pnk ? "|pnk" : "") + JSON.stringify(loft.duties || null);
    if (layoutCache.has(key)) return layoutCache.get(key);
    const label = { [ORGANIST]: "Organist", [HVO]: "HVO", [ORG_RES]: "Organist reserba", [HVO_RES]: "HVO reserba" };
    const number = {}, rowOf = {};
    const singer = [];
    const rows = loft.rows.map((r, i) => {
      const left = [], right = [], whole = [];
      if (isWhole(r)) for (let n = 1; n <= r.seats; n++) whole.push("R" + (i + 1) + "-S" + n);
      else {
        for (let n = 1; n <= r.left; n++) left.push("R" + (i + 1) + "-L" + n);
        for (let n = 1; n <= r.right; n++) right.push("R" + (i + 1) + "-R" + n);
      }
      const seats = [...left, ...whole, ...right];
      seats.forEach((id, k) => { number[id] = k + 1; rowOf[id] = i; label[id] = r.name + " " + (k + 1); });
      singer.push(...seats);
      return { name: r.name, middle: r.middle, sideRule: isWhole(r) ? null : r.sideRule || null, left, right, whole, seats };
    });
    const organRows = rows.map((r, i) => (r.middle === "organ" ? i : -1)).filter(i => i >= 0);
    const hasOrgan = organRows.length > 0, adult = !loft.pnk;
    // Which duties this service has (set per weekly service); the organ ones need an organ in the chapel.
    const dt = Object.assign({}, defaultDuties(adult ? "adult" : "pnk"), loft.duties || {});
    const orgSlot = hasOrgan && !!dt.org, orgRes = hasOrgan && !!dt.orgRes, hvo = !!dt.hvo;
    const loftSlots = orgSlot ? [...singer, ORGANIST] : singer.slice();
    const main = hvo ? [...loftSlots, HVO] : loftSlots;
    const reserba = [...(orgRes ? [ORG_RES] : []), ...(hvo ? [HVO_RES] : [])];
    // The duties panel beside the loft, and every duty that must be filled for "Duties set".
    const panel = [...(hvo ? [HVO, HVO_RES] : []), ...(orgRes ? [ORG_RES] : [])];
    const required = [...(orgSlot ? [ORGANIST] : []), ...panel];
    const split = loft.rows.filter(r => !isWhole(r));
    const L = {
      rows, singer, loftSlots, main, reserba, all: [...main, ...reserba], panel, required, label, number, rowOf, pnk: !adult, orgSlot,
      organ: hasOrgan ? { from: organRows[0], to: organRows[organRows.length - 1] } : null,
      maxLeft: Math.max(0, ...split.map(r => r.left)), maxRight: Math.max(0, ...split.map(r => r.right)),
      hasSplit: split.length > 0, maxWhole: Math.max(0, ...loft.rows.filter(isWhole).map(r => r.seats)),
    };
    layoutCache.set(key, L);
    return L;
  }

  /** Duties a service has unless set otherwise: adult services all of them, PNK only the organist. */
  function defaultDuties(group) { return group === "pnk" ? { hvo: false, org: true, orgRes: false } : { hvo: true, org: true, orgRes: true }; }

  const kind = slot => (RESERBA_SLOTS.includes(slot) ? "reserba" : "main");

  function emptySeats(loft) {
    const s = {};
    layout(loft).all.forEach(k => (s[k] = null));
    return s;
  }
  const withAll = (seats, loft) => Object.assign(emptySeats(loft), seats);

  /** Where a member sits, of the given kind, or null. */
  function slotOf(seats, memberId, k, loft) {
    const L = layout(loft);
    for (const s of k === "reserba" ? L.reserba : L.main) if (seats[s] === memberId) return s;
    return null;
  }
  const singerSeatOf = (seats, id, loft) => (id == null ? null : layout(loft).singer.find(s => seats[s] === id) || null);

  /** Returns a message when the seat map breaks a rule, or null when it is fine. */
  function problem(seats, loft, membersById) {
    const L = layout(loft);
    for (const group of [L.main, L.reserba]) {
      const seen = new Set();
      for (const s of group) {
        const m = seats[s];
        if (m == null) continue;
        if (seen.has(m)) return group === L.main ? "Already has a place in this plan." : "Already a reserba in this plan.";
        seen.add(m);
      }
    }
    for (const main in BACKUP_OF) {
      const m = seats[main];
      if (m != null && seats[BACKUP_OF[main]] === m) return "The reserba must be a different person from the " + L.label[main] + ".";
    }
    if (membersById) {
      for (const s of [ORGANIST, ORG_RES]) {
        const m = membersById[seats[s]];
        if (m && !(m.duties && m.duties.organist)) return m.name + " is not tagged as an organist. Tick “Organist” on their member card first.";
      }
    }
    return null;
  }

  /**
   * After any change: the HVO reserba must still be singing in the loft, otherwise they are
   * taken off as reserba. Returns the notice to show, or null.
   */
  // Adult services: the HVO reserba sings in the loft. PNK: they may or may not be seated.
  const reserbaMustSing = loft => !(loft || DEFAULT_LOFT).pnk;
  function keepReserbaSeated(seats, loft, membersById) {
    const id = seats[HVO_RES];
    if (id == null || !reserbaMustSing(loft) || singerSeatOf(seats, id, loft)) return null;
    seats[HVO_RES] = null;
    const m = membersById && membersById[id];
    return (m ? m.name : "They") + " is no longer singing in the loft, so they were removed as HVO reserba.";
  }

  /**
   * Puts a member in a slot. `from` is the slot they were dragged from (null when dragged
   * from the roster). Moving within the same kind of slot is a move, and an occupant of the
   * target trades places with them; otherwise the member is added and keeps their other place,
   * and whoever was in the target goes back to the roster.
   * Returns { seats, notice? } or { error } — the input is never changed.
   */
  function place(seats, slot, memberId, from, loft, membersById) {
    const L = layout(loft);
    if (!L.all.includes(slot)) return { error: "Unknown seat." };
    const next = withAll(seats, loft);
    const k = kind(slot);
    const src = from && kind(from) === k && next[from] === memberId ? from : slotOf(next, memberId, k, loft);
    if (src === slot) return { seats: next };
    const occupant = next[slot];
    if (src) next[src] = occupant;      // swap (or just vacate when the target was empty)
    next[slot] = memberId;
    if (slot === HVO_RES && reserbaMustSing(loft) && !singerSeatOf(next, memberId, loft)) return { error: "The HVO reserba must sing in the loft. Seat them first, then drag their seat here." };
    // Clear a reserba who has just left the loft (e.g. moved up to be the HVO) before checking conflicts.
    const notice = keepReserbaSeated(next, loft, membersById);
    const err = problem(next, loft, membersById);
    if (err) return { error: err };
    return notice ? { seats: next, notice } : { seats: next };
  }

  /** Empties one slot. Returns { seats, notice? }. */
  function unseat(seats, slot, loft, membersById) {
    const next = withAll(seats, loft);
    next[slot] = null;
    const notice = keepReserbaSeated(next, loft, membersById);
    return notice ? { seats: next, notice } : { seats: next };
  }

  /** Removes a deleted member from a plan. */
  function removeMember(seats, memberId, loft) {
    const next = withAll(seats, loft);
    for (const s of layout(loft).all) if (next[s] === memberId) next[s] = null;
    keepReserbaSeated(next, loft);
    return next;
  }

  /** Soft warnings per slot: someone sitting where their profile says they don't belong. */
  function warnings(seats, membersById, loft) {
    const out = {};
    for (const s of layout(loft).all) {
      const m = membersById[seats[s]];
      if (!m) continue;
      const duty = DUTY_OF[s];
      if (duty === "organist" && !(m.duties && m.duties.organist)) out[s] = m.name + " is not tagged as an organist.";
      else if (duty === "hvo" && !(m.duties && m.duties.hvo)) out[s] = m.name + " is not tagged as an HVO.";
      else if (!duty && !m.voice && !layout(loft).pnk) out[s] = m.name + " has no voice part set.";   // PNK has no voice parts
    }
    return out;
  }

  /**
   * Rows with a singers-per-side rule (e.g. Eco Park's secondary loft: each side 0 or 3–4).
   * Returns [{ row, side, count, text }] for every side that breaks it.
   */
  function sideProblems(seats, loft) {
    const out = [];
    layout(loft).rows.forEach((r, i) => {
      const q = r.sideRule;
      if (!q) return;
      for (const side of ["left", "right"]) {
        if (!r[side].length) continue;
        const count = r[side].filter(s => seats[s] != null).length;
        if (count > 0 && (count < q.min || count > q.max))
          out.push({ row: i, side, count, text: r.name + ", " + side + " side: " + count + " — needs 0 or " + (q.min === q.max ? q.min : q.min + "–" + q.max) + "." });
      }
    });
    return out;
  }

  /** Voice counts in the singer seats, empty singer seats, and duties not yet assigned. */
  function summary(seats, membersById, loft) {
    const L = layout(loft);
    const voices = { S1: 0, S2: 0, A: 0, T: 0, B: 0, "?": 0 };
    let empty = 0, filled = 0;
    for (const s of L.singer) {
      const m = membersById[seats[s]];
      if (!m) { empty++; continue; }
      filled++;
      voices[VOICES.includes(m.voice) ? m.voice : "?"]++;
    }
    const missing = L.required.filter(s => !membersById[seats[s]]);
    const sides = sideProblems(seats, loft);
    return { voices, empty, filled, seats: L.singer.length, missing, sides, complete: missing.length === 0 };
  }

  /** Main-slot ids that are taken, for greying out the roster. */
  function seatedIds(seats, loft) {
    const ids = new Set();
    for (const s of layout(loft).main) if (seats[s] != null) ids.add(seats[s]);
    return ids;
  }

  /** Movers (★: moves to the secondary loft if it is short) that are still seated in this plan. */
  function activeMovers(plan) {
    const L = layout(plan.loft);
    return (plan.movers || []).filter(id => L.singer.some(s => plan.seats[s] === id));
  }

  /* ---------------- tap to seat, arrange ---------------- */
  const voiceKey = m => (m && VOICES.includes(m.voice) ? m.voice : "?");
  /**
   * The next empty singer seat after `from`, going `dir` (+1 = left to right, -1 = right to left):
   * first further along the same row, then back the other way in that row (nearest first), then the
   * following rows front to back (and finally the rows before). Null when every singer seat is taken.
   */
  function nextSeat(seats, loft, from, dir) {
    const L = layout(loft), order = L.singer, free = s => seats[s] == null;
    if (!from || !order.includes(from)) return order.find(free) || null;
    const i = order.indexOf(from), row = L.rowOf[from], d = dir < 0 ? -1 : 1;
    const same = order.filter(s => L.rowOf[s] === row);
    const k = same.indexOf(from);
    for (let j = k + d; j >= 0 && j < same.length; j += d) if (free(same[j])) return same[j];
    for (let j = k - d; j >= 0 && j < same.length; j -= d) if (free(same[j])) return same[j];
    const later = order.slice(i + 1).filter(s => L.rowOf[s] !== row), earlier = order.slice(0, i).filter(s => L.rowOf[s] !== row);
    return later.find(free) || earlier.find(free) || null;
  }
  /**
   * Where a tapped member goes: next to the last seat filled with their voice (continuing that
   * direction); if their voice isn't seated yet, after the last seat filled by anyone.
   * `trail` = { [voice or "any"]: [previousSlot, lastSlot] }, kept by the screen as seats are filled.
   */
  function tapTarget(seats, loft, membersById, memberId, trail) {
    const L = layout(loft), m = membersById[memberId], v = voiceKey(m);
    // An organist goes to the organ while nobody is there.
    if (m && m.duties && m.duties.organist && L.orgSlot && seats[ORGANIST] == null) return ORGANIST;
    const dirOf = t => { if (!t || !t[0] || !t[1] || L.rowOf[t[0]] !== L.rowOf[t[1]]) return 1;
      return L.singer.indexOf(t[1]) < L.singer.indexOf(t[0]) ? -1 : 1; };
    const sameVoice = L.singer.filter(s => seats[s] != null && voiceKey(membersById[seats[s]]) === v);
    let t = trail && trail[v];
    if (!(t && t[1] && L.singer.includes(t[1]))) t = sameVoice.length ? [null, sameVoice[sameVoice.length - 1]] : null;
    if (!t) { t = trail && trail.any; if (!(t && t[1] && L.singer.includes(t[1]))) { const taken = L.singer.filter(s => seats[s] != null); t = taken.length ? [null, taken[taken.length - 1]] : null; } }
    return nextSeat(seats, loft, t ? t[1] : null, dirOf(t));
  }
  /**
   * Reorders the people already singing so the voices sit together — Soprano 1, Soprano 2, Alto,
   * Tenor, Bass, then anyone without a voice — left to right, front to back, in exactly the seats
   * that are filled now (so per-side rules still hold). Duties are not touched.
   */
  function arrange(seats, loft, membersById) {
    const L = layout(loft), next = withAll(seats, loft);
    const filled = L.singer.filter(s => seats[s] != null);
    const rank = id => { const v = voiceKey(membersById[id]); return v === "?" ? VOICES.length : VOICES.indexOf(v); };
    const people = filled.map((s, i) => ({ id: seats[s], i })).sort((a, b) => rank(a.id) - rank(b.id) || a.i - b.i);
    filled.forEach((s, k) => (next[s] = people[k].id));
    return next;
  }

  /* ---------------- names ---------------- */
  const PARTICLES = ["de", "dela", "del", "delos", "de los", "de la", "san", "sta.", "sto.", "santa", "santo", "van", "von"];
  /** "Jasmin Dela Rosa" → { given: "Jasmin", surname: "Dela Rosa" }. Best effort for older data. */
  function splitName(full) {
    const w = (full || "").trim().split(/\s+/).filter(Boolean);
    if (w.length < 2) return { given: w.join(" "), surname: "" };
    let k = w.length - 1;
    while (k > 1 && PARTICLES.includes(w[k - 1].toLowerCase())) k--;
    return { given: w.slice(0, k).join(" "), surname: w.slice(k).join(" ") };
  }
  const fullName = m => [m.given, m.surname].filter(Boolean).join(" ").trim() || (m.name || "").trim();
  /** "Claveria, Britannica Jane", as the Suguan lists people. */
  const formalName = m => (m.surname ? m.surname + ", " + m.given : fullName(m));

  /**
   * The name a seat has room for. A nickname wins; otherwise the first name (before any hyphen),
   * or, when two members share it, the first name plus surname initial ("John I."), or plus the
   * second given name's initial ("John R." for John Robin).
   */
  function shortNames(members) {
    const words = m => fullName(m).split(/\s+/).filter(Boolean);
    const last = m => (m.surname || "").trim() || words(m)[words(m).length - 1] || "";
    const count = (list, f) => list.reduce((c, m) => ((c[f(m)] = (c[f(m)] || 0) + 1), c), {});
    const first = m => (words(m)[0] || "?").split("-")[0];
    const initial = m => (words(m).length > 1 ? first(m) + " " + last(m)[0] + "." : first(m));
    const two = m => { const g = (m.given || "").trim().split(/\s+/).filter(Boolean), w = g.length ? g : words(m).slice(0, -1);
      return w.length > 1 ? w[0] + " " + w[1][0] + "." : w[0] || first(m); };
    const c1 = count(members, first), c2 = count(members, initial);
    const out = {};
    for (const m of members) {
      const nick = (m.nickname || "").trim();
      out[m.id] = nick || (c1[first(m)] === 1 ? first(m) : c2[initial(m)] === 1 ? initial(m) : two(m));
    }
    return out;
  }

  /* ---------------- Suguan (assignment sheet) ---------------- */
  /**
   * What one service's block in the Suguan lists: each loft row in seat order (left to right),
   * numbered straight through, then the HVO and the organist with their reserbas.
   * People are { name: "Surname, Given", prkGrp, kap, star, trainee }.
   * Trainees (*) are left out unless `opt.trainees` is set.
   */
  function suguanBlock(plan, membersById, opt) {
    const L = layout(plan.loft);
    const movers = new Set(activeMovers(plan));
    const withTrainees = !!(opt && opt.trainees);
    // The star (moves if the secondary loft is short) belongs to the choir rows, not the duty lines.
    const person = (id, inLoft) => { const m = membersById[id]; return m && { name: formalName(m), prkGrp: m.prkGrp || "", kap: m.kap || "", star: !!inLoft && movers.has(id), trainee: !!m.trainee }; };
    let n = 0;
    const rows = L.rows.map(r => ({
      name: r.name,
      people: r.seats.map(s => person(plan.seats[s], true)).filter(p => p && (withTrainees || !p.trainee)).map(p => Object.assign(p, { no: ++n })),
    })).filter(r => r.people.length);
    return { rows, hvo: person(plan.seats[HVO]), hvoRes: person(plan.seats[HVO_RES]), org: person(plan.seats[ORGANIST]), orgRes: person(plan.seats[ORG_RES]) };
  }

  /* ---------------- weekly services ---------------- */
  const DAY_NAME = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

  /**
   * The locale's services in the coming weeks, starting on `fromISO`, soonest first.
   * Each is marked `planned` when a plan for that service and date already exists.
   */
  function upcomingServices(locale, plans, fromISO, weeks) {
    const out = [];
    const start = new Date(fromISO + "T12:00:00");
    for (let d = 0; d < 7 * (weeks || 4); d++) {
      const day = new Date(start); day.setDate(start.getDate() + d);
      for (const s of (locale && locale.services) || []) {
        if (s.day !== day.getDay()) continue;
        const date = iso(day);
        out.push({ serviceId: s.id, date, time: s.time, label: s.label || "", dakoId: s.dakoId || null, group: s.group || "adult",
          duties: Object.assign(defaultDuties(s.group), s.duties || {}),
          planId: (plans.find(p => p.localeId === locale.id && p.serviceId === s.id && p.date === date) || {}).id || null,
          planned: plans.some(p => p.localeId === locale.id && p.serviceId === s.id && p.date === date) });
      }
    }
    return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }

  /* ---------------- chapels and PNK ---------------- */
  /** The loft a new plan gets: a copy of the chapel's design, marked PNK for PNK services. */
  function loftFor(locale, dakoId, group, duties) {
    const d = (locale.dakos || []).find(x => x.id === dakoId) || (locale.dakos || [])[0];
    const loft = cloneLoft(d ? d.loft : DEFAULT_LOFT);
    if (group === "pnk") loft.pnk = true; else delete loft.pnk;
    loft.duties = Object.assign(defaultDuties(group), duties || {});
    return loft;
  }
  const groupOf = plan => (plan && plan.loft && plan.loft.pnk ? "pnk" : "adult");

  /**
   * Adds what a backup has and this phone lacks, without replacing anything. Locales and chapels are
   * matched by id, then by name; members by id, then by full name within the locale; plans and
   * services by id. Returns { data, added: { locales, dakos, services, members, plans } }.
   */
  function merge(cur, inc) {
    const low = x => (x || "").trim().toLowerCase();
    const out = { locales: JSON.parse(JSON.stringify(cur.locales)), members: cur.members.slice(), plans: cur.plans.slice() };
    const added = { locales: 0, dakos: 0, services: 0, members: 0, plans: 0 };
    const locMap = {}, dakoMap = {};
    for (const l of inc.locales) {
      const t = out.locales.find(x => x.id === l.id) || out.locales.find(x => low(x.name) === low(l.name));
      if (!t) { out.locales.push(JSON.parse(JSON.stringify(l))); locMap[l.id] = l.id; (l.dakos || []).forEach(d => (dakoMap[d.id] = d.id)); added.locales++; continue; }
      locMap[l.id] = t.id;
      for (const d of l.dakos || []) {
        const td = t.dakos.find(x => x.id === d.id) || t.dakos.find(x => low(x.name) === low(d.name));
        if (td) dakoMap[d.id] = td.id;
        else { t.dakos.push(JSON.parse(JSON.stringify(d))); dakoMap[d.id] = d.id; added.dakos++; }
      }
      for (const sv of l.services || []) {
        const s2 = Object.assign({}, sv, { dakoId: dakoMap[sv.dakoId] || sv.dakoId });
        const same = x => x.id === sv.id || (x.day === s2.day && x.time === s2.time && x.dakoId === s2.dakoId && (x.group || "adult") === (s2.group || "adult"));
        if (!t.services.some(same)) { t.services.push(s2); added.services++; }
      }
    }
    for (const m of inc.members) {
      const localeId = locMap[m.localeId] || m.localeId;
      if (out.members.some(x => x.id === m.id || (x.localeId === localeId && low(fullName(x)) === low(fullName(m))))) continue;
      out.members.push(Object.assign({}, m, { localeId })); added.members++;
    }
    for (const p of inc.plans) {
      if (out.plans.some(x => x.id === p.id)) continue;
      out.plans.push(Object.assign({}, p, { localeId: locMap[p.localeId] || p.localeId, dakoId: dakoMap[p.dakoId] || p.dakoId })); added.plans++;
    }
    return { data: out, added };
  }

  /* ---------------- more than one assignment in a set ---------------- */
  /*
   * A "set" is one week's weekdays (Mon–Thu) or its weekend (Fri–Sun), for one choir (Adult or PNK),
   * counting only the regular weekly services (plans with a serviceId). An assignment is singing in the
   * loft, playing the organ, or being the HVO; reserbas don't count (a seated Organist reserba counts once).
   */
  function setKey(plan) {
    const d = new Date(plan.date + "T12:00:00"), day = d.getDay();
    const mon = new Date(d); mon.setDate(d.getDate() - ((day + 6) % 7));
    // A special service that replaces the week's weekend (or weekday) services joins that set.
    const part = plan.replaces || ([5, 6, 0].includes(day) ? "weekend" : "weekdays");
    return iso(mon) + "|" + part + "|" + groupOf(plan);
  }
  /** Regular weekly services, and special services that stand in for them (e.g. Pasalamat for the weekend). */
  const inSets = p => !!(p && p.date && (p.serviceId || p.replaces));
  function assignedIds(plan) {
    const L = layout(plan.loft), ids = new Set();
    for (const s of [...L.loftSlots, ...(L.main.includes(HVO) ? [HVO] : [])]) if (plan.seats[s] != null) ids.add(plan.seats[s]);
    return ids;
  }
  /** For a plan: { memberId: [other plans of the same set where they are also assigned] }. Empty for special services. */
  /**
   * The other plans in the same weekday/weekend set as `plan`, by date. A choir that visits another locale
   * counts there too (opt.allLocales), so a person is not overloaded across locales.
   */
  function setMates(plans, plan, opt) {
    if (!inSets(plan)) return [];
    const key = setKey(plan), all = opt && opt.allLocales;
    return plans.filter(p => p.id !== plan.id && inSets(p) && (all || p.localeId === plan.localeId) && setKey(p) === key)
      .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  }
  function otherAssignments(plans, plan, opt) {
    const out = {};
    const mates = setMates(plans, plan, opt);
    for (const p of mates) for (const id of assignedIds(p)) (out[id] = out[id] || []).push(p);
    return out;
  }

  /* ---------------- shared data (Firestore) ---------------- */
  /**
   * What changed between the last copy saved or received (`base`) and `obj`, as [path, value] pairs, where a
   * path is an array of field names and value `undefined` means "remove the field". Keys in opt.split (plans:
   * "seats") are compared one level deeper, so two people seating different seats at once never overwrite each
   * other. Keys in opt.skip are never sent. Returns null when there is no base (a new document: write it whole).
   */
  function fieldChanges(base, obj, opt) {
    if (!base) return null;
    const split = (opt && opt.split) || [], skip = (opt && opt.skip) || [];
    const same = (a, b) => stableJSON(a) === stableJSON(b);
    const out = [];
    for (const k of new Set([...Object.keys(base), ...Object.keys(obj)])) {
      if (skip.includes(k) || same(base[k], obj[k])) continue;
      const a = base[k], b = obj[k];
      if (split.includes(k) && a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
        for (const j of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[j], b[j])) out.push([[k, j], b[j] === undefined ? undefined : b[j]]);
      } else out.push([[k], b]);
    }
    return out;
  }
  /** JSON with object keys sorted, so the same data compares equal whatever order its fields arrived in. */
  const stableJSON = v => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(j => [j, x[j]])) : x));
  const FOREIGN_KEYS = ["name", "given", "surname", "nickname", "voice", "prkGrp", "kap", "group", "trainee", "duties", "localeId"];
  /**
   * A copy of every person seated in `plan` who is not a member of the plan's locale (a visiting choir, someone
   * who moved away), so people who cannot see that other locale still see the right name, voice and Suguan row.
   * Keeps the old copy of anyone whose member card this person cannot read.
   */
  function foreignFor(plan, membersById) {
    const out = {}, old = plan.foreign || {};
    for (const id of new Set(Object.values(plan.seats || {}))) {
      if (id == null) continue;
      const m = membersById[id];
      if (m && m.localeId === plan.localeId) continue;
      if (m) { out[id] = {}; for (const k of FOREIGN_KEYS) if (m[k] !== undefined) out[id][k] = m[k]; out[id].id = id; }
      else if (old[id]) out[id] = old[id];
    }
    return out;
  }
  const ROLE_NAME = { owner: "Owner", editor: "Editor", viewer: "Viewer" };
  const canEditRole = r => r === "owner" || r === "editor";
  /**
   * A locked plan can't be changed until someone unlocks it. Locked by hand (`locked: true`), or on its own
   * once its day has passed (`today` = "YYYY-MM-DD") unless someone unlocked it since (`locked: false`).
   */
  const isLocked = (plan, today) => !!plan && (plan.locked === true || (plan.locked !== false && !!plan.date && plan.date < today));

  /* ---------------- moving older data forward ---------------- */
  const OLD_SEAT = id => {
    let m;
    if (id === "P-ORG") return ORGANIST;
    if ((m = /^P-([LR])(\d+)$/.exec(id))) return "R1-" + m[1] + m[2];
    if ((m = /^S-([LR])(\d+)$/.exec(id))) return "R2-" + m[1] + m[2];
    return id;
  };
  /**
   * Brings data saved by an older version up to date: everything without a locale goes into
   * one locale (`firstLocaleName`) with the original loft, seat ids are renamed, sopranos split,
   * names split into given names and surname. Safe to run on data that is already current.
   */
  function migrate(data, firstLocaleName, makeId) {
    const locales = (data.locales || []).map(l => Object.assign({}, l));
    const members = (data.members || []).map(m => Object.assign({}, m));
    const plans = (data.plans || []).map(p => Object.assign({}, p));
    const needsHome = members.some(m => !m.localeId) || plans.some(p => !p.localeId);
    let home = locales[0];
    if (needsHome && !home) {
      home = { id: makeId(), name: firstLocaleName };
      locales.push(home);
    }
    for (const m of members) {
      if (!m.localeId) m.localeId = home.id;
      if (m.given === undefined) Object.assign(m, splitName(m.name));
      m.name = fullName(m);
      m.voice = normalizeVoice(m.voice);
      if (m.nickname === undefined) m.nickname = null;
      if (m.prkGrp === undefined) m.prkGrp = "";
      if (m.kap === undefined) m.kap = "";
      if (!m.group) m.group = "adult";
      if (m.trainee === undefined) m.trainee = false;
      m.duties = Object.assign({ organist: false, hvo: false }, m.duties);
    }
    for (const p of plans) {
      if (!p.loft) {
        const seats = {};
        for (const k in p.seats || {}) seats[OLD_SEAT(k)] = p.seats[k];
        p.seats = seats;
        p.loft = cloneLoft(DEFAULT_LOFT);
        if (p.title === undefined) p.title = p.name && p.name !== "Worship service" ? p.name : "";
        delete p.name;
      }
      if (!p.localeId) p.localeId = home.id;
      if (p.time === undefined) p.time = "";
      if (p.serviceId === undefined) p.serviceId = null;
      if (!p.movers) p.movers = [];
      p.seats = withAll(p.seats, p.loft);
    }
    for (const l of locales) {
      // Lofts belong to a chapel now: the locale's one loft becomes its first chapel, the Kapilya.
      if (!l.dakos || !l.dakos.length) l.dakos = [{ id: makeId(), name: "Kapilya", loft: cloneLoft(l.loft || DEFAULT_LOFT) }];
      delete l.loft;
      l.services = (l.services || []).map(s => { const x = Object.assign({ group: "adult" }, s, { dakoId: s.dakoId && l.dakos.some(d => d.id === s.dakoId) ? s.dakoId : l.dakos[0].id });
        x.duties = Object.assign(defaultDuties(x.group), x.duties || {}); return x; });
      if (!l.signers) l.signers = { prepared: { name: "", title: "" }, noted: { name: "", title: "" } };
    }
    for (const p of plans) {
      const l = locales.find(x => x.id === p.localeId);
      if (!p.dakoId && l) p.dakoId = l.dakos[0].id;
    }
    return { locales, members, plans };
  }

  return {
    ORGANIST, HVO, ORG_RES, HVO_RES, RESERBA_SLOTS, REQUIRED_DUTIES, DUTY_OF, MAX_SIDE, MAX_ROW, GROUPS, inGroup, defaultDuties, loftFor, setKey, inSets, assignedIds, setMates, otherAssignments, fieldChanges, stableJSON, foreignFor, ROLE_NAME, canEditRole, isLocked, groupOf, nextSeat, tapTarget, arrange,
    VOICES, VOICE_NAME, KAP, DAY_NAME, DEFAULT_LOFT, normalizeVoice, cloneLoft,
    validateLoft, layout, kind, emptySeats, slotOf, problem, place, unseat, removeMember,
    warnings, sideProblems, summary, seatedIds, activeMovers,
    splitName, fullName, formalName, shortNames, suguanBlock, upcomingServices, migrate, merge,
  };
});
