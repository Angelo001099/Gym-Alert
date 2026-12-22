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

import { Track, median, pivots, findReps, fitRamp } from './segment.js';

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
// inclinazione del busto avanti (+) o indietro (−) rispetto alla verticale, dal 3D
const torsoPitch = w => { const sh = mid(w[L.lSh], w[L.rSh]), hp = mid(w[L.lHip], w[L.rHip]); return Math.atan2(sh.z - hp.z, hp.y - sh.y) * 180 / Math.PI; };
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
  // tibiali: quanto si alza la punta rispetto al tallone, in lunghezze di tibia
  toelift:  { plane: 'sag', signal: (P, s) => (P[s.heel].y - P[s.toe].y) / Math.max(1e-6, dist(P[s.kn], P[s.an])), range: [0.0, 0.2], awayIsEcc: false, minAmp: 0.1, ids: ['an', 'heel', 'toe'], need: ['hip', 'kn', 'an'], what: 'altezza della punta' },
  // polso: altezza delle nocche rispetto al polso, in lunghezze di avambraccio (l'angolo non va bene: passa dai 180° a metà corsa)
  wrist:    { plane: 'sag', signal: (P, s) => (P[s.wr].y - P[s.idx].y) / Math.max(1e-6, dist(P[s.el], P[s.wr]), 0.8 * dist(P[s.sh], P[s.el])), range: [-0.17, 0.2], awayIsEcc: false, minAmp: 0.17, ids: ['el', 'wr', 'idx'], need: ARMS, what: 'altezza della mano' },
  // croci: angolo tra le due braccia (segnale unico, non per lato): 0 = braccia unite, 180 = aperte in linea
  fly:      { plane: 'front', center: P => angleVec(sub(P[L.lEl], P[L.lSh]), sub(P[L.rEl], P[L.rSh])), range: [25, 150], awayIsEcc: true, minAmp: 60, cids: [L.lEl, L.rEl, L.lSh, L.rSh], need: ARMS, what: 'apertura delle braccia' },
  // rotazioni con landmine: spostamento laterale dei polsi rispetto alle anche
  // (in lunghezze del busto, che non cambiano quando ruoti: la larghezza delle spalle invece sì)
  rot:      { plane: 'front', center: (P, ref) => { const wr = mid(P[L.lWr], P[L.rWr]), hp = mid(P[L.lHip], P[L.rHip]), sh = mid(P[L.lSh], P[L.rSh]); return (wr.x - hp.x) / Math.max(1e-6, dist(sh, hp), ref ? 0.8 * ref.torso : 0); }, oscillation: true, minAmp: 0.6, cids: [L.lWr, L.rWr, L.lHip, L.rHip], need: ARMS, what: 'rotazione' },
  time:     { timeOnly: true, what: 'tempo' }
};

/* ---------- se non sei nella vista giusta ----------
   il 3D di MediaPipe è troppo impreciso, ma quanto un punto sale o scende si vede da qualsiasi parte tu sia girato:
   [segnale nell'immagine (y verso il basso), riposo, punto lontano, ampiezza minima]; leg e arm = lunghezze di gamba e braccio */
const up = (a, b, len) => (I, s, l) => (I[s[a]].y - I[s[b]].y) / l[len];
export const VERT = {
  knee: [up('an', 'hip', 'leg'), 0.97, 0.5, 0.14], hinge: [up('hip', 'sh', 'torso'), 0.97, 0.3, 0.25], legext: [up('an', 'kn', 'shank'), 0.9, 0.2, 0.3], legcurl: [up('an', 'kn', 'shank'), 0.05, -0.85, 0.35],
  curl: [up('wr', 'sh', 'arm'), 0.95, 0.15, 0.32], ohext: [up('wr', 'sh', 'arm'), -0.95, -0.35, 0.25], press: [up('wr', 'sh', 'arm'), -0.95, -0.35, 0.22], pushup: [up('wr', 'sh', 'arm'), 0.95, 0.4, 0.22], ohpress: [up('wr', 'sh', 'arm'), 0, -0.9, 0.35],
  pull: [up('wr', 'sh', 'arm'), -0.95, -0.25, 0.3], row: [up('wr', 'sh', 'arm'), 0.95, 0.45, 0.2], abduct: [up('el', 'sh', 'upper'), 0.95, 0.1, 0.35],
  kneeraise: [up('kn', 'hip', 'thigh'), 0.95, 0.1, 0.35], crunch: [up('hip', 'sh', 'torso'), 0.05, 0.5, 0.2],
  thrust: [(I, s, l) => (I[s.hip].y - (I[s.sh].y + I[s.an].y) / 2) / l.shank, 0.2, -0.5, 0.3]
};

/* ---------- punto che porta il carico (il "bilanciere") per misurare escursione e velocità ----------
   wr = polso (bilanciere, manubrio), sh = spalle (squat con bilanciere sulla schiena, trazioni, piegamenti, dip), hip = bacino */
