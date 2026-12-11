// KENSEI: motore di analisi. Nessuna dipendenza dal browser: si prova anche in Node.
// Riceve i 33 punti di MediaPipe Pose (world = metri, image = 0..1) e produce
// ripetizioni, serie, recuperi, tempi di discesa e salita, errori di esecuzione.
//
// Scelte verificate su video reali presi da GitHub (squat, curl, alzate, piegamenti, trazioni, rematori):
// - gli angoli calcolati sull'immagine (2D) sono più precisi di quelli 3D di MediaPipe quando il movimento
//   avviene nel piano dell'inquadratura: nel curl visto di lato il 3D comprime l'ampiezza di circa 40°
//   (in alto vede 60–80° invece di 25–35°). Per questo si usa il 2D quando la vista è quella giusta
//   e il 3D solo come riserva; i controlli di ampiezza (profondità, chiusura, distensione) valgono solo in 2D.
// - il lato nascosto alla fotocamera ha visibilità 0,1–0,6 e punti che si muovono da soli: si conta solo il
//   lato meglio visibile.

export const L = {
  nose: 0, lEar: 7, rEar: 8, mouthL: 9, mouthR: 10, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lIdx: 19, rIdx: 20,
  lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28, lHeel: 29, rHeel: 30, lToe: 31, rToe: 32
};
const SIDE = {
  L: { sh: L.lSh, el: L.lEl, wr: L.lWr, idx: L.lIdx, hip: L.lHip, kn: L.lKn, an: L.lAn, heel: L.lHeel, toe: L.lToe, ear: L.lEar },
  R: { sh: L.rSh, el: L.rEl, wr: L.rWr, idx: L.rIdx, hip: L.rHip, kn: L.rKn, an: L.rAn, heel: L.rHeel, toe: L.rToe, ear: L.rEar }
};
const OTHER = { L: 'R', R: 'L' };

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
// elevazione del busto sopra l'orizzontale (da anca a spalla): 0 = sdraiato, 90 = in piedi
const elevation = (hip, sh) => Math.atan2(hip.y - sh.y, Math.hypot(sh.x - hip.x, (sh.z || 0) - (hip.z || 0))) * 180 / Math.PI;
const vis = (lm, ids) => Math.min(...ids.map(i => lm[i] ? (lm[i].visibility ?? 1) : 0));
// punti dell'immagine in unità di altezza del fotogramma (x moltiplicata per larghezza/altezza), z = 0
export function flat(img, aspect = 16 / 9) { return img.map(p => ({ x: p.x * aspect, y: p.y, z: 0, visibility: p.visibility })); }

/* ---------- da dove ti vede la fotocamera ----------
   larghezza di spalle o bacino divisa per la lunghezza del busto, nell'immagine:
   di lato 0,05–0,25, di fronte (o di schiena) 0,6–1,1 (misurato sui video reali) */
export function viewOf(img, aspect = 16 / 9) {
  if (!img) return { view: null, ratio: null };
  const P = flat(img, aspect);
  const sw = dist(P[L.lSh], P[L.rSh]), hw = dist(P[L.lHip], P[L.rHip]);
  const tl = dist(mid(P[L.lSh], P[L.rSh]), mid(P[L.lHip], P[L.rHip]));
  const ratio = Math.max(sw, hw) / Math.max(1e-6, tl);
  return { ratio, view: ratio < 0.32 ? 'side' : ratio > 0.5 ? 'front' : '3q' };
}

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

// mediana degli ultimi n valori: toglie i salti di un singolo fotogramma (errori tipici di MediaPipe)
export class Median {
  constructor(n = 5) { this.n = n; this.b = []; }
  f(v) { if (!Number.isFinite(v)) return v; this.b.push(v); if (this.b.length > this.n) this.b.shift(); const a = this.b.slice().sort((x, y) => x - y); return a[a.length >> 1]; }
  reset() { this.b = []; }
}

/* ---------- famiglie di movimento ----------
   signal(P, s): valore per un lato (s = SIDE.L / SIDE.R) sui punti scelti (2D o 3D)
   plane: piano del movimento rispetto al corpo: 'sag' (avanti-indietro, si guarda di lato) o 'front' (di lato, si guarda di fronte)
   awayIsEcc: la prima metà del movimento (dal riposo al punto lontano) è la discesa?
   range: valori tipici [riposo, punto lontano] prima della calibrazione; minAmp: ampiezza minima di una ripetizione
   ids: punti che devono essere visibili */
const ang = (P, s, a, b, c) => angle(P[s[a]], P[s[b]], P[s[c]]);
const LEGS = ['sh', 'hip', 'kn', 'an'], ARMS = ['sh', 'el', 'wr', 'hip'], UPPER = ['sh', 'el', 'wr'];
export const FAMILIES = {
  knee:     { plane: 'sag', signal: (P, s) => ang(P, s, 'hip', 'kn', 'an'), range: [170, 90], awayIsEcc: true, minAmp: 30, ids: ['hip', 'kn', 'an'], need: LEGS, what: 'angolo del ginocchio' },
  legext:   { feetMove: true, plane: 'sag', signal: (P, s) => ang(P, s, 'hip', 'kn', 'an'), range: [95, 165], awayIsEcc: false, minAmp: 30, ids: ['hip', 'kn', 'an'], need: LEGS, what: 'angolo del ginocchio' },
  legcurl:  { feetMove: true, plane: 'sag', signal: (P, s) => ang(P, s, 'hip', 'kn', 'an'), range: [165, 80], awayIsEcc: false, minAmp: 30, ids: ['hip', 'kn', 'an'], need: LEGS, what: 'angolo del ginocchio' },
  nordic:   { feetMove: true, plane: 'sag', signal: (P, s) => ang(P, s, 'hip', 'kn', 'an'), range: [95, 160], awayIsEcc: true, minAmp: 25, ids: ['hip', 'kn', 'an'], need: LEGS, what: 'angolo del ginocchio' },
  hinge:    { plane: 'sag', signal: (P, s) => ang(P, s, 'sh', 'hip', 'kn'), range: [170, 100], awayIsEcc: true, minAmp: 30, ids: ['sh', 'hip', 'kn'], need: LEGS, what: 'angolo dell’anca' },
  thrust:   { plane: 'sag', signal: (P, s) => ang(P, s, 'sh', 'hip', 'kn'), range: [115, 172], awayIsEcc: false, minAmp: 25, ids: ['sh', 'hip', 'kn'], need: LEGS, what: 'angolo dell’anca' },
  curl:     { plane: 'sag', signal: (P, s) => ang(P, s, 'sh', 'el', 'wr'), range: [155, 55], awayIsEcc: false, minAmp: 45, ids: ['sh', 'el', 'wr'], need: ARMS, what: 'angolo del gomito' },
  ohext:    { plane: 'sag', signal: (P, s) => ang(P, s, 'sh', 'el', 'wr'), range: [165, 60], awayIsEcc: true, minAmp: 45, ids: ['sh', 'el', 'wr'], need: ARMS, what: 'angolo del gomito' },
  press:    { plane: 'sag', signal: (P, s) => ang(P, s, 'sh', 'el', 'wr'), range: [165, 80], awayIsEcc: true, minAmp: 35, ids: ['sh', 'el', 'wr'], need: ARMS, what: 'angolo del gomito' },
  ohpress:  { plane: 'sag', signal: (P, s) => ang(P, s, 'sh', 'el', 'wr'), range: [75, 165], awayIsEcc: false, minAmp: 40, ids: ['sh', 'el', 'wr'], need: ARMS, what: 'angolo del gomito' },
  pull:     { plane: 'front', signal: (P, s) => ang(P, s, 'sh', 'el', 'wr'), range: [160, 70], awayIsEcc: false, minAmp: 40, ids: ['sh', 'el', 'wr'], need: ARMS, what: 'angolo del gomito' },
  row:      { plane: 'sag', signal: (P, s) => ang(P, s, 'sh', 'el', 'wr'), range: [160, 80], awayIsEcc: false, minAmp: 35, ids: ['sh', 'el', 'wr'], need: ARMS, what: 'angolo del gomito' },
  // alzate laterali: angolo tra fianco e braccio (abduzione); 90 = braccio all'altezza della spalla
  abduct:   { plane: 'front', signal: (P, s) => ang(P, s, 'hip', 'sh', 'el'), range: [15, 85], awayIsEcc: false, minAmp: 40, ids: ['hip', 'sh', 'el'], need: ARMS, what: 'apertura del braccio' },
  // alzate a busto flesso o prono: altezza del polso rispetto alla spalla, in lunghezze di braccio (1 = braccio che pende, 0 = all’altezza della spalla)
  // (lunghezza di riferimento: il braccio, ma mai meno di 1,5 larghezze di spalle, così un braccio che punta verso la fotocamera non amplifica il rumore)
  raise:    { plane: 'front', signal: (P, s) => (P[s.wr].y - P[s.sh].y) / Math.max(1e-6, dist(P[s.sh], P[s.el]) + dist(P[s.el], P[s.wr]), 1.5 * dist(P[L.lSh], P[L.rSh]), dist(P[s.sh], P[s.hip])), range: [0.9, 0.05], awayIsEcc: false, minAmp: 0.4, ids: ['sh', 'el', 'wr'], need: ARMS, what: 'altezza del polso' },
  upright:  { plane: 'front', signal: (P, s) => (P[s.el].y - P[s.sh].y) / Math.max(1e-6, dist(P[s.sh], P[s.el])), range: [0.9, 0.0], awayIsEcc: false, minAmp: 0.4, ids: ['sh', 'el'], need: ARMS, what: 'altezza del gomito' },
  pullover: { plane: 'sag', signal: (P, s) => ang(P, s, 'hip', 'sh', 'el'), range: [95, 165], awayIsEcc: true, minAmp: 35, ids: ['hip', 'sh', 'el'], need: ARMS, what: 'angolo della spalla' },
  rollout:  { plane: 'sag', signal: (P, s) => ang(P, s, 'hip', 'sh', 'wr'), range: [85, 160], awayIsEcc: true, minAmp: 35, ids: ['hip', 'sh', 'wr'], need: ARMS, what: 'angolo della spalla' },
  kneeraise:{ plane: 'sag', signal: (P, s) => ang(P, s, 'sh', 'hip', 'kn'), range: [170, 85], awayIsEcc: false, minAmp: 35, ids: ['sh', 'hip', 'kn'], need: LEGS, what: 'angolo dell’anca' },
  // crunch: quanto si alza il busto dal pavimento (gradi sopra l'orizzontale)
  crunch:   { plane: 'sag', signal: (P, s) => elevation(P[s.hip], P[s.sh]), range: [5, 32], awayIsEcc: false, minAmp: 12, ids: ['sh', 'hip'], need: LEGS, what: 'sollevamento del busto' },
  // polpacci: altezza del tallone rispetto alla punta, in lunghezze di tibia (negativo = tallone sotto il gradino)
  calf:     { plane: 'sag', signal: (P, s) => (P[s.toe].y - P[s.heel].y) / Math.max(1e-6, dist(P[s.kn], P[s.an])), range: [-0.05, 0.2], awayIsEcc: false, minAmp: 0.1, ids: ['an', 'heel', 'toe'], need: ['hip', 'kn', 'an'], what: 'altezza del tallone' },
  wrist:    { plane: 'sag', signal: (P, s) => ang(P, s, 'el', 'wr', 'idx'), range: [150, 110], awayIsEcc: false, minAmp: 20, ids: ['el', 'wr', 'idx'], need: ARMS, what: 'angolo del polso' },
  // croci: angolo tra le due braccia (segnale unico, non per lato): 0 = braccia unite, 180 = aperte in linea
  fly:      { plane: 'front', center: P => angleVec(sub(P[L.lEl], P[L.lSh]), sub(P[L.rEl], P[L.rSh])), range: [25, 150], awayIsEcc: true, minAmp: 60, cids: [L.lEl, L.rEl, L.lSh, L.rSh], need: ARMS, what: 'apertura delle braccia' },
  // rotazioni con landmine: spostamento laterale dei polsi rispetto alle anche
  // (in lunghezze del busto, che non cambiano quando ruoti: la larghezza delle spalle invece sì)
  rot:      { plane: 'front', center: P => { const wr = mid(P[L.lWr], P[L.rWr]), hp = mid(P[L.lHip], P[L.rHip]), sh = mid(P[L.lSh], P[L.rSh]); return (wr.x - hp.x) / Math.max(1e-6, dist(sh, hp)); }, oscillation: true, minAmp: 0.6, cids: [L.lWr, L.rWr, L.lHip, L.rHip], need: ARMS, what: 'rotazione' },
  time:     { timeOnly: true, what: 'tempo' }
};

