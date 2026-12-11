// node test/exercises.test.mjs
// Ogni esercizio della scheda (programma "Casa, torso-arti V-taper"), eseguito da un atleta virtuale in 3D:
// - esecuzione corretta: KENSEI deve contare esattamente le ripetizioni e non segnalare errori;
// - per ogni errore tipico (dalle indicazioni tecniche): KENSEI lo deve segnalare.
// Ripreso dalla vista indicata, da entrambi i lati quando è di lato, a 30 e a 15 fotogrammi al secondo.
import { SetTracker, FAMILIES, catalogFor } from '../js/engine.js';
const FAMILIES_ECC = ex => FAMILIES[catalogFor(ex.id).f].awayIsEcc;
import { film, at } from './athlete.mjs';

const lerp = (a, b, u) => a + (b - a) * u;
const ARGS = process.argv.slice(2);
let fail = 0, pass = 0;
const report = [];

// in piedi: piedi a terra (punte all'altezza del pavimento)
const FEET = { anchor: ['Ltoe', 'Rtoe'], at: at(0.12, 0.02, 0) };
const HIPS = h => ({ anchor: ['Lhip', 'Rhip'], at: at(0, h, 0) });
const HANDS = (x, y) => ({ anchor: ['Lwr', 'Rwr'], at: at(x, y, 0) });

// PANCA (piana, inclinata, manubri) e JM PRESS: vista di lato e dai piedi della panca, con le gambe coperte o fuori inquadratura
// in basso i gomiti vanno fuori (60°) e sotto il livello del busto, l'avambraccio resta verticale
const BENCH = { views: ['front', 'left', 'right'], occludeFront: ['hip', 'kn', 'an', 'heel', 'toe'], cam: { target: at(0.2, 0.75, 0), height: 1.1, dist: 2.6 } };
const benchPose = pitch => (u, F) => {
  // mezza ripetizione: lo stesso percorso fermato a metà; senza blocco: in alto resti col gomito piegato
  const k = F.shallow ? u * 0.5 : F.noLock ? 0.3 + 0.7 * u : u;
  // l'avambraccio resta verticale; il gomito scende di lato, nel piano che si vede dai piedi della panca.
  // Direzione del braccio interpolata in modo sferico tra "verso l'alto" e "in fuori, poco verso i piedi e appena sotto il busto"
  // (coordinate del busto: testa, davanti, fuori)
  const r = -pitch * Math.PI / 180, top = [Math.cos(r), Math.sin(r), 0];
  const bot = [-0.446, -0.145, 0.883], c = Math.acos(top[0] * bot[0] + top[1] * bot[1] + top[2] * bot[2]);
  const w0 = Math.sin((1 - k) * c) / Math.sin(c), w1 = Math.sin(k * c) / Math.sin(c), d = top.map((x, i) => w0 * x + w1 * bot[i]);
  const shAbd = Math.asin(Math.max(-1, Math.min(1, d[2]))) * 180 / Math.PI, sh = Math.atan2(d[1], -d[0]) * 180 / Math.PI;
  return { pose: { pitch, hip: 80 + pitch, knee: 90, sh, shAbd, faDir: top }, ...HIPS(0.5) };
};
// tempo di una ripetizione: a = andata, c = ritorno, p = pausa lontano, rest = pausa al riposo
const P = (a, c, p = 0, rest = 0.8) => ({ a, c, p, rest });

/* ---------- esercizi: move(u, F, x) → { pose, anchor, at }; u = 0 riposo, 1 punto lontano; F = errori da simulare ---------- */
const EX = [];
const def = (id, o) => EX.push(Object.assign({ id, reps: 6 }, o));

// SQUAT: angoli assoluti di coscia e tibia (gradi dal basso verso l'avanti), busto inclinato
const squatPose = (u, F, o = {}) => {
  const thighA = lerp(4, F.shallow ? 62 : 96, u), shankA = lerp(-3, -34, u), pitch = lerp(6, F.lean ? 66 : (o.upright ? 25 : 42), u);
  const heel = F.heels ? 22 * u : 0;
  return { pose: { pitch, hip: thighA + pitch, knee: thighA - shankA, ankle: shankA + heel, sh: o.armsSh ?? 30, shAbd: o.armsAbd ?? 70, elbow: o.armsEl ?? 115 }, ...FEET };
};
def('squat_bil', { view: 'side', t: '2-0-X', prof: P(2, 1, 0.2), move: squatPose,
  faults: { shallow: ['depth'], heels: ['heels'], lean: ['torso'] } });
def('lm_squat', { view: 'side', t: '2-0-1', prof: P(2, 1, 0.2), move: (u, F) => squatPose(u, F, { upright: true, armsSh: 35, armsAbd: 0, armsEl: 125 }),
  faults: { shallow: ['depth'], lean: ['torso'] } });
