import { firebaseConfig } from './config.js';

/* ════════════════════════════════════════════════════════════
   Nos week-ends — petite appli de planning des week-ends
   Données : une liste d'« items » {id: {...}}
     - type 'event'   : { date, text, emoji }       → un truc prévu
     - type 'extra'   : { date }                    → jour de semaine ajouté (pont…)
     - type 'holiday' : { start, end, label }       → vacances ajoutées à la main
     - id 'settings'  : { zone }                    → zone de vacances scolaires
   ════════════════════════════════════════════════════════════ */

const FIREBASE_VERSION = '13.5.0';
const ZONE = 'Zone A';   // Annecy (académie de Grenoble)
const MONTH_HUES = [210, 275, 145, 90, 330, 48, 22, 0, 185, 28, 255, 350]; // une couleur par mois
const EMOJIS = ['', '🎉', '🍽️', '👨‍👩‍👧', '🏡', '✈️', '🚗', '⛰️', '🏖️', '🏃‍♂️', '💃', '🚵', '🎂', '🛒', '🎬'];
const WEEKS_AHEAD = 60;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── Dates ─────────────────────────────────────────────────── */
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fmt = (d, o) => new Intl.DateTimeFormat('fr-FR', o).format(d);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const todayIso = () => iso(new Date());
const longDate = s => cap(fmt(parse(s), { weekday: 'long', day: 'numeric', month: 'long' }));
const shortDate = s => fmt(parse(s), { day: 'numeric', month: 'short' });
const parisDay = str => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(str));

// Jours fériés français (calcul de Pâques par l'algorithme de Meeus)
const feriesCache = {};
function feries(year) {
  if (feriesCache[year]) return feriesCache[year];
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = new Date(year, month - 1, day);
  const list = {
    [`${year}-01-01`]: "Jour de l'an",
    [iso(addDays(easter, 1))]: 'Lundi de Pâques',
    [`${year}-05-01`]: 'Fête du Travail',
    [`${year}-05-08`]: 'Victoire 1945',
    [iso(addDays(easter, 39))]: 'Ascension',
    [iso(addDays(easter, 50))]: 'Lundi de Pentecôte',
    [`${year}-07-14`]: 'Fête nationale',
    [`${year}-08-15`]: 'Assomption',
    [`${year}-11-01`]: 'Toussaint',
    [`${year}-11-11`]: 'Armistice',
    [`${year}-12-25`]: 'Noël',
  };
  return (feriesCache[year] = list);
}
const ferie = s => feries(+s.slice(0, 4))[s];

/* ── État ──────────────────────────────────────────────────── */
const state = {
  items: {},
  schoolHolidays: [],   // [{start, end, label}] depuis data.education.gouv.fr
  pastWeeks: 0,
  sync: 'local',
};
let store = null;

/* ── Stockage local (un seul téléphone) ────────────────────── */
class LocalStore {
  constructor() { this.items = JSON.parse(localStorage.getItem('we-items') || '{}'); }
  subscribe(cb) { this.cb = cb; cb(this.items, 'local'); }
  save() { localStorage.setItem('we-items', JSON.stringify(this.items)); this.cb(this.items, 'local'); }
  set(id, data) { this.items[id] = data; this.save(); }
  remove(id) { delete this.items[id]; this.save(); }
}