/* ---------- punto che porta il carico (il "bilanciere") per misurare escursione e velocità ----------
   wr = polso (bilanciere, manubrio), sh = spalle (squat con bilanciere sulla schiena, trazioni, piegamenti, dip), hip = bacino */
export const BAR = { knee: 'sh', legext: 'an', legcurl: 'an', nordic: 'sh', hinge: 'wr', thrust: 'hip', curl: 'wr', ohext: 'wr', press: 'wr', ohpress: 'wr', pull: 'sh', row: 'wr', abduct: 'wr', raise: 'wr', upright: 'wr', pullover: 'wr', rollout: 'sh', kneeraise: 'kn', crunch: 'sh', calf: 'heel', wrist: 'idx', fly: 'wrMid', rot: 'wrMid' };
// proporzioni medie del corpo in frazioni dell'altezza (Drillis e Contini): spalla-anca-ginocchio-caviglia e braccio + avambraccio
const BODY_CHAIN = 0.779, ARM_CHAIN = 0.332;
export function barOf(id, cfg) {
  // piegamenti e dip: le mani stanno ferme, si muove il corpo
  if (/push|diamond|piegam|dip/.test(id)) return 'sh';
  return cfg.bar || BAR[cfg.f] || 'wr';
}

/* ---------- catalogo: esercizio del quaderno → famiglia, vista e controlli ----------
   side: esercizio a un lato (conta per lato, registra il più debole); legSide: la gamba che lavora si riconosce dai piedi
   view: dove mettersi rispetto alla fotocamera; checks: controlli di esecuzione (vedi CHECKS) */
