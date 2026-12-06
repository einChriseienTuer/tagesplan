'use strict';
// Tagesplan – entschlüsselt die Daten, plant den Tag und zeigt ihn an.

const $ = (s, el = document) => el.querySelector(s);
const WD = ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'];
const WD_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

// ---------- Hilfsfunktionen Datum ----------
const pad = n => String(n).padStart(2, '0');
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const toMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const fmtMin = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const fmtDay = d => `${WD_LONG[d.getDay()]}, ${d.getDate()}. ${MONTHS[d.getMonth()]}`;

// ---------- Krypto ----------
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('tagesplan', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kvGet(k) {
  const db = await idb();
  return new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); });
}
async function kvSet(k, v) {
  const db = await idb();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); });
}

async function unlockKey(password, keyfile) {
  const p = keyfile.privateKey;
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(p.salt), iterations: p.iter },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pkcs8 = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(p.iv) }, aes, unb64(p.ct));
  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
}

async function decryptBox(priv, box) {
  const epk = await crypto.subtle.importKey('jwk', { ...box.epk, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: epk }, priv, 256);
  const hk = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: new TextEncoder().encode('tagesplan-v1') },
    hk, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

// ---------- Abhaken (auf dem Gerät gespeichert) ----------
// recurring: { [taskId]: { until: 'YYYY-MM-DD', prev: [...] } }   obsidian/oneoff: { [key]: isoTime }
const state = {
  load() { try { return JSON.parse(localStorage.getItem('tp-state')) || { rec: {}, done: {} }; } catch { return { rec: {}, done: {} }; } },
  save(s) { localStorage.setItem('tp-state', JSON.stringify(s)); },
};
let S = state.load();