// squat jump con manubri: piegata e salto (volo nel ritorno)
def('sq_jump_db', { view: 'side', t: 'X', reps: 3, prof: P(0.6, 0.5, 0, 2.5), move: (u, F, x, prof) => {
  const dip = F.shallow ? 22 : 62, thighA = lerp(4, dip, u), shankA = lerp(-3, -30, u), pitch = lerp(5, 30, u);
  const inBack = x > prof.rest + prof.a + prof.p, fly = inBack && u < 0.35 ? 0.22 * Math.sin(Math.PI * (0.35 - u) / 0.35) : 0;
  const m = { pose: { pitch, hip: thighA + pitch, knee: thighA - shankA, ankle: shankA + (fly ? 25 : 0), sh: 0, elbow: 5 }, ...FEET };
  m.at = at(0.12, 0.02 + fly, 0); return m;
}, faults: { shallow: ['partial'] } });

// LEG EXTENSION: seduto con lo schienale inclinato indietro, cosce orizzontali
def('leg_ext', { view: 'side', t: '2-0-1', reps: 8, prof: P(1, 2), move: (u, F) => {
  const pitch = F.hips ? lerp(-25, -50, u) : -25, thighA = 90;
  const kneeFlex = lerp(F.noStretch ? 58 : 88, F.partial ? 38 : 8, u);
  return { pose: { pitch, hip: thighA + pitch, knee: kneeFlex, sh: -30 - pitch * 0, elbow: 20 }, ...HIPS(0.55) };
}, faults: { partial: ['rom'], noStretch: ['rom'], hips: ['hips'] } });

// STACCO RUMENO: anca indietro, ginocchia morbide, braccia verticali
def('rdl_bil', { view: 'side', t: '2-0-1', prof: P(2, 1.2, 0.2), move: (u, F) => {
  const pitch = lerp(F.noLock ? 26 : 3, F.shallow ? 32 : 82, u);
  const knee = F.knees ? lerp(15, 62, u) : lerp(12, 20, u), thighA = lerp(2, F.knees ? 45 : 14, u), shankA = thighA - knee;
  return { pose: { pitch, hip: thighA + pitch, knee, ankle: shankA, sh: pitch, elbow: 5 }, ...FEET };
}, faults: { knees: ['knees'], shallow: ['rom'], noLock: ['lockout'] } });

// LEG CURL SDRAIATO: a pancia in giù sulla panca
def('leg_curl_panca', { view: 'side', t: '2-0-1', reps: 8, prof: P(1, 2), move: (u, F) => {
  const kneeFlex = lerp(F.noStretch ? 45 : 10, F.shallow ? 68 : 112, u), hip = F.hips ? lerp(0, 25, u) : 0;
  return { pose: { pitch: 90, hip, knee: kneeFlex, sh: 150, elbow: 80 }, ...HIPS(0.55) };
}, faults: { shallow: ['rom'], noStretch: ['rom'], hips: ['hips'] } });

// CALF RAISE A 1 GAMBA sul gradino (lavora la destra, la sinistra è piegata dietro)
def('calf_piedi', { view: 'right', t: '2-3-1', reps: 8, prof: P(1, 2, 0, 3), move: (u, F) => {
  const ank = lerp(F.noBottom ? 0 : -22, F.lowTop ? 6 : 32, u), knee = F.knee ? lerp(0, 22, u) : 2;
  return { pose: { pitch: 2, R: { hip: 0, knee, ankle: ank }, L: { hip: 5, knee: 85, ankle: 20 }, sh: 10, elbow: 30 }, anchor: ['Rtoe'], at: at(0.12, 0.2, 0) };
}, faults: { noBottom: ['rom'], lowTop: ['rom'], knee: ['knees'] } });

