// KENSEI: motore di analisi. Nessuna dipendenza dal browser: si prova anche in Node.
// Riceve i 33 punti di MediaPipe Pose (world = metri, image = 0..1) e produce
// ripetizioni, serie, recuperi, tempi di discesa e salita, errori di esecuzione.

export const L = {
  nose: 0, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lIdx: 19, rIdx: 20,
  lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28, lHeel: 29, rHeel: 30, lToe: 31, rToe: 32
};
const SIDE = {
  L: { sh: L.lSh, el: L.lEl, wr: L.lWr, idx: L.lIdx, hip: L.lHip, kn: L.lKn, an: L.lAn, heel: L.lHeel, toe: L.lToe },
  R: { sh: L.rSh, el: L.rEl, wr: L.rWr, idx: L.rIdx, hip: L.rHip, kn: L.rKn, an: L.rAn, heel: L.rHeel, toe: L.rToe }
};

/* ---------- geometria ---------- */
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = a => Math.hypot(a.x, a.y, a.z);
export const dist = (a, b) => norm(sub(a, b));
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2, visibility: Math.min(a.visibility ?? 1, b.visibility ?? 1) });
export function angle(a, b, c) {
  const u = sub(a, b), v = sub(c, b), n = norm(u) * norm(v);
  if (!n) return NaN;
  return Math.acos(Math.max(-1, Math.min(1, dot(u, v) / n))) * 180 / Math.PI;
}
function angleVec(u, v) { const n = norm(u) * norm(v); return n ? Math.acos(Math.max(-1, Math.min(1, dot(u, v) / n))) * 180 / Math.PI : NaN; }
const UP = { x: 0, y: -1, z: 0 };
// inclinazione del busto rispetto alla verticale: 0 = in piedi, 90 = orizzontale
export function torsoFromVertical(w) {
  const sh = mid(w[L.lSh], w[L.rSh]), hp = mid(w[L.lHip], w[L.rHip]);
  return angleVec(sub(sh, hp), UP);
}
const vis = (lm, ids) => Math.min(...ids.map(i => lm[i] ? (lm[i].visibility ?? 1) : 0));

/* ---------- filtro 1€ (Casiez 2012): toglie il tremolio senza ritardare i movimenti veloci ---------- */
export class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.04, dCutoff = 1) { Object.assign(this, { minCutoff, beta, dCutoff }); this.x = null; this.dx = 0; this.t = null; }
  static a(cut, dt) { const r = 2 * Math.PI * cut * dt; return r / (r + 1); }
  f(v, t) {
    if (!Number.isFinite(v)) return this.x;
    if (this.x == null) { this.x = v; this.t = t; return v; }
    const dt = Math.max(1e-3, t - this.t); this.t = t;
    const d = (v - this.x) / dt; this.dx += OneEuro.a(this.dCutoff, dt) * (d - this.dx);
    const cut = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.a(cut, dt) * (v - this.x); return this.x;
  }
  reset() { this.x = null; this.dx = 0; this.t = null; }
}

/* ---------- famiglie di movimento ----------
   signal(w, s, img): valore per un lato (s = SIDE.L / SIDE.R)
   start: dove sta il valore a riposo ('hi' o 'lo')
   awayIsEcc: la prima metà del movimento (dal riposo al punto lontano) è la discesa?
   range: valori tipici [riposo, punto lontano] per partire prima della calibrazione
   minAmp: ampiezza minima perché sia una ripetizione
   ids: punti che devono essere visibili */
const ang = (w, s, a, b, c) => angle(w[s[a]], w[s[b]], w[s[c]]);
export const FAMILIES = {
  knee:     { signal: (w, s) => ang(w, s, 'hip', 'kn', 'an'), range: [170, 90], awayIsEcc: true, minAmp: 30, ids: ['hip', 'kn', 'an'], what: 'angolo del ginocchio' },
  legext:   { signal: (w, s) => ang(w, s, 'hip', 'kn', 'an'), range: [95, 165], awayIsEcc: false, minAmp: 30, ids: ['hip', 'kn', 'an'], what: 'angolo del ginocchio' },
  legcurl:  { signal: (w, s) => ang(w, s, 'hip', 'kn', 'an'), range: [165, 80], awayIsEcc: false, minAmp: 30, ids: ['hip', 'kn', 'an'], what: 'angolo del ginocchio' },
  nordic:   { signal: (w, s) => ang(w, s, 'hip', 'kn', 'an'), range: [95, 160], awayIsEcc: true, minAmp: 25, ids: ['hip', 'kn', 'an'], what: 'angolo del ginocchio' },
  hinge:    { signal: (w, s) => ang(w, s, 'sh', 'hip', 'kn'), range: [170, 100], awayIsEcc: true, minAmp: 30, ids: ['sh', 'hip', 'kn'], what: 'angolo dell’anca' },
  thrust:   { signal: (w, s) => ang(w, s, 'sh', 'hip', 'kn'), range: [115, 172], awayIsEcc: false, minAmp: 25, ids: ['sh', 'hip', 'kn'], what: 'angolo dell’anca' },
  curl:     { signal: (w, s) => ang(w, s, 'sh', 'el', 'wr'), range: [155, 55], awayIsEcc: false, minAmp: 45, ids: ['sh', 'el', 'wr'], what: 'angolo del gomito' },
  ohext:    { signal: (w, s) => ang(w, s, 'sh', 'el', 'wr'), range: [165, 60], awayIsEcc: true, minAmp: 45, ids: ['sh', 'el', 'wr'], what: 'angolo del gomito' },
  press:    { signal: (w, s) => ang(w, s, 'sh', 'el', 'wr'), range: [165, 80], awayIsEcc: true, minAmp: 35, ids: ['sh', 'el', 'wr'], what: 'angolo del gomito' },
  ohpress:  { signal: (w, s) => ang(w, s, 'sh', 'el', 'wr'), range: [75, 165], awayIsEcc: false, minAmp: 40, ids: ['sh', 'el', 'wr'], what: 'angolo del gomito' },
  pull:     { signal: (w, s) => ang(w, s, 'sh', 'el', 'wr'), range: [160, 70], awayIsEcc: false, minAmp: 40, ids: ['sh', 'el', 'wr'], what: 'angolo del gomito' },
  row:      { signal: (w, s) => ang(w, s, 'sh', 'el', 'wr'), range: [160, 80], awayIsEcc: false, minAmp: 35, ids: ['sh', 'el', 'wr'], what: 'angolo del gomito' },
  // alzate: altezza del polso rispetto alla spalla, in lunghezze di braccio (1 = braccio che pende, 0 = all’altezza della spalla)
  raise:    { signal: (w, s) => (w[s.wr].y - w[s.sh].y) / Math.max(0.15, dist(w[s.sh], w[s.wr])), range: [0.9, 0.05], awayIsEcc: false, minAmp: 0.4, ids: ['sh', 'el', 'wr'], what: 'altezza del polso' },
  upright:  { signal: (w, s) => (w[s.el].y - w[s.sh].y) / Math.max(0.12, dist(w[s.sh], w[s.el])), range: [0.9, 0.0], awayIsEcc: false, minAmp: 0.4, ids: ['sh', 'el'], what: 'altezza del gomito' },
  pullover: { signal: (w, s) => ang(w, s, 'hip', 'sh', 'el'), range: [95, 165], awayIsEcc: true, minAmp: 35, ids: ['hip', 'sh', 'el'], what: 'angolo della spalla' },
  rollout:  { signal: (w, s) => ang(w, s, 'hip', 'sh', 'wr'), range: [85, 160], awayIsEcc: true, minAmp: 35, ids: ['hip', 'sh', 'wr'], what: 'angolo della spalla' },
  kneeraise:{ signal: (w, s) => ang(w, s, 'sh', 'hip', 'kn'), range: [170, 85], awayIsEcc: false, minAmp: 35, ids: ['sh', 'hip', 'kn'], what: 'angolo dell’anca' },
  crunch:   { signal: (w, s) => ang(w, s, 'sh', 'hip', 'kn'), range: [125, 95], awayIsEcc: false, minAmp: 12, ids: ['sh', 'hip', 'kn'], what: 'chiusura del busto' },
  // polpacci: altezza del tallone rispetto alla punta, in lunghezze di tibia
  calf:     { signal: (w, s) => (w[s.toe].y - w[s.heel].y) / Math.max(0.2, dist(w[s.kn], w[s.an])), range: [0.0, 0.22], awayIsEcc: false, minAmp: 0.08, ids: ['an', 'heel', 'toe'], what: 'altezza del tallone' },
  wrist:    { signal: (w, s) => ang(w, s, 'el', 'wr', 'idx'), range: [150, 110], awayIsEcc: false, minAmp: 20, ids: ['el', 'wr', 'idx'], what: 'angolo del polso' },
  // croci: distanza tra i polsi in larghezze di spalle (segnale unico, non per lato)
  fly:      { center: w => dist(w[L.lWr], w[L.rWr]) / Math.max(0.2, dist(w[L.lSh], w[L.rSh])), range: [0.6, 2.6], awayIsEcc: true, minAmp: 0.8, cids: [L.lWr, L.rWr, L.lSh, L.rSh], what: 'apertura delle braccia' },
  // rotazioni con landmine: spostamento laterale dei polsi rispetto alle anche
  rot:      { center: w => { const wr = mid(w[L.lWr], w[L.rWr]), hp = mid(w[L.lHip], w[L.rHip]); return (wr.x - hp.x) / Math.max(0.2, dist(w[L.lSh], w[L.rSh])); }, oscillation: true, minAmp: 0.6, cids: [L.lWr, L.rWr, L.lHip, L.rHip], what: 'rotazione' },
  time:     { timeOnly: true, what: 'tempo' }
};