export const BAR = { knee: 'sh', legext: 'an', legcurl: 'an', nordic: 'sh', hinge: 'wr', thrust: 'hip', curl: 'wr', ohext: 'wr', press: 'wr', ohpress: 'wr', pull: 'sh', row: 'wr', abduct: 'wr', raise: 'wr', upright: 'wr', pullover: 'wr', rollout: 'sh', kneeraise: 'kn', crunch: 'sh', calf: 'heel', toelift: 'toe', wrist: 'idx', fly: 'wrMid', rot: 'wrMid' };
// proporzioni medie del corpo in frazioni dell'altezza (Drillis e Contini): spalla-anca-ginocchio-caviglia e braccio + avambraccio
const BODY_CHAIN = 0.779, ARM_CHAIN = 0.332;
export function barOf(id, cfg) {
  // piegamenti e dip: le mani stanno ferme, si muove il corpo
  if (/push_|diamond|piegam|dip|pike|arciere/.test(id) && cfg.f === 'press') return 'sh';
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
  sq_jump_db: { f: 'knee', expl: true, jump: true, checks: ['jumpDip'], view: 'di lato' }, squat_jump: { f: 'knee', expl: true, jump: true, checks: ['jumpDip'], view: 'di lato' },
  skater: { f: 'knee', expl: true, side: true, view: 'di fronte' },
  bulgarian: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  bulg_def: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  tr_bulg: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  affondi_def: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  tr_affondi: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  tr_sq2: { f: 'knee', checks: ['depthParallel', 'heels', 'squatLean'], view: 'di lato' },
  lm_lunge: { f: 'knee', side: true, legSide: true, checks: ['depth90'], view: 'di lato' },
  tib_raise: { f: 'toelift', view: 'di lato' },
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
  calf_seduto: { f: 'calf', seated: true, pauseAt: 'start', checks: ['calfTop'], view: 'di lato' },
  tr_calf_sed: { f: 'calf', seated: true, side: true, pauseAt: 'start', checks: ['calfTop'], view: 'di lato' },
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
  preacher: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift'], view: 'di lato' },
  tr_preacher: { f: 'curl', side: true, checks: ['curlBottom', 'curlTop'], view: 'di lato' },
  zottman: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  tr_zottman: { f: 'curl', checks: ['curlBottom', 'curlTop', 'elbowDrift', 'torsoSwing'], view: 'di lato' },
  wrist_curl: { f: 'wrist', view: 'di lato', anyPlane: true }, tr_wrist: { f: 'wrist', view: 'di lato', anyPlane: true },
  french_ez: { f: 'ohext', checks: ['extLockout', 'extDeep'], view: 'di lato' },
  oh_ez: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  est_ovh: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  tr_est_ovh: { f: 'ohext', checks: ['extLockout', 'extDeep', 'elbowUp'], view: 'di lato' },
  oh_1arm: { f: 'ohext', side: true, checks: ['extLockout', 'extDeep'], view: 'di lato' },
  jm_press: { f: 'press', checks: ['pressLockout', 'jmDepth'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  tr_jm: { f: 'press', checks: ['pressLockout'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad a terra davanti ai piedi, rivolto verso di te' },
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
  tr_arciere: { f: 'press', side: true, armSide: true, vert: true, view: 'di fronte', anyPlane: true },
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
  high_pull: { f: 'upright', expl: true, checks: ['uprightHeight'], view: 'di fronte', anyPlane: true },
  // dal pavimento a sopra la testa: conta quanto sale il polso rispetto alla spalla
  tr_snatch: { f: 'raise', expl: true, side: true, full: 1.3, view: 'di fronte', anyPlane: true },
  upright: { f: 'upright', checks: ['uprightHeight', 'uprightTooHigh'], view: 'di fronte' },
  incl_fly: { f: 'fly', checks: ['flyDepth', 'flyElbows'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' }, croci: { f: 'fly', checks: ['flyDepth', 'flyElbows'], upper: true, anyPlane: true, view: 'di fronte', where: 'iPad ai piedi della panca, rivolto verso di te' },
  pullover: { f: 'pullover', view: 'di lato' },
  // addome
  knee_raise: { f: 'kneeraise', checks: ['kneeHigh', 'swing'], view: 'di lato' },
  leg_raise: { f: 'kneeraise', checks: ['swing'], view: 'di lato' },
  crunch_zav: { f: 'crunch', checks: ['crunchTop', 'crunchSitup'], view: 'di lato' },
  ab_rollout: { f: 'rollout', view: 'di lato' },
  lm_180: { f: 'rot', expl: true, view: 'di fronte' },
  russian: { f: 'rot', each: true, minAmp: 0.4, view: 'di fronte' },
  suitcase: { f: 'time' }, tr_copen: { f: 'time' }, farmer: { f: 'time' }, dead_hang: { f: 'time' }
};
// gli esercizi distesi o seduti in panca (petto, JM press, croci) guardano solo spalle, gomiti e polsi:
// le gambe, vicine all'iPad ai piedi della panca, possono uscire dall'inquadratura o coprirsi senza disturbare il conteggio
// esercizio sconosciuto: si indovina la famiglia dal nome
export function catalogFor(id, name = '', side = false) {
  if (CATALOG[id]) return CATALOG[id];
  const n = name.toLowerCase();
  // prima i nomi più specifici: "leg curl" non è un curl, "calf raise" non è un'alzata
  const guess = [[/plank|tenuta|isometr|sospension|dead hang|farmer|carry|camminata|suitcase|corsa|corda/, 'time'], [/tibial/, 'toelift'], [/calf|polpacc/, 'calf'], [/leg extension/, 'legext'], [/nordic/, 'nordic'], [/leg curl/, 'legcurl'], [/leg raise|knee raise|ginocchia al petto/, 'kneeraise'],
    [/polso|wrist/, 'wrist'], [/russian|rotazion|twist/, 'rot'], [/crunch|sit-?up/, 'crunch'], [/tirata al(?:ta| mento)|high pull|upright/, 'upright'], [/strappo|snatch/, 'raise'], [/pullover/, 'pullover'], [/rollout/, 'rollout'],
    [/squat|affond|lunge|pistol|step ?up/, 'knee'], [/stacc|rdl|good morning|swing/, 'hinge'], [/hip thrust|ponte/, 'thrust'], [/curl/, 'curl'], [/french|estension|skull|pushdown/, 'ohext'],
    [/lento|military|overhead|shoulder press|sopra la testa|push press|landmine press/, 'ohpress'], [/panca|distension|piegament|push|dip|press/, 'press'], [/trazion|chin|pull ?up|lat machine/, 'pull'], [/rematore|row/, 'row'],
    [/alzat.*later|lateral raise/, 'abduct'], [/croci|fly/, 'fly'], [/alzat|raise/, 'raise']];
  for (const [re, f] of guess) if (re.test(n)) return { f, view: FAMILIES[f].plane === 'front' ? 'di fronte' : 'di lato', side: !!side, guessed: true };
  return { f: 'time', guessed: true };
}

/* ---------- controlli di esecuzione ----------
   ogni controllo legge la ripetizione (r) e restituisce null o {k, sev: 'err'|'warn', cue, txt}
   r.s = valore del segnale al riposo, r.f = valore al punto lontano, r.aux = min/max delle misure ausiliarie,
   r.peak = misure al punto lontano, r.start = al riposo, r.side = lato che lavora.
   rom: il controllo misura un'ampiezza: vale solo se la fotocamera vede il movimento di piatto (vista giusta)
   Soglie dalle indicazioni tecniche (NSCA, ACE, NASM, Starting Strength, ExRx) con margine per l'errore di MediaPipe (3–9°). */
const F = (k, sev, cue, txt) => ({ k, sev, cue, txt }), F_ = F;
// nome in positivo di ogni controllo: cosa hai fatto bene quando lo superi
export const CHECK_NAMES = Object.assign({ depthParallel: 'anca sotto il ginocchio', depth90: 'ginocchio a 90°', thrustLockout: 'bacino spinto fino in alto', extLockout: 'braccia distese in alto', extDeep: 'discesa fino in fondo', elbowUp: 'gomiti fermi verso l’alto', ohLockout: 'braccia bloccate in alto', heels: 'talloni a terra', squatLean: 'petto alto', torsoUpright: 'busto dritto', jumpDip: 'piegata prima del salto', fullExt: 'estensione completa', extStretch: 'ritorno a ginocchio piegato', seatStill: 'bacino fermo', curlDeep: 'talloni ai glutei (90° o più)', legStretch: 'gambe quasi distese in basso', hipsDown: 'bacino sul cuscino', hingeKnees: 'ginocchia quasi tese', kneesStill: 'ginocchia ferme', hingeDepth: 'discesa fino ai femorali', hingeLockout: 'anca chiusa in alto', standKnee: 'ginocchio d’appoggio quasi teso', freeLeg: 'gamba libera in linea col busto', calfBottom: 'tallone sotto il gradino', calfTop: 'in alto sulla punta', calfKnee: 'gamba tesa', curlBottom: 'braccio disteso in basso', curlTop: 'chiusura completa', elbowDrift: 'gomiti fermi', torsoSwing: 'niente slancio col busto', armVertical: 'braccio verticale', jmDepth: 'avambraccio al bicipite', pressLockout: 'braccia distese', pressDepth: 'giù fino al petto', pushDepth: 'petto vicino a terra', bodyLine: 'bacino in linea (né giù né su)', dipDepth: 'braccio parallelo', dipTooDeep: 'non oltre il parallelo', dipTorso: 'busto dritto', lmLockout: 'braccio disteso', leanBack: 'non inclinarti indietro', hang: 'braccia tese in basso', chinOver: 'mento sopra le mani', kip: 'niente slancio con le gambe', rowTorso: 'busto a 45°', tbarTorso: 'busto inclinato', torsoStill: 'busto fermo', rowPull: 'gomito oltre il busto', rowStretch: 'allungamento in basso', abdHeight: 'fino alla linea delle spalle', abdTooHigh: 'non sopra le spalle', shrug: 'spalle basse', rearHeight: 'fino alla linea delle spalle', yReach: 'braccia in linea col busto', uprightHeight: 'gomiti fino alle spalle', uprightTooHigh: 'gomiti non sopra le spalle', flyDepth: 'apertura fino al petto', flyElbows: 'gomiti leggermente piegati e fermi', kneeHigh: 'ginocchia sopra le anche', swing: 'niente oscillazioni', crunchTop: 'scapole staccate', crunchSitup: 'non diventa un sit-up' }, { ecc: 'discesa controllata', pause: 'pausa tenuta' });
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
  kip: C(false, r => rng(r, 'hipAng') > 22 ? F('kip', 'warn', 'Niente slancio con le gambe', 'Le anche si muovono di ' + Math.round(rng(r, 'hipAng')) + '°') : null),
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
  o.elbowL = angle(P[L.lSh], P[L.lEl], P[L.lWr]); o.elbowR = angle(P[L.rSh], P[L.rEl], P[L.rWr]);
  o.kneeL = angle(P[L.lHip], P[L.lKn], P[L.lAn]); o.kneeR = angle(P[L.rHip], P[L.rKn], P[L.rAn]);
  if (img) {
    const I = ctx.I, mi = ctx.mi;
    // positivo = anca più bassa del ginocchio, in metri circa
    o.hipBelowKnee = (I[s.hip].y - I[s.kn].y) * mi;
    // mento sopra le mani: bocca rispetto ai polsi (positivo = bocca sotto)
    o.chin = (mid(I[L.mouthL], I[L.mouthR]).y - mid(I[L.lWr], I[L.rWr]).y) * mi;
    o.hipX = mid(I[L.lHip], I[L.rHip]).x * mi; o.hipY = mid(I[L.lHip], I[L.rHip]).y * mi;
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

/* ---------- serie: legge tutta la serie a ogni passo e la confronta con sé stessa ---------- */
export const DEFAULTS = { idleEnd: 7, lostEnd: 3, sideWait: 45, mergeWin: 0.7, armDelay: 1.0, aspect: 16 / 9, retro: true };
const VIEW_IT = { side: 'di lato', front: 'di fronte', '3q': 'di tre quarti' };
const LIMBS = [[L.lSh, L.rSh], [L.lEl, L.rEl], [L.lWr, L.rWr], [L.lHip, L.rHip], [L.lKn, L.rKn], [L.lAn, L.rAn]];
const FAR_PAIRS = [...LIMBS, [L.lIdx, L.rIdx], [L.lHeel, L.rHeel], [L.lToe, L.rToe]];
const V = p => p ? p.visibility ?? 1 : 0;
// peso di un punto: sotto 0,3 di visibilità MediaPipe tira a indovinare
const weight = v => Math.max(0, v - 0.3) ** 2;
const midV = (a, b) => { const wa = weight(V(a)) + 1e-4, wb = weight(V(b)) + 1e-4, s = wa + wb; return { x: (a.x * wa + b.x * wb) / s, y: (a.y * wa + b.y * wb) / s }; };
const degDiff = (a, b) => { let d = a - b; while (d > 180) d -= 360; while (d < -180) d += 360; return Math.abs(d); };

const LYING = /^(leg_curl|push_(?!press)|tr_push|diamond|crunch)/;
export class SetTracker {
  // ex = voce del piano {id, n, t, side, rir, r, kg...}
  constructor(ex, opts = {}) {
    this.ex = ex; this.cfg = catalogFor(ex.id, ex.n, ex.side); if (LYING.test(ex.id)) this.cfg = Object.assign({ lying: true }, this.cfg); this.fam = FAMILIES[this.cfg.f]; this.o = Object.assign({}, DEFAULTS, opts);
    this.tempo = parseTempo(ex.t); this.need = this.cfg.upper ? UPPER : this.fam.need; this.bar = barOf(ex.id, this.cfg);
    this.expl = !!(this.cfg.expl || (this.tempo && this.tempo.ecc == null && this.tempo.expl));
    // altezza in metri (dalle impostazioni): trasforma le distanze nell'immagine in centimetri veri
    this.height = Number.isFinite(this.o.height) && this.o.height > 1.2 && this.o.height < 2.3 ? this.o.height : 1.75;
    // ripetizioni attese (il minimo del range, o quelle dell'avvicinamento)
    this.target = this.o.target || (ex.r ? ex.r[0] : 3); this.canArm = true; this.reset();
  }
  get timeOnly() { return !!this.fam.timeOnly; }
  // controlli di ampiezza affidabili solo con la vista giusta (2D sul piano del movimento)
  get romOk() { return this.mode === '2d'; }
  reset() {
    this.reps = []; this.partials = 0; this.partT = []; this.started = null; this.lastRepT = null; this.lastPoseT = null; this.ended = false; this.spoken = {};
    this.sideSeen = { L: 0, R: 0 }; this.armed = false; this.stableSince = null; this.lead = null; this.mode = null; this.view = null; this.ratio = null; this.facing = 0;
    this.F = []; this.ref = {}; this.backN = 0; this.goneT = this.moveT = null; this.byCommand = false; this.prevImg = null; this.t0 = 0; this.evalT = -1; this.leftT = null; this.torsoF = new OneEuro(2, 0.02); this.barPt = null; this.barV = null; this.lens = null;
    this.keys = this.fam.timeOnly ? [] : this.fam.center ? ['C'] : this.cfg.side ? ['L', 'R'] : ['B'];
    this.ch = {}; for (const m of ['2d', '3d']) for (const k of this.keys) this.ch[m + k] = new Track(this.expl ? 0.07 : 0.16, this._rg(m).mA * 0.25);
  }
  // dopo una pausa: il tempo fermo non conta per la fine automatica; se non avevi ancora iniziato si torna ad aspettarti
  resume(t) { this.resumed = true; if (!this.reps.length) { this.armed = false; this.stableSince = null; this.from = t; } }
  // ripetizioni della serie finora: a un lato il più debole (se li hai fatti entrambi), nelle rotazioni un giro completo
  count() { const n = this.reps.length, o = this.sideCounts(); return this.cfg.side && o.L && o.R ? Math.min(o.L, o.R) : this.fam.oscillation && !this.cfg.each && n ? Math.max(1, Math.floor(n / 2)) : n; }

  /* ----- un fotogramma: punti ripuliti e segnali ----- */
  _clean(w, img, t) {
    // MediaPipe a volte scambia destra e sinistra per qualche fotogramma: si riconosce perché tutti i punti saltano al posto dell'altro
    const p = this.prevImg;
    if (p && t - p.t < 0.4) {
      let keep = 0, swap = 0;
      for (const [a, b] of LIMBS) { const d = (i, j) => Math.hypot(img[i].x - p.img[j].x, img[i].y - p.img[j].y); keep += d(a, a) + d(b, b); swap += d(a, b) + d(b, a); }
      if (keep > 0.12 && swap < keep * 0.5) { img = img.slice(); w = w.slice(); for (const [a, b] of FAR_PAIRS) { [img[a], img[b]] = [img[b], img[a]]; [w[a], w[b]] = [w[b], w[a]]; } }
    }
    this.prevImg = { t, img }; return { w, img };
  }
  _ingest(w, img, t) {
    if (img) ({ w, img } = this._clean(w, img, t));
    const I = img ? flat(img, this.o.aspect) : null, fam = this.fam, f = { t, w, img, I };
    if (I) {
      const r = viewOf(img, this.o.aspect).ratio; f.ratio = r; this.ratio = this.ratio == null ? r : this.ratio * 0.9 + r * 0.1;
      // lunghezze del corpo: servono a misurare in centimetri e a dire se ti sei spostato
      const seg = k => { const s = SIDE[k]; return dist(I[s.sh], I[s.hip]) + dist(I[s.hip], I[s.kn]) + dist(I[s.kn], I[s.an]); }, arm = k => { const s = SIDE[k]; return dist(I[s.sh], I[s.el]) + dist(I[s.el], I[s.wr]); };
      f.body = Math.max(seg('L'), seg('R')); f.arm = Math.max(arm('L'), arm('R'));
      const sh = midV(I[L.lSh], I[L.rSh]), hp = midV(I[L.lHip], I[L.rHip]);
      // lunghezze vere dei segmenti: la prospettiva accorcia soltanto, quindi vale la parte alta (80° percentile, seguito nel tempo)
      const seg2 = (a, b) => Math.max(...['L', 'R'].map(k => dist(I[SIDE[k][a]], I[SIDE[k][b]])));
      for (const [k, v] of Object.entries({ arm: f.arm, upper: seg2('sh', 'el'), shank: seg2('kn', 'an'), thigh: seg2('hip', 'kn'), leg: seg2('hip', 'kn') + seg2('kn', 'an'), torso: dist({ ...sh, z: 0 }, { ...hp, z: 0 }) })) { const o = this.ref[k]; this.ref[k] = o == null ? v : o * (v > o ? 1.024 : 0.994); }
      const best = weight(V(img[L.lKn])) + weight(V(img[L.lAn])) >= weight(V(img[L.rKn])) + weight(V(img[L.rAn])) ? 'L' : 'R', s = SIDE[best];
      f.post = { sh, hp, an: midV(I[L.lAn], I[L.rAn]), wr: midV(I[L.lWr], I[L.rWr]), tor: Math.atan2(sh.x - hp.x, hp.y - sh.y) * 180 / Math.PI, kn: angle(I[s.hip], I[s.kn], I[s.an]), knV: Math.min(V(img[s.hip]), V(img[s.kn]), V(img[s.an])) };
    }
    // di fronte: inclinazione avanti-indietro con il segno (andare da +5° a −20° sono 25°, non 15°)
    f.torsoW = w ? this.torsoF.f(torsoPitch(w), t) : null;
    const sideV = k => img ? vis(img, fam.ids.map(n => SIDE[k][n])) : 1;
    for (const m of ['2d', '3d']) {
      const P = m === '2d' && I ? I : w;
      if (fam.center) { const v = img ? Math.min(...fam.cids.map(i => V(img[i]))) : 1; this.ch[m + 'C'].push(t, fam.center(P, m === '2d' && I ? this.ref : null), Math.max(0.02, weight(v))); continue; }
      const vL = sideV('L'), vR = sideV('R'), alt = m === '3d' && I && VERT[this.cfg.f]; if (m === '2d') { this.sideSeen.L = this.sideSeen.L * 0.95 + vL * 0.05; this.sideSeen.R = this.sideSeen.R * 0.95 + vR * 0.05; }
      const wl = weight(vL), wr = weight(vR), sig = k => alt ? alt[0](I, SIDE[k], this.ref) : this.cfg.f === 'calf' && I ? this._rise(P, SIDE[k], m + k, img, m === '2d' ? this.ref.shank : 0) : fam.signal(P, SIDE[k]), sl = sig('L'), sr = sig('R');
      if (this.cfg.side) { this.ch[m + 'L'].push(t, sl, wl); this.ch[m + 'R'].push(t, sr, wr); }
      // a due lati: media pesata, il lato coperto conta quasi niente
      else this.ch[m + 'B'].push(t, (sl * wl + sr * wr) / (wl + wr || 1), wl + wr);
    }
    this.F.push(f); return f;
  }
  // polpacci: il tallone è un punto piccolo e tremolante, ma caviglia, ginocchio, bacino e spalle salgono tutti quanto lui:
  // si prende la salita mediana, ognuno rispetto alla sua altezza abituale (media lenta)
  _rise(P, s, k, img, shank) {
    const y = P[s.toe].y, pts = this.cfg.seated ? ['heel', 'an', 'kn'] : ['heel', 'an', 'kn', 'hip', 'sh'], q = []; let sw = 0;
    for (const p of pts) { const d = y - P[s[p]].y, w = weight(V(img[s[p]])) + 1e-4, o = this.ref[k + p]; this.ref[k + p] = o == null ? d : w > 0.03 ? o + (d - o) * 0.02 : o; q.push([d - this.ref[k + p], w]); sw += w; }
    q.sort((a, b) => a[0] - b[0]); let i = 0, c = q[0][1]; while (c < sw / 2 && i < q.length - 1) c += q[++i][1];
    return (this.ref[k + 'heel'] + q[i][0]) / Math.max(1e-6, shank || dist(P[s.kn], P[s.an]));
  }
  // butta via i fotogrammi vecchi mentre aspetti
  _trim(t) { let n = 0; while (n < this.F.length && this.F[n].t < t) n++; if (n < 60) return; this.F.splice(0, n); for (const c of Object.values(this.ch)) for (const k of ['T', 'V', 'W', 'H', 'X']) c[k].splice(0, n); }

  /* ----- vista e lato, decisi su tutta la serie ----- */
  _look(i0 = 0) {
    const F = this.F, rs = []; for (let i = Math.max(i0, F.length - 600); i < F.length; i += 3) if (F[i].ratio != null) rs.push(F[i].ratio);
    if (!rs.length) { this.mode = '3d'; this.view = null; }
    else { const r = median(rs), plane = this.fam.plane; this.view = r < 0.34 ? 'side' : r > 0.48 ? 'front' : '3q'; this.mode = this.cfg.vert ? '3d' : this.cfg.anyPlane || (plane === 'sag' ? this.view !== 'front' : this.view !== 'side') ? '2d' : '3d'; }
    this.lead = this.fam.center ? 'C' : this.lead && Math.abs(this.sideSeen.L - this.sideSeen.R) < 0.12 ? this.lead : this.sideSeen.L >= this.sideSeen.R ? 'L' : 'R';
  }
  _chan(k) { return this.ch[this.mode + k]; }
  _keyNow() { return this.keys.length === 1 ? this.keys[0] : this.lead || 'L'; }
  // riposo, punto lontano e ampiezza minima del segnale in uso
  _rg(m = this.mode) { const v = m === '3d' && (this.cfg.f === 'press' && this.bar === 'sh' ? VERT.pushup : VERT[this.cfg.f]); return v ? { r: [v[1], v[2]], mA: v[3] } : { r: this.fam.range, mA: this.cfg.minAmp ?? this.fam.minAmp }; }
  _norm() { const r = this._rg().r || [0, 1], d = r[1] - r[0]; return x => (x - r[0]) / d; }

  /* ----- pronto: fermo in posizione di partenza, con il corpo inquadrato ----- */
  _still(t) {
    const F = this.F, f = F[F.length - 1], D = this.o.armDelay; if (f.img && !framing(f.img, this.need).ok) return false;
    if (!this._posture(f.post)) return false;
    const c = this._chan(this._keyNow()), i = c.at(t - D); if (t - c.T[i] < D * 0.75 || c.n - i < 5) return false;
    const xs = c.X.slice(i), rg = Math.max(...xs) - Math.min(...xs); if (rg > this._rg().mA * 0.35) return false;
    if (f.post) {
      const pt = this.cfg.upper ? 'sh' : 'hp', len = this.cfg.upper ? f.arm : f.body, px = F.slice(i).map(o => o.post[pt].x).sort((a, b) => a - b);
      if (px[Math.floor(px.length * 0.92)] - px[Math.floor(px.length * 0.08)] > 0.09 * len) return false;
    }
    if (!this.fam.range || this.fam.oscillation) return true;
    // a un lato basta che sia in posizione il lato che lavorerà
    const n = this._norm(); return this.keys.some(k => { const q = this._chan(k); return n(q.X[q.n - 1]) < 0.5; });
  }
  // squat e stacchi partono in piedi, piegamenti, crunch e leg curl da sdraiato (visto di lato)
  _posture(p) { if (!p || !this.view || this.view === 'front') return true; const a = Math.abs(p.tor), f = this.cfg.f; return f === 'knee' || f === 'hinge' ? a < 45 : this.cfg.lying ? a > 45 : true; }
  _arm(t, from) { this.armed = true; this.t0 = from; this.evalT = -1; this.leftT = null; this.lens = null; const f = this.F[this.F.length - 1]; this.armPost = f && f.post; if (f && f.I && this.view === 'side') { const dx = median(this.F.slice(-15).filter(o => o.I).map(o => o.I[L.nose].x - o.post.sh.x)); this.facing = Math.abs(dx) > 0.01 ? Math.sign(dx) : 0; } }
  _armedEv(t, extra) {
    const ev = [Object.assign({ type: 'armed', t, view: this.view, mode: this.mode }, extra)], want = this.cfg.view, got = this.view && VIEW_IT[this.view];
    if (!this.hinted && want && got && want !== got && !this.cfg.anyPlane) { this.hinted = true; ev.push({ type: 'viewHint', want, got }); }
    return ev;
  }
  // partenza a comando (voce o bottone Via): pronto subito, se il corpo è inquadrato
  armByCommand(w, img, t) {
    if (this.armed || this.fam.timeOnly) return [];
    if (!w) return [{ type: 'notReady', msg: 'Non ti vedo: mettiti davanti alla fotocamera' }];
    if (img) { const fr = framing(img, this.need); if (!fr.ok) return [{ type: 'notReady', msg: fr.msg }]; }
    this.armNow(w, img, t); return this._armedEv(t, { byCommand: true });
  }
  armNow(w, img, t = 0) { if (!this.F.length) this._ingest(w, img, t); this._look(Math.max(0, this.F.length - 20)); this._arm(t, t - 0.25); this.byCommand = true; }

  frame(w, img, t) {
    const ev = [];
    if (this.fam.timeOnly || this.ended) return ev;
    if (this.resumed) { this.resumed = false; if (this.lastRepT != null) this.lastRepT = t; }
    if (!w) { if (this.reps.length && this.lastPoseT != null && t - this.lastPoseT > this.o.lostEnd) ev.push(...this._end(t, 'persa')); return ev; }
    this.lastPoseT = t; const f = this._ingest(w, img, t); this._barLive(f);
    if (!this.armed) {
      if (!this.canArm) { this.from = t; this.stableSince = null; this._trim(t - 3); return ev; }
      this._trim(Math.max(this.from ?? 0, t - 45) - 3); this._look(Math.max(0, this.F.length - 30));
      // canArm 'retro': recupero ancora in corso, parte solo se ti vede già fare ripetizioni vere
      if (this.canArm !== 'retro' && this._still(t)) {
        if (this.stableSince == null) this.stableSince = t;
        if (t - this.stableSince >= this.o.armDelay * 0.4) { this._arm(t, t - this.o.armDelay * 0.5); ev.push(...this._armedEv(t)); return ev; }
      } else this.stableSince = null;
      // partenza a posteriori: se non ti ho visto fermo ma stai già facendo ripetizioni uguali tra loro, le conto dall'inizio
      if (this.o.retro && t - this.evalT > 0.4) { this.evalT = t; const r = this._retro(t); if (r) { this._arm(t, r); ev.push(...this._armedEv(t, { retro: true })); ev.push(...this._evaluate(t)); } }
      return ev;
    }
    // prima della prima ripetizione: se esci dall'inquadratura o cammini via, si riparte da capo
    if (!this.reps.length && !this.byCommand && f.post) {
      if (framing(img, this.need).ok && !(this.armPost && this.F.length > 5 && this._away({ post: this._postAt(this.F.length - 3), body: f.body, arm: f.arm }, this.armPost) > 0.45)) this.goneT = null;
      else { this.goneT = this.goneT ?? t; if (t - this.goneT > 0.5) { this.armed = false; this.stableSince = this.goneT = null; ev.push({ type: 'disarmed', t }); return ev; } }
    }
    if (t - this.evalT >= 0.08) { this.evalT = t; ev.push(...this._evaluate(t)); }
    if (this.reps.length) ev.push(...this._maybeEnd(f, t));
    return ev;
  }
  // quanto si è spostato il corpo, in lunghezze del busto: in ogni esercizio qualcosa resta fermo (piedi, mani, spalle o bacino); se si muove tutto, stai camminando
  _away(f, ref) { const len = Math.max(0.05, (this.cfg.upper ? f.arm : f.body * 0.36)); return Math.min(...(this.cfg.upper ? ['sh'] : ['sh', 'hp', 'an', 'wr']).map(p => Math.hypot(f.post[p].x - ref[p].x, f.post[p].y - ref[p].y) / len)); }

  /* ----- ripetizioni su tutta la serie ----- */
  _read(k, i0) {
    const c = this._chan(k), n = this._norm(), U = c.X.map(n), T = c.T, g = this._rg(), span = g.r ? Math.abs(g.r[1] - g.r[0]) : 1;
    const tp = this.tempo, nom = tp && Number.isFinite(tp.ecc) ? tp.ecc + (tp.pause || 0) + (Number.isFinite(tp.conc) ? tp.conc : 0.7) : 2;
    const r = findReps(U, T, i0, { mA: g.mA / span, minDur: this.expl ? 0.35 : Math.max(0.7, 0.25 * nom), full: this.cfg.full ?? 0.62 });
    const wrap = x => ({ k, i0: x.r0, iF: x.f, i1: x.r1, tF: T[x.f], amp: Math.min(x.up, x.down), up: x.up, down: x.down, closed: x.closed, U });
    return { reps: r.reps.map(wrap), partials: r.partials.map(wrap), A: r.A };
  }
  // rotazioni e tocchi alternati: ogni punto estremo, da una parte e dall'altra
  _readOsc(i0) {
    const c = this._chan('C'), X = c.X, mA = this._rg().mA; let P = pivots(X, i0, mA); if (P.length < 2) return { reps: [], partials: [] };
    const of = k => median(P.filter(p => p.k === k).map(p => X[p.i])); let hi = of(1), lo = of(-1);
    if (0.4 * (hi - lo) > mA) { P = pivots(X, i0, 0.4 * (hi - lo)); hi = of(1); lo = of(-1); }
    // il centro è a metà tra i due lati: chi ti guarda un po’ di traverso non lo vede a zero
    const m = (hi + lo) / 2, h = (hi - lo) / 2, o = [];
    P.forEach((p, j) => { const pr = P[j - 1], a = Math.abs(X[p.i] - m); if (a < 0.6 * h) return; if (p.open && !(pr && c.T[c.n - 1] - c.T[p.i] > 0.25)) return; o.push({ k: 'C', i0: pr ? pr.i : p.i, iF: p.i, i1: p.i, tF: c.T[p.i], amp: a, closed: !p.open, side: X[p.i] > m ? 'R' : 'L', U: X }); });
    return { reps: o, partials: [] };
  }
  _candidates(i0) { const r = this._raw(i0); r.reps = this.fam.oscillation ? this._auditOsc(r.reps) : this._audit(r.reps); return r; }
  _raw(i0) {
    if (this.fam.oscillation) return this._readOsc(i0);
    if (this.keys.length === 1) return this._read(this.keys[0], i0);
    // a un lato: i due lati si leggono separati; se due ripetizioni si sovrappongono tiene quella che si è mossa di più
    const A = this._read('L', i0), B = this._read('R', i0), all = [...A.reps, ...B.reps].sort((a, b) => a.tF - b.tF), out = [];
    const seen = r => median(this._chan(r.k).W.slice(r.i0, r.i1 + 1)) > 0.05, sc = r => r.amp + (r.k === this.lead ? 0.08 : 0) + (seen(r) ? 1 : 0);
    for (const r of all) { const p = out[out.length - 1]; if (p && p.k !== r.k && (Math.abs(p.tF - r.tF) < this.o.mergeWin || Math.min(p.i1, r.i1) - Math.max(p.i0, r.i0) > 0.5 * Math.min(p.i1 - p.i0, r.i1 - r.i0))) { if (sc(r) > sc(p)) out[out.length - 1] = r; } else out.push(r); }
    // il lato che non lavora, spesso coperto, trema: conta solo chi si vede e si muove quanto l'altro
    const top = median(out.filter((r, i, a) => seen(r) || !a.some(seen)).map(r => r.amp).sort((a, b) => b - a).slice(0, 5));
    let good = out.filter(r => r.amp >= 0.6 * top); const sure = good.filter(seen);
    // si muove solo il lato che vedo male: ci credo dopo tre ripetizioni
    if (sure.length || good.length < 3) good = sure;
    return { reps: good, partials: [...A.partials, ...B.partials].filter(p => !out.some(r => Math.abs(r.tF - p.tF) < 1)) };
  }
  // com'era il corpo in un punto della serie (mediana di 5 fotogrammi)
  _postAt(i) { const F = this.F.slice(Math.max(0, i - 2), i + 3).filter(f => f.post); if (!F.length) return null; const m = g => median(F.map(g)), pt = k => ({ x: m(f => f.post[k].x), y: m(f => f.post[k].y) }); return { sh: pt('sh'), hp: pt('hp'), an: pt('an'), wr: pt('wr'), sx: m(f => f.post.sh.x), sy: m(f => f.post.sh.y), hx: m(f => f.post.hp.x), hy: m(f => f.post.hp.y), wy: m(f => f.post.wr.y), tor: m(f => f.post.tor), kn: m(f => f.post.kn), knV: m(f => f.post.knV), len: m(f => this.cfg.upper ? f.arm : f.body * 0.36) }; }
  _dress(R) { for (const r of R) { r.p0 = this._postAt(r.i0); r.pF = this._postAt(r.iF); r.p1 = this._postAt(r.i1); r.dur = this.F[r.i1].t - this.F[r.i0].t; r.low = Math.max(...[r.p0, r.pF].filter(Boolean).map(p => p.wy)); } return R; }
  // toglie le ripetizioni che non somigliano alle altre: prendere e posare il peso, sedersi, alzarsi
  _audit(R) {
    const single = R.length < 3; this._dress(R);
    const wal = r => !r.p0 || !r.p1 || this.cfg.travel ? 0 : Math.hypot((this.cfg.upper ? r.p0.sx - r.p1.sx : (r.p0.hx - r.p1.hx + r.p0.sx - r.p1.sx) / 2), 0) / Math.max(0.05, r.p0.len);
    // ti sei spostato di oltre mezzo busto tra l'inizio e la fine: stavi camminando
    R = R.filter(r => wal(r) < 0.8);
    if (single || R.length < 3 || !R[0].p0) return R;
    const M = g => median(R.map(g)), len = M(r => r.p0.len), md = { s0x: M(r => r.p0.sx), s0y: M(r => r.p0.sy), h0x: M(r => r.p0.hx), h0y: M(r => r.p0.hy), t0: M(r => r.p0.tor), tF: M(r => r.pF.tor), kF: M(r => r.pF.kn), sFx: M(r => r.pF.sx), sFy: M(r => r.pF.sy), low: M(r => r.low), aFx: M(r => r.pF.an.x), aFy: M(r => r.pF.an.y), amp: M(r => r.amp), dur: M(r => r.dur) };
    const pos = (this.expl ? 1.6 : 1) * (this.cfg.side || this.cfg.travel ? 2 : 1), up = this.cfg.upper;
    // quanto è diversa dalle altre, in unità di "scarto normale": forma (busto, ginocchio, ampiezza, durata, mani più in basso del solito, piede libero) e posto
    const odd = r => {
      const d0 = Math.min(Math.hypot(r.p0.sx - md.s0x, r.p0.sy - md.s0y), up ? 9 : Math.hypot(r.p0.hx - md.h0x, r.p0.hy - md.h0y) + 0.1 * len) / len, dF = Math.hypot(r.pF.sx - md.sFx, r.pF.sy - md.sFy) / len, a = r.amp / md.amp;
      const form = Math.hypot(up ? 0 : degDiff(r.p0.tor, md.t0) / 20, up ? 0 : degDiff(r.pF.tor, md.tF) / 20, !up && this.mode === '2d' && r.pF.knV > 0.5 ? (r.pF.kn - md.kF) / 28 : 0, (a < 1 ? 1 - a : (a - 1) * 0.7) / 0.36, Math.min(1.2, Math.max(0, r.low - md.low) / len / 0.28), Math.max(0, 1 - r.dur / md.dur) / 0.55, this.cfg.legSide ? Math.min(1.2, Math.hypot(r.pF.an.x - md.aFx, r.pF.an.y - md.aFy) / len / 0.35) : 0);
      // spostarsi di un passo e fare una ripetizione uguale alle altre va bene
      return form < 0.8 ? 0 : Math.hypot(form, d0 / 0.28 / pos, dF / 0.3 / pos);
    };
    const o = R.map(odd); let a = 0, b = R.length;
    while (a < b - 2 && o[a] >= 1.35) a++; while (b > a + 2 && o[b - 1] >= 1.35) b--;
    return R.slice(a, b).filter((r, i) => o[a + i] < 3);
  }
  // rotazioni: le prime e le ultime si tengono solo se busto, ampiezza e ritmo sono quelli della serie
  _auditOsc(R) {
    if (R.length < 4) return R; for (const r of R) r.pF = this._postAt(r.iF); if (!R[0].pF) return R;
    const M = g => median(R.map(g)), len = M(r => r.pF.len), hx = M(r => r.pF.hx), hy = M(r => r.pF.hy), sy = M(r => r.pF.sy), amp = M(r => r.amp), gap = median(R.slice(1).map((r, i) => r.tF - R[i].tF));
    const bad = r => Math.abs(r.pF.hx - hx) > 0.5 * len || Math.abs(r.pF.hy - hy) > 0.3 * len || r.pF.sy - sy > 0.3 * len || r.amp < 0.55 * amp;
    let a = 0, b = R.length; while (a < b - 2 && (bad(R[a]) || R[a + 1].tF - R[a].tF > 2.5 * gap)) a++; while (b > a + 2 && (bad(R[b - 1]) || R[b - 1].tF - R[b - 2].tF > 2.5 * gap)) b--;
    return R.slice(a, b);
  }
  // le ripetizioni fatte prima che ti vedessi pronto: se sono uguali a quelle contate dopo, fanno parte della serie
  _lookBack(reps) {
    if (this.byCommand || this.fam.oscillation || reps.length < (this.target <= 3 ? 1 : 3) || reps.length > 6 || this.backN === reps.length || !reps[0].p0) return false;
    this.backN = reps.length; const M = g => median(reps.map(g)), amp = M(r => r.amp), len = M(r => r.p0.len), sx = M(r => r.p0.sx), sy = M(r => r.p0.sy), fx = M(r => r.pF.sx), fy = M(r => r.pF.sy), tF = M(r => r.pF.tor), low = M(r => r.low), dur = M(r => r.dur), gap = reps.length > 1 ? median(reps.slice(1).map((r, i) => r.tF - reps[i].tF)) : 4;
    const before = this._dress(this._raw(this._chan(this.keys[0]).at(Math.max(this.from ?? 0, this.t0 - 40))).reps.filter(r => r.tF < reps[0].tF - 0.35)).reverse(); let next = reps[0].tF, t0 = null;
    for (const r of before) {
      const k = this.cfg.side || this.cfg.travel || this.expl ? 1.6 : 1;
      if (next - r.tF > Math.max(2.2 * gap, 5) || r.amp < 0.6 * amp || r.amp > 1.6 * amp || r.dur < 0.5 * dur || Math.hypot(r.p0.sx - sx, r.p0.sy - sy) > 0.3 * k * len || Math.hypot(r.pF.sx - fx, r.pF.sy - fy) > 0.3 * k * len || (!this.cfg.upper && degDiff(r.pF.tor, tF) > 20) || r.low - low > 0.28 * len) break;
      next = r.tF; t0 = this.F[r.i0].t - 0.02;
    }
    if (t0 == null) return false; this.t0 = t0; return true;
  }
  // sta già facendo ripetizioni? restituisce il momento in cui è partito
  _retro(t) {
    const i0 = this._chan(this.keys[0]).at(Math.max(this.from ?? 0, t - 45)); if (this.F.length - i0 < 20) return null;
    const { reps } = this._candidates(i0), need = Math.min(3, Math.max(2, this.target)) * (this.fam.oscillation ? 2 : 1);
    let run = []; for (const r of reps) { const p = run[run.length - 1]; if (!p || (r.k === p.k && r.tF - p.tF < 9 && r.amp / p.amp < 1.5 && p.amp / r.amp < 1.5)) run.push(r); else run = [r]; }
    if (run.length < need || t - run[run.length - 1].tF > 6 || run.some(r => r.amp < 0.55)) return null;
    if (run.filter(r => this._posture(r.p0)).length < run.length / 2) return null;
    // il corpo è rimasto allo stesso posto
    const p = run.map(r => r.p0).filter(Boolean); if (p.length > 1) { const x = p.map(q => this.fam.oscillation ? q.hx : q.sx), y = p.map(q => q.sy); if (Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) / p[0].len > 0.55) return null; }
    return this.F[run[0].i0].t - 0.02;
  }

  _evaluate(t) {
    const ev = []; this._look(this._chan(this.keys[0]).at(this.t0));
    let { reps, partials } = this._candidates(this._chan(this.keys[0]).at(this.t0));
    if (this._lookBack(reps)) ({ reps, partials } = this._candidates(this._chan(this.keys[0]).at(this.t0))); this.typ = reps.length >= 2 ? { a0: median(reps.map(r => r.U[r.i0])), a1: median(reps.map(r => r.U[r.iF])) } : null;
    const old = this.reps, now = [];
    reps.forEach((r, j) => {
      const m = old.find(o => !now.includes(o) && Math.abs(o.tF - r.tF) < 0.4);
      if (m && m.from === r.k && m.closed === r.closed && m.i1t === this.F[r.i1].t && m.mode === this.mode && (m.closed || m.tEnd != null)) { now.push(m); return; }
      const rep = this._finishRep(r, reps[j - 1], reps[j + 1], now); if (m) { const cue = m.cue; Object.assign(m, rep, { side0: rep.side }); m.cue = cue; now.push(m); if (r.closed) ev.push({ type: 'update', rep: m }); } else { rep.fresh = true; now.push(rep); }
    });
    // un avvicinamento sbagliato o l'uscita dall'attrezzo: tolta
    for (const o of old) if (!now.includes(o)) ev.push({ type: 'removed', rep: o });
    this.reps = now; if (this.cfg.side) this._legRuns();
    for (const r of now) if (r.fresh) {
      delete r.fresh;
      if (this.started == null) { this.started = now[0].tStart; ev.push({ type: 'setStart', t: this.started }); }
      this.lastRepT = t; r.cue = this._cue(r); ev.push({ type: 'rep', rep: r, n: now.indexOf(r) + 1, cue: r.cue });
    }
    if (now.length) this.started = now[0].tStart;
    for (const p of partials) if (!this.partT.some(x => Math.abs(x - p.tF) < 0.5)) { this.partT.push(p.tF); ev.push({ type: 'partial', rep: { f: p.U[p.iF], amp: p.amp, tF: p.tF } }); }
    this.partials = this.partT.filter(x => !now.some(r => Math.abs(r.tF - x) < 0.6) && (!now.length || (x > now[0].tF - 6 && x < now[now.length - 1].tF + 0.5))).length;
    return ev;
  }
  // a un lato: ripetizioni di fila sono dello stesso lato, una sola diversa in mezzo è un errore di lettura
  _legRuns() { const R = this.reps, s = R.map(r => { r.side0 = r.side0 ?? r.side; return r.side = r.side0; }); let sw = 0; for (let i = 1; i < s.length; i++) if (s[i] !== s[i - 1]) sw++; if (s.length >= 5 && sw > s.length * 0.7) return; for (let i = 0; i < R.length; i++) { const q = s.slice(Math.max(0, i - 2), i + 3), l = q.filter(x => x === 'L').length; if (q.length >= 3 && l * 2 !== q.length) R[i].side = l * 2 > q.length ? 'L' : 'R'; }
    // cambiare lato richiede una pausa: dentro un blocco senza pause il lato è uno solo, a meno che tu ne abbia fatte abbastanza da tutti e due
    const gm = R.length > 2 ? median(R.slice(1).map((r, i) => r.tF - R[i].tF)) : 3, lim = Math.max(4, 1.8 * gm);
    for (let a = 0, b; a < R.length; a = b) { b = a + 1; while (b < R.length && R[b].tF - R[b - 1].tF <= lim) b++; const B = R.slice(a, b), l = B.filter(r => r.side === 'L').length, r = B.length - l; if (l && r && Math.min(l, r) < 0.6 * this.target) for (const x of B) x.side = l >= r ? 'L' : 'R'; }
  }
  _maybeEnd(f, t) {
    const last = this.reps[this.reps.length - 1], lastT = Math.max(this.lastRepT ?? 0, last.tEnd ?? 0), c = this._chan(last.from), i = c.at(t - 1.6), xs = c.X.slice(i), n = this._norm();
    const sides = this.cfg.side ? this.sideCounts() : null, oneSide = sides && (!sides.L || !sides.R);
    // hai lasciato la posizione della serie: finisce prima
    if (!oneSide && f.post && last.p0) { const g = { post: this._postAt(this.F.length - 3), body: f.body, arm: f.arm }, w = Math.min(this._away(g, last.p0), last.pF ? this._away(g, last.pF) : 9); if (w > 0.75) { this.leftT = this.leftT ?? t; if (t - this.leftT > 1.5 && t - lastT > 2) return this._end(t, 'uscito'); } else this.leftT = null; }
    const moving = xs.length > 3 && Math.max(...xs) - Math.min(...xs) > this._rg().mA * 0.4 && this.leftT == null;
    // finché ti muovi come nell'esercizio (una ripetizione letta male) la serie resta aperta, ma non all'infinito
    if (moving) this.moveT = t; const idle = t - Math.max(lastT, Math.min(this.moveT ?? 0, lastT + this.o.idleEnd * 1.5));
    if (idle > (oneSide ? this.o.sideWait : this.o.idleEnd)) return this._end(t, 'ferma');
    return [];
  }

  /* ----- una ripetizione: tempi, ampiezza, controlli, voto ----- */
  _scale(i0) {
    // centimetri per unità d'immagine, dal corpo intero (spalla-anca-ginocchio-caviglia) o in panca dal braccio: la prospettiva accorcia soltanto, quindi vale la parte alta
    if (this.lens && this.F.length - this.lens.n < 60) return this.lens.mi;
    const a = this.F.slice(i0).filter(f => f.I).map(f => this.cfg.upper ? f.arm : f.body).sort((x, y) => x - y), l = a.length ? a[Math.floor(a.length * 0.7)] : 1;
    this.lens = { n: this.F.length, mi: (this.cfg.upper ? ARM_CHAIN : BODY_CHAIN) * this.height / Math.max(0.05, l) }; return this.lens.mi;
  }
  _finishRep(r, prev, next, done) {
    const fam = this.fam, cfg = this.cfg, tempo = this.tempo, F = this.F, c = this._chan(r.k), T = c.T, rg = fam.range, n = this._norm();
    const out = { from: r.k, tF: r.tF, closed: r.closed, mode: this.mode, i1t: F[r.i1].t, p0: r.p0, pF: r.pF, amp: r.closed ? r.amp : r.up ?? r.amp, faults: [], failed: [], checks: [], score: null, ecc: null, conc: null, pause: null };
    if (fam.oscillation) { const p = done[done.length - 1]; return Object.assign(out, { tStart: p ? p.tF : F[r.i0].t, tEnd: r.tF, side: r.side, s: 0, f: round1(c.X[r.iF]), score: 100 }); }
    // fasi: la rampa che descrive meglio i campioni, prima e dopo il punto lontano
    const y = i => n(c.H[i]), lvl = i => median([y(Math.max(0, i - 1)), y(i), y(Math.min(c.n - 1, i + 1)), n(c.X[i])]);
    const pd = done[done.length - 1], tA = Math.max(this.t0 - 0.5, pd && pd.tEnd ? pd.tEnd - 0.1 : 0, T[r.iF] - 12), ia = Math.min(r.i0, c.at(tA)), sl = (a, b) => [T.slice(a, b + 1), Array.from({ length: b - a + 1 }, (_, q) => y(a + q))];
    const xF = n(c.X[r.iF]), l0 = xF - r.up, lF = lvl(r.iF), l1 = xF - r.down;
    const [a0, a1] = fitRamp(...sl(ia, r.iF), l0, lF);
    let b0 = null, b1 = null; const ib = next ? Math.min(c.n - 1, Math.max(r.i1, next.i0)) : c.n - 1;
    if (r.closed || T[c.n - 1] - T[r.i1] > 0.35) [b0, b1] = fitRamp(...sl(r.iF, r.closed ? ib : Math.min(ib, c.at(T[r.i1] + 1.5))), lF, l1);
    const away = a1 - a0, back = b1 == null ? null : b1 - b0, ecc = fam.awayIsEcc ? away : back, conc = fam.awayIsEcc ? back : away;
    const farPause = b0 == null ? null : Math.max(0, b0 - a1), restPause = pd && pd.tEnd != null ? Math.max(0, a0 - pd.tEnd) : null, pause = (cfg.pauseAt || (fam.awayIsEcc ? 'far' : 'start')) === 'far' ? farPause : restPause;
    const raw = i => { const a = []; for (let q = Math.max(0, i - 2); q <= Math.min(c.n - 1, i + 2); q++) if (c.W[q] > 1e-3) a.push(c.H[q]); return a.length ? median(a) : c.X[i]; };
    const s = raw(r.i0), fv = raw(r.iF), tEnd = b1 ?? F[r.i1].t;
    // misure ausiliarie lungo la ripetizione, lisciate: un tremolio non è un errore di tecnica
    const lead = r.k === 'L' || r.k === 'R' ? r.k : this.lead === 'R' ? 'R' : 'L', i0 = Math.max(0, Math.min(r.i0, c.at(a0) - 1)), i1 = Math.min(c.n - 1, Math.max(r.iF + 1, c.at(tEnd)));
    const mi = this._scale(c.at(this.t0)), S = []; for (let i = i0; i <= i1; i++) { const fr = F[i], P = this.mode === '2d' && fr.I ? fr.I : fr.w; S.push({ t: fr.t, i, aux: auxOf(P, fr.img, SIDE[lead], { sideKey: lead, facing: this.facing, m: this.mode === '2d' ? mi : 1, mi, I: fr.I, W: this.view === 'front' && fr.w ? fr.w : null, torsoW: this.view === 'front' ? fr.torsoW : null, feetMove: fam.feetMove, upper: cfg.upper, bar: this.bar }) }); }
    const ser = smoothAux(S), jF = Math.max(0, Math.min(S.length - 1, r.iF - i0)), pick = j => { const o = {}; for (const [k, v] of Object.entries(ser)) { const q = v.slice(Math.max(0, j - 2), j + 3).filter(Number.isFinite); if (q.length) o[k] = median(q); } return o; };
    const aux = {}; for (const [k, v] of Object.entries(ser)) { const q = v.filter(Number.isFinite).sort((x, y) => x - y); if (q.length) aux[k] = { min: q[Math.round(0.03 * (q.length - 1))], max: q[Math.round(0.97 * (q.length - 1))] }; }
    const peak = pick(jF), start = pick(Math.max(0, r.i0 - i0));
    let side = r.k === 'B' ? lead : r.k; if (cfg.legSide) side = legSideOf(ser, jF) || side; else if (cfg.armSide) side = med5(ser.elbowL, jF) < med5(ser.elbowR, jF) ? 'L' : 'R';
    if (cfg.legSide && r.k !== side) peak.hipAngO = peak.hipAng;
    const ctx = { s, f: fv, aux, peak, start, side, t3d: this.view === 'front' || this.mode === '3d' }, faults = out.faults, failed = out.failed;
    for (const k of cfg.checks || []) { const q = CHECKS[k]; if (!q || (q.rom && !this.romOk)) continue; out.checks.push(k); const x = q.fn(ctx); if (x) { faults.push(x); failed.push(k); } }
    // discesa troppo veloce: sotto metà del tempo prescritto
    const te = tempo && !this.expl && !tempo.expl && Number.isFinite(tempo.ecc) && tempo.ecc >= 2 ? tempo.ecc : null;
    if (te && ecc != null) { out.checks.push('ecc'); if (ecc < te * 0.5) { faults.push(F_('ecc', ecc < te * 0.3 ? 'err' : 'warn', 'Più lento in discesa', 'Discesa in ' + ecc.toFixed(1) + '", obiettivo ' + te + '"')); failed.push('ecc'); } }
    const tp = tempo && Number.isFinite(tempo.pause) && tempo.pause >= 1 ? tempo.pause : null;
    if (tp && pause != null) { out.checks.push('pause'); if (pause < tp * 0.4) { faults.push(F_('pause', 'warn', 'Tieni la pausa di ' + tp + (tp === 1 ? ' secondo' : ' secondi'), 'Pausa di ' + pause.toFixed(1) + '", obiettivo ' + tp + '"')); failed.push('pause'); } }
    // escursione del bilanciere (cm) e velocità media di salita (m/s)
    const bp = (j) => ({ x: med5(ser.bx, j), y: med5(ser.by, j) }), pa = bp(fam.awayIsEcc ? jF : Math.max(0, r.i0 - i0)), pb = bp(fam.awayIsEcc ? S.length - 1 : jF), tr = Math.hypot(pa.x - pb.x, pa.y - pb.y);
    if (Number.isFinite(tr)) { out.travel = Math.round(tr * 100); out.vMean = conc > 0.15 && tr > 0.02 ? Math.round(tr / conc * 100) / 100 : null; }
    // salto: quanto sale il bacino sopra la posizione in piedi
    if (cfg.jump && ser.hipY) { const st = med5(ser.hipY, 0), hi = S.slice(jF).map(x => x.aux.hipY).filter(Number.isFinite).sort((x, y) => x - y), up = hi[1] ?? st; out.jump = Math.max(0, Math.round((st - up) * 100)); }
    out.score = this._score(out, faults, ecc, te);
    return Object.assign(out, { tStart: a0, tEnd: b1, ecc: round1(ecc), conc: round1(conc), concRaw: conc, pause: pause == null ? null : round1(pause), s: round1(s), f: round1(fv), side });
  }
  // voto: 100 meno gli errori (15 i gravi, 6 gli altri), meno fino a 10 punti se l'ampiezza è più corta della tua migliore
  // e fino a 7 se scendi più veloce del ritmo (sopra la soglia dell'errore)
  _score(rep, faults, ecc, te) {
    let v = 100 - faults.reduce((a, x) => a + (x.sev === 'err' ? 15 : 6), 0);
    const best = this.reps.length ? median(this.reps.map(x => x.amp)) : rep.amp;
    if (!this.expl && best > 0) v -= Math.min(10, Math.max(0, Math.round((0.9 - rep.amp / best) * 60)));
    if (te && ecc != null && ecc >= te * 0.5) v -= Math.min(7, Math.max(0, Math.round((0.75 - ecc / te) * 25)));
    return Math.max(40, Math.min(100, v));
  }
  // una correzione si dice solo se si ripete: due delle ultime tre ripetizioni
  _cue(rep) {
    const R = this.reps, j = R.indexOf(rep), near = R.slice(Math.max(0, j - 2), j + 1); if (near.length < 2 || this.quality().level === 'scarsa') return null;
    const cand = {}; for (const r of near) for (const f of r.faults) (cand[f.k] = cand[f.k] || { f, n: 0 }).n++;
    const o = Object.values(cand).filter(x => x.n >= 2 && (this.spoken[x.f.k] || 0) < 2).sort((a, b) => (a.f.sev === 'err' ? 0 : 1) - (b.f.sev === 'err' ? 0 : 1) || b.n - a.n)[0];
    if (!o || (this.lastCue && this.lastCue.k === o.f.k && j - this.lastCue.j < 3)) return null;
    this.spoken[o.f.k] = (this.spoken[o.f.k] || 0) + 1; this.lastCue = { k: o.f.k, j }; return o.f.cue;
  }
  sideCounts() { const o = { L: 0, R: 0 }; for (const r of this.reps) if (r.side === 'L' || r.side === 'R') o[r.side]++; return o; }

  /* ----- quanto fidarsi della misura ----- */
  quality() {
    if (this.q && this.q.n === this.F.length) return this.q;
    const R = this.reps, F = this.F; if (this.fam.timeOnly || !R.length) return { level: null };
    const c = this._chan(R[0].from), a = c.at(R[0].tStart ?? this.t0), b = c.at(R[R.length - 1].tF), len = Math.max(1, b - a), dT = c.T[b] - c.T[a] || 1, r0 = this._rg().r;
    const A = median(R.map(r => r.amp)) * (r0 ? Math.abs(r0[1] - r0[0]) : 1); let e = 0, w = 0; const g = []; for (let i = a; i < b; i++) { g.push(Math.abs(c.V[i] - c.X[i])); w += c.W[i] > (this.keys[0] === 'B' ? 0.12 : 0.06) ? 1 : 0; }
    e = g.length ? median(g) / Math.max(1e-6, A) : 0;
    const fps = len / dT, seen = w / len, body = median(F.slice(a, b + 1).map(f => f.body || 0).filter(Boolean).concat(1)), am = R.map(r => r.amp), spread = R.length >= 4 ? median(am.map(x => Math.abs(x - median(am)))) / median(am) : 0;
    const why = fps < 8 ? 'pochi fotogrammi: scegli il modello leggero' : seen < 0.55 ? 'i punti che servono sono coperti: sposta l’iPad' : e > 0.13 ? 'i punti tremano molto: più luce, o avvicina l’iPad' : spread > 0.2 ? 'ripetizioni molto diverse tra loro' : null;
    const level = fps < 7 || seen < 0.35 || e > 0.16 || spread > 0.28 ? 'scarsa' : why || e > 0.08 || seen < 0.7 || fps < 11 ? 'discreta' : 'buona';
    return this.q = { n: F.length, level, why, fps: Math.round(fps), seen: Math.round(seen * 100), noise: Math.round(e * 100), spread: Math.round(spread * 100) };
  }
  // velocità persa: ultime due ripetizioni contro le prime tre (mediane: una misura sola sbagliata non decide). Null se la misura non è affidabile
  velocity() {
    const R = this.reps.filter(r => r.concRaw > 0.1), none = { vl: null, rir: null }, min = this.expl ? 3 : 5;
    if (R.length < min || this.quality().level === 'scarsa') return none;
    const A = median(R.map(r => r.amp)), v = R.map(r => Math.min(1.12, Math.max(0.88, r.amp / A)) / r.concRaw), k = R.length >= 5 ? 3 : 2, first = median(v.slice(0, k)), last = median(v.slice(-2));
    const rel = v.map((x, i) => i ? Math.abs(Math.log(x / v[i - 1])) : 0).slice(1), jit = median(rel); if (jit > 0.3) return none;
    const vl = Math.round(Math.max(0, 1 - last / first) * 100) / 100;
    // sotto il 20% di velocità persa non si può dire quante ripetizioni restano: meglio chiederlo a te
    return { vl, rir: this.expl || vl < 0.2 || (this.quality().level !== 'buona' && R.length < 6) ? null : vl < 0.3 ? 3 : vl < 0.4 ? 2 : vl < 0.5 ? 1 : 0 };
  }
  liveRir() { return this.velocity().rir; }

  // poche ripetizioni: sono lo stesso gesto, nello stesso posto e con un ritmo regolare?
  _coherent() {
    const R = this.reps.filter(r => r.p0 && r.pF); if (R.length < 2 || this.fam.oscillation) return true;
    const M = g => median(R.map(g)), len = M(r => r.p0.len), md = { a: M(r => r.amp), x0: M(r => r.p0.sx), y0: M(r => r.p0.sy), xF: M(r => r.pF.sx), yF: M(r => r.pF.sy), t: M(r => r.pF.tor), w: M(r => r.pF.wy) }, gaps = R.slice(1).map((r, i) => r.tF - R[i].tF), k = this.expl || this.cfg.side ? 1.5 : 1;
    return Math.max(...gaps) < Math.max(7, 2 * Math.min(...gaps)) && Math.max(...gaps) < 14 && R.every(r => r.amp / md.a > 0.72 && r.amp / md.a < 1.4 && Math.hypot(r.p0.sx - md.x0, r.p0.sy - md.y0) < 0.22 * k * len && Math.hypot(r.pF.sx - md.xF, r.pF.sy - md.yF) < 0.22 * k * len && (this.cfg.upper || degDiff(r.pF.tor, md.t) < 13) && Math.abs(r.pF.wy - md.w) < 0.25 * k * len);
  }
  _end(t, why) {
    if (this.ended) return []; this._evaluate(t); if (!this.reps.length) return [];
    // una sola ripetizione quando ne servono almeno quattro, due quando ne servono sei, o poche e diverse tra loro: ti stavi sistemando, non era la serie. Si riparte ad aspettare
    const few = this.reps.length; if (why !== 'manuale' && this.target >= 4 && (few === 1 || (few === 2 && this.target >= 6) || (few < Math.max(4, this.target / 2) && !this._coherent()))) { this.reps = []; this.armed = false; this.started = this.lastRepT = this.stableSince = this.leftT = null; this.partT = []; this.backN = 0; this.byCommand = false; return [{ type: 'discarded', t, n: few }]; } this.ended = true; return [{ type: 'setEnd', set: this.summary(t, why) }];
  }
  forceEnd(t) { return this.reps.length ? this._end(t, 'manuale') : []; }
  summary(t, why) {
    const reps = this.reps, sides = this.sideCounts(), v = this.velocity(), q = this.quality(), bad = q.level === 'scarsa', avg = g => { const a = reps.map(g).filter(Number.isFinite); return a.length ? avgOf(a) : null; };
    const count = this.count();
    // un errore vale per la serie se si ripete in almeno il 40% delle ripetizioni (e almeno due)
    const cnt = {}; for (const r of reps) for (const f of r.faults) { const o = cnt[f.k] || (cnt[f.k] = { k: f.k, sev: 'warn', cue: f.cue, txt: f.txt, n: 0 }); o.n++; if (f.sev === 'err') o.sev = 'err'; }
    const faults = bad ? [] : Object.values(cnt).filter(o => o.n >= Math.min(reps.length, Math.max(2, Math.ceil(reps.length * 0.4)))).sort((a, b) => (b.sev === 'err') - (a.sev === 'err') || b.n - a.n), keep = new Set(faults.map(f => f.k));
    const score = bad || !reps.length ? null : Math.round(avgOf(reps.map(r => r.score + r.faults.filter(f => !keep.has(f.k)).reduce((a, f) => a + (f.sev === 'err' ? 15 : 6), 0)).map(x => Math.min(100, x))));
    const pass = {}; for (const r of reps) for (const k of r.checks) { const o = pass[k] || (pass[k] = { n: 0, ok: 0 }); o.n++; if (!r.failed.includes(k)) o.ok++; }
    const good = bad ? [] : Object.entries(pass).filter(([, o]) => o.n && o.ok / o.n >= 0.8).sort((a, b) => b[1].ok / b[1].n - a[1].ok / a[1].n).slice(0, 2).map(([k]) => CHECK_NAMES[k] || k);
    const last = reps[reps.length - 1], tE = last ? last.tEnd ?? last.tF : t, jumps = reps.map(r => r.jump).filter(x => x > 0);
    return {
      exId: this.ex.id, reps: count, partials: this.partials, sides: this.cfg.side ? sides : null, tStart: this.started, tEnd: tE, dur: this.started != null ? round1(tE - this.started) : null,
      ecc: round1(avg(r => r.ecc)), conc: round1(avg(r => r.conc)), vl: v.vl, rirEst: v.rir, score, faults, good, fix: faults.length ? faults[0].cue : null, why, view: this.view, romChecked: this.romOk,
      quality: q.level ? { level: q.level, why: q.why, fps: q.fps, seen: q.seen, noise: q.noise, spread: q.spread } : null,
      vMean: bad ? null : round2(avg(r => r.vMean)), travel: bad ? null : Math.round(avg(r => r.travel) ?? 0) || null, jump: jumps.length ? Math.max(...jumps) : null,
      repsDetail: reps.map(r => ({ ecc: r.ecc, conc: r.conc, pause: r.pause, s: r.s, f: r.f, score: bad ? null : r.score, side: r.side, faults: r.faults.map(f => f.k), checks: r.checks, failed: r.failed, vMean: r.vMean ?? null, travel: r.travel ?? null, jump: r.jump, t: round2(r.tF - (this.started ?? 0)) }))
    };
  }
  /* ----- per l'interfaccia ----- */
  _barLive(f) {
    if (!f.I) return; const k = this.lead === 'R' ? 'R' : 'L', s = SIDE[k], I = f.I, b = this.bar === 'wrMid' ? midV(I[L.lWr], I[L.rWr]) : this.bar === 'sh' && !this.cfg.upper ? midV(I[L.lSh], I[L.rSh]) : I[s[this.bar] ?? s.wr];
    this.bf = this.bf || { x: new OneEuro(1.2, 4), y: new OneEuro(1.2, 4) }; const x = this.bf.x.f(b.x, f.t), y = this.bf.y.f(b.y, f.t); this.barPt = { x: x / this.o.aspect, y };
    const B = this.barBuf || (this.barBuf = []); B.push({ t: f.t, x, y }); while (B.length && f.t - B[0].t > 0.3) B.shift();
    if (this.armed && B.length >= 3) { const v = Math.hypot(x - B[0].x, y - B[0].y) / (f.t - B[0].t) * this._scale(0); this.barV = this.barV == null ? v : this.barV * 0.7 + v * 0.3; }
  }
  // stesso posto e stesso gesto di un'altra serie? (chinarsi due volte a cambiare i dischi non è continuare lo stacco)
  sameAs(o) {
    const A = this.reps, B = o && o.reps; if (!A.length || !B || !B.length || !A[0].p0 || !B[0].p0) return false;
    const m = (R, g) => median(R.map(g)), d = g => m(A, g) - m(B, g), len = m(B, r => r.p0.len), up = this.cfg.upper, a = m(A, r => r.amp) / m(B, r => r.amp);
    return a > 0.65 && a < 1.5 && Math.hypot(d(r => r.p0.sx), d(r => r.p0.sy)) < 0.45 * len && Math.hypot(d(r => r.pF.sx), d(r => r.pF.sy)) < 0.45 * len && (up || Math.abs(d(r => r.pF.tor)) < 15) && Math.abs(d(r => r.pF.wy)) < 0.25 * len;
  }
  // stato per l’interfaccia: segnale del lato seguito, posizione 0..1 rispetto alle tue ripetizioni
  live() {
    if (this.fam.timeOnly || !this.F.length || !this.mode) return null;
    const c = this._chan(this._keyNow()), x = c.X[c.n - 1], u = this._norm()(x), y = this.typ || { a0: 0, a1: 1 };
    return { value: x, p: this.fam.oscillation ? Math.min(1, Math.abs(x) / this.fam.minAmp * 2) : (u - y.a0) / ((y.a1 - y.a0) || 1), what: this.fam.what, side: this.lead, bar: this.barPt, v: this.armed ? this.barV : null };
  }
}
const med5 = (a, j) => { if (!a) return NaN; const q = a.slice(Math.max(0, j - 2), j + 3).filter(Number.isFinite); return q.length ? median(q) : NaN; };
// ogni misura lungo la ripetizione: mediana di 5 e poi media di 3
function smoothAux(S) {
  const o = {}, keys = Object.keys(S[Math.floor(S.length / 2)].aux);
  for (const k of keys) { const v = S.map(x => x.aux[k]), m = v.map((_, j) => med5(v, j)); o[k] = m.map((x, j) => { const q = [m[j - 1], x, m[j + 1]].filter(Number.isFinite); return q.length ? avgOf(q) : NaN; }); }
  return o;
}
function legSideOf(ser, jF) {
  // la gamba di lavoro: 1) se un piede è rialzato (sulla panca) lavora l’altra; 2) se un piede si sposta (affondo) lavora quella col piede fermo;
  // 3) altrimenti la gamba più piegata nel punto più basso
  const g = k => med5(ser[k], jF), span = k => { const a = ser[k].filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.round(0.95 * (a.length - 1))] - a[Math.round(0.05 * (a.length - 1))] : 0; };
  if (Math.abs(g('ankLy') - g('ankRy')) > 0.15) return g('ankLy') > g('ankRy') ? 'L' : 'R';
  const mL = span('ankLx') + span('ankLz'), mR = span('ankRx') + span('ankRz');
  if (Math.abs(mL - mR) > 0.15) return mL < mR ? 'L' : 'R';
  return g('kneeL') < g('kneeR') ? 'L' : 'R';
}
const round1 = x => x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10, round2 = x => x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100;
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
