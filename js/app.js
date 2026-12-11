import { SetTracker, buildQueue, catalogFor, framing, FAMILIES, L, CHECK_NAMES } from './engine.js';
import { dbx } from './dropbox.js';
import { createListener, supported as voiceSupported, homeScreenApp } from './voice.js';

/* ---------- utilità ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const now = () => performance.now() / 1000;
const iso = t => new Date(Date.now() - (now() - t) * 1000).toISOString();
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
  settings: Object.assign({ voice: true, count: true, cam: 'user', model: 'full', idle: 7, kgMode: 'ask', wuMode: 'guide', vcmd: 'off', height: 175 }, store.get('settings', {})),
  plan: null, queue: [], qi: 0, exIndex: [],
  session: null, tracker: null, phase: 'setup', adj: 0,
  rest: null, lastSet: null, kgSel: null, mini: null, lastWarm: null, paused: false, gateOpen: false, landmarker: null, video: null, demo: null,
  lastFrameT: 0, framingT: 0, spokenOnce: {}, sync: { state: 'off', at: null }
};
const saveSettings = () => store.set('settings', S.settings);

/* ---------- voce ---------- */
let VOICE = null, AC = null;
function pickVoice() { const v = speechSynthesis.getVoices(); VOICE = v.find(x => /^it/i.test(x.lang) && /enhanced|premium|alice|federica/i.test(x.name)) || v.find(x => /^it/i.test(x.lang)) || null; }
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text, interrupt = false) {
  if (!S.settings.voice || !('speechSynthesis' in window) || !text) return;
  if (interrupt) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'it-IT'; u.rate = 1.08; if (VOICE) u.voice = VOICE;
  // il microfono sente anche KENSEI: i comandi dentro questa frase non valgono finché la dice (stima, poi la fine vera)
  if (LISTEN) { const h = LISTEN.echo(text, 1500 + text.length * 90); u.onend = u.onerror = () => h.done(); }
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
function voiceCommand(cmd, heard) {
  if (!S.session || S.phase === 'done' || S.phase === 'setup') return;
  const click = id => { const b = $('#' + id); if (b && !b.hidden) b.click(); };
  if (cmd === 'go') { goNow(); return; }
  if (cmd === 'pause') { if (!S.paused) click('b-pause'); return; }
  // «riprendi» quando la serie parte solo a voce vale anche come «via»
  if (cmd === 'resume') { if (S.paused) { if (goMode()) goNow(); else click('b-pause'); } return; }
  if (cmd === 'undo') { click('b-undo'); return; }
  if (cmd === 'plus') { click('b-plus'); return; }
  if (cmd === 'minus') { click('b-minus'); return; }
  // «fine» chiude la serie in corso, il riscaldamento o la prova a tempo; da fermo non fa niente
  if (cmd === 'end' && (isGen() || (S.tracker && (S.tracker.reps.length || (S.tracker.timeOnly && S.phase === 'set'))))) { click('b-end'); }
}
// parti adesso: chiude recupero o pausa breve e conta da subito
function goNow() {
  if (S.paused) $('#b-pause').click();
  if (isGen()) { $('#b-skip').click(); }
  if (S.rest) { S.gateOpen = true; closeRest(); }
  if (S.mini) { S.mini = null; renderBar(); }
  S.gateOpen = true;
  if (S.tracker && S.tracker.timeOnly) { if (S.phase !== 'set') $('#b-end').click(); return; }
  if (!S.tracker || S.tracker.armed) return;
  S.goReq = now(); setState('Ti guardo…', 'go');
}
// testo di attesa: dipende da come parte la serie
function readyText() {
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
function placeOf(ex) { const c = ex ? catalogFor(ex.id, ex.n) : {}; return c.where || 'mettiti ' + (c.view || 'di lato'); }
function curEx() { const q = curItem(); return q && !q.gen ? exById(q.exId) : null; }
const curWu = () => { const q = curItem(), ex = curEx(); return q && q.wu != null && ex && ex.wu ? ex.wu[q.wu] : null; };
const isGen = () => { const q = curItem(); return !!(q && q.gen); };
// esercizio da seguire con la fotocamera: durante il riscaldamento generale è il primo della coda dopo
function trackEx() { if (!isGen()) return curEx(); const q = S.queue.find((x, j) => j > S.qi && !x.gen && !itemDone(x)); return q ? exById(q.exId) : null; }
function armTracker() {
  const ex = trackEx(); S.adj = 0; S.spokenOnce = {};
  if (isGen()) S.genT0 = now();
  const aspect = S.video && S.video.videoWidth ? S.video.videoWidth / S.video.videoHeight : 16 / 9;
  S.tracker = ex ? new SetTracker(ex, { idleEnd: S.settings.idle, aspect, height: (Number(S.settings.height) || 175) / 100 }) : null; S.trail = []; S.lastGrade = null; renderRepStrip();
  S.gateOpen = false;
  renderHud(); renderKgPanel(true); renderNote(); renderBar();
  if (S.phase === 'ready' && !isGen() && !S.mini && !S.rest) setState(readyText());
}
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
  $('#b-end').textContent = q && q.gen ? 'Riscaldamento fatto' : go ? 'Via' : 'Fine serie';
  $('#b-end').classList.toggle('green', !!go); $('#b-end').classList.toggle('red', !go);
}
function planKg(ex, n) { const k = ex.kg || []; return k[n] ?? k[k.length - 1] ?? null; }
const NOKG = new Set(['plyo', 'bw', 'time']);
const hasKg = ex => ex && !NOKG.has(ex.k) && catalogFor(ex.id, ex.n).f !== 'time';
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
function recordSet(sum) {
  const ex = exById(sum.exId) || curEx(); const n = setsOf(ex.id).length;
  const prevW = S.session.sets[S.session.sets.length - 1], lw = (S.session.warm || []).slice(-1)[0];
  const prev = lw && (!prevW || lw.tEnd > prevW.tEnd) ? lw : prevW;
  const reps = Math.max(0, sum.reps + S.adj);
  const set = {
    id: uid(), exId: ex.id, name: ex.n, n, reps, partials: sum.partials, sides: sum.sides, kg: hasKg(ex) ? curKg(ex) : null, kgPlan: planKg(ex, n), rir: null, rirEst: sum.rirEst,
    tStart: sum.tStart != null ? iso(sum.tStart) : null, tEnd: iso(sum.tEnd ?? now()), dur: sum.dur,
    rest: prev && prev.tEnd && sum.tStart != null ? Math.max(0, Math.round((new Date(iso(sum.tStart)) - new Date(prev.tEnd)) / 1000)) : null,
    ecc: sum.ecc, conc: sum.conc, vl: sum.vl, score: sum.score, view: sum.view || null, romChecked: sum.romChecked ?? null, faults: (sum.faults || []).map(f => ({ k: f.k, sev: f.sev, txt: f.txt, cue: f.cue, n: f.n })), manualAdj: S.adj || 0, repsDetail: sum.repsDetail,
    vel: sum.vMean ?? null, travel: sum.travel ?? null, good: sum.good || [], fix: sum.fix || null
  };
  S.session.sets.push(set); S.lastSet = set; persist();
  return set;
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
  const tags = ['<span class="tag set">Serie ' + Math.min(n + 1, Math.max(ex.s, n + 1)) + ' di ' + ex.s + '</span>', '<span class="tag">' + esc(target) + (ex.side ? ' per lato' : '') + ' rip</span>'];
  if (kg != null) tags.push('<span class="tag">' + fmt(kg) + ' kg</span>');
  if (ex.rir) tags.push('<span class="tag">RIR ' + esc(rangeStr(ex.topRir != null && n === 0 ? [ex.topRir, ex.topRir] : ex.rir)) + '</span>');
  if (ex.t) tags.push('<span class="tag">tempo ' + esc(ex.t) + '</span>');
  tags.push('<span class="tag">' + esc(placeOf(ex)) + '</span>');
  if (cfg.f === 'time') tags.push('<span class="tag">a tempo: usa Fine serie</span>');
  $('#ex-sub').innerHTML = tags.join('');
  renderCount();
}
function renderCount(bump) {
  const tr = S.tracker, c = $('#count');
  const base = tr ? (tr.cfg.side ? Math.max(...Object.values(tr.sideCounts()), 0) : tr.fam.oscillation ? Math.ceil(tr.reps.length / 2) : tr.reps.length) : 0;
  c.textContent = String(Math.max(0, base + S.adj));
  if (tr && tr.cfg.side) { const s = tr.sideCounts(); $('#count-lbl').textContent = 'sinistra ' + s.L + ' · destra ' + s.R; }
  else $('#count-lbl').textContent = curWu() ? 'ripetizioni · avvicinamento' : 'ripetizioni';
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
    + (rep.ecc != null ? k('discesa', fmt(rep.ecc) + '"') : '');
  renderRepStrip();
  S.lastGrade = { g: rep.faults.some(f => f.sev === 'err') ? 'r' : grade(rep.score), t: now() };
  const f = rep.faults[0];
  $('#lr-fault').innerHTML = f ? '<span class="fault ' + (f.sev === 'err' ? '' : 'warn') + '">' + esc(f.cue) + '</span>' : '';
}

/* ---------- eventi del motore ---------- */
function onEvents(evs, t) {
  for (const e of evs) {
    if (e.type === 'setStart') {
      if (S.phase === 'rest') closeRest(true);
      if (S.mini) { S.mini = null; renderBar(); }
      // hai iniziato a muoverti durante il riscaldamento generale: lo considero fatto

      S.phase = 'set'; setState('Serie in corso', 'go'); $('#frame-msg').hidden = true;
    }
    if (e.type === 'rep') {
      renderCount(true); showLastRep(e.rep);
      // dopo una pausa la serie riprende: lo stato torna «Serie in corso» alla prima ripetizione
      if (S.phase === 'set' && !S.paused) setState('Serie in corso', 'go');
      const n = Number($('#count').textContent);
      const ex = curEx(); let say = S.settings.count ? (n <= 10 ? NUM[n] : String(n)) : '';
      if (e.cue) say = (say ? say + '. ' : '') + e.cue;
      const w = curWu();
      if (w) { if (n === w.reps) say += '. Basta così'; speak(say, true); continue; }
      // in cima al range, o velocità crollata su un fondamentale da non portare a cedimento
      if (ex && !S.spokenOnce.top) {
        const top = ex.topReps && setsOf(ex.id).length === 0 ? ex.topReps : ex.r && ex.r[1];
        if (top && n === top) { say += '. In cima al range'; S.spokenOnce.top = true; }
      }
      const rr = S.tracker.liveRir();
      if (ex && ex.nf && rr != null && ex.rir && rr < ex.rir[0] && !S.spokenOnce.vel) { say += '. Velocità in calo: chiudi qui'; S.spokenOnce.vel = true; }
      speak(say, true);
    }
    if (e.type === 'armed') {
      beep(990, 0.15);
      if (S.rest) closeRest(true);
      if (S.mini) { S.mini = null; renderBar(); }
      S.goReq = null;
      setState('Pronto: vai', 'go'); speak(e.byCommand ? 'Vai' : 'Pronto', true); renderBar();
    }
    if (e.type === 'disarmed') setState(readyText());
    if (e.type === 'moved') { $('#lr-fault').innerHTML = '<span class="fault warn">Ti sei spostato: non contata</span>'; }
    if (e.type === 'partial') { const f = $('#lr-fault'); f.innerHTML = '<span class="fault warn">Ripetizione parziale: non contata, ampiezza troppo corta</span>'; if (!S.spokenOnce.partial) { S.spokenOnce.partial = true; speak('Ripetizione parziale, non contata: fai tutta l’ampiezza'); } }
    if (e.type === 'viewHint') {
      const ex = curEx(); const msg = 'Per controllare bene ' + (ex ? ex.n : 'l’esercizio') + ' mettiti ' + e.want + ' alla fotocamera: adesso ti vedo ' + e.got + '. Conto lo stesso, ma senza controllare l’ampiezza';
      toast(msg); speak('Mettiti ' + e.want + ' alla fotocamera per il controllo completo');
    }
    if (e.type === 'setEnd') endSet(e.set, t);
  }
}
function endSet(sum, t) {
  if (curWu()) { endWarm(sum, t); return; }
  if (isGen()) { S.session.genDone = true; S.qi = nextQi(S.qi); }
  const ex = curEx(); const set = recordSet(sum);
  S.phase = 'rest';
  // prossimo esercizio della coda
  S.qi = nextQi(S.qi);
  const nx = curEx();
  const restSec = ex.rest ?? 90;
  const top = set.faults.filter(f => f.n >= Math.max(2, Math.ceil(set.reps / 3)))[0];
  if (S.qi < 0) { speak('Serie finita: ' + set.reps + ' ripetizioni. Allenamento completato, ottimo lavoro', true); finish(); return; }
  armTracker();
  if (restSec <= 0) { S.phase = 'ready'; speak(set.reps + '. Subito ' + nx.n, true); setState('Superserie: vai', 'go'); return; }
  const nk = hasKg(nx) && S.settings.kgMode === 'ask' && curKg(nx) != null ? ' Prossima serie: ' + String(curKg(nx)).replace('.', ',') + ' chili, cambialo se ne metti un altro.' : '';
  speak('Serie finita: ' + set.reps + ' ripetizioni' + (set.score != null && set.reps ? ', voto ' + set.score : '') + '.' + (top ? ' Ricorda: ' + top.cue + '.' : '') + ' Recupero ' + restWords(restSec) + '.' + nk, true);
  openRest(set, restSec, t);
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
  S.mini = { t0: t, target, done: false }; S.phase = 'ready'; renderBar();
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
  $('#rest-sum').innerHTML = box(set.reps, set.sides ? 'ripetizioni (sx ' + set.sides.L + ', dx ' + set.sides.R + ')' : 'ripetizioni' + (set.partials ? ', ' + set.partials + ' parziali' : ''))
    + box(set.score ?? '–', 'voto di esecuzione') + box(set.vel != null ? ms(set.vel) : '–', 'velocità media (m/s)') + box(set.vl != null ? Math.round(set.vl * 100) + '%' : '–', 'velocità persa')
    + box(set.travel != null ? set.travel : '–', 'escursione (cm)') + box(set.ecc != null ? fmt(set.ecc) + '"' : '–', 'discesa media');
  const romNote = set.romChecked === false ? '<p class="muted" style="margin-top:10px">Profondità e ampiezza non controllate: la fotocamera non ti vedeva ' + esc(catalogFor(set.exId, set.name).view || 'di lato') + '.</p>' : '';
  const good = (set.good || []).length ? '<p class="good"><b>Fatto bene:</b> ' + esc(set.good.join(' · ')) + '</p>' : '';
  const fix = set.fix ? '<p class="fix"><b>La correzione che aiuta di più:</b> ' + esc(set.fix) + '</p>' : '';
  $('#rest-faults').innerHTML = romNote + good + fix + (set.faults.length ? '<h3>Da correggere</h3><ul class="flist">' + set.faults.map(f => '<li class="' + (f.sev === 'err' ? 'err' : '') + '">' + esc(f.cue) + ' <span class="muted">(' + f.n + ' rip. · ' + esc(f.txt) + ')</span></li>').join('') + '</ul>' : '<p style="margin-top:12px">Esecuzione pulita in tutte le ripetizioni.</p>') + repTable(set);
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
  const best = Math.max(...R.map(r => r.vPeak || 0));
  const row = (r, i) => '<tr><td class="n">' + (i + 1) + (set.sides && r.side ? ' ' + (r.side === 'L' ? 'sx' : 'dx') : '') + '</td><td class="n"><span class="rs ' + grade(r.score) + '">' + r.score + '</span></td><td class="n">' + ms(r.vMean) + '</td>'
    + '<td class="n">' + (best && r.vPeak ? Math.round((1 - r.vPeak / best) * 100) + '%' : '–') + '</td><td class="n">' + (r.travel ?? '–') + '</td><td class="n">' + (r.ecc != null ? fmt(r.ecc) + '"' : '–') + '</td><td class="n">' + (r.conc != null ? fmt(r.conc) + '"' : '–') + '</td>'
    + '<td>' + esc((r.failed || []).map(k => CHECK_NAMES[k] || k).join(', ') || '✓') + '</td></tr>';
  return '<h3>Ripetizione per ripetizione</h3><div class="tscroll"><table class="reps"><thead><tr><th>Rip</th><th>Voto</th><th>m/s</th><th>sotto la migliore</th><th>cm</th><th>discesa</th><th>salita</th><th>controlli mancati</th></tr></thead><tbody>' + R.map(row).join('') + '</tbody></table></div>';
}
function renderRir(set) {
  const v = set.rir ?? set.rirEst;
  $('#rest-rir').innerHTML = [0, 1, 2, 3, 4].map(n => '<button type="button" data-rir="' + n + '" aria-pressed="' + (v === n) + '">' + n + '</button>').join('');
  $('#rir-note').textContent = set.rir != null ? 'Scelto da te.' : set.rirEst != null ? 'Stima dalla velocità persa: correggila se non torna.' : 'Tocca il valore: con meno di 3 ripetizioni non posso stimarlo.';
}
function renderKg(set) { $('#kg-out').textContent = set.kg == null ? '–' : fmt(set.kg); const ex = exById(set.exId); $('#kg-unit').textContent = ex && ex.unit ? ex.unit : 'kg'; }
function closeRest(auto) {
  if (!S.rest) return;
  S.rest = null; $('#sh-rest').hidden = true; renderKgPanel(!auto);
  if (!auto) setState('Pronto: inizia quando vuoi');
}
function tickRest() {
  const r = S.rest; if (!r) return;
  const el = now() - r.t0, left = r.target - el;
  $('#rest-time').textContent = left >= 0 ? clock(left) : '+' + clock(-left);
  $('#rest-time').style.color = left < 0 ? 'var(--yellow)' : '';
  if (left <= 10 && !r.warned && r.target > 20) { r.warned = true; speak('Dieci secondi'); beep(660); }
  if (left <= 0 && !r.done) { r.done = true; const nx = curEx(), nq = curItem(); beep(880, 0.4); speak('Tocca a te: ' + (nq && nq.wu != null ? nx.n + ', ' + describe(nq) : nx ? nx.n + ', serie ' + (setsOf(nx.id).length + 1) : 'prossima serie')); }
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
      msg('Carico il modello del corpo (' + (S.settings.model === 'lite' ? 'leggero' : 'completo') + ')…');
      try { return await vision.PoseLandmarker.createFromOptions(files, opts('GPU')); }
      catch (e) { last = last || e; return await vision.PoseLandmarker.createFromOptions(files, opts('CPU')); }
    } catch (e) { last = last || e; }
  }
  throw new Error(errText(last));
}
async function startCamera() {
  const v = $('#video');
  const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: S.settings.cam, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
  v.srcObject = st; await v.play();
  v.classList.toggle('mirror', S.settings.cam === 'user'); $('#overlay').classList.toggle('mirror', S.settings.cam === 'user');
  S.video = v;
}
let wakeLock = null;
async function keepAwake() { try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {} }
// tornando sulla pagina il riconoscimento vocale va fatto ripartire (Safari lo ferma quando la pagina è nascosta)
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.phase !== 'setup') { keepAwake(); if (S.session && S.phase !== 'done' && S.settings.vcmd !== 'off') startVoice(); } });