/* ── Stockage partagé (Firebase Firestore) ─────────────────── */
class CloudStore {
  static async create(cfg, code) {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
    const { initializeApp } = await import(`${base}/firebase-app.js`);
    const fs = await import(`${base}/firebase-firestore.js`);
    const app = initializeApp(cfg);
    let db;
    try { db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache() }); }
    catch { db = fs.getFirestore(app); }
    const s = new CloudStore();
    s.fs = fs; s.col = fs.collection(db, 'plannings', code, 'items');
    return s;
  }
  subscribe(cb) {
    this.fs.onSnapshot(this.col, { includeMetadataChanges: true }, snap => {
      const items = {};
      snap.forEach(d => { items[d.id] = d.data(); });
      cb(items, snap.metadata.fromCache ? 'off' : 'ok');
    }, err => { console.error(err); toast('Synchro impossible : ' + (err.code || err.message)); setSync('off'); });
  }
  set(id, data) { this.fs.setDoc(this.fs.doc(this.col, id), data).catch(e => toast('Erreur : ' + e.code)); }
  remove(id) { this.fs.deleteDoc(this.fs.doc(this.col, id)).catch(e => toast('Erreur : ' + e.code)); }
}

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
function newCode() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const a = new Uint32Array(20); crypto.getRandomValues(a);
  return Array.from(a, n => chars[n % chars.length]).join('');
}
const shareLink = code => `${location.origin}${location.pathname}#p=${code}`;

/* ── Vacances scolaires (API officielle) ───────────────────── */
async function loadSchoolHolidays(zone) {
  state.schoolHolidays = [];
  if (!zone) return;
  const key = 'we-holidays-' + zone;
  const cached = JSON.parse(localStorage.getItem(key) || 'null');
  if (cached) state.schoolHolidays = cached.list;
  if (cached && Date.now() - cached.at < 3 * 86400e3) return;
  try {
    const from = iso(addDays(new Date(), -120));
    const where = `zones="${zone}" and end_date>="${from}"`;
    const url = 'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-calendrier-scolaire/records'
      + `?where=${encodeURIComponent(where)}&order_by=start_date&limit=100`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    const json = await res.json();
    const seen = new Set(), list = [];
    for (const r of json.results || []) {
      if (!r.start_date || /enseignant/i.test(r.population || '')) continue;
      const start = parisDay(r.start_date);
      // end_date = jour de la reprise des cours → dernier jour de vacances = la veille
      const end = r.end_date ? iso(addDays(parse(parisDay(r.end_date)), -1)) : `${start.slice(0, 4)}-08-31`;
      const label = r.description || 'Vacances';
      const k = label + start;
      if (seen.has(k) || end < start) continue;
      seen.add(k); list.push({ start, end, label });
    }
    state.schoolHolidays = list;
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), list }));
    render();
  } catch (e) {
    console.warn('Vacances scolaires indisponibles', e);
  }
}

function holidaysAll() {
  const manual = Object.entries(state.items)
    .filter(([, v]) => v.type === 'holiday')
    .map(([id, v]) => ({ ...v, id, manual: true }));
  return [...state.schoolHolidays, ...manual];
}
const holidayOn = (s, list) => list.find(h => s >= h.start && s <= h.end);

/* ── Rendu ─────────────────────────────────────────────────── */
function eventsByDate() {
  const map = {};
  for (const [id, v] of Object.entries(state.items)) {
    if (v.type !== 'event') continue;
    const end = v.end && v.end > v.date ? v.end : v.date;
    const extras = extrasSet();
    for (let d = parse(v.date), n = 0; iso(d) <= end && n < 120; d = addDays(d, 1), n++) {
      const s = iso(d), wd = d.getDay();
      // Événement sur plusieurs jours : en semaine, on ne l'affiche que le 1er/dernier jour,
      // le vendredi, le lundi ou un jour ajouté (pour ne pas remplir toute la semaine)
      if (s !== v.date && s !== end && wd >= 2 && wd <= 4 && !extras.has(s)) continue;
      (map[s] ||= []).push({ id, ...v, end, multi: end !== v.date });
    }
  }
  for (const k in map) map[k].sort((a, b) => (b.multi - a.multi) || (a.time || '99').localeCompare(b.time || '99') || (a.createdAt || 0) - (b.createdAt || 0));
  return map;
}
const extrasSet = () => new Set(Object.values(state.items).filter(v => v.type === 'extra').map(v => v.date));