/* ---------- catalogo: esercizio del quaderno → famiglia e controlli ----------
   side: esercizio a un lato (conta per lato, registra il più debole)
   checks: controlli specifici (vedi CHECKS) */
export const CATALOG = {
  squat_bil: { f: 'knee', checks: ['depthParallel', 'heels', 'kneesSym'], view: 'di lato' },
  front_squat: { f: 'knee', checks: ['depthParallel', 'heels', 'torsoUpright'], view: 'di lato' },
  squat_tall: { f: 'knee', checks: ['depthParallel'], view: 'di lato' },
  lm_squat: { f: 'knee', checks: ['depthParallel', 'torsoUpright'], view: 'di lato' },
  sq_jump_db: { f: 'knee', expl: true, view: 'di lato' }, squat_jump: { f: 'knee', expl: true, view: 'di lato' },
  skater: { f: 'knee', expl: true, side: true, view: 'di fronte' },
  bulgarian: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  bulg_def: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  tr_bulg: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  affondi_def: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  tr_affondi: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  sissy: { f: 'knee', view: 'di lato' }, tr_pistol: { f: 'knee', side: true, legSide: true, view: 'di lato' },
  tr_cossack: { f: 'knee', side: true, legSide: true, view: 'di fronte' },
  leg_ext: { f: 'legext', checks: ['fullExt'], view: 'di lato' },
  leg_curl_panca: { f: 'legcurl', checks: ['curlDeep'], view: 'di lato' },
  leg_curl_asc: { f: 'legcurl', checks: ['curlDeep'], view: 'di lato' },
  nordic: { f: 'nordic', view: 'di lato' },
  rdl_bil: { f: 'hinge', checks: ['hingeKnees', 'hingeDepth', 'hingeLockout'], view: 'di lato' },
  rdl_1g: { f: 'hinge', side: true, legSide: true, checks: ['hingeDepth'], view: 'di lato' },
  tr_rdl1: { f: 'hinge', side: true, legSide: true, checks: ['hingeDepth'], view: 'di lato' },
  hip_thrust: { f: 'thrust', pauseAt: 'far', checks: ['thrustLockout'], view: 'di lato' },
  tr_hip1: { f: 'thrust', side: true, legSide: true, pauseAt: 'far', checks: ['thrustLockout'], view: 'di lato' },
  curl_ez: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  rev_curl: { f: 'curl', checks: ['curlBottom', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  curl_mart: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  hammer_cross: { f: 'curl', checks: ['curlBottom', 'torsoSwing'], view: 'di fronte' },
  curl_seduto: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift'], view: 'di lato' },
  curl_back: { f: 'curl', checks: ['curlBottom', 'torsoSwing'], view: 'di lato' },
  incl_curl: { f: 'curl', checks: ['curlBottom', 'curlTop'], view: 'di lato' },
  spider: { f: 'curl', checks: ['curlTop'], view: 'di lato' },
  conc_curl: { f: 'curl', side: true, checks: ['curlBottom', 'curlTop'], view: 'di fronte' },
  tr_curl: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  tr_martello: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  wrist_curl: { f: 'wrist', view: 'di lato' },
  french_ez: { f: 'ohext', checks: ['extLockout', 'extDeep'], view: 'di lato' },
  oh_ez: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  est_ovh: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  tr_est_ovh: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  oh_1arm: { f: 'ohext', side: true, checks: ['extLockout', 'extDeep'], view: 'di lato' },
  jm_press: { f: 'press', checks: ['pressLockout'], view: 'di lato' },
  panca_bil: { f: 'press', checks: ['pressLockout', 'pressDepth'], lying: true, view: 'di lato' },
  incl_bench: { f: 'press', checks: ['pressLockout', 'pressDepth'], lying: true, view: 'di lato' },
  incl_db_press: { f: 'press', checks: ['pressLockout', 'pressDepth'], lying: true, view: 'di lato' },
  db_press: { f: 'press', checks: ['pressLockout', 'pressDepth'], lying: true, view: 'di lato' },
  panca_stretta: { f: 'press', checks: ['pressLockout', 'pressDepth'], lying: true, view: 'di lato' },
  inv_bench: { f: 'press', checks: ['pressLockout', 'pressDepth'], lying: true, view: 'di lato' },
  push_espl: { f: 'press', expl: true, checks: ['bodyLine'], view: 'di lato' },
  push_clap: { f: 'press', expl: true, checks: ['bodyLine'], view: 'di lato' },
  diamond: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  push_rial_zav: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  push_def: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  tr_push_zav: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  tr_push_rial: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  tr_push_stretti: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  tr_arciere: { f: 'press', side: true, checks: ['bodyLine'], view: 'di fronte' },
  tr_pike: { f: 'press', checks: ['pressLockout'], view: 'di lato' },
  dip_zav: { f: 'press', checks: ['pressLockout', 'dipDepth'], view: 'di lato' },
  lento_bil: { f: 'ohpress', checks: ['ohLockout', 'leanBack'], view: 'di lato' },
  push_press: { f: 'ohpress', expl: true, checks: ['ohLockout', 'leanBack'], view: 'di lato' },
  landmine: { f: 'ohpress', side: true, checks: ['lmLockout'], view: 'di lato' },
  lm_push: { f: 'ohpress', side: true, expl: true, checks: ['lmLockout'], view: 'di lato' },
  traz_zav: { f: 'pull', checks: ['hang', 'chinOver', 'kip'], view: 'di fronte' },
  wide_pull: { f: 'pull', checks: ['hang', 'chinOver', 'kip'], view: 'di fronte' },
  chinup: { f: 'pull', checks: ['hang', 'chinOver', 'kip'], view: 'di fronte' },
  traz_espl: { f: 'pull', expl: true, checks: ['hang', 'chinOver'], view: 'di fronte' },
  rem_bil: { f: 'row', checks: ['rowTorso', 'torsoStill', 'rowPull'], view: 'di lato' },
  pendlay: { f: 'row', checks: ['torsoStill', 'rowPull'], view: 'di lato' },
  tbar_row: { f: 'row', checks: ['torsoStill', 'rowPull'], view: 'di lato' },
  cs_row: { f: 'row', checks: ['rowPull', 'rowStretch'], view: 'di lato' },
  rem_1b: { f: 'row', side: true, checks: ['rowPull', 'rowStretch', 'torsoStill'], view: 'di lato' },
  meadows: { f: 'row', side: true, checks: ['rowPull', 'torsoStill'], view: 'di lato' },
  tr_rem_1b: { f: 'row', side: true, checks: ['rowPull', 'rowStretch', 'torsoStill'], view: 'di lato' },
  tr_rem_neutra: { f: 'row', side: true, checks: ['rowPull', 'rowStretch', 'torsoStill'], view: 'di lato' },
  alz_lat: { f: 'raise', checks: ['raiseHeight', 'raiseTooHigh', 'torsoSwing'], view: 'di fronte' },
  alz_lat_l: { f: 'raise', checks: ['raiseHeight', 'raiseTooHigh', 'torsoSwing'], view: 'di fronte' },
  tr_alz_lat: { f: 'raise', checks: ['raiseHeight', 'raiseTooHigh', 'torsoSwing'], view: 'di fronte' },
  lat_side45: { f: 'raise', side: true, view: 'di fronte' }, lat_side: { f: 'raise', side: true, view: 'di fronte' },
  alz_post: { f: 'raise', checks: ['torsoStill'], view: 'di fronte' }, tr_alz_post: { f: 'raise', checks: ['torsoStill'], view: 'di fronte' },
  rev_fly: { f: 'raise', view: 'di fronte' }, incl_rev_fly: { f: 'raise', view: 'di fronte' },
  alz_y: { f: 'raise', view: 'di lato' }, y_incl: { f: 'raise', view: 'di lato' },
  upright: { f: 'upright', checks: ['uprightHeight'], view: 'di fronte' },
  incl_fly: { f: 'fly', checks: ['flyElbows'], view: 'di fronte' }, croci: { f: 'fly', checks: ['flyElbows'], view: 'di fronte' },
  pullover: { f: 'pullover', view: 'di lato' },
  calf_piedi: { f: 'calf', side: true, pauseAt: 'start', view: 'di lato' },
  tr_calf: { f: 'calf', side: true, pauseAt: 'start', view: 'di lato' },
  calf_seduto: { f: 'calf', pauseAt: 'start', view: 'di lato' },
  tr_calf_sed: { f: 'calf', side: true, pauseAt: 'start', view: 'di lato' },
  knee_raise: { f: 'kneeraise', checks: ['kneeHigh', 'swing'], view: 'di lato' },
  leg_raise: { f: 'kneeraise', checks: ['swing'], view: 'di lato' },
  crunch_zav: { f: 'crunch', view: 'di lato' },
  ab_rollout: { f: 'rollout', view: 'di lato' },
  lm_180: { f: 'rot', expl: true, view: 'di fronte' },
  suitcase: { f: 'time' }, tr_copen: { f: 'time' }
};
// esercizio sconosciuto: si indovina la famiglia dal nome
export function catalogFor(id, name = '') {
  if (CATALOG[id]) return CATALOG[id];
  const n = name.toLowerCase();
  const guess = [[/squat|affond|lunge|pistol/, 'knee'], [/stacco|rdl|good morning/, 'hinge'], [/hip thrust|ponte/, 'thrust'], [/curl/, 'curl'], [/french|estension|skull/, 'ohext'],
    [/panca|distension|piegament|push|dip/, 'press'], [/lento|military|overhead press/, 'ohpress'], [/trazion|chin|pull ?up/, 'pull'], [/rematore|row/, 'row'],
    [/alzat|raise|y-raise/, 'raise'], [/croci|fly/, 'fly'], [/calf|polpacc/, 'calf'], [/leg extension/, 'legext'], [/leg curl/, 'legcurl'], [/crunch/, 'crunch'], [/ginocchia al petto|leg raise/, 'kneeraise']];
  for (const [re, f] of guess) if (re.test(n)) return { f, view: 'di lato', guessed: true };
  return { f: 'time', guessed: true };
}

/* ---------- controlli di esecuzione ----------
   ogni controllo legge la ripetizione (r) e restituisce null o {k, sev: 'err'|'warn', cue, txt}
   r.s = valore del segnale al riposo, r.f = valore al punto lontano, r.aux = min/max delle misure ausiliarie,
   r.peak = misure ausiliarie al punto lontano, r.start = al riposo */
const F = (k, sev, cue, txt) => ({ k, sev, cue, txt });
const rng = (r, key) => r.aux[key] ? r.aux[key].max - r.aux[key].min : 0;
export const CHECKS = {
  depthParallel: r => r.peak.hipBelowKnee == null ? null : r.peak.hipBelowKnee < -0.03 ? F('depth', r.peak.hipBelowKnee < -0.08 ? 'err' : 'warn', 'Scendi sotto il parallelo', 'Profondità: anca ' + Math.round(-r.peak.hipBelowKnee * 100) + ' cm sopra il ginocchio') : null,
  depth90: r => r.f > 105 ? F('depth', 'warn', 'Scendi di più', 'Ginocchio a ' + Math.round(r.f) + '°, obiettivo 90°') : null,
  heels: r => rng(r, 'heel') > 0.035 ? F('heels', 'warn', 'Talloni a terra', 'Talloni sollevati di ' + Math.round(rng(r, 'heel') * 100) + ' cm') : null,
  kneesSym: () => null,
  torsoUpright: r => r.peak.torso > 50 ? F('torso', 'warn', 'Busto più dritto', 'Busto inclinato di ' + Math.round(r.peak.torso) + '°') : null,
  fullExt: r => r.f < 155 ? F('rom', 'warn', 'Distendi del tutto le gambe', 'Estensione a ' + Math.round(r.f) + '°, obiettivo 160° o più') : null,
  curlDeep: r => r.f > 100 ? F('rom', 'warn', 'Porta i talloni più vicini ai glutei', 'Ginocchio a ' + Math.round(r.f) + '° in alto') : null,
  hingeKnees: r => r.peak.knee != null && r.peak.knee < 135 ? F('knees', 'warn', 'Anca indietro, ginocchia quasi tese', 'Ginocchia piegate a ' + Math.round(r.peak.knee) + '°: diventa uno squat') : null,
  hingeDepth: r => r.f > 125 ? F('rom', 'warn', 'Scendi fino all’allungamento dei femorali', 'Anca a ' + Math.round(r.f) + '° in basso') : null,
  hingeLockout: r => r.s < 158 ? F('lockout', 'warn', 'Chiudi l’anca in alto', 'Anca a ' + Math.round(r.s) + '° in alto') : null,
  thrustLockout: r => r.f < 162 ? F('lockout', 'warn', 'Spingi il bacino fino in fondo', 'Anca a ' + Math.round(r.f) + '° in alto, obiettivo 165° o più') : null,
  curlBottom: r => r.s < 140 ? F('rom', 'warn', 'Distendi il braccio in basso', 'Gomito a ' + Math.round(r.s) + '° in basso') : null,
  curlTop: r => r.f > 75 ? F('rom', 'warn', 'Sali fino in fondo', 'Gomito a ' + Math.round(r.f) + '° in alto') : null,
  elbowDrift: r => rng(r, 'upperArm') > 28 ? F('elbow', 'warn', 'Gomiti fermi', 'Il gomito si sposta di ' + Math.round(rng(r, 'upperArm')) + '°') : null,
  torsoSwing: r => rng(r, 'torso') > 12 ? F('swing', rng(r, 'torso') > 20 ? 'err' : 'warn', 'Niente slancio col busto', 'Il busto oscilla di ' + Math.round(rng(r, 'torso')) + '°') : null,
  extLockout: r => r.s < 150 ? F('lockout', 'warn', 'Distendi del tutto il gomito', 'Gomito a ' + Math.round(r.s) + '° in alto') : null,
  extDeep: r => r.f > 80 ? F('rom', 'warn', 'Scendi più a fondo', 'Gomito a ' + Math.round(r.f) + '° in basso') : null,
  elbowUp: r => rng(r, 'upperArmV') > 22 ? F('elbow', 'warn', 'Gomiti fermi verso l’alto', 'Il braccio si muove di ' + Math.round(rng(r, 'upperArmV')) + '°') : null,
  pressLockout: r => r.s < 152 ? F('lockout', 'warn', 'Distendi le braccia', 'Gomito a ' + Math.round(r.s) + '° in alto') : null,
  pressDepth: r => r.f > 100 ? F('rom', 'warn', 'Scendi fino al petto', 'Gomito a ' + Math.round(r.f) + '° in basso') : null,
  pushDepth: r => r.f > 100 ? F('rom', 'warn', 'Scendi di più', 'Gomito a ' + Math.round(r.f) + '° in basso') : null,
  dipDepth: r => r.f > 100 ? F('rom', 'warn', 'Scendi fino al braccio parallelo', 'Gomito a ' + Math.round(r.f) + '° in basso') : null,
  bodyLine: r => r.aux.line && r.aux.line.min < 155 ? F('line', 'warn', 'Bacino in linea', 'Spalle, anche e caviglie a ' + Math.round(r.aux.line.min) + '°') : null,
  ohLockout: r => r.f < 158 ? F('lockout', 'warn', 'Blocca le braccia in alto', 'Gomito a ' + Math.round(r.f) + '° in alto') : null,
  lmLockout: r => r.f < 150 ? F('lockout', 'warn', 'Distendi il braccio', 'Gomito a ' + Math.round(r.f) + '°') : null,
  leanBack: r => r.peak.torso > 15 ? F('lean', 'warn', 'Non inarcare la schiena', 'Busto indietro di ' + Math.round(r.peak.torso) + '° in alto') : null,
  hang: r => r.s < 148 ? F('hang', 'warn', 'Braccia tese in basso', 'Gomito a ' + Math.round(r.s) + '° in basso') : null,
  chinOver: r => r.peak.chin != null && r.peak.chin > 0.02 ? F('top', 'warn', 'Mento sopra la sbarra', 'Mento ' + Math.round(r.peak.chin * 100) + ' cm sotto le mani') : null,
  kip: r => rng(r, 'hipAng') > 28 ? F('kip', 'warn', 'Niente slancio con le gambe', 'Le anche si muovono di ' + Math.round(rng(r, 'hipAng')) + '°') : null,
  rowTorso: r => r.peak.torso != null && (r.peak.torso < 35 || r.peak.torso > 80) ? F('torso', 'warn', 'Busto a 45 gradi', 'Busto a ' + Math.round(90 - r.peak.torso) + '° dal pavimento') : null,
  torsoStill: r => rng(r, 'torso') > 12 ? F('swing', rng(r, 'torso') > 20 ? 'err' : 'warn', 'Busto fermo', 'Il busto si muove di ' + Math.round(rng(r, 'torso')) + '°') : null,
  rowPull: r => r.f > 105 ? F('rom', 'warn', 'Tira di più, gomito dietro il busto', 'Gomito a ' + Math.round(r.f) + '° in alto') : null,
  rowStretch: r => r.s < 145 ? F('rom', 'warn', 'Allunga bene il braccio', 'Gomito a ' + Math.round(r.s) + '° in basso') : null,
  raiseHeight: r => r.f > 0.25 ? F('rom', 'warn', 'Sali fino alla linea delle spalle', 'Polso sotto la spalla di ' + Math.round(r.f * 100) + '% del braccio') : null,
  raiseTooHigh: r => r.f < -0.35 ? F('high', 'warn', 'Fermati alla linea delle spalle', 'Polso sopra la spalla') : null,
  uprightHeight: r => r.f > 0.15 ? F('rom', 'warn', 'Gomiti più alti, fino alle spalle', 'Gomito sotto la spalla') : null,
  flyElbows: r => r.peak.elbow != null && r.peak.elbow > 172 ? F('elbow', 'warn', 'Gomiti leggermente piegati', 'Gomito quasi bloccato in apertura') : null,
  kneeHigh: r => r.f > 100 ? F('rom', 'warn', 'Ginocchia più in alto', 'Anca a ' + Math.round(r.f) + '° in alto') : null,
  swing: r => rng(r, 'hipX') > 0.12 ? F('swing', 'warn', 'Niente oscillazioni', 'Il corpo oscilla di ' + Math.round(rng(r, 'hipX') * 100) + ' cm') : null
};

// misure ausiliarie calcolate a ogni fotogramma (per il lato s)
function auxOf(w, img, s, aspect = 16 / 9) {
  const o = {};
  o.torso = torsoFromVertical(w);
  o.hipAng = angle(w[s.sh], w[s.hip], w[s.kn]);
  o.knee = angle(w[s.hip], w[s.kn], w[s.an]);
  o.elbow = angle(w[s.sh], w[s.el], w[s.wr]);
  o.upperArm = angle(w[s.hip], w[s.sh], w[s.el]);
  o.upperArmV = angleVec(sub(w[s.el], w[s.sh]), UP);
  o.line = angle(w[s.sh], w[s.hip], w[s.an]);
  o.heel = w[s.toe].y - w[s.heel].y;
  o.ankLy = w[L.lAn].y; o.ankRy = w[L.rAn].y; o.ankLx = w[L.lAn].x; o.ankRx = w[L.rAn].x; o.ankLz = w[L.lAn].z || 0; o.ankRz = w[L.rAn].z || 0;
  o.kneeL = angle(w[L.lHip], w[L.lKn], w[L.lAn]); o.kneeR = angle(w[L.rHip], w[L.rKn], w[L.rAn]);
  if (img) {
    // scala da busto + coscia + tibia nell'immagine (circa 1,4 m): resta stabile anche quando ti abbassi
    // coordinate dell'immagine in unità di altezza del fotogramma (x va moltiplicata per larghezza/altezza)
    const d2 = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
    const seg = Math.max(0.05, d2(img[s.sh], img[s.hip]) + d2(img[s.hip], img[s.kn]) + d2(img[s.kn], img[s.an]));
    const scale = 1.4 / seg;
    // positivo = anca più bassa del ginocchio (immagine: y verso il basso), in metri circa
    o.hipBelowKnee = (img[s.hip].y - img[s.kn].y) * scale;
    o.chin = (img[L.nose].y - mid(img[L.lWr], img[L.rWr]).y) * scale;
    o.hipX = mid(img[L.lHip], img[L.rHip]).x * aspect * scale;
    o.footX = mid(img[L.lAn], img[L.rAn]).x * aspect * scale;
  }
  return o;
}

/* ---------- tempo prescritto ("2-0-1", "3-1-X", "X") ---------- */
export function parseTempo(t) {
  if (!t) return null;
  if (/^\s*x\s*$/i.test(t)) return { ecc: null, pause: 0, conc: 'X', expl: true };
  const p = String(t).split('-').map(x => x.trim());
  if (p.length < 3) return null;
  const n = x => /x/i.test(x) ? 'X' : Number(x);
  return { ecc: n(p[0]), pause: n(p[1]), conc: n(p[2]), expl: /x/i.test(p[2]) };
}

/* ---------- contatore di ripetizioni su un segnale ---------- */
export class RepCounter {
  constructor(fam, opts = {}) {
    this.fam = fam;
    this.a0 = fam.range ? fam.range[0] : 0; this.a1 = fam.range ? fam.range[1] : 1;
    this.minAmp = fam.minAmp; this.state = 'rest'; this.samples = []; this.partials = [];
    this.filter = new OneEuro(opts.minCutoff ?? 1.2, opts.beta ?? 0.04);
    this.restBuf = []; this.tail = []; this.restTail = []; this.lastNearT = null; this.prevEnd = null; this.calibrated = false;
    this.maxJump = fam.minAmp * 1.5; this.spikes = 0;
  }
  // parte dalla posizione in cui sei fermo adesso (se è dal lato del riposo), con l'ampiezza attesa
  anchor(v) {
    const r = this.fam.range; if (!r || !Number.isFinite(v)) return;
    const span = r[1] - r[0];
    if (Math.abs(v - r[0]) <= Math.abs(v - r[1])) { this.a0 = v; this.a1 = v + span; }
  }
  p(v) { return (v - this.a0) / ((this.a1 - this.a0) || 1e-6); }
  // v grezzo, t in secondi, aux = misure ausiliarie. Restituisce una ripetizione completata, una parziale o null
  push(v, t, aux) {
    if (!Number.isFinite(v)) return null;
    // un punto del corpo che salta da un fotogramma all'altro è un errore di MediaPipe, non un movimento
    if (this.filter.x != null && Math.abs(v - this.filter.x) > this.maxJump && this.spikes < 4) { this.spikes++; return null; }
    this.spikes = 0;
    const x = this.filter.f(v, t); if (x == null || !Number.isFinite(x)) return null;
    this.last = x; const p = this.p(x); this.lastP = p;
    if (this.state === 'rest') {
      // aggiorna la posizione di riposo quando sei fermo vicino a essa
      this.restBuf.push({ t, x }); while (this.restBuf.length && t - this.restBuf[0].t > 1) this.restBuf.shift();
      if (this.restBuf.length > 5) {
        const xs = this.restBuf.map(o => o.x), lo = Math.min(...xs), hi = Math.max(...xs);
        const still = Math.abs(hi - lo) < this.minAmp * 0.12;
        if (still && p < 0.35) { const m = xs.reduce((a, b) => a + b, 0) / xs.length; const span = this.a1 - this.a0; this.a0 = m; this.a1 = m + span; }
      }
      if (p < 0.12) this.lastNearT = t;
      this.tail.push({ t, x, p, aux }); while (this.tail.length && t - this.tail[0].t > 1.5) this.tail.shift();
      if (p > 0.2) { this.state = 'out'; this.samples = []; this.restTail = this.tail.slice(0, -1); this.tail = []; this.tLeave = this.lastNearT ?? t; this.startVal = this.a0; }
    }
    if (this.state === 'out') {
      this.samples.push({ t, x, p, aux });
      if (p < 0.12 && this.samples.length > 2) return this._close(t);
      if (t - this.tLeave > 20) { this.state = 'rest'; this.samples = []; }
    }
    return null;
  }
  _close(t) {
    this.state = 'rest'; this.lastNearT = t;
    const S = this.restTail.concat(this.samples); this.samples = [];
    let iMax = 0; for (let i = 1; i < S.length; i++) if (S[i].p > S[iMax].p) iMax = i;
    const maxP = S[iMax].p, farVal = S[iMax].x, amp = Math.abs(farVal - this.startVal);
    if (t - this.tLeave < 0.45) return null;
    // fasi dalla velocità: una fase inizia e finisce quando la velocità scende sotto l’8% del suo picco
    const v = S.map((o, i) => { const a = S[Math.max(0, i - 2)], b = S[Math.min(S.length - 1, i + 2)]; return (b.p - a.p) / Math.max(1e-3, b.t - a.t); });
    let iA = 0; for (let i = 1; i <= iMax; i++) if (v[i] > v[iA]) iA = i;
    let iR = iMax; for (let i = iMax; i < S.length; i++) if (v[i] < v[iR]) iR = i;
    const thA = v[iA] * 0.08, thR = v[iR] * 0.08;
    let a0 = iA; while (a0 > 0 && v[a0 - 1] > thA) a0--;
    let a1 = iA; while (a1 < iMax && v[a1 + 1] > thA) a1++;
    let r0 = iR; while (r0 > a1 && v[r0 - 1] < thR) r0--;
    let r1 = iR; while (r1 < S.length - 1 && v[r1 + 1] < thR) r1++;
    const tA0 = S[a0].t, tA1 = S[a1].t, tR0 = S[r0].t, tR1 = r1 >= S.length - 1 ? t : S[r1].t;
    const restPause = this.prevEnd != null ? Math.max(0, tA0 - this.prevEnd) : null;
    const rep = { tStart: tA0, tEnd: tR1, away: tA1 - tA0, back: tR1 - tR0, farPause: Math.max(0, tR0 - tA1), s: this.startVal, f: farVal, amp, maxP, restPause, samples: S.slice(a0, r1 + 1) };
    this.prevEnd = tR1;
    if (amp < this.minAmp * 0.6) return null;
    // ampiezza più corta del previsto: dopo due parziali simili ricalibra e le conta
    if (maxP < 0.62) {
      // ampiezza più corta del previsto: solo dopo tre ripetizioni uguali, ampie e controllate la prendo come la tua ampiezza
      rep.partial = true; this.partials.push(rep);
      const last3 = this.partials.slice(-3), fs = last3.map(o => o.f);
      if (!this.calibrated && last3.length === 3 && last3.every(o => o.amp >= this.minAmp && o.tEnd - o.tStart >= 0.8)
          && Math.max(...fs) - Math.min(...fs) < Math.max(this.minAmp * 0.3, Math.abs(this.a1 - this.a0) * 0.2)) {
        this.a1 = fs.reduce((a, b) => a + b, 0) / 3; this.calibrated = true; this.partials = [];
        rep.partial = false; rep.recovered = last3.slice(0, 2); return rep;
      }
      return rep;
    }
    // la ripetizione piena affina il punto lontano
    this.a1 = this.a1 + (farVal - this.a1) * 0.35; this.calibrated = true; this.partials = [];
    return rep;
  }
  reset() { this.state = 'rest'; this.samples = []; this.tail = []; this.restTail = []; this.partials = []; this.prevEnd = null; this.spikes = 0; this.filter.reset(); this.lastNearT = null; }
}

/* ---------- oscillazione (rotazioni): conta i passaggi da un lato all’altro ---------- */
class OscCounter {
  constructor(fam) { this.fam = fam; this.side = 0; this.filter = new OneEuro(1.5, 0.05); this.tLast = null; this.count = 0; }
  push(v, t) {
    const x = this.filter.f(v, t); if (x == null) return null;
    const T = this.fam.minAmp / 2; this.last = x; this.lastP = Math.min(1, Math.abs(x) / T);
    const s = x > T ? 1 : x < -T ? -1 : 0;
    if (s && s !== this.side) {
      const prev = this.side; this.side = s;
      if (prev !== 0) { const r = { tStart: this.tLast ?? t - 1, tEnd: t, away: null, back: null, farPause: 0, s: 0, f: x, amp: Math.abs(x), maxP: 1, side: s > 0 ? 'R' : 'L', samples: [] }; this.tLast = t; return r; }
      this.tLast = t;
    }
    return null;
  }
  reset() { this.side = 0; this.filter.reset(); }
}

/* ---------- serie: unisce i due lati, riconosce inizio e fine serie, calcola tempi e errori ---------- */
export const DEFAULTS = { idleEnd: 7, lostEnd: 3, sideWait: 45, mergeWin: 0.7, visMin: 0.6, armDelay: 1.5, moveMax: 0.35, aspect: 16 / 9 };

export class SetTracker {
  // ex = voce del piano {id, n, t, side, rir, r, kg...}
  constructor(ex, opts = {}) {
    this.ex = ex; this.cfg = catalogFor(ex.id, ex.n); this.fam = FAMILIES[this.cfg.f]; this.o = Object.assign({}, DEFAULTS, opts);
    this.tempo = parseTempo(ex.t); this.reset();
  }
  reset() {
    const f = this.fam;
    this.counters = f.timeOnly ? {} : f.oscillation ? { C: new OscCounter(f) } : f.center ? { C: new RepCounter(f) } : { L: new RepCounter(f), R: new RepCounter(f) };
    this.reps = []; this.partials = 0; this.pending = null; this.started = null; this.lastRepT = null; this.lastPoseT = null; this.ended = false; this.spoken = {};
    this.aux = { L: {}, R: {} }; this.sideSeen = { L: 0, R: 0 };
    this.armed = false; this.canArm = this.canArm ?? true; this.stableSince = null; this.hist = []; this.lead = null;
  }
  // conta solo dopo che sei rimasto fermo in posizione per un attimo, con tutto il corpo inquadrato
  _arming(w, img, t) {
    if (!this.canArm) { this.stableSince = null; return false; }
    let lead = 'C', v;
    if (this.fam.center) v = this.fam.center(w);
    else {
      const sv = k => img ? vis(img, this.fam.ids.map(n => SIDE[k][n])) : 1;
      lead = sv('L') >= sv('R') ? 'L' : 'R';
      if (sv(lead) < this.o.visMin) { this.stableSince = null; this.hist = []; return false; }
      v = this.fam.signal(w, SIDE[lead], img);
    }
    const hx = img ? mid(img[L.lHip], img[L.rHip]).x : 0;
    this.hist.push({ t, v, hx, lead }); while (this.hist.length && t - this.hist[0].t > this.o.armDelay) this.hist.shift();
    const okFrame = img ? framing(img).ok : true;
    const vs = this.hist.filter(o => o.lead === lead).map(o => o.v), hs = this.hist.map(o => o.hx);
    const still = okFrame && vs.length >= 5 && Math.max(...vs) - Math.min(...vs) < this.fam.minAmp * 0.25 && Math.max(...hs) - Math.min(...hs) < 0.03;
    if (!still) { this.stableSince = null; return false; }
    if (this.stableSince == null) this.stableSince = t;
    if (t - this.stableSince < this.o.armDelay * 0.5) return false;
    this.armed = true; this.lead = lead;
    for (const [k, c] of Object.entries(this.counters)) {
      c.reset();
      if (c.anchor) c.anchor(this.fam.center ? this.fam.center(w) : this.fam.signal(w, SIDE[k], img));
    }
    return true;
  }
  get timeOnly() { return !!this.fam.timeOnly; }
  // un fotogramma: w = world landmarks, img = image landmarks, t secondi. Restituisce eventi
  frame(w, img, t) {
    const ev = [];
    if (this.fam.timeOnly || this.ended) return ev;
    if (!w) { if (this.reps.length && this.lastPoseT != null && t - this.lastPoseT > this.o.lostEnd) ev.push(...this._end(t, 'persa')); return ev; }
    this.lastPoseT = t;
    if (!this.armed) { if (this._arming(w, img, t)) ev.push({ type: 'armed', t }); return ev; }
    // prima della prima ripetizione: se esci dall'inquadratura o cammini via, si riparte da capo
    if (!this.reps.length && img && !framing(img).ok) { this.armed = false; this.stableSince = null; this.hist = []; ev.push({ type: 'disarmed', t }); return ev; }
    const done = [];
    if (this.fam.center) {
      const ok = this.fam.cids.every(i => (img ? img[i].visibility ?? 1 : 1) >= this.o.visMin);
      if (ok) { const r = this.counters.C.push(this.fam.center(w), t, auxOf(w, img, SIDE.L, this.o.aspect)); if (r) done.push(Object.assign(r, { from: 'C' })); }
    } else {
      for (const k of ['L', 'R']) {
        const s = SIDE[k], ids = this.fam.ids.map(n => s[n]);
        const v = img ? vis(img, ids) : 1;
        this.sideSeen[k] = this.sideSeen[k] * 0.9 + v * 0.1;
        if (v < this.o.visMin) continue;
        const a = auxOf(w, img, s, this.o.aspect);
        const r = this.counters[k].push(this.fam.signal(w, s, img), t, a);
        if (r) done.push(Object.assign(r, { from: k }));
      }
    }
    for (const r of done) {
      // a due lati conta il lato meglio visibile; l'altro solo se il primo non si vede
      if (!this.cfg.side && this.lead && this.lead !== 'C' && r.from !== this.lead && (this.sideSeen[this.lead] || 0) >= this.o.visMin) continue;
      // ti sei spostato con tutto il corpo (camminata, aggiustamento): non è una ripetizione
      // (i piedi restano fermi in tutti gli esercizi tranne affondi, salti e quelli appesi alla sbarra)
      if (!r.partial && !this.cfg.legSide && !this.cfg.expl && !this.fam.oscillation && !['pull', 'kneeraise'].includes(this.cfg.f) && r.samples.length) {
        const fx = r.samples.map(o => o.aux && o.aux.footX).filter(Number.isFinite);
        if (fx.length && Math.max(...fx) - Math.min(...fx) > this.o.moveMax) { ev.push({ type: 'moved', rep: r }); continue; }
      }
      // stesso movimento visto da entrambi i lati: una ripetizione sola
      const prev = this.reps[this.reps.length - 1];
      if (prev && !r.partial && prev.from !== r.from && prev.from !== 'C' && Math.abs(prev.tEnd - r.tEnd) < this.o.mergeWin && !this.cfg.side) {
        if ((this.sideSeen[r.from] || 0) > (this.sideSeen[prev.from] || 0) + 0.15) this._replace(prev, r);
        continue;
      }
      if (prev && !r.partial && this.cfg.side && prev.from !== r.from && Math.abs(prev.tEnd - r.tEnd) < this.o.mergeWin) {
        // a un lato: tiene il lato che si è mosso di più
        if (r.amp / Math.max(1e-6, this.fam.minAmp) > prev.amp / Math.max(1e-6, this.fam.minAmp) * 1.15) this._replace(prev, r);
        continue;
      }
      if (r.partial) { this.partials++; ev.push({ type: 'partial', rep: r }); continue; }
      if (this.started == null) { this.started = (r.recovered && r.recovered[0] ? r.recovered[0].tStart : r.tStart); ev.push({ type: 'setStart', t: this.started }); }
      for (const pr of r.recovered || []) { const rr = this._finishRep(pr, t); this.reps.push(rr); ev.push({ type: 'rep', rep: rr, n: this.reps.length, recovered: true }); this.partials = Math.max(0, this.partials - 1); }
      const rep = this._finishRep(r, t);
      this.reps.push(rep); this.lastRepT = t;
      ev.push({ type: 'rep', rep, n: this.reps.length, cue: this._cue(rep) });
    }
    if (this.reps.length && !this.ended) {
      const moving = Object.values(this.counters).some(c => c.state === 'out');
      const idle = t - this.lastRepT;
      const sides = this.cfg.side ? this.sideCounts() : null;
      const oneSideOnly = sides && (!sides.L || !sides.R);
      const limit = oneSideOnly ? this.o.sideWait : this.o.idleEnd;
      if (!moving && idle > limit) ev.push(...this._end(t, 'ferma'));
    }
    return ev;
  }
  _replace(prev, r) { const i = this.reps.indexOf(prev); if (i >= 0) this.reps[i] = this._finishRep(r, r.tEnd); }
  _finishRep(r, t) {
    const fam = this.fam, cfg = this.cfg, tempo = this.tempo;
    // lato della ripetizione: per gli esercizi di gambe a un lato, la gamba davanti (o quella con il piede a terra)
    let side = r.side || r.from;
    if (cfg.legSide && r.samples.length) side = legSideOf(r.samples) || side;
    // misure ausiliarie: min e max nella ripetizione, valori al punto lontano e al riposo
    const aux = {}; let peak = {}, start = {};
    if (r.samples.length) {
      let iMax = 0; r.samples.forEach((o, i) => { if (o.p > r.samples[iMax].p) iMax = i; });
      peak = r.samples[iMax].aux || {}; start = r.samples[0].aux || {};
      for (const o of r.samples) for (const [k, v] of Object.entries(o.aux || {})) { if (!Number.isFinite(v)) continue; const a = aux[k] || (aux[k] = { min: v, max: v }); if (v < a.min) a.min = v; if (v > a.max) a.max = v; }
    }
    const ecc = fam.awayIsEcc ? r.away : r.back, conc = fam.awayIsEcc ? r.back : r.away;
    const pauseAt = cfg.pauseAt || (fam.awayIsEcc ? 'far' : 'start');
    const pause = pauseAt === 'far' ? r.farPause : r.restPause;
    const ctx = { s: r.s, f: r.f, aux, peak, start };
    const faults = [];
    for (const k of cfg.checks || []) { const x = CHECKS[k] && CHECKS[k](ctx); if (x) faults.push(x); }
    if (tempo && !cfg.expl && !tempo.expl && Number.isFinite(tempo.ecc) && tempo.ecc >= 2 && ecc != null && ecc < tempo.ecc * 0.55)
      faults.push(F('ecc', ecc < tempo.ecc * 0.35 ? 'err' : 'warn', 'Più lento in discesa', 'Discesa in ' + ecc.toFixed(1) + '", obiettivo ' + tempo.ecc + '"'));
    if (tempo && Number.isFinite(tempo.pause) && tempo.pause >= 1 && pause != null && pause < tempo.pause * 0.5)
      faults.push(F('pause', 'warn', 'Tieni la pausa di ' + tempo.pause + (tempo.pause === 1 ? ' secondo' : ' secondi'), 'Pausa di ' + pause.toFixed(1) + '", obiettivo ' + tempo.pause + '"'));
    const score = Math.max(40, 100 - faults.reduce((a, x) => a + (x.sev === 'err' ? 15 : 6), 0));
    const concVel = conc > 0.05 ? r.amp / conc : null;
    return { tStart: r.tStart, tEnd: r.tEnd, ecc: round1(ecc), conc: round1(conc), pause: pause == null ? null : round1(pause), s: round1(r.s), f: round1(r.f), amp: r.amp, concVel, side, from: r.from, faults, score };
  }
  _cue(rep) {
    const f = rep.faults.slice().sort((a, b) => (a.sev === 'err' ? 0 : 1) - (b.sev === 'err' ? 0 : 1))[0];
    if (!f) return null;
    const c = this.spoken[f.k] || 0; if (c >= 2) return null;
    this.spoken[f.k] = c + 1; return f.cue;
  }
  sideCounts() { const o = { L: 0, R: 0 }; for (const r of this.reps) if (r.side === 'L' || r.side === 'R') o[r.side]++; return o; }
  // velocità persa tra la ripetizione migliore delle prime tre e l’ultima → RIR stimato
  velocity() {
    const v = this.reps.map(r => r.concVel).filter(x => x > 0);
    if (v.length < 3) return { vl: null, rir: null };
    const best = Math.max(...v.slice(0, 3)), last = v[v.length - 1], vl = Math.max(0, 1 - last / best);
    const rir = vl < 0.15 ? 4 : vl < 0.25 ? 3 : vl < 0.35 ? 2 : vl < 0.45 ? 1 : 0;
    return { vl: Math.round(vl * 100) / 100, rir: this.cfg.expl ? null : rir };
  }
  liveRir() { return this.velocity().rir; }
  _end(t, why) {
    if (this.ended) return [];
    this.ended = true;
    return [{ type: 'setEnd', set: this.summary(t, why) }];
  }
  forceEnd(t) { return this.reps.length ? this._end(t, 'manuale') : []; }
  summary(t, why) {
    const reps = this.reps, sides = this.sideCounts(), v = this.velocity();
    const count = this.cfg.side && sides.L && sides.R ? Math.min(sides.L, sides.R) : this.fam.oscillation ? Math.ceil(reps.length / 2) : reps.length;
    const eccs = reps.map(r => r.ecc).filter(x => x != null), concs = reps.map(r => r.conc).filter(x => x != null);
    const faultCount = {};
    for (const r of reps) for (const f of r.faults) { const o = faultCount[f.k] || (faultCount[f.k] = { k: f.k, sev: f.sev, cue: f.cue, txt: f.txt, n: 0 }); o.n++; if (f.sev === 'err') o.sev = 'err'; }
    const faults = Object.values(faultCount).sort((a, b) => b.n - a.n);
    const score = reps.length ? Math.round(reps.reduce((a, r) => a + r.score, 0) / reps.length) : null;
    const lastT = reps.length ? reps[reps.length - 1].tEnd : t;
    return {
      exId: this.ex.id, reps: count, partials: this.partials, sides: this.cfg.side ? sides : null,
      tStart: this.started, tEnd: lastT, dur: this.started != null ? round1(lastT - this.started) : null,
      ecc: eccs.length ? round1(avgOf(eccs)) : null, conc: concs.length ? round1(avgOf(concs)) : null,
      vl: v.vl, rirEst: v.rir, score, faults, why,
      repsDetail: reps.map(r => ({ ecc: r.ecc, conc: r.conc, pause: r.pause, s: r.s, f: r.f, score: r.score, side: r.side, faults: r.faults.map(f => f.k) }))
    };
  }
  // stato per l’interfaccia: segnale filtrato del lato più visibile, posizione 0..1
  live() {
    const cs = Object.entries(this.counters);
    if (!cs.length) return null;
    const best = cs.sort((a, b) => (this.sideSeen[b[0]] ?? 1) - (this.sideSeen[a[0]] ?? 1))[0][1];
    return { value: best.last, p: best.lastP, what: this.fam.what };
  }
}
function legSideOf(samples) {
  // la gamba di lavoro: 1) se un piede è rialzato (sulla panca) lavora l’altra; 2) se un piede si sposta (affondo) lavora quella col piede fermo;
  // 3) altrimenti la gamba più piegata nel punto più basso
  const A = samples.map(o => o.aux).filter(Boolean); if (!A.length) return null;
  let iMax = 0; samples.forEach((o, i) => { if (o.p > samples[iMax].p) iMax = i; });
  const pk = samples[iMax].aux || A[Math.floor(A.length / 2)];
  if (Math.abs(pk.ankLy - pk.ankRy) > 0.15) return pk.ankLy > pk.ankRy ? 'L' : 'R';
  const span = k => Math.max(...A.map(a => a[k])) - Math.min(...A.map(a => a[k]));
  const mL = span('ankLx') + span('ankLz'), mR = span('ankRx') + span('ankRz');
  if (Math.abs(mL - mR) > 0.15) return mL < mR ? 'L' : 'R';
  return pk.kneeL < pk.kneeR ? 'L' : 'R';
}
const round1 = x => x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10;
const avgOf = a => a.reduce((x, y) => x + y, 0) / a.length;

/* ---------- inquadratura: il corpo è tutto dentro? ---------- */
export function framing(img) {
  if (!img) return { ok: false, msg: 'Non ti vedo: mettiti davanti alla fotocamera' };
  const key = [L.nose, L.lSh, L.rSh, L.lHip, L.rHip, L.lKn, L.rKn, L.lAn, L.rAn];
  const seen = key.filter(i => (img[i].visibility ?? 1) > 0.5).length;
  const ys = key.map(i => img[i].y), xs = key.map(i => img[i].x);
  if (Math.min(...ys) < 0.01 || Math.max(...ys) > 0.99 || Math.min(...xs) < 0.01 || Math.max(...xs) > 0.99) return { ok: false, msg: 'Sei fuori inquadratura: allontanati un po’' };
  if (seen < 7) return { ok: false, msg: 'Ti vedo solo in parte: inquadra tutto il corpo' };
  return { ok: true, msg: '' };
}

/* ---------- coda degli esercizi: ordine del piano, superserie alternate ---------- */
// riscaldamento generale in testa, poi per ogni esercizio i suoi avvicinamenti prima delle serie di lavoro
// (in superserie: gli avvicinamenti di entrambi, poi le serie alternate)
export function buildQueue(plan, opts = {}) {
  const warm = opts.warm !== false, out = [], ex = plan.ex || [];
  const wu = e => { if (warm) (e.wu || []).forEach((w, k) => out.push({ exId: e.id, wu: k })); };
  if (warm && plan.gen) out.push({ gen: true });
  for (let i = 0; i < ex.length; i++) {
    const a = ex[i];
    if (a.ss === 1 && ex[i + 1] && ex[i + 1].ss === 2) {
      const b = ex[i + 1], n = Math.max(a.s, b.s);
      wu(a); wu(b);
      for (let k = 0; k < n; k++) { if (k < a.s) out.push({ exId: a.id, set: k, ss: true }); if (k < b.s) out.push({ exId: b.id, set: k, ss: true }); }
      i++;
    } else { wu(a); for (let k = 0; k < a.s; k++) out.push({ exId: a.id, set: k }); }
  }
  return out;
}