// CURL (bilanciere EZ, a martello, presa prona): in piedi, gomiti al fianco
const curlPose = (u, F, o = {}) => {
  const elbow = lerp(F.noBottom ? 48 : 12, F.partial ? (o.top ? 95 : 100) : (o.top ?? 142), u);
  const sh = F.drift ? lerp(0, 38, u) : lerp(0, 6, u), pitch = F.swing ? lerp(0, -22, u) : 0;
  return { pose: { pitch, hip: pitch, sh, elbow }, ...FEET };
};
def('curl_ez', { view: 'side', t: '2-0-1', prof: P(1, 2), move: curlPose, faults: { noBottom: ['rom'], partial: ['rom'], drift: ['elbow'], swing: ['swing'] } });
def('curl_mart', { view: 'side', t: '2-0-1', prof: P(1, 2), move: curlPose, faults: { partial: ['rom'], swing: ['swing'] } });
def('rev_curl', { view: 'side', t: '2-0-1', prof: P(1, 2), move: (u, F) => curlPose(u, F, { top: 120 }), faults: { noBottom: ['rom'], drift: ['elbow'] } });
// curl su panca inclinata a 45°: schiena appoggiata, braccia dietro il busto
def('incl_curl', { view: 'side', t: '2-0-1', prof: P(1, 2), move: (u, F) => {
  const pitch = -45, sh = F.drift ? lerp(-45, -5, u) : -45, elbow = lerp(10, F.partial ? 100 : 140, u);
  return { pose: { pitch, hip: 90 + pitch, knee: 90, sh, elbow }, ...HIPS(0.5) };
}, faults: { partial: ['rom'], drift: ['elbow'] } });
// spider curl: petto sulla panca a 45°, braccia verticali
def('spider', { view: 'side', t: '2-0-1', prof: P(1, 2), move: (u, F) => {
  const pitch = 45, sh = F.swing ? lerp(45, 82, u) : 45, elbow = lerp(10, F.partial ? 100 : 140, u);
  return { pose: { pitch, hip: 20 + pitch, knee: 30, sh, elbow }, anchor: ['Ltoe', 'Rtoe'], at: at(-0.6, 0.02, 0) };
}, faults: { partial: ['rom'], swing: ['elbow'] } });
// curl a martello trasversale: visto di fronte, il manubrio va verso la spalla opposta
def('hammer_cross', { view: 'front', t: '2-0-1', prof: P(1, 2), move: (u, F) => {
  const elbow = lerp(F.noBottom ? 50 : 10, 130, u), pitch = F.swing ? lerp(2, -26, u) : 0;
  return { pose: { pitch, hip: pitch, sh: 5, elbow, elbowDir: -55 }, ...FEET };
}, faults: { noBottom: ['rom'], swing: ['swing'] } });

// ALZATE LATERALI: di fronte, fino alla linea delle spalle
def('alz_lat_l', { view: 'front', t: '2-0-1', reps: 10, prof: P(1, 2, 0, 0.6), move: (u, F, x) => {
  const abd = lerp(10, F.low ? 58 : F.high ? 128 : 88, u), pitch = F.swing ? lerp(4, -24, u) : 6;
  return { pose: { pitch, hip: pitch, sh: 15, shAbd: abd, elbow: 15, shrug: F.shrug ? 0.075 * u : 0 }, ...FEET };
}, faults: { low: ['rom'], high: ['high'], swing: ['swing'], shrug: ['shrug'] } });
def('alz_lat', { view: 'front', t: '2-0-1', reps: 10, prof: P(1, 2, 0, 0.6), move: (u, F) => {
  const abd = lerp(10, F.low ? 58 : 88, u);
  return { pose: { pitch: 6, hip: 6, sh: 15, shAbd: abd, elbow: 15 }, ...FEET };
}, faults: { low: ['rom'] } });

// JM PRESS: supino sulla panca, il bilanciere scende verso il mento
def('jm_press', { views: ['side', 'front'], occludeFront: BENCH.occludeFront, cam: BENCH.cam, view: 'side', t: '2-0-1', prof: P(2, 1), move: (u, F) => {
  const elbow = lerp(F.noLock ? 42 : 5, F.shallow ? 88 : 128, u), sh = lerp(90, 62, u);
  return { pose: { pitch: -90, hip: -20, knee: 90, sh, elbow }, ...HIPS(0.5) };
}, faults: { shallow: ['rom'], noLock: ['lockout'] } });

// CRUNCH ZAVORRATO: a terra, ginocchia piegate, il busto si alza di 25–35°
def('crunch_zav', { view: 'side', t: '2-0-1', reps: 10, prof: P(1, 2), move: (u, F) => {
  const pitch = lerp(-88, F.shallow ? -76 : F.situp ? -12 : -58, u), thighA = 135;
  return { pose: { pitch, hip: thighA + pitch, knee: 95, sh: 130, elbow: 140 }, ...HIPS(0.12) };
}, faults: { shallow: ['partial'], situp: ['rom'] } });