function itemHtml(e) {
  const span = e.multi ? `<small>${fmt(parse(e.date), { weekday: 'short', day: 'numeric' })} → ${fmt(parse(e.end), { weekday: 'short', day: 'numeric', month: 'short' })}</small>` : '';
  const time = e.time ? `<span class="time">${esc(e.time.replace(':', 'h'))}</span>` : '';
  return `<button class="item${e.multi ? ' multi' : ''}" data-edit="${e.id}">${time}${e.emoji ? e.emoji + ' ' : ''}${esc(e.text)}${span}</button>`;
}

function dayHtml(s, cls, evs, today) {
  const d = parse(s), f = ferie(s);
  return `<div class="day ${cls}${s === today ? ' today' : ''}" style="--m:${MONTH_HUES[d.getMonth()]}" data-add="${s}" role="button" tabindex="0">
    <div class="day-head"><span class="dow">${fmt(d, { weekday: 'short' }).replace('.', '')}</span>
      <span class="num">${d.getDate()}</span>${f ? `<span class="tag-ferie">${esc(f)}</span>` : ''}</div>
    <div class="items">${(evs || []).map(itemHtml).join('')}</div>
    ${(evs || []).length ? '' : '<span class="add-hint">＋ ajouter</span>'}
  </div>`;
}

function extraHtml(s, evs, auto) {
  const d = parse(s), f = ferie(s);
  return `<div class="extra${auto ? ' ferie-auto' : ''}" style="--m:${MONTH_HUES[d.getMonth()]}" data-add="${s}" role="button" tabindex="0">
    <div class="day-head"><span class="dow">${fmt(d, { weekday: 'short' }).replace('.', '')}</span><span class="num">${d.getDate()}</span></div>
    <div class="body">
      ${f ? `<span><span class="tag-ferie">${esc(f)}</span></span>` : ''}
      <div class="items">${(evs || []).map(itemHtml).join('')}</div>
      ${(evs || []).length ? '' : '<span class="add-hint">＋ ajouter</span>'}
    </div>
  </div>`;
}

function render() {
  const list = $('#list');
  const today = todayIso();
  const now = new Date();
  const dow = now.getDay();
  const thisSat = addDays(now, dow === 0 ? -1 : 6 - dow);
  const start = addDays(thisSat, -7 * state.pastWeeks);
  const evs = eventsByDate(), extras = extrasSet(), hols = holidaysAll();
  let html = '';
  html += `<div class="past-btns"><button class="more-past" data-action="past">↑ ${state.pastWeeks ? 'Voir plus loin' : 'Voir les week-ends passés'}</button>`
    + (state.pastWeeks ? `<button class="more-past" data-action="hide-past">Masquer les passés</button>` : '') + `</div>`;

  let lastMonth = '';
  for (let w = 0; w < WEEKS_AHEAD + state.pastWeeks; w++) {
    const sat = addDays(start, 7 * w), sun = addDays(sat, 1);
    const sS = iso(sat), sD = iso(sun);

    // Jours de semaine avant ce week-end (lundi → vendredi) : ajoutés, fériés, ou avec des trucs prévus
    const gap = [];
    for (let i = 5; i >= 1; i--) {
      const s = iso(addDays(sat, -i));
      if (extras.has(s) || evs[s]) gap.push([s, false]);
      else if (ferie(s)) gap.push([s, true]);
    }
    const monthKey = fmt(sat, { month: 'long', year: 'numeric' });
    const hue = MONTH_HUES[sat.getMonth()];
    if (monthKey !== lastMonth) { html += `<div class="month" style="--m:${hue}">${cap(monthKey)}</div>`; lastMonth = monthKey; }

    html += `<div class="gap">${gap.map(([s, auto]) => extraHtml(s, evs[s], auto)).join('')}
      <button class="add-day" data-addday="${iso(addDays(sat, -5))}">＋ jour en semaine</button></div>`;

    const hol = holidayOn(sS, hols) || holidayOn(sD, hols);
    const past = sD < today;
    const current = sS === iso(thisSat);
    html += `<article style="--m:${hue}" class="we${hol ? ' holiday' : ''}${past ? ' past' : ''}${current ? ' current' : ''}" ${current ? 'id="current"' : ''}>
      ${current ? '<span class="badge-now">Ce week-end</span>' : ''}
      ${hol ? `<div class="ribbon">🏖️ ${esc(hol.label)}</div>` : ''}
      <div class="days">${dayHtml(sS, 'sat', evs[sS], today)}${dayHtml(sD, 'sun', evs[sD], today)}</div>
    </article>`;
  }
  list.innerHTML = html;
}

