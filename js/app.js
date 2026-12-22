import { SetTracker, OneEuro, buildQueue, catalogFor, framing, CHECK_NAMES } from './engine.js';
import { dbx } from './dropbox.js';
import { createListener, supported as voiceSupported, homeScreenApp } from './voice.js';

/* ---------- utilità ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
// ora vera e mai all'indietro: performance.now si ferma quando l'iPad si blocca, e i recuperi verrebbero corti
let lastNow = 0;
const now = () => lastNow = Math.max(lastNow, Date.now() / 1000);
const iso = t => new Date(t * 1000).toISOString();
const clock = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const fmt = (n, d = 1) => n == null ? '–' : Number(n).toLocaleString('it-IT', { maximumFractionDigits: d });
const rangeStr = r => !r ? '' : r[0] === r[1] ? String(r[0]) : r[0] + '–' + r[1];
const uid = () => Math.random().toString(36).slice(2, 10);
const store = {
  get(k, d) { try { const v = localStorage.getItem('gymalert.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('gymalert.' + k, JSON.stringify(v)); } catch (e) {} }
};
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2800); }

// nomi per l’allenamento libero (gli stessi del Quaderno)
const FREE = [['squat_bil', 'Squat con bilanciere'], ['rdl_bil', 'Stacco rumeno con bilanciere'], ['panca_bil', 'Panca piana bilanciere'], ['incl_db_press', 'Distensioni con manubri su panca a 30°'], ['traz_zav', 'Trazioni zavorrate'], ['chinup', 'Chin-up'], ['rem_bil', 'Rematore bilanciere'], ['rem_1b', 'Rematore a 1 braccio con manubrio'], ['tbar_row', 'Rematore a T con landmine'], ['lento_bil', 'Lento in piedi con bilanciere'], ['landmine', 'Landmine press a 1 braccio'], ['alz_lat', 'Alzate laterali'], ['incl_rev_fly', 'Alzate posteriori con petto su panca'], ['curl_ez', 'Curl bilanciere EZ'], ['incl_curl', 'Curl su panca inclinata'], ['spider', 'Spider curl'], ['hammer_cross', 'Curl a martello trasversale'], ['jm_press', 'JM press con EZ'], ['oh_ez', 'Estensioni sopra la testa con EZ'], ['dip_zav', 'Dip alle parallele'], ['tr_push_rial', 'Piegamenti'], ['leg_ext', 'Leg extension alla panca'], ['leg_curl_panca', 'Leg curl sdraiato alla panca'], ['bulg_def', 'Bulgarian split squat'], ['lm_squat', 'Squat con landmine'], ['hip_thrust', 'Hip thrust con bilanciere'], ['calf_piedi', 'Calf raise in piedi a 1 gamba'], ['knee_raise', 'Ginocchia al petto alle parallele'], ['crunch_zav', 'Crunch zavorrato'], ['upright', 'Tirata al mento con EZ']];

/* ---------- stato ---------- */
const S = {
  settings: Object.assign({ voice: true, count: true, cam: 'user', model: 'full', idle: 7, kgMode: 'ask', wuMode: 'guide', vcmd: 'off', height: 175, trace: false }, store.get('settings', {})),
  plan: null, queue: [], qi: 0, exIndex: [],
  session: null, tracker: null, phase: 'setup', adj: 0, said: 0, tail: null, join: null, timer: null, hist: store.get('hist', {}), trace: [],
  rest: null, lastSet: null, kgSel: null, mini: null, lastWarm: null, paused: false, gateOpen: false, landmarker: null, video: null, demo: null,
  lastFrameT: 0, poseErr: 0, framingT: 0, spokenOnce: {}, sync: { state: 'off', at: null }
};
const saveSettings = () => store.set('settings', S.settings);

/* ---------- voce ---------- */
let VOICE = null, AC = null;
function pickVoice() { const v = speechSynthesis.getVoices(); VOICE = v.find(x => /^it/i.test(x.lang) && /enhanced|premium|alice|federica/i.test(x.name)) || v.find(x => /^it/i.test(x.lang)) || null; }
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text, interrupt = false, after = null) {
  if (!S.settings.voice || !('speechSynthesis' in window) || !text) return;
  if (interrupt) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'it-IT'; u.rate = 1.08; if (VOICE) u.voice = VOICE;
  // il microfono sente anche KENSEI: i comandi dentro questa frase non valgono finché la dice (stima, poi la fine vera)
  const h = LISTEN && LISTEN.echo(text, 1500 + text.length * 90);
  u.onend = u.onerror = () => { if (h) h.done(); if (after) after(); };
  speechSynthesis.speak(u);
}

/* ---------- comandi a voce ----------
   'cmd': comandi sempre attivi, la serie parte anche da sola quando resti fermo; 'go': la serie parte solo con «via» (o il bottone Via) */