// ---------- Wiederholungen ----------
function* occurrences(task, untilDay) {
  const start = parseDay(task.due);
  const r = task.repeat;
  if (!r) { if (start <= untilDay) yield start; return; }
  const every = Math.max(1, r.every || 1);
  if (r.unit === 'week' && r.weekdays && r.weekdays.length) {
    const monday = addDays(start, -((start.getDay() + 6) % 7));
    for (let d = new Date(start); d <= untilDay; d = addDays(d, 1)) {
      const weeks = Math.floor(Math.round((d - monday) / 864e5) / 7);
      if (weeks % every === 0 && r.weekdays.includes(d.getDay())) yield new Date(d);
    }
    return;
  }
  for (let i = 0; i < 5000; i++) {
    let d;
    if (r.unit === 'day') d = addDays(start, i * every);
    else if (r.unit === 'week') d = addDays(start, i * every * 7);
    else if (r.unit === 'month' && r.nth) {
      const [n, wd] = r.nth; const m0 = new Date(start.getFullYear(), start.getMonth() + i * every, 1);
      const first = addDays(m0, (wd - m0.getDay() + 7) % 7);
      d = n > 0 ? addDays(first, (n - 1) * 7) : (() => { const last = new Date(m0.getFullYear(), m0.getMonth() + 1, 0); return addDays(last, -((last.getDay() - wd + 7) % 7)); })();
      if (d < start) continue;
    }
    else if (r.unit === 'month') { d = new Date(start); d.setDate(1); d.setMonth(start.getMonth() + i * every); d.setDate(Math.min(start.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
    else if (r.unit === 'year') { d = new Date(start); d.setFullYear(start.getFullYear() + i * every); }
    else return;
    if (d > untilDay) return;
    yield d;
  }
}

// Offene Google-Aufgaben für einen Tag. Heute: auch Überfälliges (nur das jüngste Vorkommen).
function recurringFor(day, tasks) {
  const isToday = dkey(day) === dkey(today());
  const out = [];
  for (const t of tasks) {
    const until = S.rec[t.id]?.until;
    let last = null;
    for (const d of occurrences(t, day)) {
      const k = dkey(d);
      if (until && k <= until) continue;
      if (isToday || k === dkey(day)) last = d;
    }
    if (!last) continue;
    if (!isToday && dkey(last) !== dkey(day)) continue;
    out.push({ src: 'g', id: t.id, title: t.title, location: t.location || 'überall', occ: dkey(last),
      overdue: dkey(last) < dkey(day), notes: t.notes ? [t.notes] : [], minutes: t.minutes, prio: t.prio });
  }
  return out;
}

// ---------- Tagesplan bauen ----------
const LOC_FIT = {
  aufgaben: ['zuhause', 'PC zuhause', 'überall', 'unterwegs'],
  weg: ['Arbeitsweg', 'überall'],
  arbeit: ['Arbeit'],
  wochenende: ['zuhause', 'PC zuhause', 'überall', 'unterwegs'],
};
// Kapazität in Minuten: Aufgaben dürfen den freien Block füllen, im Arbeitsblock höchstens 30 Min.
const WORK_CAP_MIN = 30;
const DEFAULT_MIN = { g: 10, o: 15 };   // ohne Angabe: wiederkehrend 10, Obsidian 15 Minuten
const taskMin = t => t.minutes || DEFAULT_MIN[t.src] || 10;
// Rang 1 = wichtigste. Obsidian-Aufgaben (ohne Rang) nach den wiederkehrenden.
const byPrio = (a, b) => ((a.prio ?? 1000) - (b.prio ?? 1000)) || (b.overdue - a.overdue) || String(a.occ || '').localeCompare(String(b.occ || ''));

function eventsOn(day, events) {
  const s = new Date(day), e = addDays(day, 1);
  const timed = [], allDay = [];
  for (const ev of events) {
    if (ev.allDay) {
      const a = parseDay(ev.start), b = ev.end ? parseDay(ev.end) : addDays(a, 1);
      if (a <= day && day < b) allDay.push(ev);
      continue;
    }
    const a = new Date(ev.start), b = new Date(ev.end || ev.start);
    if (b <= s || a >= e) continue;
    const sm = a < s ? 0 : a.getHours() * 60 + a.getMinutes();
    const em = b >= e ? 24 * 60 : b.getHours() * 60 + b.getMinutes();
    timed.push({ ...ev, s: sm, e: Math.max(em, sm + 15) });
  }
  return { timed, allDay };
}

// ---------- Bürotage und Urlaub aus dem Kalender ----------
// Ganztägiger Termin "Büro" = Bürotag (höchstens 2 pro Woche). Erster Bürotag der Woche nach dem
// Dienstag-Muster (erst zuhause arbeiten, Pause, dann ins Büro), zweiter nach dem Mittwoch-Muster
// (erst Büro, dann heim, Pause, Rest zuhause). Ganztägiger Termin mit "Urlaub" = keine Arbeit.
// Wochen ohne Kalenderdaten (weiter als 14 Tage voraus): Di und Mi als Bürotage.
const WORK_START = '08:00', WORK_END = '18:00';
const allDayOn = (day, D) => eventsOn(day, D.events).allDay;
const isVacation = (day, D) => allDayOn(day, D).some(e => /urlaub/i.test(e.title || ''));
const isOfficeMark = (day, D) => allDayOn(day, D).some(e => e.cal !== 'arbeit' && /^\s*büro\b/i.test(e.title || ''));

function officeDays(day, D) {
  const monday = addDays(day, -((day.getDay() + 6) % 7));
  const week = [0, 1, 2, 3, 4].map(i => addDays(monday, i)).filter(d => !isVacation(d, D));
  let office = week.filter(d => isOfficeMark(d, D));
  const dataEnd = addDays(today(), 13);
  if (!office.length && monday > dataEnd) office = week.filter(d => d.getDay() === 2 || d.getDay() === 3);
  return office.slice(0, 2).map(dkey);
}

function workdayBlocks(day, D) {
  const tpl = D.template.days;
  const own = (tpl[WD[day.getDay()]] || []).map(b => ({ ...b }));
  if (day.getDay() === 0 || day.getDay() === 6) return own.map(b => ({ ...b, s: toMin(b.start), e: toMin(b.end), tasks: [] }));
  const middle = key => (tpl[key] || []).filter(b => b.start >= WORK_START && b.end <= WORK_END).map(b => ({ ...b }));
  const morning = own.filter(b => b.end <= WORK_START), evening = own.filter(b => b.start >= WORK_END);
  let mid;
  if (isVacation(day, D)) {
    const [ws, we] = D.template.weekendTaskWindow || ['10:00', '18:00'];
    mid = [{ label: 'Urlaub – Zeit für Aufgaben', kind: 'wochenende', where: 'zuhause', start: ws, end: we }];
  } else {
    const idx = officeDays(day, D).indexOf(dkey(day));
    mid = middle(idx === 0 ? 'di' : idx === 1 ? 'mi' : 'mo');
    if (idx < 0) mid.forEach(b => { if (b.where === 'büro') b.where = 'zuhause'; });
  }
  for (const b of mid) if (b.kind === 'arbeit') b.label = b.where === 'büro' ? 'Arbeit (Büro)' : 'Arbeit (Homeoffice)';
  return [...morning, ...mid, ...evening].map(b => ({ ...b, s: toMin(b.start), e: toMin(b.end), tasks: [] }));
}

function buildDay(day, D) {
  const weekend = day.getDay() === 0 || day.getDay() === 6;
  const [ws, we] = D.template.weekendTaskWindow || ['10:00', '18:00'];
  let blocks = workdayBlocks(day, D);
  if (weekend && !blocks.length) {
    blocks.push({ label: 'Zeit für Aufgaben', kind: 'wochenende', where: 'zuhause', s: toMin(ws), e: toMin(we), tasks: [] });
  }
  const { timed, allDay } = eventsOn(day, D.events);
  // Termine aus Hauptkalender und "Dina & Chris" überschreiben die Vorlage
  for (const ev of timed.filter(x => x.cal !== 'arbeit')) {
    const next = [];
    for (const b of blocks) {
      if (b.kind === 'termin' || ev.e <= b.s || ev.s >= b.e) { next.push(b); continue; }
      if (b.s < ev.s) next.push({ ...b, e: ev.s, tasks: [] });
      if (ev.e < b.e) next.push({ ...b, s: ev.e, tasks: [] });
    }
    next.push({ label: ev.title || 'Termin', kind: 'termin', cal: ev.cal, where: 'termin', location: ev.location, s: ev.s, e: ev.e, tasks: [] });
    blocks = next;
  }
  // Termine aus dem Kalender "Arbeit" sind Teil der Arbeit: als Einträge zeigen, Vorlage bleibt
  for (const ev of timed.filter(x => x.cal === 'arbeit')) {
    blocks.push({ label: ev.title || 'Arbeitstermin', kind: 'arbeitstermin', where: 'arbeit', s: ev.s, e: ev.e, tasks: [] });
  }
  blocks = blocks.filter(b => b.e > b.s).sort((a, b) => a.s - b.s || (a.kind === 'arbeitstermin') - (b.kind === 'arbeitstermin'));
  return { day, blocks, allDay };
}

// Verteilt Aufgaben nach Rang auf die passenden freien Blöcke, bis deren Minuten voll sind.
// Was nicht passt, landet in plan.rest und rutscht (ab heute) auf den nächsten Tag.
function fillDay(plan, tasks) {
  const isToday = dkey(plan.day) === dkey(today());
  const cutoff = isToday ? nowMin() : -1;
  const slotType = b => {
    if (b.kind === 'aufgaben' && b.where === 'zuhause') return 'aufgaben';
    if (b.kind === 'weg') return 'weg';
    if (b.kind === 'arbeit') return 'arbeit';
    if (b.kind === 'wochenende') return 'wochenende';
    return null;
  };
  let seenWork = false;
  const slots = plan.blocks.filter(b => slotType(b) && b.e > cutoff).map(b => {
    const type = slotType(b);
    let cap = b.e - Math.max(b.s, cutoff);
    if (type === 'arbeit') { cap = seenWork ? 0 : Math.min(cap, WORK_CAP_MIN); seenWork = true; }
    return { b, type, cap };
  });
  plan.rest = [];
  for (const t of [...tasks].sort(byPrio)) {
    const m = taskMin(t);
    const sl = slots.find(x => x.cap >= m && LOC_FIT[x.type].includes(t.location));
    if (sl) { sl.b.tasks.push(t); sl.cap -= m; } else plan.rest.push(t);
  }
  return plan;
}

// Plan für einen Tag. Ab heute wird Tag für Tag geplant: Unerledigtes, das nicht mehr
// hineinpasst, wird am Folgetag zusammen mit dem dort Fälligen nach Rang neu verteilt.
let PLAN_CACHE = new Map();
function planFor(day) {
  const k = dkey(day);
  if (PLAN_CACHE.has(k)) return PLAN_CACHE.get(k);
  const t0 = today();
  if (day < t0) {
    const p = fillDay(buildDay(day, DATA), recurringFor(day, DATA.tasks || []));
    PLAN_CACHE.set(k, p); return p;
  }
  let carry = [];
  for (let d = new Date(t0); d <= day; d = addDays(d, 1)) {
    const dk = dkey(d);
    let tasks = recurringFor(d, DATA.tasks || []);
    if (dk === dkey(t0)) tasks = tasks.concat((DATA.obsidian || []).filter(t => !S.done[t.id]).map(t => ({ src: 'o', ...t })));
    const fresh = new Set(tasks.map(t => t.src + t.id));
    tasks = tasks.concat(carry.filter(t => !fresh.has(t.src + t.id)).map(t => ({ ...t, overdue: t.src === 'g' ? true : t.overdue })));
    const p = PLAN_CACHE.get(dk) || fillDay(buildDay(d, DATA), tasks);
    PLAN_CACHE.set(dk, p);
    carry = p.rest;
  }
  return PLAN_CACHE.get(k);
}

// ---------- Anzeige ----------
let DATA = null, PRIV = null, VIEW = { mode: 'tag', day: today() }, SCROLL = true;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const linkify = s => esc(s).replace(/(https?:\/\/[^\s<]+)/g, u => `<a href="${u}" target="_blank" rel="noopener">Link</a>`);

function taskKey(t) { return t.src === 'g' ? `g|${t.id}|${t.occ}` : `o|${t.id}`; }

function isTicked(t) {
  if (t.src === 'g') { const u = S.rec[t.id]?.until; return !!u && t.occ <= u; }
  return !!S.done[t.id];
}

function toggle(t) {
  if (t.src === 'g') {
    const r = S.rec[t.id] || (S.rec[t.id] = { until: null, prev: [] });
    if (r.until && t.occ <= r.until) { r.until = r.prev.pop() || null; }
    else { r.prev.push(r.until); r.until = t.occ; }
  } else {
    if (S.done[t.id]) delete S.done[t.id]; else S.done[t.id] = new Date().toISOString();
  }
  state.save(S);
}

function taskHtml(t) {
  const k = taskKey(t);
  const ticked = isTicked(t);
  const meta = [t.location, t.minutes ? `${t.minutes} Min.` : '', t.overdue ? `fällig seit ${parseDay(t.occ).getDate()}.${parseDay(t.occ).getMonth() + 1}.` : '', t.src === 'o' ? 'Obsidian' : '']
    .filter(Boolean).join(' · ');
  const notes = (t.notes || []).length ? `<div class="notes">${t.notes.map(linkify).join('<br>')}</div>` : '';
  return `<label class="task ${ticked ? 'done' : ''} ${t.overdue ? 'overdue' : ''}" data-k="${esc(k)}">
    <input type="checkbox" ${ticked ? 'checked' : ''}><span><span class="tt">${linkify(t.title)}</span>
    <span class="meta">${esc(meta)}</span>${notes}</span></label>`;
}

let TASK_INDEX = new Map();

function renderDay(day) {
  const plan = planFor(day);
  const isToday = dkey(day) === dkey(today());
  const nm = nowMin();
  TASK_INDEX = new Map();
  const reg = t => { TASK_INDEX.set(taskKey(t), t); return taskHtml(t); };
  let h = `<div class="dayhead"><button class="nav" data-go="-1">‹</button><div><h2>${isToday ? 'Heute' : fmtDay(day)}</h2>
    ${isToday ? `<div class="sub">${fmtDay(day)}</div>` : ''}</div><button class="nav" data-go="1">›</button></div>`;
  for (const ev of plan.allDay) h += `<div class="allday cal-${ev.cal}">${esc(ev.title)}</div>`;
  for (const b of plan.blocks) {
    const now = isToday && b.s <= nm && nm < b.e;
    const past = isToday && b.e <= nm;
    h += `<div class="block k-${b.kind} ${b.cal ? 'cal-' + b.cal : ''} ${now ? 'now' : ''} ${past ? 'past' : ''}">
      <div class="time">${fmtMin(b.s)}<br><span>${fmtMin(b.e)}</span></div>
      <div class="body"><div class="label">${esc(b.label)}${b.kind === 'arbeitstermin' ? ' <span class="tag">Arbeit</span>' : ''}</div>
      ${b.location ? `<div class="meta">${esc(b.location)}</div>` : ''}
      ${b.tasks.map(reg).join('')}</div></div>`;
  }
  if (plan.rest.length) {
    const restMin = plan.rest.reduce((n, t) => n + taskMin(t), 0);
    h += `<details class="later"><summary>Passt ${isToday ? 'heute' : 'an diesem Tag'} nicht mehr: ${plan.rest.length} Aufgabe${plan.rest.length > 1 ? 'n' : ''} (${restMin} Min.), rutscht auf den nächsten Tag</summary><div class="rest">`;
    const groups = {};
    for (const t of plan.rest) (groups[t.location] ||= []).push(t);
    for (const [loc, ts] of Object.entries(groups)) h += `<div class="group"><div class="gl">${esc(loc)}</div>${ts.map(reg).join('')}</div>`;
    h += `</div></details>`;
  }
  $('#main').innerHTML = h;
  if (isToday && SCROLL) { $('.block.now')?.scrollIntoView({ block: 'center' }); SCROLL = false; }
}

function renderWeek(day) {
  const monday = addDays(day, -((day.getDay() + 6) % 7));
  let h = `<div class="dayhead"><button class="nav" data-wgo="-7">‹</button><div><h2>Woche</h2><div class="sub">${monday.getDate()}. ${MONTHS[monday.getMonth()]} – ${addDays(monday, 6).getDate()}. ${MONTHS[addDays(monday, 6).getMonth()]}</div></div><button class="nav" data-wgo="7">›</button></div><div class="week">`;
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    const plan = planFor(d);
    const isToday = dkey(d) === dkey(today());
    const terms = plan.blocks.filter(b => b.kind === 'termin' || b.kind === 'arbeitstermin');
    const ntasks = plan.blocks.reduce((n, b) => n + b.tasks.length, 0);
    const work = plan.blocks.filter(b => b.kind === 'arbeit');
    const workTxt = work.length ? `Arbeit ${fmtMin(work[0].s)}–${fmtMin(work[work.length - 1].e)}${work.some(b => b.where === 'büro') ? ' (Büro)' : ' (Homeoffice)'}` : '';
    h += `<div class="wday ${isToday ? 'today' : ''}" data-day="${dkey(d)}"><div class="wd">${WD_LONG[d.getDay()].slice(0, 2)}<br><b>${d.getDate()}</b></div><div class="wbody">
      ${plan.allDay.map(e => `<div class="allday small cal-${e.cal}">${esc(e.title)}</div>`).join('')}
      ${workTxt ? `<div class="meta">${workTxt}</div>` : ''}
      ${terms.map(b => `<div class="wterm cal-${b.cal || 'arbeit'}">${fmtMin(b.s)} ${esc(b.label)}</div>`).join('')}
      ${ntasks ? `<div class="meta">${ntasks} Aufgabe${ntasks > 1 ? 'n' : ''}</div>` : ''}</div></div>`;
  }
  $('#main').innerHTML = h + '</div>';
}

function render() {
  if (!DATA) return;
  PLAN_CACHE = new Map();
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === VIEW.mode));
  if (VIEW.mode === 'woche') renderWeek(VIEW.day); else renderDay(VIEW.day);
  const age = DATA.updated ? Math.round((Date.now() - new Date(DATA.updated)) / 60000) : null;
  $('#status').textContent = age == null ? '' : age < 2 ? 'gerade aktualisiert' : age < 120 ? `Stand: vor ${age} Min.` : `Stand: ${new Date(DATA.updated).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}`;
}