function setSync(s) {
  state.sync = s;
  const el = $('#sync');
  el.className = 'sync ' + s;
  el.title = { ok: 'Synchronisé', off: 'Hors ligne — sera synchronisé plus tard', local: 'Sur ce téléphone uniquement' }[s];
}

/* ── Feuilles (modales du bas) ─────────────────────────────── */
function openSheet(html, onMount) {
  const sheet = $('#sheet');
  sheet.innerHTML = html;
  sheet.hidden = false; $('#backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  onMount?.(sheet);
}
function closeSheet() {
  $('#sheet').hidden = true; $('#backdrop').hidden = true;
  document.body.style.overflow = '';
}
$('#backdrop').addEventListener('click', closeSheet);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2600);
}

// Ajouter / modifier un truc prévu
function openEvent(date, id, prefill) {
  const ev = id ? state.items[id] : { text: '', emoji: '', ...prefill };
  date = ev.date || date;
  let emoji = ev.emoji || '';
  let from = date, to = ev.end && ev.end > date ? ev.end : date;
  const isWeekday = ![0, 6].includes(parse(date).getDay());
  const canRemoveDay = isWeekday && state.items['extra-' + date] && !id;
  openSheet(`
    <h2>${longDate(date)}</h2>
    <p class="sub">${ferie(date) ? '🎌 ' + esc(ferie(date)) + ' · ' : ''}${id ? 'Modifier' : 'Qu\'est-ce qui est prévu ?'}</p>
    <textarea id="ev-text" placeholder="Ex : Dîner chez Julie, 20h" maxlength="200">${esc(ev.text)}</textarea>
    <div class="time-row">
      <span>🕒 Horaire</span>
      <input id="ev-time" type="time" value="${esc(ev.time || '')}" aria-label="Horaire">
      <button id="time-clear" type="button">Aucun</button>
    </div>
    <div class="span-box">
      <div class="span-row"><span>Du</span><button data-step="from:-1" aria-label="Commencer un jour plus tôt">−</button><b id="from-l"></b><button data-step="from:1" aria-label="Commencer un jour plus tard">+</button></div>
      <div class="span-row"><span>Au</span><button data-step="to:-1" aria-label="Finir un jour plus tôt">−</button><b id="to-l"></b><button data-step="to:1" aria-label="Finir un jour plus tard">+</button></div>
      <p class="note" id="span-n"></p>
    </div>
    <div class="emojis">${EMOJIS.map(e => `<button data-emoji="${e}" class="${e === emoji ? 'on' : ''}">${e || '∅'}</button>`).join('')}</div>
    <div class="row">
      ${id ? '<button class="btn danger" id="ev-del">Supprimer</button>' : ''}
      ${canRemoveDay ? '<button class="btn danger" id="day-del">Retirer ce jour</button>' : ''}
      <button class="btn primary" id="ev-save">${id ? 'Enregistrer' : 'Ajouter'}</button>
    </div>`, sheet => {
    const ta = sheet.querySelector('#ev-text');
    setTimeout(() => ta.focus(), 250);
    const showSpan = () => {
      const lbl = s => cap(fmt(parse(s), { weekday: 'short', day: 'numeric', month: 'short' }));
      sheet.querySelector('#from-l').textContent = lbl(from);
      sheet.querySelector('#to-l').textContent = lbl(to);
      const n = Math.round((parse(to) - parse(from)) / 86400e3) + 1;
      sheet.querySelector('#span-n').textContent = n > 1 ? `Sur ${n} jours` : 'Un seul jour · utilise + / − pour l\'étirer avant ou après';
    };
    showSpan();
    sheet.querySelector('#time-clear').onclick = () => { sheet.querySelector('#ev-time').value = ''; };
    sheet.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
      const [k, n] = b.dataset.step.split(':');
      if (k === 'from') { from = iso(addDays(parse(from), +n)); if (from > to) to = from; }
      else { to = iso(addDays(parse(to), +n)); if (to < from) from = to; }
      showSpan();
    sheet.querySelector('#time-clear').onclick = () => { sheet.querySelector('#ev-time').value = ''; };
    });
    sheet.querySelectorAll('[data-emoji]').forEach(b => b.onclick = () => {
      emoji = b.dataset.emoji;
      sheet.querySelectorAll('[data-emoji]').forEach(x => x.classList.toggle('on', x === b));
    });
    sheet.querySelector('#ev-save').onclick = () => {
      const text = ta.value.trim();
      if (!text) { if (id) store.remove(id); closeSheet(); return; }
      const data = { type: 'event', date: from, text, emoji, createdAt: ev.createdAt || Date.now() };
      if (to > from) data.end = to;
      const time = sheet.querySelector('#ev-time').value;
      if (time) data.time = time;
      store.set(id || newId(), data);
      closeSheet();
    };
    sheet.querySelector('#ev-del')?.addEventListener('click', () => {
      store.remove(id);
      closeSheet(); toast('Supprimé');
    });
    sheet.querySelector('#day-del')?.addEventListener('click', () => {
      store.remove('extra-' + date); closeSheet();
    });
  });
}