export const CATALOG = {
  // gambe
  squat_bil: { f: 'knee', checks: ['depthParallel', 'heels', 'squatLean'], view: 'di lato' },
  front_squat: { f: 'knee', checks: ['depthParallel', 'heels', 'torsoUpright'], view: 'di lato' },
  squat_tall: { f: 'knee', checks: ['depthParallel', 'squatLean'], view: 'di lato' },
  lm_squat: { f: 'knee', checks: ['depthParallel', 'heels', 'torsoUpright'], view: 'di lato' },
  sq_jump_db: { f: 'knee', expl: true, checks: ['jumpDip'], view: 'di lato' }, squat_jump: { f: 'knee', expl: true, checks: ['jumpDip'], view: 'di lato' },
  skater: { f: 'knee', expl: true, side: true, view: 'di fronte' },
  bulgarian: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  bulg_def: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  tr_bulg: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  affondi_def: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  tr_affondi: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  sissy: { f: 'knee', view: 'di lato' }, tr_pistol: { f: 'knee', side: true, legSide: true, view: 'di lato' },
  tr_cossack: { f: 'knee', side: true, legSide: true, view: 'di fronte' },
  leg_ext: { f: 'legext', checks: ['fullExt', 'extStretch', 'seatStill'], view: 'di lato' },
  leg_curl_panca: { f: 'legcurl', checks: ['curlDeep', 'legStretch', 'hipsDown'], view: 'di lato' },
  leg_curl_asc: { f: 'legcurl', checks: ['curlDeep'], view: 'di lato' },
  nordic: { f: 'nordic', view: 'di lato' },
  rdl_bil: { f: 'hinge', checks: ['hingeKnees', 'kneesStill', 'hingeDepth', 'hingeLockout'], view: 'di lato' },
  rdl_1g: { f: 'hinge', side: true, legSide: true, checks: ['hingeDepth', 'standKnee', 'freeLeg'], view: 'di lato' },
  tr_rdl1: { f: 'hinge', side: true, legSide: true, checks: ['hingeDepth', 'standKnee', 'freeLeg'], view: 'di lato' },
  hip_thrust: { f: 'thrust', pauseAt: 'far', checks: ['thrustLockout'], view: 'di lato' },
  tr_hip1: { f: 'thrust', side: true, legSide: true, pauseAt: 'far', checks: ['thrustLockout'], view: 'di lato' },
  calf_piedi: { f: 'calf', side: true, pauseAt: 'start', checks: ['calfBottom', 'calfTop', 'calfKnee'], view: 'di lato' },
  tr_calf: { f: 'calf', side: true, pauseAt: 'start', checks: ['calfBottom', 'calfTop', 'calfKnee'], view: 'di lato' },
  calf_seduto: { f: 'calf', pauseAt: 'start', checks: ['calfTop'], view: 'di lato' },
  tr_calf_sed: { f: 'calf', side: true, pauseAt: 'start', checks: ['calfTop'], view: 'di lato' },
  // braccia
  curl_ez: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  rev_curl: { f: 'curl', checks: ['curlBottom', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  curl_mart: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  hammer_cross: { f: 'curl', checks: ['curlBottom', 'torsoSwing'], view: 'di fronte', anyPlane: true },
  curl_seduto: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift'], view: 'di lato' },
  curl_back: { f: 'curl', checks: ['curlBottom', 'torsoSwing'], view: 'di lato' },
  incl_curl: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift'], view: 'di lato' },
  spider: { f: 'curl', checks: ['curlBottom', 'curlTop', 'armVertical'], view: 'di lato' },
  conc_curl: { f: 'curl', side: true, checks: ['curlBottom', 'curlTop'], view: 'di fronte', anyPlane: true },
  tr_curl: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  tr_martello: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  wrist_curl: { f: 'wrist', view: 'di lato' },
  french_ez: { f: 'ohext', checks: ['extLockout', 'extDeep'], view: 'di lato' },
  oh_ez: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  est_ovh: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  tr_est_ovh: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  oh_1arm: { f: 'ohext', side: true, checks: ['extLockout', 'extDeep'], view: 'di lato' },
  jm_press: { f: 'press', checks: ['pressLockout', 'jmDepth'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  // spinta
  panca_bil: { f: 'press', checks: ['pressLockout', 'pressDepth'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  incl_bench: { f: 'press', checks: ['pressLockout', 'pressDepth'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  incl_db_press: { f: 'press', checks: ['pressLockout', 'pressDepth'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  db_press: { f: 'press', checks: ['pressLockout', 'pressDepth'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  panca_stretta: { f: 'press', checks: ['pressLockout', 'pressDepth'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  inv_bench: { f: 'press', checks: ['pressLockout', 'pressDepth'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  push_espl: { f: 'press', expl: true, checks: ['bodyLine'], view: 'di lato' },
  push_clap: { f: 'press', expl: true, checks: ['bodyLine'], view: 'di lato' },
  diamond: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  push_rial_zav: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  push_def: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  tr_push_zav: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  tr_push_rial: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  tr_push_stretti: { f: 'press', checks: ['bodyLine', 'pressLockout', 'pushDepth'], view: 'di lato' },
  tr_arciere: { f: 'press', side: true, checks: ['bodyLine'], view: 'di fronte', anyPlane: true },
  tr_pike: { f: 'press', checks: ['pressLockout'], view: 'di lato' },
  dip_zav: { f: 'press', checks: ['pressLockout', 'dipDepth', 'dipTooDeep', 'dipTorso'], view: 'di lato' },
  lento_bil: { f: 'ohpress', checks: ['ohLockout', 'leanBack'], view: 'di lato' },
  push_press: { f: 'ohpress', expl: true, checks: ['ohLockout', 'leanBack'], view: 'di lato' },
  landmine: { f: 'ohpress', side: true, checks: ['lmLockout', 'leanBack'], view: 'di lato' },
  lm_push: { f: 'ohpress', side: true, expl: true, checks: ['lmLockout'], view: 'di lato' },
  // trazione
  traz_zav: { f: 'pull', checks: ['hang', 'chinOver', 'kip'], view: 'di fronte' },
  wide_pull: { f: 'pull', checks: ['hang', 'chinOver', 'kip'], view: 'di fronte' },
  chinup: { f: 'pull', checks: ['hang', 'chinOver', 'kip'], view: 'di fronte' },
  traz_espl: { f: 'pull', expl: true, checks: ['hang', 'chinOver'], view: 'di fronte' },
  rem_bil: { f: 'row', checks: ['rowTorso', 'torsoStill', 'rowPull', 'rowStretch'], view: 'di lato' },
  pendlay: { f: 'row', checks: ['torsoStill', 'rowPull'], view: 'di lato' },
  tbar_row: { f: 'row', checks: ['tbarTorso', 'torsoStill', 'rowPull', 'rowStretch'], view: 'di lato' },
  cs_row: { f: 'row', checks: ['rowPull', 'rowStretch'], view: 'di lato' },
  rem_1b: { f: 'row', side: true, checks: ['rowPull', 'rowStretch', 'torsoStill'], view: 'di lato' },
  meadows: { f: 'row', side: true, checks: ['rowPull', 'rowStretch', 'torsoStill'], view: 'di lato' },
  tr_rem_1b: { f: 'row', side: true, checks: ['rowPull', 'rowStretch', 'torsoStill'], view: 'di lato' },
  tr_rem_neutra: { f: 'row', side: true, checks: ['rowPull', 'rowStretch', 'torsoStill'], view: 'di lato' },
  // spalle
  alz_lat: { f: 'abduct', checks: ['abdHeight', 'abdTooHigh', 'torsoSwing', 'shrug'], view: 'di fronte' },
  alz_lat_l: { f: 'abduct', checks: ['abdHeight', 'abdTooHigh', 'torsoSwing', 'shrug'], view: 'di fronte' },
  tr_alz_lat: { f: 'abduct', checks: ['abdHeight', 'abdTooHigh', 'torsoSwing', 'shrug'], view: 'di fronte' },
  // sdraiato sul fianco: si guarda quanto sale il polso (si vede bene da qualsiasi lato)
  lat_side45: { f: 'raise', side: true, view: 'di fronte', anyPlane: true }, lat_side: { f: 'raise', side: true, view: 'di fronte', anyPlane: true },
  alz_post: { f: 'raise', checks: ['rearHeight', 'torsoStill'], view: 'di fronte' }, tr_alz_post: { f: 'raise', checks: ['rearHeight', 'torsoStill'], view: 'di fronte' },
  rev_fly: { f: 'raise', checks: ['rearHeight'], view: 'di fronte' }, incl_rev_fly: { f: 'raise', checks: ['rearHeight'], view: 'di fronte' },
  alz_y: { f: 'raise', checks: ['yReach'], view: 'di lato', anyPlane: true }, y_incl: { f: 'raise', checks: ['yReach'], view: 'di lato', anyPlane: true },
  upright: { f: 'upright', checks: ['uprightHeight', 'uprightTooHigh'], view: 'di fronte' },
  incl_fly: { f: 'fly', checks: ['flyDepth', 'flyElbows'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' }, croci: { f: 'fly', checks: ['flyDepth', 'flyElbows'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  pullover: { f: 'pullover', view: 'di lato' },
  // addome
  knee_raise: { f: 'kneeraise', checks: ['kneeHigh', 'swing'], view: 'di lato' },
  leg_raise: { f: 'kneeraise', checks: ['swing'], view: 'di lato' },
  crunch_zav: { f: 'crunch', checks: ['crunchTop', 'crunchSitup'], view: 'di lato' },
  ab_rollout: { f: 'rollout', view: 'di lato' },
  lm_180: { f: 'rot', expl: true, view: 'di fronte' },
  suitcase: { f: 'time' }, tr_copen: { f: 'time' }
};
// gli esercizi distesi o seduti in panca (petto, JM press, croci) guardano solo spalle, gomiti e polsi:
// le gambe, vicine all'iPad ai piedi della panca, possono uscire dall'inquadratura o coprirsi senza disturbare il conteggio
// esercizio sconosciuto: si indovina la famiglia dal nome
export function catalogFor(id, name = '') {
  if (CATALOG[id]) return CATALOG[id];
  const n = name.toLowerCase();
  const guess = [[/squat|affond|lunge|pistol/, 'knee'], [/stacco|rdl|good morning/, 'hinge'], [/hip thrust|ponte/, 'thrust'], [/curl/, 'curl'], [/french|estension|skull/, 'ohext'],
    [/panca|distension|piegament|push|dip/, 'press'], [/lento|military|overhead press/, 'ohpress'], [/trazion|chin|pull ?up/, 'pull'], [/rematore|row/, 'row'],
    [/alzat.*later|lateral raise/, 'abduct'], [/alzat|raise|y-raise/, 'raise'], [/croci|fly/, 'fly'], [/calf|polpacc/, 'calf'], [/leg extension/, 'legext'], [/leg curl/, 'legcurl'], [/crunch/, 'crunch'], [/ginocchia al petto|leg raise/, 'kneeraise']];
  for (const [re, f] of guess) if (re.test(n)) return { f, view: FAMILIES[f].plane === 'front' ? 'di fronte' : 'di lato', guessed: true };
  return { f: 'time', guessed: true };
}

/* ---------- controlli di esecuzione ----------
   ogni controllo legge la ripetizione (r) e restituisce null o {k, sev: 'err'|'warn', cue, txt}
   r.s = valore del segnale al riposo, r.f = valore al punto lontano, r.aux = min/max delle misure ausiliarie,
   r.peak = misure al punto lontano, r.start = al riposo, r.side = lato che lavora.
   rom: il controllo misura un'ampiezza: vale solo se la fotocamera vede il movimento di piatto (vista giusta)
   Soglie dalle indicazioni tecniche (NSCA, ACE, NASM, Starting Strength, ExRx) con margine per l'errore di MediaPipe (3–9°). */
const F = (k, sev, cue, txt) => ({ k, sev, cue, txt });
// nome in positivo di ogni controllo: cosa hai fatto bene quando lo superi
export const CHECK_NAMES = Object.assign({ depthParallel: 'anca sotto il ginocchio', heels: 'talloni a terra', squatLean: 'petto alto', torsoUpright: 'busto dritto', jumpDip: 'piegata prima del salto', fullExt: 'estensione completa', extStretch: 'ritorno a ginocchio piegato', seatStill: 'bacino fermo', curlDeep: 'talloni ai glutei (90° o più)', legStretch: 'gambe quasi distese in basso', hipsDown: 'bacino sul cuscino', hingeKnees: 'ginocchia quasi tese', kneesStill: 'ginocchia ferme', hingeDepth: 'discesa fino ai femorali', hingeLockout: 'anca chiusa in alto', standKnee: 'ginocchio d’appoggio quasi teso', freeLeg: 'gamba libera in linea col busto', calfBottom: 'tallone sotto il gradino', calfTop: 'in alto sulla punta', calfKnee: 'gamba tesa', curlBottom: 'braccio disteso in basso', curlTop: 'chiusura completa', elbowDrift: 'gomiti fermi', torsoSwing: 'niente slancio col busto', armVertical: 'braccio verticale', jmDepth: 'avambraccio al bicipite', pressLockout: 'braccia distese', pressDepth: 'giù fino al petto', pushDepth: 'petto vicino a terra', bodyLine: 'bacino in linea (né giù né su)', dipDepth: 'braccio parallelo', dipTooDeep: 'non oltre il parallelo', dipTorso: 'busto dritto', lmLockout: 'braccio disteso', leanBack: 'non inclinarti indietro', hang: 'braccia tese in basso', chinOver: 'mento sopra le mani', kip: 'niente slancio con le gambe', rowTorso: 'busto a 45°', tbarTorso: 'busto inclinato', torsoStill: 'busto fermo', rowPull: 'gomito oltre il busto', rowStretch: 'allungamento in basso', abdHeight: 'fino alla linea delle spalle', abdTooHigh: 'non sopra le spalle', shrug: 'spalle basse', rearHeight: 'fino alla linea delle spalle', yReach: 'braccia in linea col busto', uprightHeight: 'gomiti fino alle spalle', uprightTooHigh: 'gomiti non sopra le spalle', flyDepth: 'apertura fino al petto', flyElbows: 'gomiti leggermente piegati e fermi', kneeHigh: 'ginocchia sopra le anche', swing: 'niente oscillazioni', crunchTop: 'scapole staccate', crunchSitup: 'non diventa un sit-up' }, { ecc: 'discesa controllata', pause: 'pausa tenuta' });
const rng = (r, key) => r.aux[key] ? r.aux[key].max - r.aux[key].min : 0;
const C = (rom, fn) => ({ rom, fn });
export const CHECKS = {
  // squat: anca sotto il ginocchio (piega dell'anca sotto la parte alta del ginocchio), talloni a terra, busto non troppo chiuso
  depthParallel: C(true, r => r.peak.hipBelowKnee == null ? null : r.peak.hipBelowKnee < -0.03 ? F('depth', r.peak.hipBelowKnee < -0.08 ? 'err' : 'warn', 'Scendi sotto il parallelo', 'Profondità: anca ' + Math.round(-r.peak.hipBelowKnee * 100) + ' cm sopra il ginocchio') : null),
  depth90: C(true, r => r.f > 105 ? F('depth', 'warn', 'Scendi di più', 'Ginocchio a ' + Math.round(r.f) + '°, obiettivo 90°') : null),
  heels: C(true, r => rng(r, 'heel') > 0.05 ? F('heels', 'warn', 'Talloni a terra', 'Talloni sollevati di ' + Math.round(rng(r, 'heel') * 100) + ' cm') : null),
  squatLean: C(true, r => r.peak.torso > 58 ? F('torso', 'warn', 'Petto alto', 'Busto inclinato di ' + Math.round(r.peak.torso) + '° in basso') : null),
  torsoUpright: C(true, r => r.peak.torso > 45 ? F('torso', 'warn', 'Busto più dritto', 'Busto inclinato di ' + Math.round(r.peak.torso) + '°') : null),
  // squat jump: piegata di almeno un quarto di squat prima di saltare
  jumpDip: C(true, r => r.f > 140 ? F('dip', 'warn', 'Piegati di più prima di saltare', 'Ginocchio a ' + Math.round(r.f) + '° prima dello stacco') : null),
  // leg extension: estensione quasi completa, partenza da ginocchio piegato, schiena e bacino fermi sulla panca
  fullExt: C(true, r => r.f < 155 ? F('rom', 'warn', 'Distendi del tutto le gambe', 'Estensione a ' + Math.round(r.f) + '°, obiettivo 160° o più') : null),
  extStretch: C(true, r => r.s > 115 ? F('rom', 'warn', 'Torna giù fino a ginocchio piegato', 'Partenza a ' + Math.round(r.s) + '°, obiettivo 90–100°') : null),
  seatStill: C(false, r => rng(r, 'hipAng') > 15 ? F('hips', 'warn', 'Bacino fermo sulla panca', 'L’anca si muove di ' + Math.round(rng(r, 'hipAng')) + '°') : null),
  // leg curl sdraiato: almeno 90° di flessione, ritorno quasi disteso, bacino schiacciato sul cuscino
  curlDeep: C(true, r => r.f > 95 ? F('rom', 'warn', 'Porta i talloni più vicini ai glutei', 'Ginocchio a ' + Math.round(r.f) + '° in alto, obiettivo 90° o meno') : null),
  legStretch: C(true, r => r.s < 145 ? F('rom', 'warn', 'Distendi quasi del tutto le gambe', 'Ginocchio a ' + Math.round(r.s) + '° in basso') : null),
  hipsDown: C(false, r => rng(r, 'hipAng') > 15 ? F('hips', 'warn', 'Bacino schiacciato sul cuscino', 'Il bacino si alza di ' + Math.round(rng(r, 'hipAng')) + '°') : null),
  // stacco rumeno: ginocchia morbide (circa 15° di flessione) e ferme, discesa fino all'allungamento dei femorali, anca chiusa in alto
  hingeKnees: C(true, r => r.peak.knee != null && r.peak.knee < 135 ? F('knees', 'warn', 'Anca indietro, ginocchia quasi tese', 'Ginocchia piegate a ' + Math.round(r.peak.knee) + '°: diventa uno squat') : null),
  kneesStill: C(true, r => rng(r, 'knee') > 28 ? F('knees', 'warn', 'Ginocchia ferme, solo l’anca si muove', 'Le ginocchia cambiano di ' + Math.round(rng(r, 'knee')) + '°') : null),
  hingeDepth: C(true, r => r.f > 125 ? F('rom', 'warn', 'Scendi fino all’allungamento dei femorali', 'Anca a ' + Math.round(r.f) + '° in basso') : null),
  hingeLockout: C(true, r => r.s < 158 ? F('lockout', 'warn', 'Chiudi l’anca in alto', 'Anca a ' + Math.round(r.s) + '° in alto') : null),
  standKnee: C(true, r => r.peak.knee != null && r.peak.knee < 130 ? F('knees', 'warn', 'Ginocchio d’appoggio quasi teso', 'Ginocchio a ' + Math.round(r.peak.knee) + '°') : null),
  freeLeg: C(true, r => r.peak.hipAngO != null && r.peak.hipAngO < 145 ? F('leg', 'warn', 'Gamba libera in linea con il busto', 'Gamba libera a ' + Math.round(r.peak.hipAngO) + '° dal busto') : null),
  thrustLockout: C(true, r => r.f < 162 ? F('lockout', 'warn', 'Spingi il bacino fino in fondo', 'Anca a ' + Math.round(r.f) + '° in alto, obiettivo 165° o più') : null),
  // polpacci: tallone sotto il gradino in basso, in alto sulla punta, gamba tesa (niente rimbalzo con il ginocchio)
  calfBottom: C(true, r => r.s > -0.02 ? F('rom', 'warn', 'Scendi con il tallone sotto il gradino', 'In basso il tallone resta all’altezza della punta') : null),
  calfTop: C(true, r => r.f < 0.12 ? F('rom', 'warn', 'Sali più in alto sulla punta', 'Tallone alzato poco') : null),
  calfKnee: C(true, r => rng(r, 'knee') > 15 ? F('knees', 'warn', 'Gamba tesa: sali solo con il polpaccio', 'Il ginocchio si piega di ' + Math.round(rng(r, 'knee')) + '°') : null),
  // curl: braccio disteso in basso, chiusura completa in alto, gomito fermo al fianco, niente slancio
  curlBottom: C(true, r => r.s < 145 ? F('rom', 'warn', 'Distendi il braccio in basso', 'Gomito a ' + Math.round(r.s) + '° in basso') : null),
  curlTop: C(true, r => r.f > 70 ? F('rom', 'warn', 'Sali fino in fondo', 'Gomito a ' + Math.round(r.f) + '° in alto') : null),
  elbowDrift: C(false, r => rng(r, 'upperArm') > 28 ? F('elbow', 'warn', 'Gomiti fermi', 'Il gomito si sposta di ' + Math.round(rng(r, 'upperArm')) + '°') : null),
  // (busto dal 3D quando ti vede di fronte: lì il rumore da fermo arriva a 10–11°, misurato sui video reali)
  torsoSwing: C(false, r => rng(r, 'torso') > (r.t3d ? 18 : 12) ? F('swing', rng(r, 'torso') > (r.t3d ? 26 : 20) ? 'err' : 'warn', 'Niente slancio col busto', 'Il busto oscilla di ' + Math.round(rng(r, 'torso')) + '°') : null),
  armVertical: C(true, r => rng(r, 'upperArmV') > 20 ? F('elbow', 'warn', 'Braccio fermo e verticale', 'Il braccio si muove di ' + Math.round(rng(r, 'upperArmV')) + '°') : null),
  // estensioni tricipiti
  extLockout: C(true, r => r.s < 150 ? F('lockout', 'warn', 'Distendi del tutto il gomito', 'Gomito a ' + Math.round(r.s) + '° in alto') : null),
  extDeep: C(true, r => r.f > 80 ? F('rom', 'warn', 'Scendi più a fondo', 'Gomito a ' + Math.round(r.f) + '° in basso') : null),
  elbowUp: C(false, r => rng(r, 'upperArmV') > 22 ? F('elbow', 'warn', 'Gomiti fermi verso l’alto', 'Il braccio si muove di ' + Math.round(rng(r, 'upperArmV')) + '°') : null),
  // JM press: giù finché l'avambraccio tocca il bicipite
  jmDepth: C(true, r => r.f > 80 ? F('rom', 'warn', 'Scendi finché l’avambraccio tocca il bicipite', 'Gomito a ' + Math.round(r.f) + '° in basso') : null),
  // distensioni e piegamenti
  pressLockout: C(true, r => r.s < 152 ? F('lockout', 'warn', 'Distendi le braccia', 'Gomito a ' + Math.round(r.s) + '° in alto') : null),
  pressDepth: C(true, r => r.f > 100 ? F('rom', 'warn', 'Scendi fino al petto', 'Gomito a ' + Math.round(r.f) + '° in basso') : null),
  pushDepth: C(true, r => r.f > 100 ? F('rom', 'warn', 'Scendi di più, petto vicino a terra', 'Gomito a ' + Math.round(r.f) + '° in basso') : null),
  // corpo in linea: il bacino non cade verso terra e non sale (spalle, anca e caviglia allineate)
  bodyLine: C(true, r => {
    const d = r.aux.hipDev; if (!d) return null;
    if (d.max > 0.08) return F('line', d.max > 0.14 ? 'err' : 'warn', 'Addome contratto, bacino in linea', 'Il bacino cade verso terra');
    if (d.min < -0.1) return F('line', 'warn', 'Abbassa il bacino in linea', 'Il bacino sale troppo');
    return null;
  }),
  // dip: giù finché il braccio è parallelo al pavimento, non oltre; busto dritto per i tricipiti
  dipDepth: C(true, r => r.peak.shElev != null && r.peak.shElev > 0.15 ? F('rom', 'warn', 'Scendi fino al braccio parallelo', 'In basso la spalla resta sopra il gomito') : null),
  dipTooDeep: C(true, r => r.peak.shElev != null && r.peak.shElev < -0.4 ? F('deep', 'warn', 'Non scendere oltre il parallelo', 'La spalla scende molto sotto il gomito') : null),
  dipTorso: C(true, r => r.peak.torso > 35 ? F('torso', 'warn', 'Busto più dritto', 'Busto inclinato di ' + Math.round(r.peak.torso) + '°') : null),
  // spinte sopra la testa
  ohLockout: C(true, r => r.f < 158 ? F('lockout', 'warn', 'Blocca le braccia in alto', 'Gomito a ' + Math.round(r.f) + '° in alto') : null),
  lmLockout: C(true, r => r.f < 150 ? F('lockout', 'warn', 'Distendi il braccio', 'Gomito a ' + Math.round(r.f) + '°') : null),
  leanBack: C(true, r => r.aux.lean && r.aux.lean.min < -12 ? F('lean', 'warn', 'Non inclinarti indietro', 'Busto indietro di ' + Math.round(-r.aux.lean.min) + '°') : null),
  // trazioni: braccia tese in basso, mento sopra le mani, niente slancio
  hang: C(true, r => r.s < 148 ? F('hang', 'warn', 'Braccia tese in basso', 'Gomito a ' + Math.round(r.s) + '° in basso') : null),
  chinOver: C(true, r => r.peak.chin != null && r.peak.chin > 0.03 ? F('top', 'warn', 'Mento sopra la sbarra', 'Mento ' + Math.round(r.peak.chin * 100) + ' cm sotto le mani') : null),
  kip: C(false, r => rng(r, 'hipAng') > 28 ? F('kip', 'warn', 'Niente slancio con le gambe', 'Le anche si muovono di ' + Math.round(rng(r, 'hipAng')) + '°') : null),
  // rematori: busto fermo all'inclinazione giusta, tirata completa, allungamento in basso
  rowTorso: C(true, r => r.peak.torso != null && (r.peak.torso < 35 || r.peak.torso > 75) ? F('torso', 'warn', 'Busto a 45 gradi', 'Busto a ' + Math.round(90 - r.peak.torso) + '° dal pavimento') : null),
  tbarTorso: C(true, r => r.peak.torso != null && r.peak.torso < 30 ? F('torso', 'warn', 'Piegati di più in avanti', 'Busto a ' + Math.round(90 - r.peak.torso) + '° dal pavimento') : null),
  torsoStill: C(false, r => rng(r, 'torso') > (r.t3d ? 18 : 12) ? F('swing', rng(r, 'torso') > (r.t3d ? 26 : 20) ? 'err' : 'warn', 'Busto fermo', 'Il busto si muove di ' + Math.round(rng(r, 'torso')) + '°') : null),
  rowPull: C(true, r => r.f > 100 ? F('rom', 'warn', 'Tira di più, gomito oltre il busto', 'Gomito a ' + Math.round(r.f) + '° in alto') : null),
  rowStretch: C(true, r => r.s < 145 ? F('rom', 'warn', 'Allunga bene il braccio', 'Gomito a ' + Math.round(r.s) + '° in basso') : null),
  // alzate laterali: fino alla linea delle spalle, non oltre, senza slancio e senza alzare le spalle
  abdHeight: C(true, r => r.f < 72 ? F('rom', 'warn', 'Sali fino alla linea delle spalle', 'Braccio aperto a ' + Math.round(r.f) + '°, obiettivo 80–90°') : null),
  abdTooHigh: C(true, r => r.f > 115 ? F('high', 'warn', 'Fermati alla linea delle spalle', 'Braccio a ' + Math.round(r.f) + '°') : null),
  shrug: C(true, r => r.start.neck != null && r.peak.neck != null && r.start.neck > 0.05 && r.peak.neck < r.start.neck * 0.7 ? F('shrug', 'warn', 'Spalle basse, lontane dalle orecchie', 'Le spalle salgono verso le orecchie') : null),
  rearHeight: C(true, r => r.f > 0.25 ? F('rom', 'warn', 'Apri fino alla linea delle spalle', 'Polso sotto la spalla di ' + Math.round(r.f * 100) + '% del braccio') : null),
  yReach: C(true, r => r.f > -0.1 ? F('rom', 'warn', 'Braccia in linea con il busto, a Y', 'Le braccia salgono poco') : null),
  uprightHeight: C(true, r => r.f > 0.15 ? F('rom', 'warn', 'Gomiti più alti, fino alle spalle', 'Gomito sotto la spalla') : null),
  uprightTooHigh: C(true, r => r.f < -0.2 ? F('high', 'warn', 'Gomiti all’altezza delle spalle, non sopra', 'Gomito sopra la spalla') : null),
  // croci: gomiti leggermente piegati e fermi, apertura fino all'allungamento del petto
  flyDepth: C(false, r => r.f < 125 ? F('rom', 'warn', 'Apri di più, fino all’allungamento del petto', 'Braccia aperte a ' + Math.round(r.f) + '°') : null),
  flyElbows: C(false, r => {
    const e = r.aux.elbow; if (!e) return null;
    if (e.max > 175) return F('elbow', 'warn', 'Gomiti leggermente piegati', 'Gomito bloccato in apertura');
    if (e.min < 120) return F('elbow', 'warn', 'Gomiti fermi: non diventa una distensione', 'Il gomito si chiude fino a ' + Math.round(e.min) + '°');
    return null;
  }),
  // addome
  kneeHigh: C(true, r => r.f > 95 ? F('rom', 'warn', 'Ginocchia più in alto', 'Anca a ' + Math.round(r.f) + '° in alto') : null),
  swing: C(false, r => rng(r, 'hipX') > 0.12 ? F('swing', 'warn', 'Niente oscillazioni', 'Il corpo oscilla di ' + Math.round(rng(r, 'hipX') * 100) + ' cm') : null),
  crunchTop: C(true, r => r.f < 18 ? F('rom', 'warn', 'Stacca bene le scapole da terra', 'Busto alzato di ' + Math.round(r.f) + '°') : null),
  crunchSitup: C(true, r => r.f > 60 ? F('rom', 'warn', 'Fermati quando le scapole si staccano', 'Busto alzato di ' + Math.round(r.f) + '°: diventa un sit-up') : null)
};

// misure ausiliarie calcolate a ogni fotogramma (per il lato s) sui punti scelti (P) e sull'immagine (img)
function auxOf(P, img, s, ctx) {
  const o = {}, k = ctx.sideKey;
  // busto: visto di fronte l'inclinazione avanti-indietro non si vede nell'immagine, si prende dal 3D
  o.torso = ctx.torsoW != null ? ctx.torsoW : angleVec(sub(P[s.sh], P[s.hip]), UP);
  if (ctx.facing) o.lean = Math.atan2(ctx.facing * (P[s.sh].x - P[s.hip].x), P[s.hip].y - P[s.sh].y) * 180 / Math.PI;
  // visto di fronte o di schiena la flessione dell'anca va verso la fotocamera: si prende dal 3D
  o.hipAng = ctx.W ? angle(ctx.W[s.sh], ctx.W[s.hip], ctx.W[s.kn]) : angle(P[s.sh], P[s.hip], P[s.kn]);
  o.knee = angle(P[s.hip], P[s.kn], P[s.an]);
  o.elbow = angle(P[s.sh], P[s.el], P[s.wr]);
  o.upperArm = angle(P[s.hip], P[s.sh], P[s.el]);
  o.upperArmV = angleVec(sub(P[s.el], P[s.sh]), UP);
  o.shElev = (P[s.el].y - P[s.sh].y) / Math.max(1e-6, dist(P[s.sh], P[s.el]));
  // bacino rispetto alla linea spalla-caviglia: positivo = verso terra (y in basso), in lunghezze della linea
  { const a = P[s.sh], b = P[s.an], h = P[s.hip], lx = b.x - a.x, ly = b.y - a.y, len = Math.hypot(lx, ly) || 1e-6;
    const cr = (lx * (h.y - a.y) - ly * (h.x - a.x)) / len; o.hipDev = (lx >= 0 ? cr : -cr) / len; }
  const os = SIDE[OTHER[k] || 'R'];
  o.hipAngO = angle(P[os.sh], P[os.hip], P[os.kn]);
  // metri per unità: 1 nel 3D, dalla lunghezza di busto + coscia + tibia (circa 1,4 m) nel 2D
  const m = ctx.m;
  o.heel = (P[s.toe].y - P[s.heel].y) * m;
  o.ankLy = P[L.lAn].y * m; o.ankRy = P[L.rAn].y * m; o.ankLx = P[L.lAn].x * m; o.ankRx = P[L.rAn].x * m; o.ankLz = (P[L.lAn].z || 0) * m; o.ankRz = (P[L.rAn].z || 0) * m;
  o.kneeL = angle(P[L.lHip], P[L.lKn], P[L.lAn]); o.kneeR = angle(P[L.rHip], P[L.rKn], P[L.rAn]);
  if (img) {
    const I = ctx.I, mi = ctx.mi;
    // positivo = anca più bassa del ginocchio, in metri circa
    o.hipBelowKnee = (I[s.hip].y - I[s.kn].y) * mi;
    // mento sopra le mani: bocca rispetto ai polsi (positivo = bocca sotto)
    o.chin = (mid(I[L.mouthL], I[L.mouthR]).y - mid(I[L.lWr], I[L.rWr]).y) * mi;
    o.hipX = mid(I[L.lHip], I[L.rHip]).x * mi;
    o.footX = (ctx.upper ? I[s.sh].x : !ctx.feetMove && ((img[L.lAn].visibility ?? 1) > 0.5 || (img[L.rAn].visibility ?? 1) > 0.5) ? mid(I[L.lAn], I[L.rAn]).x : I[s.hip].x) * mi;
    // punto del bilanciere, in metri sul piano dell'immagine (y verso il basso)
    { const b = ctx.bar === 'wrMid' ? mid(I[L.lWr], I[L.rWr]) : ctx.bar === 'sh' && !ctx.upper && (img[L.lSh].visibility ?? 1) > 0.5 && (img[L.rSh].visibility ?? 1) > 0.5 ? mid(I[L.lSh], I[L.rSh]) : I[s[ctx.bar] ?? s.wr];
      o.bx = b.x * mi; o.by = b.y * mi; }
    // distanza verticale spalla-orecchio in larghezze di spalle (si accorcia se alzi le spalle)
    o.neck = (I[s.sh].y - I[s.ear].y) / Math.max(1e-6, dist(I[L.lSh], I[L.rSh]));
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
    this.maxJump = fam.minAmp * 1.5; this.spikes = 0; this.med = new Median(3);
  }
  // parte dalla posizione in cui sei fermo adesso (se è dal lato del riposo), con l'ampiezza attesa
  anchor(v) {
    const r = this.fam.range; if (!r || !Number.isFinite(v)) return;
    const span = r[1] - r[0];
    if ((v - r[0]) / span < 0.5) { this.a0 = v; this.a1 = v + span; } else this.needRest = true;
  }
  p(v) { return (v - this.a0) / ((this.a1 - this.a0) || 1e-6); }
  // v grezzo, t in secondi, aux = misure ausiliarie. Restituisce una ripetizione completata, una parziale o null
  push(v, t, aux) {
    if (!Number.isFinite(v)) return null;
    // un punto del corpo che salta da un fotogramma all'altro è un errore di MediaPipe, non un movimento
    // (il salto massimo cresce con il tempo tra due fotogrammi: a 15 fps una trazione veloce cambia il gomito di 80° in un fotogramma)
    const dtj = this.filter.t != null ? Math.max(1 / 30, t - this.filter.t) : 1 / 30;
    if (this.filter.x != null && Math.abs(v - this.filter.x) > this.maxJump * dtj * 30 * 1.4 && this.spikes < 4) { this.spikes++; return null; }
    this.spikes = 0; v = this.med.f(v);
    const x = this.filter.f(v, t); if (x == null || !Number.isFinite(x)) return null;
    this.last = x; const p = this.p(x); this.lastP = p;
    if (this.needRest) { if (p < 0.12) this.needRest = false; return null; }
    if (this.state === 'rest') {
      // aggiorna la posizione di riposo quando sei fermo vicino a essa
      this.restBuf.push({ t, x }); while (this.restBuf.length && t - this.restBuf[0].t > 1) this.restBuf.shift();
      // fermo davvero: almeno 0,7 secondi di valori vicini (non i primi fotogrammi dopo una ripetizione)
      if (this.restBuf.length > 5 && t - this.restBuf[0].t > 0.7) {
        const xs = this.restBuf.map(o => o.x), lo = Math.min(...xs), hi = Math.max(...xs);
        const still = Math.abs(hi - lo) < this.minAmp * 0.2;
        if (still && p < 0.35) { const m = xs.reduce((a, b) => a + b, 0) / xs.length; const span = this.a1 - this.a0; this.a0 = m; this.a1 = m + span; }
      }
      if (p < 0.12) this.lastNearT = t;
      this.tail.push({ t, x, p, aux }); while (this.tail.length && t - this.tail[0].t > 1.5) this.tail.shift();
      if (p > 0.2) { this.state = 'out'; this.samples = []; this.restTail = this.tail.slice(0, -1); this.tail = []; this.restBuf = []; this.tLeave = this.lastNearT ?? t; this.startVal = this.a0; this.pMax = 0; this.retMin = null; }
    }
    if (this.state === 'out') {
      this.samples.push({ t, x, p, aux });
      if (p < 0.12 && this.samples.length > 2) return this._close(t);
      // ritorno non completo ma chiaro: dopo il punto lontano sei tornato indietro di almeno il 70% e riparti.
      // Succede nelle serie continue, quando non distendi del tutto tra una ripetizione e l'altra (visto sui video reali)
      this.pMax = Math.max(this.pMax ?? 0, p);
      if (this.pMax > 0.62 && p < this.pMax * 0.3) {
        if (this.retMin == null || p < this.retMin.p) this.retMin = { p, x, t };
        else if (p > this.retMin.p + 0.08) {
          const m = this.retMin, cut = this.samples.findIndex(o => o.t === m.t);
          const rest = cut >= 0 ? this.samples.slice(cut + 1) : [];
          if (cut >= 0) this.samples = this.samples.slice(0, cut + 1);
          // il riposo si avvicina a dove torni davvero
          this.a0 += (m.x - this.a0) * 0.5; const span = this.a1 - this.a0;
          const r = this._close(m.t);
          // la ripetizione successiva è già partita
          this.a1 = this.a0 + span; this.state = 'out'; this.samples = rest; this.restTail = []; this.tLeave = m.t; this.startVal = this.a0; this.pMax = 0; this.retMin = null;
          return r;
        }
      }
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
    // la ripetizione si chiude al 12% dal riposo, mentre ti stai ancora muovendo: il tratto che manca si stima
    // dalla velocità finale (frenata costante: tempo = 2 × distanza / velocità). Senza questo la discesa del curl risultava 1,3" invece di 2"
    const n = S.length; let j = n - 1; while (j > 0 && S[n - 1].t - S[j - 1].t <= 0.3) j--;
    const vEnd = n > 3 && j < n - 1 ? (S[n - 1].p - S[j].p) / Math.max(1e-3, S[n - 1].t - S[j].t) : 0;
    const extra = vEnd < -0.05 ? Math.min(0.8, 2 * Math.max(0, S[n - 1].p) / -vEnd) : 0;
    const tA0 = S[a0].t, tA1 = S[a1].t, tR0 = S[r0].t, tR1 = r1 >= S.length - 1 ? t + extra : S[r1].t;
    const restPause = this.prevEnd != null ? Math.max(0, tA0 - this.prevEnd) : null;
    const rep = { tStart: tA0, tEnd: tR1, away: tA1 - tA0, back: tR1 - tR0, farPause: Math.max(0, tR0 - tA1), s: this.startVal, f: farVal, amp, maxP, restPause, samples: S.slice(a0, r1 + 1) };
    this.prevEnd = tR1;
    if (amp < this.minAmp * 0.6) return null;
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
  reset() { this.state = 'rest'; this.samples = []; this.tail = []; this.restTail = []; this.partials = []; this.prevEnd = null; this.spikes = 0; this.filter.reset(); this.med.reset(); this.lastNearT = null; this.needRest = false; }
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
  anchor() {}
  reset() { this.side = 0; this.filter.reset(); }
}

/* ---------- serie: riconosce inizio e fine serie, calcola tempi e errori ---------- */
export const DEFAULTS = { idleEnd: 7, lostEnd: 3, sideWait: 45, mergeWin: 0.7, visMin: 0.5, armDelay: 1.2, moveMax: 0.35, aspect: 16 / 9 };
const VIEW_IT = { side: 'di lato', front: 'di fronte', '3q': 'di tre quarti' };

// escursione del bilanciere (cm) e velocità di salita (m/s): media = escursione / tempo di salita, picco dalla traiettoria liscia
function barMetrics(S, awayIsEcc, conc) {
  const P = S.filter(o => o.aux && Number.isFinite(o.aux.bx) && Number.isFinite(o.aux.by));
  if (P.length < 4) return {};
  let iMax = 0; P.forEach((o, i) => { if (o.p > P[iMax].p) iMax = i; });
  const avg = (i) => { const a = Math.max(0, i - 2), b = Math.min(P.length - 1, i + 2); let x = 0, y = 0; for (let j = a; j <= b; j++) { x += P[j].aux.bx; y += P[j].aux.by; } const n = b - a + 1; return { x: x / n, y: y / n }; };
  const A = avg(0), F = avg(iMax), E = avg(P.length - 1);
  const [p0, p1, i0, i1] = awayIsEcc ? [F, E, iMax, P.length - 1] : [A, F, 0, iMax];
  const travel = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  // picco: velocità tra fotogrammi della traiettoria liscia, poi mediana su 5 (un punto che salta in un fotogramma non è un picco)
  const sp = [];
  for (let i = Math.max(1, i0); i <= Math.min(P.length - 1, i1); i++) { const a = avg(i - 1), b = avg(i), dt = P[i].t - P[i - 1].t; if (dt > 0.005) sp.push(Math.hypot(b.x - a.x, b.y - a.y) / dt); }
  let peak = 0;
  for (let i = 2; i < sp.length - 2; i++) { const w = sp.slice(i - 2, i + 3).sort((x, y) => x - y); peak = Math.max(peak, w[2]); }
  // durata della salita dalla traiettoria: da quando il bilanciere supera il 12% della velocità di picco a quando scende sotto
  // (sotto il 12% c'è il tremolio dei punti a bilanciere fermo)
  // (le fasi del segnale angolare tagliano le code lente e la media risultava più alta del 10-20% sull'atleta virtuale)
  let dur = conc;
  if (sp.length > 4 && peak > 0) {
    const sm = sp.map((_, i) => { const w = sp.slice(Math.max(0, i - 2), i + 3).sort((x, y) => x - y); return w[w.length >> 1]; });
    let k = 0; sm.forEach((v, i) => { if (v > sm[k]) k = i; });
    let a = k, b = k; while (a > 0 && sm[a - 1] > peak * 0.12) a--; while (b < sm.length - 1 && sm[b + 1] > peak * 0.12) b++;
    const t0 = P[Math.max(1, i0) + a - 1].t, t1 = P[Math.max(1, i0) + b].t;
    if (t1 - t0 > 0.15) dur = Math.max(conc ?? 0, t1 - t0);
  }
  const vMean = dur > 0.1 && travel > 0.02 ? travel / dur : null;
  return { travel: Math.round(travel * 100), vMean: vMean == null ? null : Math.round(vMean * 100) / 100, vPeak: peak > 0 && vMean != null ? Math.round(Math.max(peak, vMean) * 100) / 100 : null, rise: Math.round((p0.y - p1.y) * 100) };
}

export class SetTracker {
  // ex = voce del piano {id, n, t, side, rir, r, kg...}
  constructor(ex, opts = {}) {
    this.ex = ex; this.cfg = catalogFor(ex.id, ex.n); this.fam = FAMILIES[this.cfg.f]; this.o = Object.assign({}, DEFAULTS, opts);
    this.tempo = parseTempo(ex.t); this.need = this.cfg.upper ? UPPER : this.fam.need; this.bar = barOf(ex.id, this.cfg);
    // altezza in metri (dalle impostazioni): trasforma le distanze nell'immagine in centimetri veri
    this.height = Number.isFinite(this.o.height) && this.o.height > 1.2 && this.o.height < 2.3 ? this.o.height : 1.75;
    this.reset();
  }
  reset() {
    const f = this.fam;
    this.counters = f.timeOnly ? {} : f.oscillation ? { C: new OscCounter(f) } : f.center ? { C: new RepCounter(f) } : { L: new RepCounter(f), R: new RepCounter(f) };
    this.reps = []; this.partials = 0; this.pending = null; this.started = null; this.lastRepT = null; this.lastPoseT = null; this.ended = false; this.spoken = {};
    this.sideSeen = { L: 0, R: 0 };
    this.armed = false; this.canArm = this.canArm ?? true; this.stableSince = null; this.hist = []; this.lead = null;
    this.mode = null; this.view = null; this.ratio = null; this.facing = 0; this.armFilter = new OneEuro(1.0, 0.02); this.armMed = new Median(5); this.hxMed = new Median(5); this.bodyLen = null; this.armLead = null; this.torsoF = new OneEuro(1.5, 0.01); this.torsoT = null; this.hinted = this.hinted || false;
  }
  // 2D quando la fotocamera vede il movimento di piatto, altrimenti 3D
  _decide(img) {
    if (!img) return { mode: '3d', view: null };
    // rapporto mediato nel tempo, con isteresi: un punto nascosto che vaga non deve cambiare la vista
    const { ratio } = viewOf(img, this.o.aspect);
    this.ratio = this.ratio == null ? ratio : this.ratio * 0.9 + ratio * 0.1;
    const prev = this.view, rr = this.ratio;
    const view = prev === 'side' ? (rr < 0.38 ? 'side' : rr > 0.5 ? 'front' : '3q') : prev === 'front' ? (rr > 0.44 ? 'front' : rr < 0.32 ? 'side' : '3q') : (rr < 0.32 ? 'side' : rr > 0.5 ? 'front' : '3q');
    const plane = this.fam.plane;
    const use2d = this.cfg.anyPlane ? view !== null : plane === 'sag' ? view !== 'front' : view !== 'side';
    return { mode: use2d ? '2d' : '3d', view };
  }
  _points(w, img) { return this.mode === '2d' && img ? flat(img, this.o.aspect) : w; }
  _ctx(P, img, k, w) {
    const ctx = { sideKey: k, facing: this.facing, m: 1, W: this.view === 'front' && w ? w : null, feetMove: this.fam.feetMove, upper: this.cfg.upper, bar: this.bar };
    // busto dal 3D (vista di fronte): filtrato, un oscillazione vera dura quasi un secondo, il tremolio di MediaPipe no
    if (ctx.W) { if (this.torsoT !== this.frameT) { this.torsoT = this.frameT; this.torsoV = this.torsoF.f(torsoFromVertical(w), this.frameT); } ctx.torsoW = this.torsoV; }
    const s = SIDE[k] || SIDE.L;
    if (this.mode === '2d') { if (this.m0 == null) { const seg = dist(P[s.sh], P[s.hip]) + dist(P[s.hip], P[s.kn]) + dist(P[s.kn], P[s.an]); this.m0 = BODY_CHAIN * this.height / Math.max(0.05, seg); } ctx.m = this.m0; }
    if (img) {
      ctx.I = flat(img, this.o.aspect);
      if (this.mi0 == null) {
        // metri per unità d'immagine: dal corpo (spalla-anca-ginocchio-caviglia ≈ 0,78 × altezza) o, in panca, dal braccio (≈ 0,33 × altezza)
        const seg = this.cfg.upper ? dist(ctx.I[s.sh], ctx.I[s.el]) + dist(ctx.I[s.el], ctx.I[s.wr]) : dist(ctx.I[s.sh], ctx.I[s.hip]) + dist(ctx.I[s.hip], ctx.I[s.kn]) + dist(ctx.I[s.kn], ctx.I[s.an]);
        this.mi0 = (this.cfg.upper ? ARM_CHAIN : BODY_CHAIN) * this.height / Math.max(0.03, seg);
      }
      ctx.mi = this.mi0;
    }
    return ctx;
  }
  _sideVis(img, k) { return img ? vis(img, this.fam.ids.map(n => SIDE[k][n])) : 1; }
  // conta solo dopo che sei rimasto fermo in posizione per un attimo, con tutto il corpo inquadrato
  _arming(w, img, t) {
    if (!this.canArm) { this.stableSince = null; return false; }
    const okFrame = img ? framing(img, this.need).ok : true;
    if (!okFrame) { this.stableSince = null; this.hist = []; this.armFilter.reset(); return false; }
    const d = this._decide(img);
    if (this.mode !== d.mode) { this.mode = d.mode; this.hist = []; this.armFilter.reset(); }
    this.view = d.view;
    const P = this._points(w, img);
    let lead = 'C', v;
    if (this.fam.center) v = this.fam.center(P);
    else {
      // lato da seguire: il più visibile, ma si cambia solo con un margine chiaro (di fronte i due lati si equivalgono)
      const vL = this._sideVis(img, 'L'), vR = this._sideVis(img, 'R');
      lead = this.armLead && Math.abs(vL - vR) < 0.15 ? this.armLead : vL >= vR ? 'L' : 'R';
      if (lead !== this.armLead) { this.armLead = lead; this.armFilter.reset(); this.armMed.reset(); this.hist = []; }
      if (this._sideVis(img, lead) < 0.4) { this.stableSince = null; this.hist = []; return false; }
      v = this.fam.signal(P, SIDE[lead]);
    }
    if (!Number.isFinite(v)) return false;
    const fv = this.armFilter.f(this.armMed.f(v), t);
    // quanto si sposta il bacino, in lunghezze del busto nell'immagine (vale in piedi e sdraiato)
    let hx = 0;
    if (img) {
      const up = this.cfg.upper, A = up ? L.lSh : L.lHip, B = up ? L.rSh : L.rHip;
      const I = flat(img, this.o.aspect), vL = img[A].visibility ?? 1, vR = img[B].visibility ?? 1;
      const hp = vL > 0.5 && vR > 0.5 ? mid(I[A], I[B]) : vL >= vR ? I[A] : I[B];
      // scala del corpo: busto + coscia (in panca: il braccio), o la larghezza delle spalle se puntano verso la fotocamera
      const s = SIDE[lead === 'R' ? 'R' : 'L'];
      const len = Math.max(up ? dist(I[s.sh], I[s.el]) + dist(I[s.el], I[s.wr]) : dist(I[s.sh], I[s.hip]) + dist(I[s.hip], I[s.kn]), 2.5 * dist(I[L.lSh], I[L.rSh]));
      hx = this.hxMed.f(hp.x); this.bodyLen = this.bodyLen == null ? len : this.bodyLen * 0.95 + len * 0.05;
    }
    this.hist.push({ t, v: fv, hx, lead }); while (this.hist.length && t - this.hist[0].t > this.o.armDelay) this.hist.shift();
    const vs = this.hist.filter(o => o.lead === lead).map(o => o.v), hs = this.hist.map(o => o.hx);
    const still = vs.length >= 5 && Math.max(...vs) - Math.min(...vs) < this.fam.minAmp * 0.35 && (Math.max(...hs) - Math.min(...hs)) / Math.max(0.05, this.bodyLen || 1) < 0.1;
    // e nella posizione di partenza (braccia distese nel curl, in piedi nello squat…), non a metà movimento
    const r0 = this.fam.range, startOf = x => (x - r0[0]) / (r0[1] - r0[0]) < 0.5;
    // a un lato basta che sia in posizione il lato che lavorerà (l'altro può essere appoggiato dove vuole)
    const atStart = !r0 || this.fam.oscillation || startOf(fv) || (this.cfg.side && lead !== 'C' && startOf(this.fam.signal(P, SIDE[OTHER[lead]])));
    if (!still || !atStart) { this.stableSince = null; return false; }
    if (this.stableSince == null) this.stableSince = t;
    if (t - this.stableSince < this.o.armDelay * 0.5) return false;
    this._arm(P, img, lead, fv);
    return true;
  }
  // pronto: azzera i contatori e li ancora alla posizione attuale
  _arm(P, img, lead, leadVal) {
    this.armed = true; this.lead = lead; this.m0 = null; this.mi0 = null; this.barBuf = []; this.barV = null; this.barPt = null;
    if (img) this._ctx(P, img, lead === 'C' ? 'L' : lead);
    // verso dove guardi (per capire se il busto va avanti o indietro): naso rispetto alle spalle, solo di lato
    if (img && this.mode === '2d' && this.view === 'side') { const I = flat(img, this.o.aspect), dx = I[L.nose].x - mid(I[L.lSh], I[L.rSh]).x; this.facing = Math.abs(dx) > 0.01 ? Math.sign(dx) : 0; }
    for (const [k, c] of Object.entries(this.counters)) {
      c.reset();
      // il lato seguito parte dal valore filtrato dell'attesa (un fotogramma sbagliato non sposta il punto di partenza)
      if (c.anchor) c.anchor(leadVal != null && (k === lead || k === 'C') ? leadVal : this.fam.center ? this.fam.center(P) : this.fam.signal(P, SIDE[k]));
    }
  }
  // partenza a comando (voce o bottone Via): pronto subito, se il corpo è inquadrato
  armByCommand(w, img, t) {
    if (this.armed || this.fam.timeOnly) return [];
    if (!w) return [{ type: 'notReady', msg: 'Non ti vedo: mettiti davanti alla fotocamera' }];
    if (img) { const fr = framing(img, this.need); if (!fr.ok) return [{ type: 'notReady', msg: fr.msg }]; }
    this.armNow(w, img);
    const ev = [{ type: 'armed', t, view: this.view, mode: this.mode, byCommand: true }];
    const want = this.cfg.view, got = this.view && VIEW_IT[this.view];
    if (!this.hinted && want && got && want !== got && !this.cfg.anyPlane) { this.hinted = true; ev.push({ type: 'viewHint', want, got }); }
    return ev;
  }
  // per le prove su video già registrati: considera pronto subito (scelta di vista e lato come nell'attesa)
  armNow(w, img) {
    const d = this._decide(img); this.mode = d.mode; this.view = d.view;
    const lead = this.fam.center ? 'C' : this._sideVis(img, 'L') >= this._sideVis(img, 'R') ? 'L' : 'R';
    this._arm(this._points(w, img), img, lead);
  }
  get timeOnly() { return !!this.fam.timeOnly; }
  // controlli di ampiezza affidabili solo con la vista giusta (2D sul piano del movimento)
  get romOk() { return this.mode === '2d'; }
  // un fotogramma: w = world landmarks, img = image landmarks, t secondi. Restituisce eventi
  // dopo una pausa: il tempo fermo non conta per la fine automatica della serie
  resume() { this._resumed = true; }
  frame(w, img, t) {
    if (this._resumed) { this._resumed = false; if (this.lastRepT != null) this.lastRepT = t; }
    const ev = [];
    if (this.fam.timeOnly || this.ended) return ev;
    this.frameT = t;
    if (!w) { if (this.reps.length && this.lastPoseT != null && t - this.lastPoseT > this.o.lostEnd) ev.push(...this._end(t, 'persa')); return ev; }
    this.lastPoseT = t;
    if (!this.armed) {
      if (this._arming(w, img, t)) {
        ev.push({ type: 'armed', t, view: this.view, mode: this.mode });
        const want = this.cfg.view, got = this.view && VIEW_IT[this.view];
        if (!this.hinted && want && got && want !== got && !(this.cfg.anyPlane)) { this.hinted = true; ev.push({ type: 'viewHint', want, got }); }
      }
      return ev;
    }
    // prima della prima ripetizione: se esci dall'inquadratura o cammini via, si riparte da capo
    if (!this.reps.length && img && !framing(img, this.need).ok) { this.armed = false; this.stableSince = null; this.hist = []; ev.push({ type: 'disarmed', t }); return ev; }
    const P = this._points(w, img);
    this._barLive(img, t);
    const done = [];
    if (this.fam.center) {
      // segnale unico (croci, rotazioni): i punti servono tutti, ma quando ruoti uno è in parte coperto
      const ok = this.fam.cids.every(i => (img ? img[i].visibility ?? 1 : 1) >= 0.3);
      if (ok) { const r = this.counters.C.push(this.fam.center(P), t, auxOf(P, img, SIDE.L, this._ctx(P, img, 'L', w))); if (r) done.push(Object.assign(r, { from: 'C' })); }
    } else {
      for (const k of ['L', 'R']) {
        const v = this._sideVis(img, k);
        this.sideSeen[k] = this.sideSeen[k] * 0.9 + v * 0.1;
        // a due lati si segue solo il lato meglio visibile: l'altro, nascosto, ha punti che si muovono da soli
        if (!this.cfg.side && k !== this.lead) continue;
        if (v < (k === this.lead ? 0.3 : this.o.visMin)) continue;
        const r = this.counters[k].push(this.fam.signal(P, SIDE[k]), t, auxOf(P, img, SIDE[k], this._ctx(P, img, k, w)));
        if (r) done.push(Object.assign(r, { from: k }));
      }
      // il lato seguito non si vede più ma l'altro sì (ti sei girato): passa all'altro, tra una ripetizione e l'altra
      if (!this.cfg.side && this.sideSeen[OTHER[this.lead]] - this.sideSeen[this.lead] > 0.3 && this.counters[this.lead].state === 'rest') {
        this.lead = OTHER[this.lead]; this.counters[this.lead].reset(); this.counters[this.lead].anchor(this.fam.signal(P, SIDE[this.lead]));
      }
    }
    for (const r of done) {
      // ti sei spostato con tutto il corpo (camminata, aggiustamento): non è una ripetizione
      // (i piedi restano fermi in tutti gli esercizi tranne affondi, salti e quelli appesi alla sbarra)
      if (!r.partial && !this.cfg.legSide && !this.cfg.expl && !this.fam.oscillation && !['pull', 'kneeraise'].includes(this.cfg.f) && r.samples.length) {
        // (intervallo robusto: un punto che salta in un fotogramma non è uno spostamento)
        const fx = r.samples.map(o => o.aux && o.aux.footX).filter(Number.isFinite).sort((a, b) => a - b);
        const q = f => fx[Math.min(fx.length - 1, Math.max(0, Math.round(f * (fx.length - 1))))];
        if (fx.length > 4 && q(0.95) - q(0.05) > this.o.moveMax) { ev.push({ type: 'moved', rep: r }); continue; }
      }
      const prev = this.reps[this.reps.length - 1];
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
      peak = Object.assign({}, r.samples[iMax].aux || {}); start = r.samples[0].aux || {};
      const vals = {};
      for (const o of r.samples) for (const [k, v] of Object.entries(o.aux || {})) { if (Number.isFinite(v)) (vals[k] || (vals[k] = [])).push(v); }
      for (const [k, a] of Object.entries(vals)) { a.sort((x, y) => x - y); const q = f => a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))]; aux[k] = { min: q(0.05), max: q(0.95) }; }
      // gamba libera dello stacco a una gamba: quella che non lavora
      if (cfg.legSide && (side === 'L' || side === 'R') && r.from !== side) peak.hipAngO = peak.hipAng;
    }
    const ecc = fam.awayIsEcc ? r.away : r.back, conc = fam.awayIsEcc ? r.back : r.away;
    const pauseAt = cfg.pauseAt || (fam.awayIsEcc ? 'far' : 'start');
    const pause = pauseAt === 'far' ? r.farPause : r.restPause;
    const ctx = { s: r.s, f: r.f, aux, peak, start, side, t3d: this.view === 'front' || this.mode === '3d' };
    const faults = [], failed = [];
    for (const k of cfg.checks || []) { const c = CHECKS[k]; if (!c || (c.rom && !this.romOk)) continue; const x = c.fn(ctx); if (x) { faults.push(x); failed.push(k); } }
    // discesa troppo veloce: sotto il 45% del tempo prescritto (la misura sbaglia fino al 25-30%, verificato con l'atleta virtuale)
    if (tempo && !cfg.expl && !tempo.expl && Number.isFinite(tempo.ecc) && tempo.ecc >= 2 && ecc != null && ecc < tempo.ecc * 0.45)
      faults.push(F('ecc', ecc < tempo.ecc * 0.3 ? 'err' : 'warn', 'Più lento in discesa', 'Discesa in ' + ecc.toFixed(1) + '", obiettivo ' + tempo.ecc + '"'));
    if (tempo && Number.isFinite(tempo.pause) && tempo.pause >= 1 && pause != null && pause < tempo.pause * 0.5)
      faults.push(F('pause', 'warn', 'Tieni la pausa di ' + tempo.pause + (tempo.pause === 1 ? ' secondo' : ' secondi'), 'Pausa di ' + pause.toFixed(1) + '", obiettivo ' + tempo.pause + '"'));
    // controlli fatti in questa ripetizione (per dire cosa è andato bene, non solo cosa sbagli)
    const done = (cfg.checks || []).filter(k => CHECKS[k] && !(CHECKS[k].rom && !this.romOk));
    if (tempo && !cfg.expl && !tempo.expl && Number.isFinite(tempo.ecc) && tempo.ecc >= 2 && ecc != null) done.push('ecc');
    if (tempo && Number.isFinite(tempo.pause) && tempo.pause >= 1 && pause != null) done.push('pause');
    // voto: 100 meno gli errori (15 i gravi, 6 gli altri), meno fino a 10 punti se l'ampiezza è più corta della tua migliore
    // e fino a 7 se scendi più veloce del ritmo (oltre il 20%, sotto la soglia dell'errore)
    let score = 100 - faults.reduce((a, x) => a + (x.sev === 'err' ? 15 : 6), 0);
    const best = Math.max(r.amp, ...this.reps.map(x => x.amp || 0));
    if (!cfg.expl && this.reps.length && best > 0 && !faults.some(x => CHECKS[x.k] && CHECKS[x.k].rom)) score -= Math.min(10, Math.max(0, Math.round((0.92 - r.amp / best) * 60)));
    if (done.includes('ecc') && !faults.some(x => x.k === 'ecc')) score -= Math.min(7, Math.max(0, Math.round((0.8 - ecc / tempo.ecc) * 20)));
    score = Math.max(40, Math.min(100, score));
    if (faults.some(x => x.k === 'ecc')) failed.push('ecc');
    if (faults.some(x => x.k === 'pause')) failed.push('pause');
    const concVel = conc > 0.05 ? r.amp / conc : null;
    const bar = barMetrics(r.samples, fam.awayIsEcc, conc);
    const out = { tStart: r.tStart, tEnd: r.tEnd, ecc: round1(ecc), conc: round1(conc), pause: pause == null ? null : round1(pause), s: round1(r.s), f: round1(r.f), amp: r.amp, concVel, side, from: r.from, faults, score, checks: done, failed, ...bar };
    if (this.debug) out.dbg = { peak, start, aux };
    return out;
  }
  _cue(rep) {
    // il ritmo si corregge a voce solo se è troppo veloce in due ripetizioni di fila (una misura sola può sbagliare)
    const prev = this.reps[this.reps.length - 2];
    const cand = rep.faults.filter(f => f.k !== 'ecc' || (prev && prev.faults.some(x => x.k === 'ecc')));
    const f = cand.sort((a, b) => (a.sev === 'err' ? 0 : 1) - (b.sev === 'err' ? 0 : 1))[0];
    if (!f) return null;
    const c = this.spoken[f.k] || 0; if (c >= 2) return null;
    this.spoken[f.k] = c + 1; return f.cue;
  }
  sideCounts() { const o = { L: 0, R: 0 }; for (const r of this.reps) if (r.side === 'L' || r.side === 'R') o[r.side]++; return o; }
  // velocità persa tra la ripetizione migliore delle prime tre e l’ultima → RIR stimato
  // (velocità di picco del bilanciere quando c'è per tutte, altrimenti velocità angolare: sull'atleta virtuale, a ripetizioni
  // identiche, la velocità media sbagliava la perdita fino al 17%, il picco al massimo dell'8%)
  velocity() {
    const useM = this.reps.length && this.reps.every(r => r.vPeak > 0);
    const v = this.reps.map(r => useM ? r.vPeak : r.concVel).filter(x => x > 0);
    if (v.length < 3) return { vl: null, rir: null };
    // ultima = media delle ultime due (una misura sola può sbagliare del 10%)
    const best = Math.max(...v.slice(0, 3)), last = v.length >= 4 ? (v[v.length - 1] + v[v.length - 2]) / 2 : v[v.length - 1], vl = Math.max(0, 1 - last / best);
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
    // i due punti forti (controlli superati in almeno 8 ripetizioni su 10) e la correzione che aiuta di più
    const pass = {}; for (const r of reps) for (const k of r.checks || []) { const o = pass[k] || (pass[k] = { n: 0, ok: 0 }); o.n++; if (!(r.failed || []).includes(k)) o.ok++; }
    const good = Object.entries(pass).filter(([, o]) => o.n && o.ok / o.n >= 0.8).sort((a, b) => b[1].ok / b[1].n - a[1].ok / a[1].n).slice(0, 2).map(([k]) => CHECK_NAMES[k] || k);
    const fix = faults.length ? faults[0].cue : null;
    const lastT = reps.length ? reps[reps.length - 1].tEnd : t;
    return {
      exId: this.ex.id, reps: count, partials: this.partials, sides: this.cfg.side ? sides : null,
      tStart: this.started, tEnd: lastT, dur: this.started != null ? round1(lastT - this.started) : null,
      ecc: eccs.length ? round1(avgOf(eccs)) : null, conc: concs.length ? round1(avgOf(concs)) : null,
      vl: v.vl, rirEst: v.rir, score, faults, good, fix, why, view: this.view, romChecked: this.romOk,
      vMean: reps.some(r => r.vMean > 0) ? Math.round(avgOf(reps.map(r => r.vMean).filter(x => x > 0)) * 100) / 100 : null,
      travel: reps.some(r => r.travel > 0) ? Math.round(avgOf(reps.map(r => r.travel).filter(x => x > 0))) : null,
      repsDetail: reps.map(r => ({ ecc: r.ecc, conc: r.conc, pause: r.pause, s: r.s, f: r.f, score: r.score, side: r.side, faults: r.faults.map(f => f.k), checks: r.checks, failed: r.failed, vMean: r.vMean, vPeak: r.vPeak, travel: r.travel }))
    };
  }
  // punto del bilanciere per l'interfaccia: posizione nell'immagine (per la scia) e velocità adesso in m/s
  _barLive(img, t) {
    if (!img || this.mi0 == null) return;
    const k = this.lead === 'R' ? 'R' : 'L', s = SIDE[k], vis2 = (a, b) => (img[a].visibility ?? 1) > 0.5 && (img[b].visibility ?? 1) > 0.5;
    const pick = I => this.bar === 'wrMid' ? mid(I[L.lWr], I[L.rWr]) : this.bar === 'sh' && !this.cfg.upper && vis2(L.lSh, L.rSh) ? mid(I[L.lSh], I[L.rSh]) : I[s[this.bar] ?? s.wr];
    const raw = pick(img), F = pick(flat(img, this.o.aspect));
    this.barPt = { x: raw.x, y: raw.y };
    const b = this.barBuf || (this.barBuf = []); b.push({ t, x: F.x * this.mi0, y: F.y * this.mi0 });
    while (b.length && t - b[0].t > 0.25) b.shift();
    if (b.length >= 3 && t - b[0].t > 0.1) { const a = b[0], z = b[b.length - 1], v = Math.hypot(z.x - a.x, z.y - a.y) / (z.t - a.t); this.barV = this.barV == null ? v : this.barV * 0.6 + v * 0.4; }
  }
  // stato per l’interfaccia: segnale filtrato del lato seguito, posizione 0..1
  live() {
    const cs = Object.entries(this.counters);
    if (!cs.length) return null;
    const pick = this.lead && this.counters[this.lead] ? this.counters[this.lead] : cs.sort((a, b) => (this.sideSeen[b[0]] ?? 1) - (this.sideSeen[a[0]] ?? 1))[0][1];
    return { value: pick.last, p: pick.lastP, what: this.fam.what, side: this.lead, bar: this.barPt || null, v: this.armed ? this.barV ?? null : null, target: pick.a1, start: pick.a0 };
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

/* ---------- inquadratura: il corpo è tutto dentro? ----------
   basta che si veda bene un lato (spalla, anca, ginocchio, caviglia): di lato l'altro è nascosto (visibilità 0,1–0,6) */
export function framing(img, need = LEGS) {
  if (!img) return { ok: false, msg: 'Non ti vedo: mettiti davanti alla fotocamera' };
  const side = k => need.map(n => SIDE[k][n]);
  const seenOf = ids => ids.filter(i => (img[i].visibility ?? 1) > 0.5).length;
  const best = seenOf(side('L')) >= seenOf(side('R')) ? side('L') : side('R');
  const ids = best;
  const ys = ids.map(i => img[i].y), xs = ids.map(i => img[i].x);
  // (un punto sul bordo, per esempio le mani in fondo all'immagine, è ancora dentro)
  if (Math.min(...ys) < -0.02 || Math.max(...ys) > 1.02 || Math.min(...xs) < -0.02 || Math.max(...xs) > 1.02) return { ok: false, msg: 'Sei fuori inquadratura: allontanati un po’' };
  if (seenOf(best) < best.length - 1) return { ok: false, msg: need.includes('an') ? 'Ti vedo solo in parte: inquadra tutto il corpo, piedi compresi' : 'Ti vedo solo in parte: inquadra busto e braccia' };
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