// PANCA E DISTENSIONI INCLINATE (30°): l'avambraccio resta verticale, i gomiti si aprono a 45°
const pressIncl = (u, F) => {
  const pitch = -60, e = lerp(F.noLock ? 38 : 6, F.shallow ? 48 : 98, u), armA = 180 - e;
  return { pose: { pitch, hip: 80 + pitch, knee: 90, sh: armA + pitch, shAbd: lerp(10, 45, u), elbow: e }, ...HIPS(0.5) };
};
def('panca_bil', { ...BENCH, t: '2-1-X', prof: P(2, 1, 1), move: benchPose(-90), faults: { shallow: ['rom|partial'], noLock: ['lockout'] } });
def('incl_bench', { view: 'side', t: '2-0-1', prof: P(2, 1, 0.3), move: pressIncl, faults: { shallow: ['rom|partial'], noLock: ['lockout'] } });
def('incl_db_press', { view: 'side', t: '2-0-1', prof: P(2, 1, 0.3), move: pressIncl, faults: { shallow: ['rom|partial'], noLock: ['lockout'] } });
// le stesse viste dai piedi della panca, gambe coperte
EX.push(Object.assign({}, EX.find(e => e.id === 'incl_bench'), { views: ['front'], occludeFront: BENCH.occludeFront, cam: BENCH.cam, label: 'incl_bench (dai piedi)', move: benchPose(-60) }));
EX.push(Object.assign({}, EX.find(e => e.id === 'incl_db_press'), { views: ['front'], occludeFront: BENCH.occludeFront, cam: BENCH.cam, label: 'incl_db_press (dai piedi)', move: benchPose(-60) }));

// PIEGAMENTI (diamante, con battito di mani): mani a terra, avambracci verticali, corpo in linea
const pushPose = (u, F, x, prof, clap) => {
  const e = lerp(F.noLock ? 38 : 4, F.shallow ? 48 : 100, u), pitch = lerp(68, 84, u);
  const hip = F.sag ? -22 : F.pike ? 28 : 0;
  const inBack = prof && x > prof.rest + prof.a + prof.p, fly = clap && inBack && u < 0.3 ? 0.1 * Math.sin(Math.PI * (0.3 - u) / 0.3) : 0;
  return { pose: { pitch, hip, knee: 0, ankle: 40, sh: 90 - e + (pitch - 90), elbow: e }, ...HANDS(0.5, 0.02 + fly) };
};
def('diamond', { view: 'side', t: '2-0-1', reps: 10, prof: P(2, 1), move: (u, F) => pushPose(u, F), faults: { shallow: ['rom'], noLock: ['lockout'], sag: ['line'], pike: ['line'] } });
def('push_clap', { view: 'side', t: 'X', reps: 3, prof: P(0.6, 0.4, 0, 2.5), move: (u, F, x, prof) => pushPose(u, F, x, prof, true), faults: { sag: ['line'] } });

// TRAZIONI (zavorrate, presa larga, esplosive): viste di schiena, mani ferme sulla sbarra
const BAR = { target: at(0, 1.45, 0), height: 1.4, dist: 3.8 };
const pullPose = (u, F) => {
  const a = lerp(F.noHang ? 122 : 168, F.low ? 100 : 62, u);
  const hip = F.kip ? 38 * Math.sin(Math.PI * u) : 5;
  return { pose: { pitch: 0, hip, knee: 25, shAbd: a, sh: 0, elbow: 180 - a, elbowDir: -90 }, ...HANDS(0, 2.35) };
};
def('traz_zav', { view: 'back', cam: BAR, t: '2-0-X', prof: P(1, 2), move: pullPose, faults: { noHang: ['hang'], low: ['top'], kip: ['kip'] } });
def('wide_pull', { view: 'front', cam: BAR, t: '2-0-X', prof: P(1, 2), move: pullPose, faults: { noHang: ['hang'], low: ['top'] } });
def('traz_espl', { view: 'back', cam: BAR, t: 'X', reps: 3, prof: P(0.6, 1.6, 0, 2.5), move: pullPose, faults: { noHang: ['hang'] } });

// REMATORI: busto inclinato fermo, il gomito va oltre il busto
const rowPose = (u, F, o) => {
  const pitch = F.moving ? lerp(o.pitch, o.pitch - 24, u) : F.upright ? 15 : o.pitch;
  const e = lerp(F.noStretch ? 48 : 8, F.partial ? 55 : 100, u), armA = lerp(0, F.partial ? -20 : -60, u);
  const pose = { pitch, hip: 14 + pitch, knee: 22, ankle: -8, sh: armA + pitch, elbow: e };
  if (o.side) { pose[o.side] = { sh: armA + pitch, elbow: e, elbowDir: o.flare || 0 }; pose.sh = pitch; pose.elbow = 5; }
  return { pose, ...FEET };
};
def('rem_bil', { view: 'side', t: '2-0-1', prof: P(1, 2), move: (u, F) => rowPose(u, F, { pitch: 48 }), faults: { moving: ['swing'], partial: ['rom'], upright: ['torso'], noStretch: ['rom'] } });
def('tbar_row', { view: 'side', t: '2-0-1', prof: P(1, 2), move: (u, F) => rowPose(u, F, { pitch: 52 }), faults: { moving: ['swing'], partial: ['rom'] } });
def('rem_1b', { view: 'right', t: '2-0-1', prof: P(1, 2), move: (u, F) => {
  const m = rowPose(u, F, { pitch: 78, side: 'R' });
  m.pose.L = Object.assign(m.pose.L || {}, { hip: 88, knee: 92, sh: 78, elbow: 0 }); m.pose.R = Object.assign(m.pose.R, { hip: 70, knee: 18, ankle: -10 });
  m.anchor = ['Rtoe']; m.at = at(0.2, 0.02, -0.11); return m;
}, faults: { moving: ['swing'], partial: ['rom'] } });
def('meadows', { view: 'right', t: '2-0-1', prof: P(1, 2), move: (u, F) => rowPose(u, F, { pitch: 62, side: 'R', flare: 35 }), faults: { moving: ['swing'], partial: ['rom'] } });