// ── Invitations (.ics) reçues par mail ────────────────────────
// Lit le premier événement d'une invitation (Outlook, Teams, Google…) : titre, jour, heure, fin
function parseIcs(raw) {
  const text = String(raw || '').replace(/\r?\n[ \t]/g, '');
  const block = (text.match(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/) || [])[1];
  if (!block) return null;
  const get = k => { const m = block.match(new RegExp('^' + k + '((?:;[^:\\r\\n]*)?):(.*)$', 'm')); return m ? { params: m[1], value: m[2].trim() } : null; };
  const when = f => {
    if (!f) return null;
    const m = f.value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{0,2}(Z)?)?/);
    if (!m) return null;
    if (!m[4]) return { date: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
    // En UTC (Z) : on convertit en heure locale. Sinon (TZID) : on garde l'heure telle quelle
    const d = m[6] ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5])) : new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
    return { date: iso(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
  };
  const start = when(get('DTSTART'));
  if (!start) return null;
  const endF = when(get('DTEND'));
  let end = start.date;
  if (endF) end = endF.allDay ? iso(addDays(parse(endF.date), -1)) : endF.date;
  const title = (get('SUMMARY')?.value || 'Invitation').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').slice(0, 200);
  return { date: start.date, end: end > start.date ? end : undefined, time: start.allDay ? '' : start.time, text: title };
}
function importIcs(raw) {
  const p = parseIcs(raw);
  if (!p) { toast('Invitation illisible'); return; }
  const dup = Object.values(state.items).some(v => v.type === 'event' && v.date === p.date && (v.text || '').trim().toLowerCase() === p.text.trim().toLowerCase());
  if (dup) { toast('Déjà dans le planning'); return; }
  openEvent(p.date, null, p);
}