/* ---------- disegno dello scheletro ---------- */
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32], [15, 19], [16, 20]];
const GHOST = new Set(['curl', 'ohext', 'legext', 'legcurl', 'wrist', 'abduct']);
const GRADE_COL = { g: '#3FBF6A', y: '#F2C230', r: '#E5312B' };
const SIDE_IDX = { L: { sh: 11, el: 13, wr: 15, hip: 23, kn: 25, an: 27, heel: 29, toe: 31, idx: 19 }, R: { sh: 12, el: 14, wr: 16, hip: 24, kn: 26, an: 28, heel: 30, toe: 32, idx: 20 } };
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

function restGate() {
  if (S.paused || isGen()) return false;
  if (S.gateOpen) return true;
  if (S.rest) { const el = now() - S.rest.t0; return el >= Math.max(15, Math.min(S.rest.target * 0.6, S.rest.target - 10)); }
  if (S.mini) return now() - S.mini.t0 >= 12;
  return true;
}
/* ---------- ciclo principale ---------- */
let lastVT = -1;
function loop() {
  requestAnimationFrame(loop);
  const t = now();
  $('#clock').textContent = S.session ? clock((Date.now() - new Date(S.session.startedAt)) / 1000) : '0:00';
  tickRest(); tickMini(); tickGen();
  let w = null, img = null;
  if (S.demo) { const f = S.demo.next(t); if (!f) return; w = f.w; img = f.img; }
  else if (S.landmarker && S.video && S.video.readyState >= 2) {
    if (S.video.currentTime === lastVT) return; lastVT = S.video.currentTime;
    try { const r = S.landmarker.detectForVideo(S.video, performance.now()); w = r.worldLandmarks && r.worldLandmarks[0] || null; img = r.landmarks && r.landmarks[0] || null; } catch (e) { return; }
  } else return;
  draw(img);
  if (S.tracker && S.phase !== 'done' && !S.paused) {
    S.tracker.canArm = goMode() ? false : restGate();
    if (S.goReq != null && !S.tracker.armed) {
      const ev = S.tracker.armByCommand(w, img, t);
      if (ev.length && ev[0].type === 'notReady') { if (t - S.goReq > 6) { S.goReq = null; setState(ev[0].msg + ': poi ridillo'); speak(ev[0].msg); } }
      else onEvents(ev, t);
    }
    onEvents(S.tracker.frame(w, img, t), t);
  }
  renderRing();
  // inquadratura: avvisa quando non sei in serie
  if (t - S.framingT > 0.6 && S.phase !== 'set') {
    S.framingT = t; const fr = framing(img, S.tracker && S.tracker.need), m = $('#frame-msg');
    if (!fr.ok && !S.rest) { m.textContent = fr.msg; m.hidden = false; if (!S.spokenOnce.frame) { S.spokenOnce.frame = true; speak(fr.msg); } }
    else { m.hidden = true; if (S.phase === 'ready' && !S.mini && !isGen() && !S.paused && !S.rest) setState(S.tracker && S.tracker.armed ? 'Pronto: vai' : !restGate() ? 'Recupera ancora un attimo' : readyText(), S.tracker && S.tracker.armed ? 'go' : ''); }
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
  keepAwake(); renderSync(); setState('Pronto: inizia quando vuoi'); renderKgPanel(true);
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
  S.phase = 'done'; S.session.finished = true; persist(); syncNow(); stopVoice();
  $('#sh-rest').hidden = true; $('#sh-menu').hidden = true; $('#sh-done').hidden = false; $('#bar').hidden = true; $('#kgpanel').hidden = true; $('#notepanel').hidden = true;
  const sets = S.session.sets;
  const tot = sets.reduce((a, s) => a + (s.reps || 0), 0), sc = sets.filter(s => s.score != null);
  const rests = sets.map(s => s.rest).filter(x => x != null);
  const box = (b, s) => '<div><b>' + b + '</b><span>' + s + '</span></div>';
  $('#done-sum').innerHTML = box(sets.length, 'serie') + box(tot, 'ripetizioni') + box(sc.length ? Math.round(sc.reduce((a, s) => a + s.score, 0) / sc.length) : '–', 'voto medio') + box(rests.length ? clock(rests.reduce((a, b) => a + b, 0) / rests.length) : '–', 'recupero medio') + box(clock((Date.now() - new Date(S.session.startedAt)) / 1000), 'durata');
  $('#done-table').innerHTML = '<thead><tr><th>Esercizio</th><th>Serie</th><th>Rip.</th><th>kg</th><th>RIR</th><th>Recupero</th><th>Discesa</th><th>Voto</th></tr></thead><tbody>'
    + sets.map(s => '<tr><td>' + esc(s.name) + '</td><td class="n">' + (s.n + 1) + '</td><td class="n">' + s.reps + '</td><td class="n">' + fmt(s.kg) + '</td><td class="n">' + (s.rir ?? s.rirEst ?? '–') + '</td><td class="n">' + (s.rest != null ? clock(s.rest) : '–') + '</td><td class="n">' + (s.ecc != null ? fmt(s.ecc) + '"' : '–') + '</td><td class="n">' + (s.score ?? '–') + '</td></tr>').join('') + '</tbody>';
  $('#done-sync').textContent = dbx.connected() ? 'Le serie vanno nel Quaderno da sole: aprilo e le trovi nella seduta di oggi.' : 'Dropbox non collegato: usa Copia e incolla nel Quaderno.';
}

/* ---------- impostazioni ---------- */
function settingsHtml() {
  const s = S.settings, sel = (id, opts, v) => '<select id="' + id + '">' + opts.map(([k, l]) => '<option value="' + k + '"' + (String(v) === String(k) ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
  return '<div class="row"><label class="field"><span>Voce</span>' + sel('s-voice', [['1', 'Sì, correzioni a voce'], ['0', 'No']], s.voice ? '1' : '0') + '</label>'
    + '<label class="field"><span>Conta ad alta voce</span>' + sel('s-count', [['1', 'Sì'], ['0', 'No, solo correzioni']], s.count ? '1' : '0') + '</label></div>'
    + '<div class="row"><label class="field"><span>Fotocamera</span>' + sel('s-cam', [['user', 'Frontale (ti vedi)'], ['environment', 'Posteriore (più nitida)']], s.cam) + '</label>'
    + '<label class="field"><span>Modello</span>' + sel('s-model', [['full', 'Completo (più preciso)'], ['lite', 'Leggero (più veloce)']], s.model) + '</label>'
    + '<label class="field"><span>La tua altezza (cm): trasforma i punti in centimetri e m/s</span><input id="s-height" type="number" inputmode="numeric" min="130" max="220" step="1" value="' + esc(String(s.height || 175)) + '"></label>'
    + '<label class="field"><span>Fine serie dopo</span>' + sel('s-idle', [[5, '5 secondi fermo'], [7, '7 secondi fermo'], [10, '10 secondi fermo'], [15, '15 secondi fermo']], s.idle) + '</label></div>'
    + '<div class="row"><label class="field"><span>Riscaldamento e avvicinamenti</span>' + sel('s-wu', [['guide', 'Guidali tu (non contano come serie)'], ['skip', 'Li faccio da solo, fuori dall’inquadratura']], s.wuMode) + '</label></div>'
    + '<div class="row"><label class="field"><span>Comandi a voce</span>' + sel('s-vcmd', [['off', 'No'], ['cmd', 'Sì: «via», «fine», «pausa», «riprendi», «annulla», «più uno»'], ['go', 'Sì, e la serie parte solo quando dico «via»']], s.vcmd) + '</label></div>'
    + (s.vcmd !== 'off' && !voiceAvailable() ? '<p class="muted">' + (homeScreenApp() ? 'Dalla schermata Home il riconoscimento vocale non c’è: apri KENSEI in Safari.' : 'Questo browser non ha il riconoscimento vocale: usa Safari su iPad (con Siri e Dettatura attivi).') + ' Il bottone Via resta.</p>' : '')
    + (s.vcmd !== 'off' && voiceAvailable() ? '<p class="muted">Su iPad serve Siri attivo; quello che dici passa dal servizio di riconoscimento di Apple. Mentre KENSEI parla il microfono non ascolta.</p>' : '')
    + '<div class="row"><label class="field"><span>Peso dei dischi</span>' + sel('s-kg', [['ask', 'Lo scelgo io prima di ogni serie'], ['plan', 'Uso quello del Quaderno (correggo nel recupero)']], s.kgMode) + '</label></div>'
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
    else { if (S.tracker) { S.tracker.armed = false; S.tracker.stableSince = null; S.tracker.hist = []; S.tracker.resume(); } setState(S.rest ? 'Recupero' : readyText()); renderBar(); }
    return;
  }
  if (id === 'b-undo') { undoLast(); return; }
  if (b.dataset.delSet || b.dataset.delWarm) { deleteEntry(b.dataset.delSet, b.dataset.delWarm); renderMenu(); return; }
  if (id === 'b-rest-plus' && S.rest) { S.rest.target += 15; S.rest.done = false; S.rest.warned = true; $('#rest-target').textContent = 'Obiettivo ' + clock(S.rest.target); return; }
  if (id === 'b-del-set' && S.lastSet) { S.session.sets = S.session.sets.filter(x => x !== S.lastSet); S.lastSet = null; S.qi = nextQi(0); armTracker(); persist(); closeRest(); toast('Serie annullata'); return; }
  if (id === 'b-plus' || id === 'b-minus') {
    if (S.phase === 'rest' && S.lastSet) { S.lastSet.reps = Math.max(0, S.lastSet.reps + (id === 'b-plus' ? 1 : -1)); S.lastSet.manualAdj = (S.lastSet.manualAdj || 0) + (id === 'b-plus' ? 1 : -1); persist(); openRest(S.lastSet, S.rest ? S.rest.target : 90, S.rest ? S.rest.t0 : now()); return; }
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
    persist(); S.mini = null; S.qi = nextQi(S.qi); if (S.qi < 0) { finish(); return; } armTracker(); setState('Pronto: inizia quando vuoi');
    speak('Ok. ' + describe(curItem()) + (curEx() ? ', ' + placeOf(curEx()) : ''), true); return;
  }
  if (id === 'b-end' && isGen()) { $('#b-skip').click(); return; }
  if (id === 'b-end' && goMode() && S.tracker && !S.tracker.armed && !S.tracker.timeOnly) { goNow(); return; }
  if (id === 'b-end') {
    if (!S.tracker) return;
    const t = now();
    if (S.tracker.timeOnly) {
      if (S.phase !== 'set') { S.timeStart = t; S.phase = 'set'; setState('A tempo: tocca Fine serie quando hai finito', 'go'); speak('Tempo partito'); return; }
      const ex = curEx(), secs = Math.round(t - S.timeStart);
      endSet({ exId: ex.id, reps: ex.k === 'carry' ? (ex.r ? ex.r[0] : secs) : secs, partials: 0, tStart: S.timeStart, tEnd: t, dur: secs, faults: [], repsDetail: [] }, t); return;
    }
    const ev = S.tracker.forceEnd(t);
    if (!ev.length && S.adj > 0) { const ex = curEx(); endSet({ exId: ex.id, reps: 0, partials: 0, tStart: t - 30, tEnd: t, faults: [], repsDetail: [] }, t); return; }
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
  if (S.tracker && S.tracker.reps.length && !S.tracker.ended) { S.tracker.reset(); S.adj = 0; renderCount(); setState('Serie azzerata: rimettiti in posizione'); return; }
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
  await loadPlan();
  if (new URLSearchParams(location.search).has('demo')) { if (!S.plan) setPlan(freePlan('squat_bil')); begin({ demo: true }); }
})();