let LISTEN = null;
const goMode = () => S.settings.vcmd === 'go';
const MIC_TXT = { ascolto: 'Microfono: ti ascolto', rete: 'Microfono: senza rete', negato: 'Microfono: permesso negato', nomic: 'Microfono: non trovato', assente: 'Comandi a voce: non disponibili qui', spento: '' };
let MIC_LAST = null;
function micState(st) {
  const c = $('#mic-chip'), was = MIC_LAST; MIC_LAST = st; if (!c) return;
  c.textContent = MIC_TXT[st] || ''; c.hidden = !c.textContent; c.classList.toggle('ok', st === 'ascolto');
  if (st === 'negato' && was !== 'negato') toast('Microfono negato: consenti il microfono a Safari per questo sito (Impostazioni › Safari), oppure usa i bottoni');
  if (st === 'assente' || st === 'nomic') renderReadyText();
}
function voiceAvailable() { return voiceSupported() && !homeScreenApp(); }
function startVoice() {
  if (S.settings.vcmd === 'off') { stopVoice(); return; }
  if (!voiceAvailable()) { micState('assente'); if (homeScreenApp()) toast('I comandi a voce funzionano aprendo KENSEI in Safari, non dalla schermata Home'); return; }
  if (!LISTEN) LISTEN = createListener({ onCommand: voiceCommand, onState: micState });
  LISTEN.start();
}
function stopVoice() { if (LISTEN) LISTEN.stop(); LISTEN = null; micState('spento'); }
function voiceCommand(cmd, heard, val) {
  if (!S.session || S.phase === 'done' || S.phase === 'setup') return;
  const click = id => { const b = $('#' + id); if (b && !b.hidden) b.click(); }, live = S.tracker && S.tracker.reps.length > 0;
  if (cmd === 'go') { goNow(); return; }
  if (cmd === 'pause') { if (!S.paused) click('b-pause'); return; }
  // «riprendi» quando la serie parte solo a voce vale anche come «via»; nel recupero «continua» aggiunge alla serie appena finita
  if (cmd === 'resume') { if (S.paused) { if (goMode()) goNow(); else click('b-pause'); } else if (S.rest) continueSet(); return; }
  if (cmd === 'undo') { click('b-undo'); return; }
  if (cmd === 'plus') { click('b-plus'); return; }
  if (cmd === 'minus') { click('b-minus'); return; }
  if (cmd === 'next') { if (!live) click('b-next'); return; }
  if (cmd === 'info') { speak(whereAmI(), true); return; }
  if (cmd === 'rir') { const s = S.lastSet; if (!s || live) return; s.rir = Math.min(10, Math.floor(val)); renderRir(s); persist(); speak(s.rir ? 'Riserva ' + (s.rir === 1 ? 'una' : s.rir) : 'A cedimento', true); return; }
  if (cmd === 'kg') { const ex = curEx(); if (!hasKg(ex) || val > 500) return; setKg(ex, val); speak(kgWords(curKg(ex)), true); return; }
  if (cmd === 'reps') { if (live) { S.adj += Math.round(val) - shownCount(); renderCount(true); } else if (S.lastSet) fixReps(Math.round(val)); speak('Corretto: ' + Math.round(val), true); return; }
  // «fine» chiude la serie in corso, il riscaldamento o la prova a tempo; da fermo non fa niente
  if (cmd === 'end' && (isGen() || S.timer || live || S.adj > 0)) click('b-end');
}
const kgWords = v => String(v).replace('.', ',') + (v === 1 ? ' chilo' : ' chili');
// «ripeti», «quanto manca?»: dove sei e cosa c'è da fare
function whereAmI() {
  const ex = curEx(); if (isGen()) return 'Riscaldamento generale'; if (!ex) return '';
  if (S.tracker && S.tracker.reps.length) return 'Sei a ' + shownCount();
  const left = S.rest ? S.rest.target - (now() - S.rest.t0) : S.mini ? S.mini.target - (now() - S.mini.t0) : 0, q = curItem();
  return (left > 1 ? 'Mancano ' + restWords(Math.round(left)) + '. ' : '') + (q.wu != null ? ex.n + ', ' + describe(q) : ex.n + ', serie ' + (setsOf(ex.id).length + 1) + ' di ' + ex.s + ', ' + (ex.r && ex.r[0] !== ex.r[1] ? 'da ' + ex.r[0] + ' a ' + ex.r[1] : rangeStr(ex.r)) + ' ' + unitOf(ex) + (hasKg(ex) && curKg(ex) != null ? ', ' + kgWords(curKg(ex)) : '')) + ', ' + placeOf(ex);
}
// parti adesso: chiude recupero o pausa breve e conta da subito
function goNow() {
  if (S.paused) { $('#b-pause').click(); if (S.tracker && S.tracker.armed) return; }
  if (isGen()) { $('#b-skip').click(); }
  if (S.rest) { if (canJoin() && now() - S.rest.t0 < Math.min(30, S.rest.target * 0.4)) { continueSet(true); return; } S.gateOpen = true; closeRest(); }
  if (S.mini) { S.mini = null; renderBar(); }
  S.gateOpen = true;
  if (S.tracker && S.tracker.timeOnly) { if (!S.timer) startTimed(); return; }
  if (!S.tracker || S.tracker.armed) return;
  S.goReq = now(); setState('Ti guardo…', 'go');
}
// testo di attesa: dipende da come parte la serie
function readyText() {
  if (S.tracker && S.tracker.timeOnly) return 'Prova a tempo: ' + (S.settings.vcmd !== 'off' && LISTEN ? 'di’ «via» o ' : '') + 'tocca Via';
  if (goMode()) return voiceAvailable() && LISTEN ? 'In posizione: di’ «via» o tocca Via' : 'In posizione: tocca Via';
  return 'Mettiti in posizione e resta fermo un attimo';
}
function renderReadyText() { if (S.phase === 'ready' && S.tracker && !S.tracker.armed && !isGen() && !S.mini && !S.rest && !S.paused) setState(readyText()); renderBar(); }
function unlockAudio() {
  try { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume(); } catch (e) {}
  if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
}
function beep(f = 880, d = 0.25) { if (!AC) return; try { const o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = f; o.connect(g); g.connect(AC.destination); const t = AC.currentTime; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d); o.start(t); o.stop(t + d + 0.05); } catch (e) {} }
const NUM = ['zero', 'una', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci'];
const say = n => n <= 10 ? NUM[Math.max(0, n)] : String(n);
const restWords = s => { const m = Math.floor(s / 60), r = s % 60; return (m ? (m === 1 ? 'un minuto' : m + ' minuti') : '') + (r ? (m ? ' e ' : '') + r + ' secondi' : ''); };

/* ---------- piano ---------- */
function exById(id) { return (S.plan && S.plan.ex || []).find(e => e.id === id) || null; }
function setPlan(plan) {
  S.plan = plan; S.queue = buildQueue(plan, { warm: S.settings.wuMode !== 'skip' });
  S.exIndex = []; for (const q of S.queue) if (!S.exIndex.includes(q.exId)) S.exIndex.push(q.exId);
}
function freePlan(id) {
  const name = (FREE.find(f => f[0] === id) || [id, id])[1];
  return { v: 1, free: true, key: { program: null, code: null, date: today() }, name: 'Allenamento libero', ex: [{ id, n: name, s: 3, r: [8, 12], rir: [1, 2], rest: 90, t: '2-0-1', kg: [] }] };
}
function renderPlanBox(msg) {
  const box = $('#plan-box');
  if (!S.plan) { box.innerHTML = '<p>' + esc(msg || 'Nessun allenamento dal Quaderno.') + '</p><p class="muted">Apri il Quaderno sulla seduta di oggi: lo manda qui da solo, se Dropbox è collegato. Oppure scegli “Allenamento libero”.</p>'; return; }
  const p = S.plan, old = p.key && p.key.date && p.key.date !== today();
  box.innerHTML = '<p><b style="font:800 26px var(--head)">' + esc(p.name) + '</b>' + (p.key && p.key.date ? ' <span class="muted">· ' + esc(new Date(p.key.date + 'T12:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })) + '</span>' : '') + '</p>'
    + (old ? '<p class="err">È il piano di un altro giorno: aprendo il Quaderno su oggi arriva quello giusto.</p>' : '')
    + '<ol>' + p.ex.map(e => '<li>' + esc(e.n) + ' <span class="muted">· ' + (e.topReps ? 'top set × ' + e.topReps + ', poi ' + (e.s - 1) + ' × ' + esc(rangeStr(e.r)) : e.s + ' × ' + esc(rangeStr(e.r))) + (e.kg && e.kg[0] != null ? ' · ' + fmt(e.kg[0]) + ' kg' : '') + ' · ' + esc(placeOf(e)) + ((e.wu || []).length ? ' · ' + e.wu.length + (e.wu.length === 1 ? ' avvicinamento' : ' avvicinamenti') : '') + '</span></li>').join('') + '</ol>' + (p.gen ? '<p class="muted">Prima di tutto: riscaldamento generale di ' + (p.genMin || 5) + ' minuti.</p>' : '');
}
async function loadPlan(quiet) {
  let plan = null, msg = '';
  if (dbx.connected()) {
    try { plan = await dbx.latestPlan(); if (!plan) msg = 'Dropbox collegato, ma il Quaderno non ha ancora mandato nessun allenamento.'; }
    catch (e) { msg = 'Non riesco a leggere il piano da Dropbox: ' + e.message; }
  } else msg = 'Dropbox non collegato: collegalo nelle impostazioni qui sotto per ricevere il piano dal Quaderno.';
  if (!plan) plan = store.get('plan', null);
  if (plan && plan.ex && plan.ex.length) { setPlan(plan); store.set('plan', plan); }
  renderPlanBox(msg); $('#b-start').disabled = !S.plan;
  if (!quiet && msg && S.plan) $('#load-msg').textContent = msg;
  return !!plan;
}

/* ---------- seduta ---------- */
function newSession() {
  const p = S.plan, key = Object.assign({ date: today() }, p.key || {});
  const saved = store.get('session', null);
  if (saved && saved.key && saved.key.date === key.date && saved.key.code === key.code && saved.key.program === key.program && !saved.finished) return saved;
  return { v: 1, app: 'gym-alert', key, name: p.name, startedAt: new Date().toISOString(), updatedAt: null, finished: false, sets: [], warm: [], genDone: false, skipWu: [] };
}
const setsOf = exId => S.session.sets.filter(s => s.exId === exId);
// prossimo elemento della coda non ancora fatto
const warmOf = exId => (S.session.warm || []).filter(w => w.exId === exId);
// un elemento della coda è fatto: avvicinamento registrato o saltato, serie di lavoro registrata;
// gli avvicinamenti di un esercizio già iniziato non servono più
function itemDone(q) {
  const ss = S.session;
  if (q.gen) return !!ss.genDone || ss.sets.length > 0 || (ss.warm || []).length > 0;
  if (q.wu != null) return warmOf(q.exId).some(w => w.k === q.wu) || setsOf(q.exId).length > 0 || (ss.skipWu || []).includes(q.exId);
  return setsOf(q.exId).length > q.set;
}
function nextQi(from = 0) {
  for (let i = 0; i < S.queue.length; i++) { const j = (from + i) % S.queue.length; if (!itemDone(S.queue[j])) return j; }
  return -1;
}
const curItem = () => S.queue[S.qi] || null;
// dove mettersi rispetto all'iPad per un esercizio
function placeOf(ex) { const c = ex ? catalogFor(ex.id, ex.n) : {}; return c.f === 'time' ? 'resta nell’inquadratura' : c.where || 'mettiti ' + (c.view || 'di lato'); }
function curEx() { const q = curItem(); return q && !q.gen ? exById(q.exId) : null; }
const curWu = () => { const q = curItem(), ex = curEx(); return q && q.wu != null && ex && ex.wu ? ex.wu[q.wu] : null; };
const isGen = () => { const q = curItem(); return !!(q && q.gen); };
// esercizio da seguire con la fotocamera: durante il riscaldamento generale è il primo della coda dopo
function trackEx() { if (!isGen()) return curEx(); const q = S.queue.find((x, j) => j > S.qi && !x.gen && !itemDone(x)); return q ? exById(q.exId) : null; }
function armTracker() {
  const ex = trackEx(); S.adj = 0; S.spokenOnce = {};
  if (isGen()) S.genT0 = now();
  const aspect = S.video && S.video.videoWidth ? S.video.videoWidth / S.video.videoHeight : 16 / 9;
  S.newTracker = (e, o = {}) => new SetTracker(e, Object.assign({ idleEnd: S.settings.idle, aspect, height: (Number(S.settings.height) || 175) / 100 }, o));
  const w = curWu(); S.tracker = ex ? S.newTracker(ex, w ? { target: w.reps } : {}) : null; clearLive(); S.timer = S.join = S.tail = null;
  S.gateOpen = false;
  renderHud(); renderKgPanel(true); renderNote(); renderBar();
  if (S.phase === 'ready' && !isGen() && !S.mini && !S.rest) setState(readyText());
}
function clearLive() { S.said = 0; S.trail = []; S.lastGrade = null; renderRepStrip(); }
// testo a sinistra: riscaldamento generale, indicazione libera di avvicinamento
function renderNote() {
  const box = $('#notepanel'), q = curItem(), ex = curEx(); let title = '', txt = '';
  if (q && q.gen) { title = 'Riscaldamento generale, ' + (S.plan.genMin || 5) + ' minuti'; txt = S.plan.gen; }
  else if (q && q.wu != null) { const w = curWu(); title = 'Avvicinamento ' + (q.wu + 1) + ' di ' + ex.wu.length; txt = (w.kg != null ? w.label + ' × ' + w.reps : (ex.wuNote || w.label + ' × ' + w.reps)) + '. Non conta come serie di lavoro.'; }
  else if (ex && ex.wuNote && !setsOf(ex.id).length && !warmOf(ex.id).length) { title = 'Avvicinamento'; txt = ex.wuNote + '. Fallo fuori dall’inquadratura, poi la prima serie.'; }
  box.hidden = !txt || S.phase === 'setup' || S.phase === 'done'; if (box.hidden) return;
  $('#note-title').textContent = title; $('#note-txt').textContent = txt;
}
function renderBar() {
  const q = curItem(), b = $('#b-skip');
  b.hidden = !(q && q.wu != null) && !S.mini;
  b.textContent = S.mini ? 'Era una serie di lavoro' : 'Salta avvicinamenti';
  const go = goMode() && S.tracker && !S.tracker.armed && !S.tracker.timeOnly && !(q && q.gen) && S.phase !== 'rest';
  const tm = S.tracker && S.tracker.timeOnly && !S.timer && !(q && q.gen), green = !!(go || tm);
  $('#b-end').textContent = q && q.gen ? 'Riscaldamento fatto' : green ? 'Via' : S.timer ? 'Stop' : 'Fine serie';
  $('#b-end').classList.toggle('green', green); $('#b-end').classList.toggle('red', !green);
}
function planKg(ex, n) { const k = ex.kg || []; return k[n] ?? k[k.length - 1] ?? null; }
// nelle prove a tempo il Quaderno conta secondi, nelle camminate metri
const unitOf = ex => catalogFor(ex.id, ex.n).f !== 'time' ? 'ripetizioni' : ex.k === 'carry' ? 'metri' : 'secondi';
const NOKG = new Set(['plyo', 'bw', 'time']);
const hasKg = ex => ex && !NOKG.has(ex.k) && (ex.k === 'carry' || catalogFor(ex.id, ex.n).f !== 'time');
const roundKg = v => Math.round(v * 4) / 4;
// peso proposto: quello del Quaderno, spostato della stessa differenza che hai scelto tu nella serie prima (così il back-off resta un back-off)
function defaultKg(ex, n) {
  const p = planKg(ex, n), last = setsOf(ex.id).slice(-1)[0];
  if (last && last.kg != null) { const pp = planKg(ex, last.n); return p != null && pp != null ? roundKg(Math.max(0, p + (last.kg - pp))) : last.kg; }
  return p;
}
function curKg(ex) {
  if (!ex) return null; const n = setsOf(ex.id).length;
  return S.kgSel && S.kgSel.exId === ex.id && S.kgSel.n === n ? S.kgSel.value : defaultKg(ex, n);
}
function setKg(ex, v) { if (!ex) return; S.kgSel = { exId: ex.id, n: setsOf(ex.id).length, value: v == null || !Number.isFinite(v) ? null : roundKg(Math.max(0, v)) }; renderKgPanel(); renderHud(); if (S.rest) renderKgNext(); }
function renderKgPanel(pulse) {
  const ex = curEx(), box = $('#kgpanel');
  const show = S.phase !== 'setup' && S.phase !== 'done' && hasKg(ex) && S.settings.kgMode === 'ask' && !curWu() && !isGen();
  box.hidden = !show; if (!show) return;
  const v = curKg(ex), p = planKg(ex, setsOf(ex.id).length), inp = $('#kg-in');
  if (document.activeElement !== inp) inp.value = v == null ? '' : String(v).replace('.', ',');
  $('#kg-lbl').textContent = 'Peso di questa serie · ' + (ex.unit || 'kg');
  $('#kg-note').textContent = p == null ? 'Il Quaderno non ha un carico: scrivi quello che hai messo.' : v === p ? 'Come nel Quaderno.' : 'Nel Quaderno: ' + fmt(p) + '. Registro ' + fmt(v) + '.';
  if (pulse) { box.classList.remove('ask'); void box.offsetWidth; box.classList.add('ask'); }
}
function renderKgNext() {
  const ex = curEx(), inp = $('#kgn-in'); if (!inp) return;
  const show = hasKg(ex) && !curWu(); for (const el of [inp.parentElement, inp.parentElement.previousElementSibling, $('#kgn-note')]) el.hidden = !show;
  if (!show) return;
  const v = curKg(ex), p = planKg(ex, setsOf(ex.id).length);
  if (document.activeElement !== inp) inp.value = v == null ? '' : String(v).replace('.', ',');
  $('#kgn-unit').textContent = ex.unit || 'kg';
  $('#kgn-note').textContent = ex.n + (p != null && p !== v ? ' · nel Quaderno ' + fmt(p) : '') + '. Cambialo mentre carichi i dischi.';
}
const parseKg = s => { const v = parseFloat(String(s).replace(',', '.')); return Number.isFinite(v) ? v : null; };
// recupero tra due serie: solo se è credibile (dopo una serie segnata a mano l'orario non si sa)
function restBetween(prev, tStart, target) {
  if (!prev || !prev.tEnd || prev.manual || tStart == null) return null;
  const r = Math.round((new Date(iso(tStart)) - new Date(prev.tEnd)) / 1000); return r >= 5 && r <= Math.max(600, 3 * (target || 90)) ? r : null;
}
function recordSet(sum) {
  const ex = exById(sum.exId) || curEx(); const n = setsOf(ex.id).length;
  const prevW = S.session.sets[S.session.sets.length - 1], lw = (S.session.warm || []).slice(-1)[0];
  const prev = lw && (!prevW || lw.tEnd > prevW.tEnd) ? lw : prevW, pex = prev && exById(prev.exId);
  const set = {
    id: uid(), exId: ex.id, name: ex.n, n, reps: Math.max(0, sum.reps + S.adj), partials: sum.partials, sides: sum.sides, kg: hasKg(ex) ? curKg(ex) : null, kgPlan: planKg(ex, n),
    // la riserva la dici tu: la stima della fotocamera resta a parte (rirCam), così non finisce nel Quaderno al posto della tua
    rir: null, rirEst: null, rirCam: sum.rirEst ?? null,
    tStart: sum.tStart != null ? iso(sum.tStart) : null, tEnd: iso(sum.tEnd ?? now()), dur: sum.dur ?? null, manual: sum.tStart == null || undefined, rest: restBetween(prev, sum.tStart, pex && pex.rest),
    ecc: sum.ecc, conc: sum.conc, vl: sum.vl, score: sum.score, view: sum.view || null, romChecked: sum.romChecked ?? null, faults: (sum.faults || []).map(f => ({ k: f.k, sev: f.sev, txt: f.txt, cue: f.cue, n: f.n })), manualAdj: S.adj || 0, repsDetail: sum.repsDetail,
    vel: sum.vMean ?? null, travel: sum.travel ?? null, jump: sum.jump ?? null, good: sum.good || [], fix: sum.fix || null, quality: sum.quality || null
  };
  S.session.sets.push(set); S.lastSet = set; persist(); saveTrace(set);
  return set;
}
function fixReps(n) { const s = S.lastSet; if (!s) return; n = Math.max(0, n); s.manualAdj = (s.manualAdj || 0) + n - s.reps; s.reps = n; persist(); if (S.rest) openRest(s, S.rest.target, S.rest.t0); }

/* ---------- mini-serie: cluster, rest-pause, myo-rep ----------
   se entro 30 secondi ricominci lo stesso esercizio nello stesso posto (o dici «continua»), le ripetizioni si aggiungono alla serie appena finita */
const canJoin = () => !!(S.rest && S.lastSet && S.rest.set === S.lastSet && !S.timer && catalogFor(S.lastSet.exId, S.lastSet.name).f !== 'time');
function continueSet(byVoice) {
  if (!canJoin()) return; const ex = exById(S.lastSet.exId); if (!ex) return;
  S.join = S.lastSet; S.joinT = now(); S.tracker = S.newTracker(ex, { target: 2 }); S.tail = null; S.adj = 0; clearLive(); closeRest(true); S.phase = 'ready'; S.gateOpen = true; renderHud(); renderBar();
  speak('Continuo la serie di prima', true); if (byVoice || goMode()) S.goReq = now(); else setState(readyText());
}
function joinSet(sum) {
  const s = S.join, more = Math.max(0, sum.reps + S.adj); S.join = null;
  s.parts = (s.parts || [s.reps]).concat(more); s.reps += more; s.partials = (s.partials || 0) + (sum.partials || 0); s.tEnd = iso(sum.tEnd ?? now()); s.repsDetail = (s.repsDetail || []).concat(sum.repsDetail || []);
  if (s.sides && sum.sides) for (const k of ['L', 'R']) s.sides[k] += sum.sides[k];
  S.lastSet = s; persist(); return more;
}
// non era la continuazione: l'ultima parte diventa una serie nuova
function splitSet() {
  const s = S.lastSet; if (!s || !s.parts || s.parts.length < 2) return; const n = s.parts.pop(); s.reps -= n; if (s.parts.length < 2) delete s.parts;
  const d = (s.repsDetail || []).splice(-n), x = Object.assign({}, s, { id: uid(), n: setsOf(s.exId).length, reps: n, parts: undefined, repsDetail: d, rir: null, tStart: null, manual: true, rest: null, faults: [], fix: null, good: [], manualAdj: 0 });
  S.session.sets.push(x); S.lastSet = x; S.qi = nextQi(0); if (S.qi < 0) { persist(); finish(); return; } armTracker(); persist(); openRest(x, S.rest ? S.rest.target : 90, S.rest ? S.rest.t0 : now()); toast('Registrata come serie nuova');
}

/* ---------- l'altra volta e i tuoi record ----------
   dalle sedute passate su Dropbox (o su questo iPad): per ogni data ed esercizio le serie [kg, ripetizioni, salto] */
const compact = ses => { const o = {}; for (const x of ses.sets || []) if (x.reps) (o[x.exId] = o[x.exId] || []).push([x.kg ?? null, x.reps, x.jump ?? null]); return o; };
async function loadHistory() {
  if (!dbx.connected()) return;
  try {
    const files = (await dbx.list('/live')).map(f => f.name).filter(n => /^\d{4}-\d\d-\d\d\.txt$/.test(n)).sort().reverse(), day = today();
    for (const f of files.slice(0, 20)) { const d = f.slice(0, 10); if (d === day || S.hist[d]) continue; try { S.hist[d] = compact(JSON.parse(await dbx.download('/live/' + f))); } catch (e) {} }
    store.set('hist', S.hist); if (S.session) renderHud();
  } catch (e) {}
}
const pastOf = exId => { const d0 = S.session ? S.session.key.date : today(); return Object.keys(S.hist).filter(d => d < d0 && S.hist[d] && S.hist[d][exId]).sort().reverse().map(d => ({ date: d, sets: S.hist[d][exId] })); };
const lastTime = (exId, n) => { const p = pastOf(exId)[0]; return p && p.sets[n] ? { date: p.date, kg: p.sets[n][0], reps: p.sets[n][1] } : null; };
const setWords = o => (o.kg ? fmt(o.kg) + ' × ' : '') + o.reps;
// massimale stimato (Epley): confronta serie con pesi e ripetizioni diversi
const e1rm = (kg, reps) => kg > 0 ? kg * (1 + Math.min(reps, 12) / 30) : reps;
function progress(set) {
  if (set.quality && set.quality.level === 'scarsa' && !set.manualAdj) return null;
  const past = pastOf(set.exId), prev = lastTime(set.exId, set.n); if (!past.length || !set.reps) return null;
  const same = past.flatMap(p => p.sets).filter(x => !!x[0] === !!set.kg), best = Math.max(0, ...same.map(x => e1rm(x[0], x[1]))), jb = Math.max(0, ...same.map(x => x[2] || 0));
  // un record vale dopo almeno due sedute con questo esercizio
  const rec = past.length > 1 && best && e1rm(set.kg, set.reps) > best * 1.005 && !setsOf(set.exId).some(x => x !== set && e1rm(x.kg, x.reps) >= e1rm(set.kg, set.reps));
  const d = prev && [set.kg != null && prev.kg != null && set.kg !== prev.kg ? (set.kg > prev.kg ? '+' : '−') + fmt(Math.abs(set.kg - prev.kg)) + ' kg' : '', set.reps !== prev.reps ? (set.reps > prev.reps ? '+' : '−') + Math.abs(set.reps - prev.reps) + ' rip' : ''].filter(Boolean).join(', ');
  return { rec, jumpRec: past.length > 1 && set.jump && jb && set.jump > jb, prev, txt: prev ? (d || 'uguale') : '' };
}

/* ---------- registrazione dei movimenti (solo se la accendi) ----------
   i punti del corpo della serie, mai il video, nella tua cartella Dropbox: servono a tarare il conteggio su come ti muovi tu */
const TPTS = [0, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
function pushTrace(w, img, t) {
  if (!S.settings.trace || !dbx.connected() || S.demo) return; const b = S.trace, l = b[b.length - 1]; if (l && t - l[0] < 0.06) return;
  b.push([t, img, w]); if (S.phase !== 'set') while (b.length && t - b[0][0] > 60) b.shift();
}
async function saveTrace(set) {
  const b = S.trace; S.trace = []; if (!S.settings.trace || b.length < 20) return;
  const f = b.map(([t, img, w]) => [Math.round((t - b[0][0]) * 1000)].concat(img && w ? TPTS.flatMap(i => [Math.round(img[i].x * 1e4), Math.round(img[i].y * 1e4), Math.round((img[i].visibility ?? 1) * 100), Math.round(w[i].x * 1e3), Math.round(w[i].y * 1e3), Math.round(w[i].z * 1e3)]) : []));
  const ex = exById(set.exId) || {}, out = { v: 1, set: set.id, ex: set.exId, n: set.name, t: ex.t, r: ex.r, side: !!ex.side, reps: set.reps, aspect: S.tracker && S.tracker.o.aspect, height: S.settings.height, pts: TPTS, f };
  try { await dbx.upload('/tracce/' + set.tEnd.slice(0, 19).replace(/:/g, '') + '_' + set.exId + '.txt', JSON.stringify(out)); const old = (await dbx.list('/tracce')).map(x => x.path_lower).sort().reverse().slice(80); for (const p of old) dbx.remove(p); } catch (e) {}
}

/* ---------- salvataggio e sincronizzazione con il Quaderno ---------- */
let syncTimer = null;
function persist() {
  S.session.updatedAt = new Date().toISOString(); store.set('session', S.session);
  clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 1200);
  renderSync();
}
async function syncNow() {
  if (!dbx.connected() || !S.session) { S.sync.state = 'off'; renderSync(); return; }
  S.sync.state = 'busy'; renderSync();
  try { await dbx.upload('/live/' + S.session.key.date + '.txt', JSON.stringify(S.session)); S.sync = { state: 'ok', at: new Date() }; }
  catch (e) { S.sync.state = 'err'; S.sync.msg = e.message; clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 20000); }
  renderSync();
}
function renderSync() {
  const c = $('#sync-chip'), s = S.sync;
  c.className = 'chip ' + (s.state === 'ok' ? 'ok' : s.state === 'err' ? 'bad' : '');
  c.textContent = !dbx.connected() ? 'Quaderno: Dropbox non collegato' : s.state === 'busy' ? 'Quaderno: invio…' : s.state === 'ok' ? 'Quaderno aggiornato ' + s.at.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : s.state === 'err' ? 'Quaderno: invio non riuscito, riprovo' : 'Quaderno: in attesa della prima serie';
}

/* ---------- interfaccia ---------- */
function renderHud() {
  const ex = curEx(), q = curItem();
  if (q && q.gen) {
    $('#ex-name').textContent = 'Riscaldamento generale';
    $('#ex-sub').innerHTML = '<span class="tag wu">' + (S.plan.genMin || 5) + ' minuti</span><span class="tag">poi: ' + esc((trackEx() || {}).n || '') + '</span>';
    renderCount(); return;
  }
  if (S.join) { $('#ex-name').textContent = S.join.name; $('#ex-sub').innerHTML = '<span class="tag set">Continua la serie ' + (S.join.n + 1) + '</span><span class="tag">finora ' + S.join.reps + '</span>'; renderCount(); return; }
  if (!ex) { $('#ex-name').textContent = 'Allenamento completato'; $('#ex-sub').innerHTML = ''; return; }
  const w = curWu();
  if (w) {
    $('#ex-name').textContent = ex.n;
    const t = ['<span class="tag wu">Avvicinamento ' + (q.wu + 1) + ' di ' + ex.wu.length + '</span>', '<span class="tag">' + w.reps + ' rip</span>'];
    if (w.kg != null) t.push('<span class="tag">' + esc(w.label) + '</span>');
    t.push('<span class="tag">non conta come serie</span>');
    t.push('<span class="tag">' + esc(placeOf(ex)) + '</span>');
    $('#ex-sub').innerHTML = t.join(''); renderCount(); return;
  }
  const n = setsOf(ex.id).length, cfg = catalogFor(ex.id, ex.n), kg = hasKg(ex) ? curKg(ex) : null;
  const target = ex.topReps && n === 0 ? String(ex.topReps) : rangeStr(ex.r);
  $('#ex-name').textContent = ex.n;
  const tags = ['<span class="tag set">Serie ' + Math.min(n + 1, Math.max(ex.s, n + 1)) + ' di ' + ex.s + '</span>', '<span class="tag">' + esc(target) + ' ' + ({ ripetizioni: 'rip' }[unitOf(ex)] || unitOf(ex)) + (ex.side ? ' per lato' : '') + '</span>'];
  if (kg != null) tags.push('<span class="tag">' + fmt(kg) + ' kg</span>');
  if (ex.rir) tags.push('<span class="tag">RIR ' + esc(rangeStr(ex.topRir != null && n === 0 ? [ex.topRir, ex.topRir] : ex.rir)) + '</span>');
  if (ex.t) tags.push('<span class="tag">tempo ' + esc(ex.t) + '</span>');
  tags.push('<span class="tag">' + esc(placeOf(ex)) + '</span>');
  const lt = lastTime(ex.id, n); if (lt) tags.push('<span class="tag last">l’altra volta ' + esc(setWords(lt)) + '</span>');
  $('#ex-sub').innerHTML = tags.join('');
  renderCount();
}
// il numero sul tabellone: durante la serie a un lato mostra il lato che sta lavorando di più
function shownCount() { const tr = S.tracker; if (!tr) return 0; const o = tr.cfg.side && !tr.timeOnly ? tr.sideCounts() : null; return Math.max(0, (o ? Math.max(o.L, o.R) : tr.count()) + S.adj); }
function renderCount(bump) {
  const tr = S.tracker, c = $('#count'), tm = S.timer;
  c.textContent = String(tm ? (tm.go ? Math.floor(now() - tm.t0) : Math.ceil(tm.t0 - now())) : shownCount());
  if (tm) $('#count-lbl').textContent = !tm.go ? 'preparati' : 'secondi' + (tm.sides ? tm.sides.length ? ' · secondo lato' : ' · primo lato' : '');
  else if (tr && tr.cfg.side && !tr.timeOnly) { const s = tr.sideCounts(); $('#count-lbl').textContent = 'sinistra ' + s.L + ' · destra ' + s.R; }
  else $('#count-lbl').textContent = curWu() && !S.join ? 'ripetizioni · avvicinamento' : S.join ? 'in più nella stessa serie' : 'ripetizioni';
  if (bump) { c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
}
function setState(text, cls = '') { const s = $('#state'); s.textContent = text; s.className = 'state ' + cls; }
// colore del voto: verde da 85, giallo da 70, rosso sotto
const grade = v => v == null ? '' : v >= 85 ? 'g' : v >= 70 ? 'y' : 'r';
const ms = v => v == null ? '–' : v.toFixed(2).replace('.', ',');
function renderRepStrip() {
  const tr = S.tracker, el = $('#lr-reps'); if (!el) return;
  const reps = tr ? tr.reps : [];
  el.innerHTML = reps.slice(-10).map((r, i, a) => '<span class="rs ' + grade(r.score) + '"><i>rip ' + (reps.length - a.length + i + 1) + '</i>' + r.score + '</span>').join('');
}
function showLastRep(rep) {
  const box = $('#lastrep'); box.hidden = false;
  const k = (l, v, c = '') => '<span class="lr-k ' + c + '">' + l + ' <b>' + v + '</b></span>';
  $('#lr-row').innerHTML = k('voto', rep.score, 'v-' + grade(rep.score)) + (rep.vMean != null ? k('velocità', ms(rep.vMean) + ' m/s') : '') + (rep.travel != null ? k('escursione', rep.travel + ' cm') : '')
    + (rep.jump ? k('salto', rep.jump + ' cm') : rep.ecc != null ? k('discesa', fmt(rep.ecc) + '"') : '');
  renderRepStrip();
  S.lastGrade = { g: rep.faults.some(f => f.sev === 'err') ? 'r' : grade(rep.score), t: now() };
  const f = rep.faults[0];
  $('#lr-fault').innerHTML = f ? '<span class="fault ' + (f.sev === 'err' ? '' : 'warn') + '">' + esc(f.cue) + '</span>' : '';
}

/* ---------- eventi del motore ---------- */
function onEvents(evs, t) {
  let last = null, cue = '', removed = false;
  for (const e of evs) {
    if (e.type === 'setStart') {
      if (S.phase === 'rest') closeRest(true);
      if (S.mini) { S.mini = null; renderBar(); }
      S.phase = 'set'; setState('Serie in corso', 'go'); $('#frame-msg').hidden = true;
    }
    if (e.type === 'rep') { last = e; cue = e.cue || cue; }
    if (e.type === 'removed') removed = true;
    // la ripetizione si è chiusa: voto e misure definitivi
    if (e.type === 'update' && e.rep === S.tracker.reps[S.tracker.reps.length - 1]) showLastRep(e.rep);
    if (e.type === 'armed') {
      beep(990, 0.15); S.goReq = null;
      if (S.rest) closeRest(true);
      if (S.mini) { S.mini = null; renderBar(); }
      setState('Pronto: vai', 'go'); if (!e.retro) speak(e.byCommand ? 'Vai' : 'Pronto', true); renderBar();
    }
    if (e.type === 'disarmed') setState(readyText());
    // una ripetizione sola e poi più niente: ti stavi sistemando
    if (e.type === 'discarded') { if (e.n > 1) toast('Ho visto solo ' + e.n + ' movimenti: non li segno come serie. Se lo era, tocca +1 fino al numero giusto e poi Fine serie'); S.phase = 'ready'; S.adj = 0; clearLive(); renderCount(); setState(readyText()); renderBar(); }
    if (e.type === 'partial' && S.tracker.reps.length) { $('#lr-fault').innerHTML = '<span class="fault warn">Ripetizione parziale: non contata, ampiezza troppo corta</span>'; if (!S.spokenOnce.partial) { S.spokenOnce.partial = true; speak('Parziale, non contata: fai tutta l’ampiezza'); } }
    if (e.type === 'viewHint') {
      const ex = curEx(); const msg = 'Per controllare bene ' + (ex ? ex.n : 'l’esercizio') + ' mettiti ' + e.want + ' alla fotocamera: adesso ti vedo ' + e.got + '. Conto lo stesso, ma senza controllare l’ampiezza';
      toast(msg); speak('Mettiti ' + e.want + ' alla fotocamera per il controllo completo');
    }
    if (e.type === 'setEnd') { endSet(e.set, t); return; }
  }
  if (last) sayRep(last.rep, cue);
  else if (removed) { renderCount(); renderRepStrip(); $('#lr-fault').innerHTML = '<span class="fault warn">Tolta una ripetizione: non era della serie</span>'; }
}
// il numero si dice una volta sola, e mai all'indietro: rileggendo la serie una ripetizione può comparire più tardi o sparire
function sayRep(rep, cue) {
  renderCount(true); showLastRep(rep);
  // dopo una pausa la serie riprende: lo stato torna «Serie in corso» alla prima ripetizione
  if (S.phase === 'set' && !S.paused) setState('Serie in corso', 'go');
  const n = shownCount(), ex = curEx(), w = curWu(), out = [], more = n > S.said; S.said = Math.max(S.said, n);
  if (S.settings.count && more) out.push(say(n));
  if (cue) out.push(cue);
  if (w && !S.join) { if (n === w.reps && more) out.push('Basta così'); speak(out.join('. '), true); return; }
  if (ex && !S.join) {
    const k = setsOf(ex.id).length, top = ex.topReps && k === 0 ? ex.topReps : ex.r && ex.r[1], lt = lastTime(ex.id, k);
    if (top && n >= top && !S.spokenOnce.top) { out.push('In cima al range'); S.spokenOnce.top = true; }
    else if (lt && n === lt.reps + 1 && !S.spokenOnce.beat && (!hasKg(ex) || (curKg(ex) ?? 0) >= (lt.kg ?? 0))) { out.push('Una in più dell’altra volta'); S.spokenOnce.beat = true; }
    // velocità crollata: su un fondamentale da non portare a cedimento, o su un esercizio esplosivo (oltre il 20% non alleni più la potenza)
    const v = S.tracker.velocity(), slow = S.tracker.expl ? v.vl != null && v.vl >= 0.2 : ex.nf && v.rir != null && ex.rir && v.rir < ex.rir[0];
    if (slow && !S.spokenOnce.vel) { out.push('Velocità in calo: chiudi qui'); S.spokenOnce.vel = true; }
  }
  if (out.length) speak(out.join('. '), true);
}
function endSet(sum, t) {
  if (S.join) { const n = joinSet(sum), s = S.lastSet; S.trace = []; S.phase = 'rest'; armTracker(); speak((n ? 'Più ' + say(n) + ': ' : '') + 'in tutto ' + s.reps + '.', true); openRest(s, (exById(s.exId) || {}).rest || 90, sum.tEnd ?? t); return; }
  if (curWu()) { endWarm(sum, t); return; }
  if (isGen()) { S.session.genDone = true; S.qi = nextQi(S.qi); }
  const ex = curEx(), done = S.tracker; const set = recordSet(sum);
  S.phase = 'rest';
  // prossimo esercizio della coda
  S.qi = nextQi(S.qi);
  const nx = curEx();
  const restSec = ex.rest ?? 90;
  const top = set.faults[0], pr = progress(set), rec = pr && pr.rec ? ' Nuovo record!' : pr && pr.jumpRec ? ' Record di salto: ' + set.jump + ' centimetri!' : '';
  if (S.qi < 0) { speak('Serie finita: ' + set.reps + '.' + rec + ' Allenamento completato, ottimo lavoro', true); finish(); return; }
  armTracker();
  if (restSec <= 0) { S.phase = 'ready'; speak(set.reps + '. Subito ' + nx.n, true); setState('Superserie: vai', 'go'); return; }
  const nk = curWu() ? ' Prossimo: ' + describe(curItem()) + '.' : hasKg(nx) && S.settings.kgMode === 'ask' && curKg(nx) != null ? ' Prossima serie: ' + kgWords(curKg(nx)) + '.' : '';
  // la riserva si chiede solo se puoi rispondere a voce; la domanda è l'ultima cosa detta, poi per 12 secondi basta un numero
  const unit = unitOf(ex), askRir = LISTEN && MIC_LAST === 'ascolto' && set.reps && ex.rir && unit === 'ripetizioni';
  speak('Serie finita: ' + set.reps + ' ' + unit + '.' + rec + (top ? ' Ricorda: ' + top.cue + '.' : '') + ' Recupero ' + restWords(restSec) + '.' + nk + (askRir ? ' Quante ne avevi ancora?' : ''), true, askRir ? () => LISTEN && LISTEN.ask() : null);
  openRest(set, restSec, sum.tEnd ?? t);
  // per 30 secondi un secondo contatore guarda se riprendi lo stesso esercizio (cluster, rest-pause, myo-rep)
  if (canJoin() && restSec >= 60 && !goMode()) S.tail = { tr: S.newTracker(ex, { target: 2 }), ref: done, until: (sum.tEnd ?? t) + 30, tEnd: sum.tEnd ?? t };
}

/* ---------- avvicinamenti: recupero breve, niente serie nel Quaderno ---------- */
function describe(q) {
  if (!q) return '';
  const ex = exById(q.exId); if (!ex) return '';
  if (q.wu != null) { const w = ex.wu[q.wu]; return 'avvicinamento ' + (q.wu + 1) + ': ' + (w.kg != null ? (w.kg === 0 ? w.label : String(w.kg).replace('.', ',') + ' chili') : w.label) + ' per ' + w.reps; }
  const kg = hasKg(ex) ? curKgOf(ex) : null;
  return 'serie di lavoro di ' + ex.n + (kg != null ? ', ' + String(kg).replace('.', ',') + ' chili' : '');
}
function curKgOf(ex) { return S.kgSel && S.kgSel.exId === ex.id && S.kgSel.n === setsOf(ex.id).length ? S.kgSel.value : defaultKg(ex, setsOf(ex.id).length); }
function endWarm(sum, t) {
  const q = curItem(), ex = curEx(), w = curWu();
  const rec = { exId: ex.id, k: q.wu, label: w.label, kg: w.kg, reps: Math.max(0, sum.reps + S.adj), tEnd: iso(sum.tEnd ?? now()), score: sum.score, faults: (sum.faults || []).map(f => f.k) };
  (S.session.warm = S.session.warm || []).push(rec); S.lastWarm = { rec, sum }; persist();
  S.qi = nextQi(S.qi);
  if (S.qi < 0) { finish(); return; }
  const nq = curItem(), toWork = nq && nq.wu == null && !nq.gen;
  // tra un avvicinamento e l'altro il tempo di cambiare i dischi; prima della serie pesante 1-2 minuti
  const target = toWork ? 90 : 45;
  armTracker();
  S.mini = { t0: sum.tEnd ?? t, target, done: false }; S.phase = 'ready'; renderBar();
  const f = (sum.faults || [])[0];
  speak('Avvicinamento fatto.' + (f ? ' Attento: ' + f.cue + '.' : '') + ' Prossimo: ' + describe(nq) + '. Recupero ' + restWords(target) + '.', true);
}
function tickMini() {
  const m = S.mini; if (!m) return;
  const left = m.target - (now() - m.t0);
  setState((left >= 0 ? 'Recupero ' + clock(left) : 'Recupero finito') + ' · poi ' + describe(curItem()), 'rest');
  if (left <= 0 && !m.done) { m.done = true; beep(880, 0.4); speak('Tocca a te: ' + describe(curItem())); }
}
function tickGen() {
  if (!isGen() || S.genT0 == null) return;
  const el = now() - S.genT0, tot = (S.plan.genMin || 5) * 60;
  setState('Riscaldamento ' + clock(el) + ' di ' + clock(tot), el < tot ? 'go' : 'rest');
  if (el >= tot && !S.spokenOnce.gen) { S.spokenOnce.gen = true; beep(880, 0.4); speak('Cinque minuti: quando sei pronto tocca Riscaldamento fatto'); }
}

/* ---------- recupero ---------- */
function openRest(set, sec, t) {
  S.rest = { t0: t, target: sec, warned: false, done: false, set };
  $('#sh-rest').hidden = false; $('#bar').hidden = false;
  $('#rest-title').textContent = 'Recupero · ' + set.name;
  $('#rest-target').textContent = 'Obiettivo ' + clock(sec);
  const box = (b, s) => '<div><b>' + b + '</b><span>' + s + '</span></div>';
  const time = catalogFor(set.exId, set.name).f === 'time', nRep = set.parts ? set.parts.join(' + ') : '';
  $('#rest-sum').innerHTML = box(set.reps, time ? unitOf(exById(set.exId) || { id: set.exId, n: set.name }) : set.sides ? 'ripetizioni (sx ' + set.sides.L + ', dx ' + set.sides.R + ')' : 'ripetizioni' + (nRep ? ' (' + nRep + ')' : '') + (set.partials ? ', ' + set.partials + ' parziali' : ''))
    + (time ? '' : box(set.score ?? '–', 'voto di esecuzione') + (set.jump ? box(set.jump, 'salto migliore (cm)') : box(set.ecc != null ? fmt(set.ecc) + '"' : '–', 'discesa media')) + box(set.vel != null ? ms(set.vel) : '–', 'velocità media (m/s)') + box(set.vl != null ? Math.round(set.vl * 100) + '%' : '–', 'velocità persa')
    + box(set.travel != null ? set.travel : '–', 'escursione (cm)'));
  $('#b-split').hidden = !set.parts; $('#b-more').hidden = !canJoin();
  const q = set.quality, pr = progress(set);
  $('#rest-prog').innerHTML = (pr && (pr.rec || pr.jumpRec) ? '<span class="tag rec">' + (pr.rec ? 'Nuovo record' : 'Record di salto') + '</span> ' : '') + (pr && pr.prev ? 'Rispetto al ' + new Date(pr.prev.date + 'T12:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }) + ' (' + esc(setWords(pr.prev)) + '): <b>' + esc(pr.txt) + '</b>' : '');
  const qNote = q && q.level !== 'buona' ? '<p class="' + (q.level === 'scarsa' ? 'fix' : 'muted') + '" style="margin-top:10px">' + (q.level === 'scarsa' ? '<b>Ti ho visto male in questa serie:</b> controlla il numero; voto ed errori non li do.' : 'Misura discreta') + (q.why ? ' ' + esc(q.level === 'scarsa' ? q.why[0].toUpperCase() + q.why.slice(1) : '(' + q.why + ')') + '.' : '.') + '</p>' : '';
  const romNote = set.romChecked === false ? '<p class="muted" style="margin-top:10px">Profondità e ampiezza non controllate: la fotocamera non ti vedeva ' + esc(catalogFor(set.exId, set.name).view || 'di lato') + '.</p>' : '';
  const good = (set.good || []).length ? '<p class="good"><b>Fatto bene:</b> ' + esc(set.good.join(' · ')) + '</p>' : '';
  const fix = set.fix ? '<p class="fix"><b>La correzione che aiuta di più:</b> ' + esc(set.fix) + '</p>' : '';
  const clean = q && q.level !== 'scarsa' && !set.manual ? '<p style="margin-top:12px">Nessun errore che si ripete.</p>' : '';
  $('#rest-faults').innerHTML = qNote + romNote + good + fix + (set.faults.length ? '<h3>Da correggere</h3><ul class="flist">' + set.faults.map(f => '<li class="' + (f.sev === 'err' ? 'err' : '') + '">' + esc(f.cue) + ' <span class="muted">(' + f.n + ' rip. · ' + esc(f.txt) + ')</span></li>').join('') + '</ul>' : clean) + repTable(set);
  renderRir(set);
  renderKg(set); renderKgNext();
  const sel = $('#rest-ex'); sel.innerHTML = (S.plan.ex || []).map(e => '<option value="' + esc(e.id) + '"' + (e.id === set.exId ? ' selected' : '') + '>' + esc(e.n) + '</option>').join('');
  const nx = curEx(), nq = curItem();
  if (nq && nq.wu != null) { $('#next-line').textContent = nx.n + ' · ' + describe(nq) + ' · ' + placeOf(nx); setState('Recupero', 'rest'); return; }
  $('#next-line').textContent = nx ? nx.n + ', serie ' + (setsOf(nx.id).length + 1) + ' di ' + nx.s + ' · ' + (nx.topReps && !setsOf(nx.id).length ? nx.topReps : rangeStr(nx.r)) + ' rip' + (hasKg(nx) && curKg(nx) != null ? ' · ' + fmt(curKg(nx)) + ' kg' : '') + ' · ' + placeOf(nx) : '';
  setState('Recupero', 'rest');
}
// una riga per ripetizione: voto, velocità, escursione, tempi e controlli mancati
function repTable(set) {
  const R = set.repsDetail || []; if (!R.length) return '';
  const best = Math.max(...R.map(r => r.vMean || 0)), jump = R.some(r => r.jump);
  const row = (r, i) => '<tr><td class="n">' + (i + 1) + (set.sides && r.side ? ' ' + (r.side === 'L' ? 'sx' : 'dx') : '') + '</td><td class="n"><span class="rs ' + grade(r.score) + '">' + (r.score ?? '–') + '</span></td><td class="n">' + (jump ? r.jump ?? '–' : ms(r.vMean)) + '</td>'
    + '<td class="n">' + (best && r.vMean ? Math.round((1 - r.vMean / best) * 100) + '%' : '–') + '</td><td class="n">' + (r.travel ?? '–') + '</td><td class="n">' + (r.ecc != null ? fmt(r.ecc) + '"' : '–') + '</td><td class="n">' + (r.conc != null ? fmt(r.conc) + '"' : '–') + '</td>'
    + '<td>' + esc((r.failed || []).map(k => CHECK_NAMES[k] || k).join(', ') || '✓') + '</td></tr>';
  return '<h3>Ripetizione per ripetizione</h3><div class="tscroll"><table class="reps"><thead><tr><th>Rip</th><th>Voto</th><th>' + (jump ? 'salto cm' : 'm/s') + '</th><th>sotto la migliore</th><th>cm</th><th>discesa</th><th>salita</th><th>controlli mancati</th></tr></thead><tbody>' + R.map(row).join('') + '</tbody></table></div>';
}
function renderRir(set) {
  $('#rest-rir').innerHTML = [0, 1, 2, 3, 4].map(n => '<button type="button" data-rir="' + n + '" aria-pressed="' + (set.rir === n) + '">' + n + (n === 4 ? '+' : '') + '</button>').join('');
  $('#rir-note').textContent = set.rir != null ? 'Segnato: ' + set.rir + '.' : (S.settings.vcmd !== 'off' && voiceAvailable() ? 'Tocca, o di’ «riserva due».' : 'Tocca il numero.') + (set.rirCam != null ? ' Dalla velocità persa direi circa ' + set.rirCam + ', ma nel Quaderno va solo quello che dici tu.' : '');
}
function renderKg(set) { $('#kg-out').textContent = set.kg == null ? '–' : fmt(set.kg); const ex = exById(set.exId); $('#kg-unit').textContent = ex && ex.unit ? ex.unit : 'kg'; }
function closeRest(auto) {
  if (!S.rest) return;
  S.rest = null; S.tail = null; $('#sh-rest').hidden = true; renderKgPanel(!auto);
  if (!auto) setState(readyText());
}
function tickRest() {
  const r = S.rest; if (!r) return;
  const el = now() - r.t0, left = r.target - el;
  $('#rest-time').textContent = left >= 0 ? clock(left) : '+' + clock(-left);
  $('#rest-time').style.color = left < 0 ? 'var(--yellow)' : '';
  if (left <= 10 && !r.warned && r.target > 20) { r.warned = true; speak('Dieci secondi'); beep(660); }
  if (left <= 0 && !r.done) { r.done = true; const nx = curEx(), nq = curItem(); beep(880, 0.4); const lt = nx && nq && nq.wu == null && lastTime(nx.id, setsOf(nx.id).length);
    speak('Tocca a te: ' + (nq && nq.wu != null ? nx.n + ', ' + describe(nq) : nx ? nx.n + ', serie ' + (setsOf(nx.id).length + 1) + (lt ? '. L’altra volta ' + lt.reps + (lt.kg ? ' con ' + kgWords(lt.kg) : '') : '') : 'prossima serie')); }
}

/* ---------- prove a tempo: sospensione, plank, camminate ----------
   cinque secondi per metterti in posizione, poi il tempo a voce; quando lasci la posizione si ferma da solo (non nelle camminate) */
function startTimed() {
  const ex = curEx(); if (!ex) return; if (S.rest) { S.gateOpen = true; closeRest(true); } S.mini = null;
  const carry = ex.k === 'carry'; S.phase = 'set'; S.timer = { t0: now() + (carry ? 3 : 5), go: false, said: 0, carry, sides: ex.side && !carry ? [] : null, pose: [], gone: null };
  setState('Mettiti in posizione', 'rest'); speak(carry ? 'Pronto. Via tra tre secondi' : 'In posizione: via tra cinque secondi', true); renderBar(); renderCount();
}
function tickTimed(img) {
  const m = S.timer, ex = curEx(); if (!m || !ex) return; const el = now() - m.t0; renderCount();
  if (!m.go) { if (el >= 0) { m.go = true; beep(1200, 0.5); speak('Via', true); setState('Tieni', 'go'); } return; }
  const lo = ex.r ? ex.r[0] : null, hi = ex.r ? ex.r[1] : null, s = Math.floor(el);
  if (!m.carry && s > m.said && (s === lo || s === hi || s % 10 === 0)) { m.said = s; if (s === hi) { beep(880, 0.4); speak(s + ': in cima al range', true); } else if (S.settings.count || s === lo) speak(s === lo ? s + ', obiettivo raggiunto' : String(s), true); }
  // posizione di riferimento tra 1 e 3 secondi; se spalle e bacino si spostano di mezzo busto per un secondo, hai finito lì
  if (m.carry || !img) return; const c = (a, b) => ({ x: (img[a].x + img[b].x) / 2 * 16 / 9, y: (img[a].y + img[b].y) / 2 }), sh = c(11, 12), hp = c(23, 24);
  if (el < 1) return; if (el < 3) { m.pose.push([sh.x, sh.y, hp.x, hp.y]); return; } if (m.pose.length < 5) return;
  m.ref = m.ref || [0, 1, 2, 3].map(k => m.pose.map(p => p[k]).sort((a, b) => a - b)[m.pose.length >> 1]);
  const len = Math.max(0.1, Math.hypot(m.ref[0] - m.ref[2], m.ref[1] - m.ref[3])), d = Math.max(Math.hypot(sh.x - m.ref[0], sh.y - m.ref[1]), Math.hypot(hp.x - m.ref[2], hp.y - m.ref[3])) / len;
  if (d < 0.5) m.gone = null; else { m.gone = m.gone ?? now(); if (now() - m.gone > 1) endTimed(m.gone); }
}
function endTimed(t) {
  const m = S.timer, ex = curEx(); if (!m || !ex) return; if (!m.go) { S.timer = null; S.phase = 'ready'; renderCount(); setState(readyText()); renderBar(); return; }
  const secs = Math.max(1, Math.round(t - m.t0));
  if (m.sides && !m.sides.length) { m.sides.push(secs); Object.assign(m, { t0: now() + 8, go: false, said: 0, pose: [], ref: null, gone: null, first: m.first ?? m.t0 }); setState('Cambia lato', 'rest'); speak(secs + ' secondi. Cambia lato: via tra otto secondi', true); return; }
  const both = m.sides && m.sides.length ? [m.sides[0], secs] : null, start = m.first ?? m.t0; S.timer = null;
  endSet({ exId: ex.id, reps: m.carry ? (ex.r ? ex.r[0] : secs) : both ? Math.min(...both) : secs, partials: 0, sides: both ? { L: both[0], R: both[1] } : null, tStart: start, tEnd: t, dur: Math.round(t - start), faults: [], repsDetail: [] }, now());
}

/* ---------- fotocamera e MediaPipe ---------- */
const MP = '1.2.3';
// prima i file di MediaPipe pubblicati insieme a KENSEI (stesso sito, niente CDN), poi le copie sui CDN
const MP_BASES = [new URL('../vendor/mediapipe', import.meta.url).href.replace(/\/$/, ''), 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP, 'https://unpkg.com/@mediapipe/tasks-vision@' + MP];
// un file che non si carica arriva come evento del browser, non come errore: lo trasformo in una frase
function errText(e) {
  if (e && typeof Event !== 'undefined' && e instanceof Event) return 'non riesco a caricare un file del tracciamento' + (e.target && e.target.src ? ' (' + e.target.src.split('/').slice(-1)[0] + ')' : '') + ': controlla la connessione e riprova';
  return (e && (e.message || e.name)) || String(e);
}
async function loadPose(msg) {
  msg('Carico il tracciamento del corpo…');
  let vision = null, base = null;
  for (const b of MP_BASES) { try { vision = await import(b + '/vision_bundle.mjs'); base = b; break; } catch (e) {} }
  if (!vision) throw new Error('non riesco a scaricare il motore del tracciamento: controlla la connessione');
  const model = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_' + S.settings.model + '/float16/latest/pose_landmarker_' + S.settings.model + '.task';
  const opts = d => ({ baseOptions: { modelAssetPath: model, delegate: d }, runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
  let last = null;
  for (const b of [base, ...MP_BASES.filter(x => x !== base)]) {
    try {
      const files = await vision.FilesetResolver.forVisionTasks(b + '/wasm');
      msg('Carico il modello del corpo (' + ({ lite: 'leggero', heavy: 'massimo' }[S.settings.model] || 'completo') + ')…');
      try { return await vision.PoseLandmarker.createFromOptions(files, opts('GPU')); }
      catch (e) { last = last || e; return await vision.PoseLandmarker.createFromOptions(files, opts('CPU')); }
    } catch (e) { last = last || e; }
  }
  throw new Error(errText(last));
}
async function startCamera() {
  const v = $('#video');
  const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: S.settings.cam, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
  if (v.srcObject) for (const k of v.srcObject.getTracks()) k.stop();
  v.srcObject = st; await v.play();
  v.classList.toggle('mirror', S.settings.cam === 'user'); $('#overlay').classList.toggle('mirror', S.settings.cam === 'user');
  S.video = v;
}
// la fotocamera si può bloccare (una chiamata, Siri, l'iPad bloccato) e il tracciamento può perdere la scheda grafica: si riparte da soli
async function revive(what, t) {
  if (S.reviving || t - (S.reviveT || -99) < 8 || document.hidden) return; S.reviving = true; S.reviveT = t;
  try { if (what === 'camera') { await startCamera(); toast('Fotocamera ripartita'); } else { S.landmarker = await loadPose(() => {}); toast('Tracciamento ripartito'); } } catch (e) { setState('Fotocamera ferma: ricarica la pagina, le serie sono salvate', 'warn'); }
  S.reviving = false;
}
let wakeLock = null;
async function keepAwake() { try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {} }
// tornando sulla pagina il riconoscimento vocale va fatto ripartire (Safari lo ferma quando la pagina è nascosta)
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.phase !== 'setup') { S.lastFrameT = now(); keepAwake(); if (S.session && S.phase !== 'done' && S.settings.vcmd !== 'off') startVoice(); } });

/* ---------- disegno dello scheletro ---------- */
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32], [15, 19], [16, 20]];
const GHOST = new Set(['curl', 'ohext', 'legext', 'legcurl', 'wrist', 'abduct']);
const GRADE_COL = { g: '#3FBF6A', y: '#F2C230', r: '#E5312B' };
const SIDE_IDX = { L: { sh: 11, el: 13, wr: 15, hip: 23, kn: 25, an: 27, heel: 29, toe: 31, idx: 19 }, R: { sh: 12, el: 14, wr: 16, hip: 24, kn: 26, an: 28, heel: 30, toe: 32, idx: 20 } };
// solo per il disegno: i punti lisciati non tremano quando sei fermo, e se MediaPipe ti perde per un attimo lo scheletro resta. Il conteggio usa quelli originali
const SM = []; let drawn = null;
function smoothed(img, t) {
  if (!img) return drawn && t - drawn.t < 0.3 ? drawn.img : null;
  if (!drawn || t - drawn.t > 0.6) SM.length = 0;
  drawn = { t, img: img.map((p, i) => { const f = SM[i] || (SM[i] = [new OneEuro(1, 6), new OneEuro(1, 6)]); return { x: f[0].f(p.x, t), y: f[1].f(p.y, t), visibility: p.visibility }; }) };
  return drawn.img;
}
function draw(img) {
  const cv = $('#overlay'), ctx = cv.getContext('2d');
  const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  if (!img) return;
  // object-fit: cover per il video; in demo il fotogramma è 16:9 contenuto
  const vw = S.video && S.video.videoWidth || 16, vh = S.video && S.video.videoHeight || 9;
  const sc = S.demo ? Math.min(W / vw, H / vh) : Math.max(W / vw, H / vh), ox = (W - vw * sc) / 2, oy = (H - vh * sc) / 2;
  const P = i => [ox + img[i].x * vw * sc, oy + img[i].y * vh * sc];
  const Q = o => [ox + o.x * vw * sc, oy + o.y * vh * sc];
  const seen = i => (img[i].visibility ?? 1) > 0.4;
  const tr = S.tracker, live = tr && tr.fam && !tr.fam.timeOnly ? tr.live() : null;
  const side = live && live.side === 'R' ? SIDE_IDX.R : live && live.side === 'L' ? SIDE_IDX.L : tr && (tr.sideSeen.R || 0) > (tr.sideSeen.L || 0) ? SIDE_IDX.R : SIDE_IDX.L;
  // le linee del movimento che conta prendono il colore dell'ultima ripetizione: verde pulita, gialla con un difetto, rossa con un errore
  const chain = new Set();
  if (tr && tr.fam && tr.fam.ids) { const ids = tr.fam.ids.map(n => side[n]).filter(x => x != null); for (let i = 0; i + 1 < ids.length; i++) chain.add(ids[i] + '-' + ids[i + 1]).add(ids[i + 1] + '-' + ids[i]); }
  if (tr && tr.fam && tr.fam.cids) { chain.add('11-13').add('13-11').add('12-14').add('14-12'); }
  const gc = S.lastGrade && tr && tr.reps.length ? GRADE_COL[S.lastGrade.g] : null;
  ctx.lineCap = 'round';
  // prima le altre, poi quelle del movimento (sopra)
  for (const [a, b] of [...BONES].sort((x, y) => chain.has(x[0] + '-' + x[1]) - chain.has(y[0] + '-' + y[1]))) {
    if (!seen(a) || !seen(b)) continue; const p = P(a), q = P(b), hot = chain.has(a + '-' + b);
    ctx.lineWidth = hot ? 9 : 6; ctx.strokeStyle = hot && gc ? gc : hot ? 'rgba(244,241,234,.95)' : 'rgba(242,194,48,.85)';
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
  }
  ctx.fillStyle = '#F4F1EA';
  for (let i = 11; i < 33; i++) { if (!seen(i)) continue; const p = P(i); ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 7); ctx.fill(); }
  if (!live) return;
  // percorso del bilanciere negli ultimi 4 secondi: linea a puntini
  if (S.trail && S.trail.length > 1) {
    ctx.fillStyle = 'rgba(244,241,234,.9)';
    for (let i = 0; i < S.trail.length; i += 2) { const o = S.trail[i], p = Q(o), age = (now() - o.t) / 4; ctx.globalAlpha = Math.max(0.15, 1 - age); ctx.beginPath(); ctx.arc(p[0], p[1], 3.2, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
    const e = Q(S.trail[S.trail.length - 1]); ctx.strokeStyle = '#4FC3F7'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(e[0], e[1], 10, 0, 7); ctx.stroke();
  }
  if (live.value == null || !tr.fam.ids) return;
  const ids = tr.fam.ids, j = side[ids[1] || ids[0]]; if (j == null) return;
  const p = P(j);
  // il fantasma: dove deve arrivare il segmento che si muove (angolo bersaglio dell'esercizio), tratteggiato
  // solo dove il segmento vicino resta fermo (braccio nel curl, coscia nella leg extension, busto nelle alzate laterali):
  // nello squat o nella panca si muovono entrambi e il bersaglio disegnato sarebbe sbagliato
  if (ids.length === 3 && GHOST.has(tr.cfg.f) && tr.mode === '2d' && Array.isArray(tr.fam.range) && tr.armed) {
    const a = side[ids[0]], c = side[ids[2]];
    if (a != null && c != null && seen(a) && seen(c)) {
      const pa = P(a), pc = P(c), ux = pa[0] - p[0], uy = pa[1] - p[1], cx = pc[0] - p[0], cy = pc[1] - p[1];
      const len = Math.hypot(cx, cy), base = Math.atan2(uy, ux), cur = Math.atan2(cy, cx);
      let d = cur - base; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      const tgt = tr.fam.range[1] * Math.PI / 180, ang = base + Math.sign(d || 1) * tgt;
      const gx = p[0] + Math.cos(ang) * len, gy = p[1] + Math.sin(ang) * len, reached = (live.p || 0) >= 0.95;
      ctx.save(); ctx.setLineDash([10, 9]); ctx.lineWidth = 5; ctx.strokeStyle = reached ? 'rgba(63,191,106,.95)' : 'rgba(244,241,234,.6)';
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(gx, gy); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(gx, gy, 9, 0, 7); ctx.stroke(); ctx.restore();
    }
  }
  // l’angolo che conta, sulla giuntura che lavora
  ctx.strokeStyle = '#E5312B'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(p[0], p[1], 26, 0, Math.PI * 2 * Math.max(0.02, Math.min(1, live.p || 0))); ctx.stroke();
  ctx.save(); ctx.translate(p[0] + 34, p[1] - 30); if (S.settings.cam === 'user' && !S.demo) ctx.scale(-1, 1);
  ctx.font = '800 30px "Barlow Condensed", sans-serif'; ctx.fillStyle = '#F4F1EA'; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 5;
  const txt = Math.abs(live.value) > 3 ? Math.round(live.value) + '°' : (Math.round(live.value * 100) / 100).toLocaleString('it-IT');
  ctx.strokeText(txt, S.settings.cam === 'user' && !S.demo ? -60 : 0, 0); ctx.fillText(txt, S.settings.cam === 'user' && !S.demo ? -60 : 0, 0); ctx.restore();
}
function renderRing() {
  const live = S.tracker && S.tracker.live(), p = live && Number.isFinite(live.p) ? Math.max(0, Math.min(1, live.p)) : 0;
  $('#pos').setAttribute('stroke-dashoffset', String(326.7 * (1 - p)));
  // scia del bilanciere e velocità adesso
  const t = now();
  if (live && live.bar && S.tracker.armed) { S.trail = S.trail || []; const l = S.trail[S.trail.length - 1]; if (!l || l.x !== live.bar.x || l.y !== live.bar.y) S.trail.push({ x: live.bar.x, y: live.bar.y, t }); }
  if (S.trail) while (S.trail.length && t - S.trail[0].t > 4) S.trail.shift();
  const sp = $('#speed'); if (sp) { const on = !!(live && live.v != null && S.tracker.armed && !S.paused); sp.hidden = !on; if (on) sp.innerHTML = '<b>' + ms(live.v) + '</b> m/s'; }
}

// quando la serie può partire da sola: true = basta fermarsi in posizione; 'retro' = recupero ancora in corso, parte solo se ti vedo già fare ripetizioni; false = mai
function restGate() {
  if (S.paused || isGen()) return false;
  if (S.gateOpen) return true;
  if (S.rest) { const el = now() - S.rest.t0; return el >= Math.max(15, Math.min(S.rest.target * 0.6, S.rest.target - 10)) ? true : el < 30 ? false : 'retro'; }
  if (S.mini) return now() - S.mini.t0 >= 12;
  return true;
}
/* ---------- ciclo principale ---------- */
let lastVT = -1;
function loop() {
  requestAnimationFrame(loop);
  const t = now();
  $('#clock').textContent = S.session ? clock((Date.now() - new Date(S.session.startedAt)) / 1000) : '0:00';
  tickRest(); tickMini(); tickGen(); if (S.timer && !S.landmarker) tickTimed(null);
  let w = null, img = null;
  if (S.demo) { const f = S.demo.next(t); if (!f) return; w = f.w; img = f.img; }
  else if (S.landmarker && S.video && S.video.readyState >= 2) {
    const cam = S.video.srcObject && S.video.srcObject.getVideoTracks()[0]; if (cam && cam.readyState === 'ended') { revive('camera', t); return; }
    if (S.video.currentTime === lastVT) { if (t - S.lastFrameT > 4) revive('camera', t); return; } lastVT = S.video.currentTime; S.lastFrameT = t;
    try { const r = S.landmarker.detectForVideo(S.video, performance.now()); w = r.worldLandmarks && r.worldLandmarks[0] || null; img = r.landmarks && r.landmarks[0] || null; S.poseErr = 0; } catch (e) { if (++S.poseErr > 20) revive('pose', t); return; }
  } else return;
  draw(smoothed(img, t)); pushTrace(w, img, t); if (S.timer) tickTimed(img);
  // «continua» senza poi fare niente per un minuto: si passa alla serie dopo
  if (S.join && !S.tracker.reps.length && t - S.joinT > 60) { armTracker(); setState(readyText()); }
  if (S.tail && S.phase !== 'done' && !S.paused) {
    const tl = S.tail; tl.tr.canArm = 'retro'; const ev = tl.tr.frame(w, img, t);
    if (t > tl.until && !tl.tr.armed) S.tail = null;
    else if (tl.tr.armed && !tl.tr.sameAs(tl.ref)) { tl.tr.reset(); tl.tr.from = t; }
    else if (tl.tr.armed && canJoin()) { S.join = S.lastSet; S.joinT = t; S.tracker = tl.tr; S.tail = null; S.adj = 0; clearLive(); renderHud(); onEvents(ev, t); renderRing(); return; }
  }
  if (S.tracker && S.phase !== 'done' && !S.paused) {
    S.tracker.canArm = S.join || !goMode() ? (S.join ? true : restGate()) : false;
    if (S.goReq != null && !S.tracker.armed) {
      const ev = S.tracker.armByCommand(w, img, t);
      if (ev.length && ev[0].type === 'notReady') { if (t - S.goReq > 6) { S.goReq = null; setState(ev[0].msg + ': poi ridillo'); speak(ev[0].msg); } }
      else onEvents(ev, t);
    }
    onEvents(S.tracker.frame(w, img, t), t);
  }
  renderRing();
  // inquadratura: avvisa quando non sei in serie
  if (t - S.framingT > 0.6 && S.phase !== 'set' && !(S.tracker && S.tracker.timeOnly)) {
    S.framingT = t; const fr = framing(img, S.tracker && S.tracker.need), m = $('#frame-msg');
    if (!fr.ok && !S.rest) { m.textContent = fr.msg; m.hidden = false; if (!S.spokenOnce.frame) { S.spokenOnce.frame = true; speak(fr.msg); } }
    else {
      m.hidden = true;
      // lontano: il corpo occupa meno di un terzo dell'inquadratura e i punti si leggono male
      if (fr.ok && img && !S.spokenOnce.far && S.phase === 'ready') { const y = img.slice(11, 29).map(p => p.y), x = img.slice(11, 29).map(p => p.x); if (Math.max(Math.max(...y) - Math.min(...y), (Math.max(...x) - Math.min(...x)) * 16 / 9) < 0.33) { S.spokenOnce.far = true; toast('Sei lontano: avvicina un po’ l’iPad, ti misuro meglio'); } }
      if (S.phase === 'ready' && !S.mini && !isGen() && !S.paused && !S.rest) setState(S.tracker && S.tracker.armed ? 'Pronto: vai' : restGate() !== true ? 'Recupera ancora un attimo' : readyText(), S.tracker && S.tracker.armed ? 'go' : ''); }
  }
}

/* ---------- avvio dell’allenamento ---------- */
async function begin({ demo } = {}) {
  unlockAudio();
  const msg = s => { $('#load-msg').textContent = s; };
  $('#b-start').disabled = true;
  try {
    if (demo) { const m = await import('./synth.js'); S.demo = makeDemo(m); $('#video').classList.remove('mirror'); $('#overlay').classList.remove('mirror'); }
    else {
      msg('Chiedo l’accesso alla fotocamera…');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Questo browser non dà accesso alla fotocamera: apri la pagina in Safari');
      await startCamera();
      S.landmarker = await loadPose(msg);
    }
  } catch (e) {
    $('#b-start').disabled = false;
    msg(e && e.name === 'NotAllowedError' ? 'Accesso alla fotocamera negato: in Impostazioni → Safari → Fotocamera scegli “Consenti”.' : 'Errore: ' + errText(e));
    return;
  }
  msg('');
  S.session = newSession();
  startVoice();
  S.session.warm = S.session.warm || []; S.session.skipWu = S.session.skipWu || [];
  S.qi = Math.max(0, nextQi(0));
  S.phase = 'ready'; armTracker();
  $('#sh-start').hidden = true; $('#bar').hidden = false;
  S.lastFrameT = now(); keepAwake(); renderSync(); setState(readyText()); renderKgPanel(true);
  const ex = curEx(), k0 = hasKg(ex) && S.settings.kgMode === 'ask' && curKg(ex) != null && !curWu() ? '. Peso: ' + String(curKg(ex)).replace('.', ',') + ' chili, cambialo a sinistra se ne metti un altro' : '';
  if (isGen()) speak('Si parte con il riscaldamento generale: ' + (S.plan.genMin || 5) + ' minuti. Le istruzioni sono a sinistra', true);
  else speak('Si parte. ' + (ex ? ex.n + ', ' + (curWu() ? describe(curItem()) + ', ' : '') + placeOf(ex) + k0 + '. Inizia quando vuoi' : ''), true);
  requestAnimationFrame(loop);
  if (dbx.connected()) syncNow();
}
// demo: movimento sintetico adatto alla famiglia dell’esercizio corrente
function makeDemo(m) {
  const fps = 30; let buf = [], i = 0, t0 = null, key = null;
  const maps = {
    knee: u => ({ knee: 176 - u * 127, lean: 10 + u * 32, elbow: 40, arm: 160 }), hinge: u => ({ knee: 172 - u * 22, lean: u * 72, elbow: 170 }),
    curl: u => ({ elbow: 160 - u * 108 }), raise: u => ({ abd: 10 + u * 80 }), upright: u => ({ abd: 10 + u * 75 }),
    press: u => ({ elbow: 165 - u * 85, arm: 90 }), ohpress: u => ({ elbow: 80 + u * 85, arm: 150 + u * 25 }), pull: u => ({ elbow: 165 - u * 100, arm: 175 }),
    row: u => ({ lean: 55, elbow: 160 - u * 80 }), ohext: u => ({ elbow: 165 - u * 105, arm: 170 }), thrust: u => ({ lean: 70 - u * 60, knee: 100 }),
    abduct: u => ({ abd: 10 + u * 80 }), legext: u => ({ knee: 95 + u * 70 }), calf: u => ({ heel: u * 0.08 })
  };
  return {
    next(t) {
      const ex = S.tracker && S.tracker.ex; if (!ex) return null;
      const w = curWu(), f = catalogFor(ex.id, ex.n).f, k = S.qi + ':' + S.session.sets.length + ':' + (S.session.warm || []).length;
      // finché KENSEI non è pronto, la figura sta ferma in posizione
      if (!S.tracker.armed) { key = null; return m.frame((maps[f] || maps.knee)(0), 0.003); }
      if (k !== key || i >= buf.length) {
        if (k === key && i >= buf.length) { const last = buf[buf.length - 1]; return last; }
        key = k; i = 0; t0 = t;
        const map = maps[f] || maps.knee;
        buf = m.series({ reps: w ? w.reps : Math.round((ex.r ? (ex.r[0] + ex.r[1]) / 2 : 8)), prof: { a: 1.6, p: 0.2, c: 1, rest: 0.5 }, map, fps, before: 1, after: 10, jitter: 0.003 });
      }
      while (i < buf.length - 1 && buf[i].t < t - t0) i++;
      return buf[i];
    }
  };
}

function finish() {
  S.phase = 'done'; S.tail = S.join = S.timer = null; S.hist[S.session.key.date] = compact(S.session); store.set('hist', S.hist); S.session.finished = true; persist(); syncNow(); stopVoice();
  $('#sh-rest').hidden = true; $('#sh-menu').hidden = true; $('#sh-done').hidden = false; $('#bar').hidden = true; $('#kgpanel').hidden = true; $('#notepanel').hidden = true;
  const sets = S.session.sets;
  const tot = sets.reduce((a, s) => a + (s.reps || 0), 0), sc = sets.filter(s => s.score != null);
  const rests = sets.map(s => s.rest).filter(x => x != null);
  const box = (b, s) => '<div><b>' + b + '</b><span>' + s + '</span></div>';
  $('#done-sum').innerHTML = box(sets.length, 'serie') + box(tot, 'ripetizioni') + box(sc.length ? Math.round(sc.reduce((a, s) => a + s.score, 0) / sc.length) : '–', 'voto medio') + box(rests.length ? clock(rests.reduce((a, b) => a + b, 0) / rests.length) : '–', 'recupero medio') + box(clock((Date.now() - new Date(S.session.startedAt)) / 1000), 'durata');
  $('#done-table').innerHTML = '<thead><tr><th>Esercizio</th><th>Serie</th><th>Rip.</th><th>kg</th><th>RIR</th><th>Recupero</th><th>Discesa</th><th>Voto</th></tr></thead><tbody>'
    + sets.map(s => '<tr><td>' + esc(s.name) + '</td><td class="n">' + (s.n + 1) + '</td><td class="n">' + s.reps + '</td><td class="n">' + fmt(s.kg) + '</td><td class="n">' + (s.rir ?? '–') + '</td><td class="n">' + (s.rest != null ? clock(s.rest) : '–') + '</td><td class="n">' + (s.ecc != null ? fmt(s.ecc) + '"' : '–') + '</td><td class="n">' + (s.score ?? '–') + '</td></tr>').join('') + '</tbody>';
  $('#done-sync').textContent = dbx.connected() ? 'Le serie vanno nel Quaderno da sole: aprilo e le trovi nella seduta di oggi.' : 'Dropbox non collegato: usa Copia e incolla nel Quaderno.';
}

/* ---------- impostazioni ---------- */
function settingsHtml() {
  const s = S.settings, sel = (id, opts, v) => '<select id="' + id + '">' + opts.map(([k, l]) => '<option value="' + k + '"' + (String(v) === String(k) ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
  return '<div class="row"><label class="field"><span>Voce</span>' + sel('s-voice', [['1', 'Sì, correzioni a voce'], ['0', 'No']], s.voice ? '1' : '0') + '</label>'
    + '<label class="field"><span>Conta ad alta voce</span>' + sel('s-count', [['1', 'Sì'], ['0', 'No, solo correzioni']], s.count ? '1' : '0') + '</label></div>'
    + '<div class="row"><label class="field"><span>Fotocamera</span>' + sel('s-cam', [['user', 'Frontale (ti vedi)'], ['environment', 'Posteriore (più nitida)']], s.cam) + '</label>'
    + '<label class="field"><span>Modello</span>' + sel('s-model', [['heavy', 'Massimo (iPad recenti, più preciso)'], ['full', 'Completo'], ['lite', 'Leggero (più veloce)']], s.model) + '</label>'
    + '<label class="field"><span>La tua altezza (cm): trasforma i punti in centimetri e m/s</span><input id="s-height" type="number" inputmode="numeric" min="130" max="220" step="1" value="' + esc(String(s.height || 175)) + '"></label>'
    + '<label class="field"><span>Fine serie dopo</span>' + sel('s-idle', [[5, '5 secondi fermo'], [7, '7 secondi fermo'], [10, '10 secondi fermo'], [15, '15 secondi fermo']], s.idle) + '</label></div>'
    + '<div class="row"><label class="field"><span>Riscaldamento e avvicinamenti</span>' + sel('s-wu', [['guide', 'Guidali tu (non contano come serie)'], ['skip', 'Li faccio da solo, fuori dall’inquadratura']], s.wuMode) + '</label></div>'
    + '<div class="row"><label class="field"><span>Comandi a voce</span>' + sel('s-vcmd', [['off', 'No'], ['cmd', 'Sì, e la serie parte anche da sola'], ['go', 'Sì, e la serie parte solo quando dico «via»']], s.vcmd) + '</label></div>'
    + (s.vcmd !== 'off' && !voiceAvailable() ? '<p class="muted">' + (homeScreenApp() ? 'Dalla schermata Home il riconoscimento vocale non c’è: apri KENSEI in Safari.' : 'Questo browser non ha il riconoscimento vocale: usa Safari su iPad (con Siri e Dettatura attivi).') + ' Il bottone Via resta.</p>' : '')
    + (s.vcmd !== 'off' && voiceAvailable() ? '<p class="muted">Su iPad serve Siri attivo; quello che dici passa dal servizio di riconoscimento di Apple.</p><p class="muted">Puoi dire: «via», «fine», «pausa», «riprendi», «annulla», «più uno», «meno uno»; «peso cinquanta», «riserva due» (o solo il numero, quando te lo chiede), «erano otto» per correggere il conteggio, «continua» per aggiungere ripetizioni alla serie appena finita, «quanto manca?», «prossimo esercizio».</p>' : '')
    + '<div class="row"><label class="field"><span>Peso dei dischi</span>' + sel('s-kg', [['ask', 'Lo scelgo io prima di ogni serie'], ['plan', 'Uso quello del Quaderno (correggo nel recupero)']], s.kgMode) + '</label></div>'
    + '<div class="row"><label class="field"><span>Registra i movimenti per migliorare il conteggio</span>' + sel('s-trace', [['0', 'No'], ['1', 'Sì: solo i punti del corpo (mai il video), nella tua cartella Dropbox']], s.trace ? '1' : '0') + '</label></div>'
    + '<h3>Dropbox: il ponte con il Quaderno</h3>'
    + (dbx.connected() ? '<p>Collegato. Il Trainer legge da Dropbox l’allenamento mandato dal Quaderno e ci scrive ogni serie; il Quaderno la importa da solo.</p><div class="row"><button class="b small" id="s-disc">Scollega Dropbox</button></div>'
      : '<p>Da fare una volta sola, dall’iPad:</p><ol class="steps"><li>Apri <a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener" style="color:var(--yellow)">dropbox.com/developers/apps/create</a> e accedi.</li><li>Scegli <b>Scoped access</b> e <b>App folder</b>. Nome: <code>KENSEI Angelo</code> (se è occupato, aggiungi un numero). Crea.</li><li>Nella scheda <b>Permissions</b> spunta <code>files.metadata.read</code>, <code>files.content.write</code> e <code>files.content.read</code>, poi <b>Submit</b>.</li><li>Nella scheda <b>Settings</b>, in <b>Redirect URIs</b> aggiungi <code>' + esc(location.origin + location.pathname) + '</code> e tocca <b>Add</b>.</li><li>La App key è già inserita qui sotto: tocca Collega e consenti l’accesso.</li></ol>'
        + '<div class="row"><label class="field"><span>App key</span><input id="s-key" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(dbx.appKey()) + '"></label><button class="b red" id="s-conn">Collega Dropbox</button></div>');
}
function renderSettings() { for (const id of ['#settings', '#m-settings']) $(id).innerHTML = settingsHtml(); }
document.addEventListener('change', e => {
  const t = e.target, s = S.settings;
  if (t.id === 's-voice') s.voice = t.value === '1';
  else if (t.id === 's-count') s.count = t.value === '1';
  else if (t.id === 's-trace') { s.trace = t.value === '1'; if (!s.trace) S.trace = []; }
  else if (t.id === 's-cam') { s.cam = t.value; if (S.video) toast('Vale dal prossimo avvio'); }
  else if (t.id === 's-model') { s.model = t.value; if (S.landmarker) toast('Vale dal prossimo avvio'); }
  else if (t.id === 's-kg') { s.kgMode = t.value; renderKgPanel(); }
  else if (t.id === 's-vcmd') { s.vcmd = t.value; saveSettings(); renderSettings(); if (S.session) startVoice(); renderReadyText(); return; }
  else if (t.id === 's-wu') { s.wuMode = t.value; if (S.plan) { setPlan(S.plan); if (S.session) { S.qi = Math.max(0, nextQi(0)); armTracker(); } } }
  else if (t.id === 'kg-in' || t.id === 'kgn-in') { setKg(curEx(), parseKg(t.value)); t.blur(); return; }
  else if (t.id === 's-idle') { s.idle = Number(t.value); if (S.tracker) S.tracker.o.idleEnd = s.idle; }
  else if (t.id === 's-height') { const h = Math.round(Number(t.value)); if (h >= 130 && h <= 220) { s.height = h; if (S.tracker && !S.tracker.armed) S.tracker.height = h / 100; } else { toast('Altezza tra 130 e 220 cm'); t.value = s.height || 175; } }
  else if (t.id === 'rest-ex' && S.lastSet) { const ex = exById(t.value); if (ex) { S.lastSet.exId = ex.id; S.lastSet.name = ex.n; S.lastSet.n = setsOf(ex.id).filter(x => x !== S.lastSet).length; S.qi = nextQi(0); armTracker(); persist(); toast('Serie spostata su ' + ex.n); } return; }
  else return;
  saveSettings();
});
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const id = b.id;
  if (id === 's-conn') { dbx.setAppKey($('#s-key').value); if (!dbx.appKey()) { toast('Incolla prima la App key'); return; } try { await dbx.connect(); } catch (x) { toast(x.message); } return; }
  if (id === 's-disc') { dbx.disconnect(); renderSettings(); renderSync(); return; }
  if (id === 'b-start') { begin(); return; }
  if (id === 'b-demo') { if (!S.plan) setPlan(freePlan('squat_bil')); begin({ demo: true }); return; }
  if (id === 'b-free') { const box = $('#plan-box'); box.innerHTML = '<p><b>Scegli l’esercizio</b></p><div class="row">' + FREE.map(([k, n]) => '<button class="b small" data-free="' + k + '">' + esc(n) + '</button>').join('') + '</div>'; return; }
  if (b.dataset.free) { setPlan(freePlan(b.dataset.free)); renderPlanBox(); $('#b-start').disabled = false; return; }
  if (b.dataset.rir != null && S.lastSet) { S.lastSet.rir = Number(b.dataset.rir); renderRir(S.lastSet); persist(); return; }
  if (id === 'kg-minus' || id === 'kg-plus') { const s = S.lastSet; if (!s) return; const st = (exById(s.exId) || {}).step || 1; s.kg = Math.max(0, (s.kg ?? 0) + (id === 'kg-plus' ? st : -st)); renderKg(s); persist(); return; }
  if (b.dataset.kg || b.dataset.kgn) { const ex = curEx(); if (!hasKg(ex)) return; const v = curKg(ex) ?? 0; setKg(ex, v + Number(b.dataset.kg || b.dataset.kgn) * (ex.step || 1)); return; }
  if (id === 'b-ready') { S.gateOpen = true; closeRest(); setState(readyText()); return; }
  if (id === 'b-pause') {
    S.paused = !S.paused; b.classList.toggle('on', S.paused); b.textContent = S.paused ? 'Riprendi' : 'Pausa';
    if (S.paused) { setState('In pausa: non conto niente', 'warn'); speechSynthesis.cancel(); }
    else { if (S.tracker && !S.tracker.timeOnly) S.tracker.resume(now()); if (S.tracker && S.tracker.reps.length) { setState('Riprendi da dove eri: ' + shownCount(), 'go'); speak('Riprendi, sei a ' + say(shownCount()), true); } else setState(S.rest ? 'Recupero' : readyText()); renderBar(); }
    return;
  }
  if (id === 'b-undo') { undoLast(); return; }
  if (b.dataset.delSet || b.dataset.delWarm) { deleteEntry(b.dataset.delSet, b.dataset.delWarm); renderMenu(); return; }
  if (id === 'b-rest-plus' && S.rest) { S.rest.target += 15; S.rest.done = false; S.rest.warned = true; $('#rest-target').textContent = 'Obiettivo ' + clock(S.rest.target); return; }
  if (id === 'b-more') { continueSet(); return; }
  if (id === 'b-split') { splitSet(); return; }
  if (id === 'b-del-set' && S.lastSet) { S.session.sets = S.session.sets.filter(x => x !== S.lastSet); S.lastSet = null; S.qi = nextQi(0); armTracker(); persist(); closeRest(); toast('Serie annullata'); return; }
  if (id === 'b-plus' || id === 'b-minus') {
    if (S.phase === 'rest' && S.lastSet) { fixReps(S.lastSet.reps + (id === 'b-plus' ? 1 : -1)); return; }
    S.adj += id === 'b-plus' ? 1 : -1; renderCount(true); return;
  }
  if (id === 'b-skip') {
    if (S.mini && S.lastWarm) {
      // l'ultima serie contata come avvicinamento era di lavoro: la sposto tra le serie vere
      const { rec, sum } = S.lastWarm; S.session.warm = S.session.warm.filter(x => x !== rec);
      const back = S.queue.findIndex(q => q.exId === rec.exId && q.wu == null && !itemDone(q));
      if (!S.session.skipWu.includes(rec.exId)) S.session.skipWu.push(rec.exId);
      S.mini = null; S.lastWarm = null; S.qi = back >= 0 ? back : S.qi; S.adj = 0;
      endSet(Object.assign({}, sum, { exId: rec.exId }), now()); toast('Spostata tra le serie di lavoro'); return;
    }
    const q = curItem(); if (!q) return;
    if (q.gen) S.session.genDone = true; else if (q.wu != null && !S.session.skipWu.includes(q.exId)) S.session.skipWu.push(q.exId);
    persist(); S.mini = null; S.qi = nextQi(S.qi); if (S.qi < 0) { finish(); return; } armTracker(); setState(readyText());
    speak('Ok. ' + describe(curItem()) + (curEx() ? ', ' + placeOf(curEx()) : ''), true); return;
  }
  if (id === 'b-end' && isGen()) { $('#b-skip').click(); return; }
  if (id === 'b-end' && goMode() && !(S.adj > 0) && S.tracker && !S.tracker.armed && !S.tracker.timeOnly) { goNow(); return; }
  if (id === 'b-end') {
    if (!S.tracker) return;
    const t = now();
    if (S.tracker.timeOnly) { if (S.timer) endTimed(t); else startTimed(); return; }
    const ev = S.tracker.forceEnd(t);
    if (!ev.length && S.adj > 0) { const ex = curEx(); endSet({ exId: ex.id, reps: 0, partials: 0, tStart: null, tEnd: t, faults: [], repsDetail: [] }, t); return; }
    onEvents(ev, t); return;
  }
  if (id === 'b-next' || id === 'b-prev') {
    const ex = curEx(); let i = S.exIndex.indexOf(ex ? ex.id : null); i = (i + (id === 'b-next' ? 1 : -1) + S.exIndex.length) % S.exIndex.length;
    const target = S.exIndex[i], done = setsOf(target).length;
    let qi = S.queue.findIndex(q => q.exId === target && !itemDone(q)); if (qi < 0) qi = S.queue.findIndex(q => q.exId === target && q.wu == null && q.set >= done); if (qi < 0) qi = S.queue.findIndex(q => q.exId === target && q.wu == null);
    S.mini = null;
    S.qi = qi; armTracker(); if (S.phase === 'rest' && S.rest) openRest(S.rest.set, S.rest.target, S.rest.t0);
    speak(curEx().n + ', ' + describe(curItem()) + ', ' + placeOf(curEx()), true); return;
  }
  if (id === 'b-menu') { renderMenu(); $('#sh-menu').hidden = false; return; }
  if (id === 'm-resume') { $('#sh-menu').hidden = true; return; }
  if (id === 'm-plan') { if (await loadPlan(true)) { S.session.key = Object.assign({}, S.plan.key || {}, { date: S.session.key.date }); S.session.name = S.plan.name; S.qi = Math.max(0, nextQi(0)); armTracker(); persist(); toast('Piano aggiornato'); } renderMenu(); return; }
  if (id === 'm-finish') { finish(); return; }
  if (id === 'b-back') { $('#sh-done').hidden = true; $('#bar').hidden = false; S.phase = 'ready'; S.session.finished = false; persist(); S.qi = Math.max(0, nextQi(0)); armTracker(); return; }
  if (id === 'b-copy') { try { await navigator.clipboard.writeText(JSON.stringify(S.session)); toast('Copiato: incollalo nel Quaderno'); } catch (x) { toast('Copia non riuscita'); } return; }
});
function renderMenu() {
  $('#m-list').innerHTML = '<ol>' + (S.plan ? S.plan.ex : []).map(e => '<li>' + esc(e.n) + ' <span class="muted">· ' + (S.session ? setsOf(e.id).length : 0) + ' di ' + e.s + ' serie</span></li>').join('') + '</ol>';
  const rows = [];
  if (S.session) {
    for (const s of S.session.sets) rows.push({ t: s.tEnd, html: '<tr><td>' + esc(s.name) + '</td><td>serie ' + (s.n + 1) + '</td><td class="n">' + s.reps + ' rip</td><td class="n">' + fmt(s.kg) + ' kg</td><td><button class="b small" data-del-set="' + esc(s.id) + '">Elimina</button></td></tr>' });
    (S.session.warm || []).forEach((w, i) => { const ex = exById(w.exId); rows.push({ t: w.tEnd, html: '<tr><td>' + esc(ex ? ex.n : w.exId) + '</td><td>avvicinamento ' + (w.k + 1) + '</td><td class="n">' + w.reps + ' rip</td><td class="n">' + fmt(w.kg) + ' kg</td><td><button class="b small" data-del-warm="' + i + '">Elimina</button></td></tr>' }); });
  }
  rows.sort((a, b) => a.t < b.t ? 1 : -1);
  $('#m-sets').innerHTML = rows.length ? '<div class="scroll"><table><tbody>' + rows.map(r => r.html).join('') + '</tbody></table></div>' : '<p class="muted">Nessuna serie ancora.</p>';
  renderSettings();
}
// elimina una serie o un avvicinamento e riporta KENSEI al primo punto da fare
function deleteEntry(setId, warmIdx) {
  if (!S.session) return;
  let name = '';
  if (setId) {
    const s = S.session.sets.find(x => x.id === setId); if (!s) return;
    S.session.sets = S.session.sets.filter(x => x !== s); name = s.name + ', serie ' + (s.n + 1);
    // le serie dopo di quella dello stesso esercizio scalano di numero
    setsOf(s.exId).forEach((x, i) => { x.n = i; });
    if (S.lastSet === s) S.lastSet = null;
  } else if (warmIdx != null) {
    const w = S.session.warm[Number(warmIdx)]; if (!w) return;
    S.session.warm.splice(Number(warmIdx), 1); S.session.skipWu = (S.session.skipWu || []).filter(x => x !== w.exId);
    const ex = exById(w.exId); name = (ex ? ex.n : '') + ', avvicinamento ' + (w.k + 1);
  }
  persist();
  // se stai facendo una serie, quella continua: si toglie solo la voce scelta
  if (S.tracker && S.tracker.reps.length && !S.tracker.ended) { toast('Eliminata: ' + name); return; }
  S.rest = null; $('#sh-rest').hidden = true; S.mini = null;
  S.qi = Math.max(0, nextQi(0)); S.phase = 'ready'; armTracker();
  toast('Eliminata: ' + name);
}
function undoLast() {
  // serie in corso: la azzera e riparte da capo
  if (S.timer) { S.timer = null; S.phase = 'ready'; renderCount(); setState(readyText()); renderBar(); return; }
  if (S.tracker && S.tracker.reps.length && !S.tracker.ended) { S.tracker.reset(); S.adj = 0; clearLive(); S.phase = 'ready'; renderCount(); setState('Serie azzerata: rimettiti in posizione'); return; }
  const ls = S.session && S.session.sets.slice(-1)[0], lw = S.session && (S.session.warm || []).slice(-1)[0];
  if (!ls && !lw) { toast('Niente da annullare'); return; }
  if (lw && (!ls || lw.tEnd > ls.tEnd)) deleteEntry(null, S.session.warm.length - 1); else deleteEntry(ls.id, null);
}

// altezza della barra dei comandi: i fogli (recupero, menu) e l'ultimo dato restano sopra
if ('ResizeObserver' in window) new ResizeObserver(() => { const b = $('#bar'); document.documentElement.style.setProperty('--barh', (b.hidden ? 0 : b.offsetHeight) + 'px'); }).observe($('#bar'));

/* ---------- avvio della pagina ---------- */
(async () => {
  renderSettings(); renderSync();
  const back = await dbx.finishLogin().catch(e => ({ error: e.message }));
  if (back && back.ok) { try { await dbx.setup(); toast('Dropbox collegato'); } catch (e) { toast('Dropbox collegato, ma non riesco a creare le cartelle: ' + e.message); } renderSettings(); }
  else if (back && back.error) toast('Dropbox: ' + back.error);
  await loadPlan(); loadHistory();
  // senza rete: pagina, motore e modello restano salvati sull'iPad dopo il primo uso
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (new URLSearchParams(location.search).has('demo')) { if (!S.plan) setPlan(freePlan('squat_bil')); begin({ demo: true }); }
})();