// Choisir un jour de semaine à ajouter entre deux week-ends
function openAddDay(mondayIso) {
  const mon = parse(mondayIso);
  const days = [0, 1, 2, 3, 4].map(i => iso(addDays(mon, i)));
  openSheet(`
    <h2>Ajouter un jour</h2>
    <p class="sub">Un pont, un jour férié, un congé…</p>
    <div class="choices">${days.map(s => `<button class="btn" data-day="${s}">${longDate(s)}${ferie(s) ? ' · 🎌 ' + esc(ferie(s)) : ''}</button>`).join('')}</div>`,
  sheet => sheet.querySelectorAll('[data-day]').forEach(b => b.onclick = () => {
    const s = b.dataset.day;
    store.set('extra-' + s, { type: 'extra', date: s });
    openEvent(s);
  }));
}

// Réglages
function openSettings() {
  const code = localStorage.getItem('we-code');
  const manual = holidaysAll().filter(h => h.manual).sort((a, b) => a.start.localeCompare(b.start));
  openSheet(`
    <h2>Réglages</h2>

    <h3>Vacances scolaires</h3>
    <p class="note" style="margin-top:0">Zone A (Annecy) : les dates officielles sont chargées automatiquement depuis data.education.gouv.fr.</p>

    <h3>Vacances ajoutées à la main</h3>
    <div class="list-rows">${manual.map(h => `<div class="r"><span>🏖️ <b>${esc(h.label)}</b><br>${shortDate(h.start)} → ${shortDate(h.end)}</span><button data-delhol="${h.id}">Retirer</button></div>`).join('') || '<p class="note">Aucune pour l\'instant.</p>'}</div>
    <input id="hol-label" placeholder="Nom (ex : Vacances en Bretagne)" style="margin-top:10px">
    <div class="grid2"><input id="hol-start" type="date" aria-label="Début"><input id="hol-end" type="date" aria-label="Fin"></div>
    <div class="row"><button class="btn" id="hol-add">＋ Ajouter ces vacances</button></div>

    <h3>Invitation reçue par mail</h3>
    <label class="btn" style="display:block;text-align:center">📩 Importer une invitation (.ics)<input id="ics-file" type="file" accept=".ics,text/calendar" hidden></label>

    <h3>Partage</h3>
    ${firebaseConfig ? `
      <p class="note" style="margin-top:0">Envoie ce lien à la personne avec qui tu partages le planning. Elle l'ouvre sur son iPhone et vous voyez la même chose.</p>
      <div class="code" id="share-link">${esc(shareLink(code))}</div>
      <div class="row"><button class="btn primary" id="share">Partager le lien</button></div>
      <div class="row"><button class="btn" id="join">Rejoindre un autre planning</button></div>
    ` : `<p class="note" style="margin-top:0">Pour l'instant, le planning est enregistré sur ce téléphone uniquement. Pour le partager, suis l'étape « Firebase » du guide (README du dépôt GitHub).</p>`}
    <div class="row"><button class="btn" id="close">Fermer</button></div>`, sheet => {
    sheet.querySelector('#ics-file').onchange = async e => { const f = e.target.files[0]; if (f) importIcs(await f.text()); };
    sheet.querySelectorAll('[data-delhol]').forEach(b => b.onclick = () => { store.remove(b.dataset.delhol); openSettings(); });
    sheet.querySelector('#hol-add').onclick = () => {
      const label = sheet.querySelector('#hol-label').value.trim() || 'Vacances';
      const s = sheet.querySelector('#hol-start').value, e = sheet.querySelector('#hol-end').value || s;
      if (!s) { toast('Choisis une date de début'); return; }
      store.set(newId(), { type: 'holiday', label, start: s < e ? s : e, end: s < e ? e : s });
      openSettings(); toast('Vacances ajoutées');
    };
    sheet.querySelector('#share')?.addEventListener('click', async () => {
      const url = shareLink(code);
      try {
        if (navigator.share) await navigator.share({ title: 'Nos week-ends', text: 'Notre planning des week-ends 💛', url });
        else { await navigator.clipboard.writeText(url); toast('Lien copié'); }
      } catch { /* partage annulé */ }
    });
    sheet.querySelector('#join')?.addEventListener('click', () => openJoin());
    sheet.querySelector('#close').onclick = closeSheet;
  });
}