// ALZATE POSTERIORI: petto sulla panca a 30° (incl_rev_fly) o a busto flesso in piedi (alz_post)
def('incl_rev_fly', { view: 'front', t: '2-0-1', reps: 10, prof: P(1, 2, 0, 0.6), move: (u, F) => {
  const abd = lerp(5, F.low ? 45 : 88, u);
  return { pose: { pitch: 60, hip: 10 + 60, knee: 20, sh: 60, shAbd: abd, elbow: 20 }, anchor: ['Ltoe', 'Rtoe'], at: at(-0.7, 0.02, 0) };
}, faults: { low: ['partial'] } });
def('alz_post', { view: 'front', t: '2-0-1', reps: 10, prof: P(1, 2, 0, 0.6), move: (u, F) => {
  const pitch = F.moving ? lerp(70, 44, u) : 70, abd = lerp(5, F.low ? 45 : 88, u);
  return { pose: { pitch, hip: 14 + pitch, knee: 22, ankle: -8, sh: pitch, shAbd: abd, elbow: 20 }, ...FEET };
}, faults: { low: ['partial'], moving: ['swing'] } });
// Y-RAISE: petto sulla panca a 30°, braccia in linea con il busto a Y
def('y_incl', { view: 'side', t: '2-0-1', reps: 10, prof: P(1, 2, 0, 0.6), move: (u, F) => {
  const sh = lerp(60, F.low ? 118 : 178, u);
  return { pose: { pitch: 60, hip: 10 + 60, knee: 20, sh, shAbd: lerp(0, 30, u), elbow: 5 }, anchor: ['Ltoe', 'Rtoe'], at: at(-0.7, 0.02, 0) };
}, faults: { low: ['rom'] } });
// ALZATE LATERALI SUL FIANCO su panca a 45° (lavora il braccio destro, che sta sopra)
def('lat_side45', { view: 'front', t: '2-0-1', reps: 8, prof: P(1, 2), move: (u, F) => {
  return { pose: { pitch: -20, roll: 45, hip: 70, knee: 60, L: { sh: 20, shAbd: 0, elbow: 60 }, R: { sh: lerp(30, 10, u), shAbd: lerp(-42, 92, u), elbow: 12 } }, ...HIPS(0.5) };
}, faults: {} });
// TIRATA AL MENTO presa larga: gomiti fino all'altezza delle spalle
def('upright', { view: 'front', t: '2-0-1', prof: P(1, 2), move: (u, F) => {
  const abd = lerp(12, F.low ? 52 : F.high ? 125 : 88, u);
  return { pose: { pitch: 0, sh: lerp(10, 15, u), shAbd: abd, elbow: lerp(10, 105, u), elbowDir: -70 }, ...FEET };
}, faults: { low: ['partial'], high: ['high'] } });
// CROCI SU PANCA A 30°: gomiti leggermente piegati, apertura fino al petto
def('incl_fly', { view: 'front', occludeFront: BENCH.occludeFront, cam: BENCH.cam, t: '2-0-1', prof: P(2, 1.2), move: (u, F) => {
  const abd = lerp(2, F.shallow ? 30 : 82, u), elbow = F.locked ? 1 : F.press ? lerp(18, 72, u) : 18;
  return { pose: { pitch: -60, hip: 80 - 60, knee: 90, sh: 120, shAbd: abd, elbow, elbowDir: -90 }, ...HIPS(0.5) };
}, faults: { shallow: ['partial'], locked: ['elbow'], press: ['elbow'] } });