// ---------- Laden ----------
async function fetchJson(path) {
  const r = await fetch(path + '?t=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error(path + ': ' + r.status);
  return r.json();
}

async function loadData() {
  const [st, dy] = await Promise.all([fetchJson('data/static.enc.json'), fetchJson('data/data.enc.json').catch(() => null)]);
  const s = await decryptBox(PRIV, st);
  const d = dy ? await decryptBox(PRIV, dy) : { events: [], obsidian: [], updated: null };
  DATA = { template: s.template, tasks: s.tasks, events: d.events, obsidian: d.obsidian, updated: d.updated };
  render();
}

async function start() {
  PRIV = await kvGet('priv');
  if (!PRIV) { $('#login').hidden = false; $('#app').hidden = true; return; }
  $('#login').hidden = true; $('#app').hidden = false;
  try { await loadData(); }
  catch (e) { $('#main').innerHTML = `<p class="err">Daten konnten nicht geladen werden (${esc(e.message)}).</p>`; }
}

$('#loginform').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#loginform button'); btn.disabled = true; $('#loginerr').textContent = '';
  try {
    const kf = await fetchJson('data/key.json');
    const priv = await unlockKey($('#pw').value.trim(), kf);
    await kvSet('priv', priv);
    start();
  } catch { $('#loginerr').textContent = 'Das Passwort passt nicht.'; }
  btn.disabled = false;
});