function extractCode(v) {
  let t = String(v || '');
  try { t = decodeURIComponent(t); } catch { /* lien déjà décodé */ }
  t = t.replace(/\s+/g, ' ');
  const m = t.match(/p=([a-z0-9]{16,})/i) || t.trim().match(/^([a-z0-9]{16,})$/i);
  return m ? m[1].toLowerCase() : null;
}
function openJoin() {
  openSheet(`
    <h2>Rejoindre un planning</h2>
    <p class="sub">Colle le lien (ou le code) reçu.</p>
    <input id="join-code" placeholder="https://… ou code" autocapitalize="off" autocorrect="off">
    <div class="row"><button class="btn" id="cancel">Annuler</button><button class="btn primary" id="ok">Rejoindre</button></div>`, sheet => {
    sheet.querySelector('#cancel').onclick = closeSheet;
    sheet.querySelector('#ok').onclick = () => {
      const c = extractCode(sheet.querySelector('#join-code').value);
      if (!c) { toast(/github\.io/.test(sheet.querySelector('#join-code').value) ? 'Ce lien ne contient pas le code du planning (#p=…)' : 'Lien ou code invalide'); return; }
      localStorage.setItem('we-code', c); location.reload();
    };
  });
}

/* ── Clics ─────────────────────────────────────────────────── */
$('#list').addEventListener('click', e => {
  const t = e.target.closest('[data-edit],[data-add],[data-addday],[data-action]');
  if (!t) return;
  if (t.dataset.edit) { e.stopPropagation(); openEvent(null, t.dataset.edit); }
  else if (t.dataset.add) openEvent(t.dataset.add);
  else if (t.dataset.addday) openAddDay(t.dataset.addday);
  else if (t.dataset.action === 'settings') openSettings();
  else if (t.dataset.action === 'past') { state.pastWeeks += 8; render(); window.scrollTo(0, 0); }
  else if (t.dataset.action === 'hide-past') { state.pastWeeks = 0; render(); document.getElementById('current')?.scrollIntoView({ block: 'center' }); }
});
$('#btn-settings').onclick = openSettings;
$('#btn-today').onclick = () => document.getElementById('current')?.scrollIntoView({ behavior: 'smooth', block: 'center' });

/* ── Démarrage ─────────────────────────────────────────────── */
function welcome() {
  $('#list').innerHTML = `
    <div class="welcome">
      <div class="big">🗓️</div>
      <h2>Bienvenue !</h2>
      <p>Un planning tout simple de vos week-ends, partagé à deux.</p>
      <div class="choices">
        <button class="btn primary" id="w-new">✨ Créer notre planning</button>
        <button class="btn" id="w-join">🔗 J'ai reçu un lien</button>
      </div>
    </div>`;
  $('#w-new').onclick = () => { localStorage.setItem('we-code', newCode()); localStorage.setItem('we-migrate', '1'); location.reload(); };
  $('#w-join').onclick = openJoin;
}

let holidaysLoaded = false;
let pendingIcs = null;