// LANDMINE PRESS a 1 braccio mezzo inginocchiato (destro) e PUSH PRESS esplosivo in piedi
def('landmine', { view: 'right', t: '2-0-1', prof: P(1, 2), move: (u, F) => {
  const pitch = F.leanBack ? lerp(4, -20, u) : 6;
  return { pose: { pitch, L: { hip: 0 + pitch, knee: 90, sh: 10, elbow: 30 }, R: { hip: 92 + pitch, knee: 92, sh: lerp(25, 128, u), elbow: lerp(128, F.noLock ? 40 : 6, u) } }, anchor: ['Lkn'], at: at(-0.15, 0.05, 0.11) };
}, faults: { leanBack: ['lean'], noLock: ['lockout'] } });
def('lm_push', { view: 'right', t: 'X', reps: 3, prof: P(0.5, 1.5, 0, 2.5), move: (u, F) => {
  return { pose: { pitch: 8, L: { hip: -10 + 8, knee: lerp(5, 22, u), sh: 10, elbow: 30 }, R: { hip: 25 + 8, knee: lerp(8, 28, u), sh: lerp(25, 125, u), elbow: lerp(128, F.noLock ? 42 : 6, u) } }, ...FEET };
}, faults: { noLock: ['lockout'] } });
// ROTAZIONI CON LANDMINE: il bilanciere passa da un fianco all'altro (3 per lato)
def('lm_180', { view: 'front', t: 'X', reps: 3, prof: P(1, 1, 0, 0.1), move: (u, F, x, prof, rep) => {
  const T = prof.rest + prof.a + prof.p + prof.c, ph = (x % T) / T, yaw = rep >= 0 ? 50 * Math.sin(2 * Math.PI * ph) : 0;
  return { pose: { yaw, pitch: 5, hip: 5, knee: 15, sh: 65, elbow: 15, shAbd: 0 }, ...FEET };
}, faults: {} });

// GINOCCHIA AL PETTO alle parallele: braccia tese sulle maniglie
def('knee_raise', { view: 'side', t: '2-0-1', reps: 10, prof: P(1, 2), move: (u, F, x) => {
  const hip = lerp(5, F.low ? 58 : 112, u), knee = lerp(10, 100, u), pitch = F.swing ? 16 * Math.sin(x * 2.2) : 0;
  return { pose: { pitch, hip: hip + pitch, knee, sh: pitch, elbow: 0 }, ...HANDS(0.0, 1.25) };
}, faults: { low: ['rom'], swing: ['swing'] } });

// STACCO RUMENO A 1 GAMBA (lavora la destra, la sinistra va indietro in linea con il busto)
def('rdl_1g', { view: 'right', t: '2-0-1', prof: P(2, 1.2, 0.2), move: (u, F) => {
  const pitch = lerp(3, F.shallow ? 30 : 80, u), kR = F.knee ? lerp(12, 62, u) : 16, thR = F.knee ? lerp(4, 40, u) : 12;
  return { pose: { pitch, R: { hip: thR + pitch, knee: kR, ankle: thR - kR }, L: { hip: F.leg ? lerp(0, 58, u) : lerp(0, 4, u), knee: lerp(0, 12, u) }, sh: pitch, elbow: 5 }, anchor: ['Rtoe'], at: at(0.12, 0.02, -0.11) };
}, faults: { shallow: ['partial'], knee: ['knees'], leg: ['leg'] } });

// DIP ALLE PARALLELE: busto dritto, giù fino al braccio parallelo al pavimento
def('dip_zav', { view: 'side', t: '2-0-X', prof: P(2, 1), move: (u, F) => {
  const armA = lerp(-2, F.shallow ? -48 : F.deep ? -132 : -92, u), pitch = F.lean ? lerp(10, 48, u) : lerp(5, 16, u);
  const e = -armA + (F.noLock ? 35 : 4) * (1 - u);
  return { pose: { pitch, hip: 30 + pitch, knee: 80, sh: armA + pitch, elbow: e }, ...HANDS(0.0, 1.25) };
}, faults: { shallow: ['rom'], deep: ['deep'], lean: ['torso'], noLock: ['lockout'] } });