document.addEventListener('click', e => {
  const go = e.target.closest('[data-go]'); if (go) { VIEW.day = addDays(VIEW.day, +go.dataset.go); render(); return; }
  const wgo = e.target.closest('[data-wgo]'); if (wgo) { VIEW.day = addDays(VIEW.day, +wgo.dataset.wgo); render(); return; }
  const wd = e.target.closest('[data-day]'); if (wd) { VIEW = { mode: 'tag', day: parseDay(wd.dataset.day) }; render(); return; }
  const tab = e.target.closest('.tabs button'); if (tab) { VIEW = { mode: tab.dataset.mode, day: today() }; SCROLL = true; render(); return; }
  if (e.target.closest('#refresh')) { loadData().catch(() => {}); }
});
document.addEventListener('change', e => {
  const lab = e.target.closest('.task'); if (!lab) return;
  const t = TASK_INDEX.get(lab.dataset.k); if (!t) return;
  toggle(t);
  lab.classList.toggle('done', isTicked(t));
});

document.addEventListener('visibilitychange', () => { if (!document.hidden && PRIV) loadData().catch(() => render()); });
setInterval(() => { if (!document.hidden && DATA) render(); }, 60000);
setInterval(() => { if (!document.hidden && PRIV) loadData().catch(() => {}); }, 10 * 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
start();