// Événements préparés par Claude (presets.json) : ajoutés une seule fois, sans doublon
// (si un truc du même genre existe déjà ce jour-là, on ne l'ajoute pas ; si tu le supprimes, il ne revient pas)
let presetsDone = false;
async function applyPresets() {
  if (presetsDone) return; presetsDone = true;
  try {
    const res = await fetch('presets.json', { cache: 'no-store' });
    if (!res.ok) return;
    const { items = [], normalize = [], planning } = await res.json();
    // Ces événements ne concernent que notre planning à nous : on compare l'empreinte du code (jamais le code lui-même)
    const code = localStorage.getItem('we-code');
    if (!code || !crypto.subtle) return;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
    const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    if (planning && hex !== planning) return;
    // Liste des ajouts déjà faits : sur ce téléphone + partagée (pour qu'un événement supprimé par l'un ne revienne pas chez l'autre)
    const done = new Set([...JSON.parse(localStorage.getItem('we-presets') || '[]'), ...(state.items['meta-presets']?.done || [])]);
    const before = done.size;
    let added = 0;
    // Harmonisation ponctuelle des événements déjà saisis (ex. tous les dimanches de ski au même nom)
    for (const n of normalize) {
      if (done.has(n.id)) continue;
      done.add(n.id);
      for (const [id, v] of Object.entries(state.items)) {
        if (v.type !== 'event') continue;
        if (n.weekday != null && parse(v.date).getDay() !== n.weekday) continue;
        const t = (v.text || '').toLowerCase();
        if (n.match.some(m => t.includes(m))) store.set(id, { ...v, ...n.set });
      }
    }
    for (const p of items) {
      if (done.has(p.id)) continue;
      done.add(p.id);
      if (state.items[p.id]) continue;
      const key = (p.match || p.text).toLowerCase();
      const dup = Object.values(state.items).some(v => v.type === 'event' && v.date === p.date && (v.text || '').toLowerCase().includes(key));
      if (dup) continue;
      const { id, match, ...data } = p;
      store.set(id, { ...data, createdAt: Date.now() });
      added++;
    }
    localStorage.setItem('we-presets', JSON.stringify([...done]));
    if (store instanceof CloudStore && (done.size !== before || (state.items['meta-presets']?.done || []).length !== done.size))
      store.set('meta-presets', { type: 'meta', done: [...done] });
    if (added) toast(`${added} événement${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''} au planning`);
  } catch (e) { console.warn('presets', e); }
}
async function start() {
  // Lien de partage : …#p=CODE
  const fromHash = extractCode(location.hash);
  const icsMatch = location.hash.match(/[#&]ics=([^&]*)/);
  if (icsMatch) { try { pendingIcs = decodeURIComponent(icsMatch[1]); } catch { pendingIcs = icsMatch[1]; } }
  if (fromHash) localStorage.setItem('we-code', fromHash);
  if (fromHash || icsMatch) history.replaceState(null, '', location.pathname);

  if (firebaseConfig) {
    const code = localStorage.getItem('we-code');
    if (!code) { setSync('local'); welcome(); return; }
    try {
      store = await CloudStore.create(firebaseConfig, code);
      // Nouveau planning partagé : on y recopie ce qui était déjà noté sur ce téléphone
      if (localStorage.getItem('we-migrate')) {
        const local = JSON.parse(localStorage.getItem('we-items') || '{}');
        const ids = Object.keys(local);
        for (const id of ids) store.set(id, local[id]);
        const done = JSON.parse(localStorage.getItem('we-presets') || '[]');
        if (done.length) store.set('meta-presets', { type: 'meta', done });
        localStorage.removeItem('we-migrate');
        if (ids.length) setTimeout(() => toast(`${ids.length} événements recopiés dans le planning partagé`), 800);
      }
    }
    catch (e) { console.error(e); toast('Mode hors ligne'); store = new LocalStore(); }
  } else {
    store = new LocalStore();
  }

  store.subscribe((items, sync) => {
    state.items = items;
    setSync(sync);
    if (!holidaysLoaded) { holidaysLoaded = true; loadSchoolHolidays(ZONE).then(render); }
    if (sync !== 'off' || Object.keys(items).length) applyPresets();
    const first = !$('#current');
    render();
    if (first) document.getElementById('current')?.scrollIntoView({ block: 'center' });
    if (pendingIcs && (sync !== 'off' || Object.keys(items).length)) { const t = pendingIcs; pendingIcs = null; importIcs(t); }
  });
}
start();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