/* ---------- esecuzione ---------- */
const views = (v, ex) => ex && ex.views ? ex.views.flatMap(x => x === 'side' ? ['left', 'right'] : [x]) : v === 'side' ? ['left', 'right'] : [v];
const await_engine = await import('../js/engine.js');
function run(ex, F, view, fps, seed) {
  const prof = ex.prof;
  const frames = film({ move: (u, t, rep) => {
    const x = (t - 2.5) % (prof.rest + prof.a + prof.p + prof.c);
    return ex.move(u, F, x < 0 ? 0 : x, prof, rep);
  }, reps: ex.reps, prof, view, fps, seed, camOpts: view === 'front' || view === 'back' ? ex.cam || {} : {}, occlude: view === 'front' ? ex.occludeFront : null });
  const tr = new SetTracker({ id: ex.id, n: ex.id, t: ex.t });
  let set = null, armed = null, reps = 0, partials = 0, moved = 0;
  const trace = ARGS.includes('--trace');
  for (const f of frames) {
    if (ARGS.includes('--sig') && tr.armed && Math.round(f.t * 30) % 5 === 0) { const c = tr.counters[tr.lead] || tr.counters.C; console.log('      sig', f.t.toFixed(2), c && c.last != null ? (+c.last).toFixed(1) : '-', 'a0', c && (+c.a0).toFixed(1), c && c.state); }
    for (const e of tr.frame(f.w, f.img, f.t)) {
      if (trace && e.type === 'moved') { const fx = e.rep.samples.map(o => o.aux && o.aux.footX); console.log('      footX', Math.min(...fx).toFixed(3), Math.max(...fx).toFixed(3), 'n', fx.length, 'mi', tr.mi0 && tr.mi0.toFixed(2)); }
      if (trace) console.log('   ', f.t.toFixed(2), 'a0', Object.values(tr.counters).map(c => (+c.a0).toFixed(1) + '/' + (+c.a1).toFixed(1)).join(' '), e.type, e.rep ? (e.rep.from || '') + ' s ' + e.rep.s + ' f ' + e.rep.f + ' amp ' + (+e.rep.amp).toFixed(2) + ' maxP ' + (e.rep.maxP != null ? e.rep.maxP.toFixed(2) : '') + ' dur ' + (e.rep.tEnd - e.rep.tStart).toFixed(2) + ' ' + (e.rep.faults ? e.rep.faults.map(x => x.k).join(',') : '') : '', e.type === 'armed' ? e.view + ' ' + e.mode + ' ' + tr.lead : '');
      if (e.type === 'armed') armed = e;
      if (e.type === 'rep') reps++;
      if (e.type === 'partial') partials++;
      if (e.type === 'moved') moved++;
      if (e.type === 'setEnd') set = e.set;
    }
  }
  if (!set && tr.reps.length) set = tr.summary(frames[frames.length - 1].t, 'fine');
  // misura del bilanciere contro la verità dell'atleta virtuale: node test/exercises.test.mjs <id> [vista] --vel
  if (ARGS.includes('--vel')) {
    const { barOf, FAMILIES } = await_engine;
    const cfg = tr.cfg, bar = barOf(ex.id, cfg), fam = FAMILIES[cfg.f], side = tr.lead === 'R' ? 'R' : 'L';
    const key = bar === 'wrMid' ? null : side + bar;
    const pos = f => key ? f.J[key] : { x: (f.J.Lwr.x + f.J.Rwr.x) / 2, y: (f.J.Lwr.y + f.J.Rwr.y) / 2, z: (f.J.Lwr.z + f.J.Rwr.z) / 2 };
    const conc = fam.awayIsEcc ? prof.c : prof.a;
    const sm = set || tr.summary(frames[frames.length - 1].t, 'fine');
    { const vl = k => { const v = tr.reps.map(r => r[k]).filter(x => x > 0); if (v.length < 4) return '-'; const b = Math.max(...v.slice(0, 3)), l = (v[v.length - 1] + v[v.length - 2]) / 2; return (1 - l / b).toFixed(2); };
      console.log('      persa m/s', vl('vMean'), 'picco', vl('vPeak'), 'angolare', vl('concVel')); }
    console.log('      voti', tr.reps.map(r => r.score).join(' '), '| serie', sm.score, '| bene:', sm.good.join(', '), '| correggi:', sm.fix, '| velocità persa', sm.vl);
    for (const r of tr.reps) {
      const W = frames.filter(f => f.t >= r.tStart - 0.3 && f.t <= r.tEnd + 0.3), p0 = pos(W[0]);
      const far = Math.max(...W.map(f => { const q = pos(f); return Math.hypot(q.x - p0.x, q.y - p0.y, q.z - p0.z); }));
      let pk = 0; for (let i = 1; i < W.length; i++) { const a = pos(W[i - 1]), b = pos(W[i]); pk = Math.max(pk, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / (W[i].t - W[i - 1].t)); }
      console.log('      rip', 'escursione', r.travel, 'cm (vera', Math.round(far * 100) + ')', 'v media', r.vMean, '(vera', (far / conc).toFixed(2) + ')', 'picco', r.vPeak, '(vero', pk.toFixed(2) + ')', 'salita', r.conc, '(vera', conc + ')');
    }
  }
  return { set, armed, reps, partials, moved, tr };
}
const only = ARGS[0];
// diagnosi dell'attesa iniziale: node test/exercises.test.mjs <id> --why [vista]
if (ARGS.includes('--why')) {
  const { framing, viewOf } = await import('../js/engine.js');
  const ex = EX.find(e => e.id === only), view = ARGS[2] && ARGS[2] !== '--why' ? ARGS[2] : views(ex.view, ex)[0];
  const prof = ex.prof;
  const frames = film({ move: (u, t) => ex.move(u, {}, Math.max(0, (t - 2.5) % (prof.rest + prof.a + prof.p + prof.c)), prof), reps: 1, prof, view, fps: 30, seed: 1, camOpts: ex.cam || {} });
  const tr = new SetTracker({ id: ex.id, n: ex.id, t: ex.t });
  for (const f of frames.slice(0, 75)) {
    tr._arming(f.w, f.img, f.t);
    if (Math.round(f.t * 30) % 10) continue;
    const fr = framing(f.img, tr.fam.need), vw = viewOf(f.img), vs = tr.hist.map(o => o.v), hs = tr.hist.map(o => o.hx);
    const xs = f.img.map(p => p.x), ys = f.img.map(p => p.y);
    console.log(f.t.toFixed(2), fr.ok ? 'ok' : fr.msg, vw.view, vw.ratio.toFixed(2), tr.mode, 'L', tr.fam.ids ? tr._sideVis(f.img, 'L').toFixed(2) : '-', 'R', tr.fam.ids ? tr._sideVis(f.img, 'R').toFixed(2) : '-', 'v', vs.length ? vs[vs.length - 1].toFixed(2) : '-', 'rg', vs.length ? (Math.max(...vs) - Math.min(...vs)).toFixed(2) : '-', 'hx', hs.length ? ((Math.max(...hs) - Math.min(...hs)) / (tr.bodyLen || 1)).toFixed(3) : '-', 'x', Math.min(...xs).toFixed(2), Math.max(...xs).toFixed(2), 'y', Math.min(...ys).toFixed(2), Math.max(...ys).toFixed(2), tr.armed ? 'ARMED' : '');
  }
  process.exit(0);
}
const tempoKeys = new Set(['ecc', 'pause']);
const onlyFault = ARGS.find(a => a.startsWith('--fault='));
for (const ex of EX) {
  if (only && ex.id !== only) continue;
  if (onlyFault) { const F = onlyFault.slice(8); const r = run(ex, F ? { [F]: true } : {}, views(ex.view, ex)[0], 30, F ? 2 : 1); console.log(ex.id, F, r.set && r.set.reps, r.set && r.set.faults.map(f => f.k)); continue; }
  const rows = [];
  for (const view of views(ex.view, ex)) for (const fps of [30, 15]) {
    const r = run(ex, {}, view, fps, 1);
    const n = r.set ? r.set.reps : 0;
    const extra = r.set ? r.set.faults.filter(f => !tempoKeys.has(f.k)).map(f => f.k + '×' + f.n) : [];
    const ok = n === ex.reps && !extra.length;
    ok ? pass++ : fail++;
    const ef = ex.prof && (FAMILIES_ECC(ex) ? ex.prof.a : ex.prof.c);
    if (ARGS.includes('--tempo') && r.set) rows.push('        discesa misurata ' + r.set.ecc + '" (vera ' + ef + '"), salita ' + r.set.conc + '"' + (r.set.faults.some(f => f.k === 'ecc') ? ' → segnala "più lento in discesa"' : ''));
    rows.push((ok ? '  ok   ' : '  FAIL ') + view + ' ' + fps + 'fps: ' + n + '/' + ex.reps + ' rip' + (extra.length ? ', errori non attesi: ' + extra.join(' ') : '') + (r.armed ? ' (vista ' + r.armed.view + ', ' + r.armed.mode + ')' : ' (mai pronto)') + (r.partials ? ', parziali ' + r.partials : '') + (r.moved ? ', spostato ' + r.moved : ''));
  }
  for (const [name, expect] of Object.entries(ex.faults || {})) {
    const view = views(ex.view, ex)[0];
    const r = run(ex, { [name]: true }, view, 30, 2);
    const got = r.set ? r.set.faults.map(f => f.k) : [];
    if (r.partials >= ex.reps - 1) got.push('partial');
    const ok = expect.every(k => k.split('|').some(x => got.includes(x)));
    ok ? pass++ : fail++;
    rows.push((ok ? '  ok   ' : '  FAIL ') + 'errore "' + name + '": atteso ' + expect.join(',') + ', trovato ' + (got.join(',') || 'niente') + ' (' + (r.set ? r.set.reps : 0) + ' rip)');
  }
  console.log(ex.label || ex.id); for (const r of rows) console.log(r);
}
console.log('\n' + pass + ' prove superate, ' + fail + ' fallite');
process.exitCode = fail ? 1 : 0;
