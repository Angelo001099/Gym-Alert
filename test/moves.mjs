// Movimenti di tutti gli esercizi della scheda, per l'atleta virtuale: esecuzione corretta ed errori tipici.
// Usati da exercises.test.mjs (condizioni pulite) e field.test.mjs (condizioni di una seduta vera).
import { at } from './athlete.mjs';
const lerp = (a, b, u) => a + (b - a) * u;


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
}, faults: { shallow: ['partial|rom'] } });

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
}, faults: { shallow: ['partial|rom'], situp: ['rom'] } });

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
}, faults: { low: ['partial|rom'] } });
def('alz_post', { view: 'front', t: '2-0-1', reps: 10, prof: P(1, 2, 0, 0.6), move: (u, F) => {
  const pitch = F.moving ? lerp(70, 44, u) : 70, abd = lerp(5, F.low ? 45 : 88, u);
  return { pose: { pitch, hip: 14 + pitch, knee: 22, ankle: -8, sh: pitch, shAbd: abd, elbow: 20 }, ...FEET };
}, faults: { low: ['partial|rom'], moving: ['swing'] } });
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
}, faults: { low: ['partial|rom'], high: ['high'] } });
// CROCI SU PANCA A 30°: gomiti leggermente piegati, apertura fino al petto
def('incl_fly', { view: 'front', occludeFront: BENCH.occludeFront, cam: BENCH.cam, t: '2-0-1', prof: P(2, 1.2), move: (u, F) => {
  const abd = lerp(2, F.shallow ? 30 : 82, u), elbow = F.locked ? 1 : F.press ? lerp(18, 72, u) : 18;
  return { pose: { pitch: -60, hip: 80 - 60, knee: 90, sh: 120, shAbd: abd, elbow, elbowDir: -90 }, ...HIPS(0.5) };
}, faults: { shallow: ['partial|rom'], locked: ['elbow'], press: ['elbow'] } });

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
}, faults: { shallow: ['partial|rom'], knee: ['knees'], leg: ['leg'] } });

// DIP ALLE PARALLELE: busto dritto, giù fino al braccio parallelo al pavimento
def('dip_zav', { view: 'side', t: '2-0-X', prof: P(2, 1), move: (u, F) => {
  const armA = lerp(-2, F.shallow ? -48 : F.deep ? -132 : -92, u), pitch = F.lean ? lerp(10, 48, u) : lerp(5, 16, u);
  const e = -armA + (F.noLock ? 35 : 4) * (1 - u);
  return { pose: { pitch, hip: 30 + pitch, knee: 80, sh: armA + pitch, elbow: e }, ...HANDS(0.0, 1.25) };
}, faults: { shallow: ['rom'], deep: ['deep'], lean: ['torso'], noLock: ['lockout'] } });

/* ---------- gli altri esercizi dei programmi attuali (Casa ibrido e Trapani) ---------- */
const like = (id, from, o = {}) => EX.push(Object.assign({}, EX.find(e => e.id === from), { id, label: id }, o));
like('squat_jump', 'sq_jump_db'); like('tr_sq2', 'squat_bil', { t: '3-1-X', prof: P(3, 1, 1) });
like('chinup', 'traz_zav', { t: '2-1-X', prof: P(1, 2, 1) });
like('tr_calf', 'calf_piedi', { t: '2-2-1', prof: P(1, 2, 0, 2) }); like('tr_rdl1', 'rdl_1g'); like('tr_alz_lat', 'alz_lat'); like('tr_alz_post', 'alz_post'); like('tr_martello', 'curl_mart');
like('zottman', 'curl_mart', { t: '2-0-3', prof: P(1, 3) }); like('tr_zottman', 'curl_mart', { t: '2-0-4', prof: P(1, 4) });
like('tr_push_zav', 'diamond', { t: '3-1-X', prof: P(3, 1, 1) }); like('tr_push_stretti', 'diamond', { t: '3-0-1', prof: P(3, 1) });
like('tr_rem_1b', 'rem_1b'); like('tr_rem_neutra', 'rem_1b');
// JM press con manubri a terra: i gomiti si fermano sul pavimento
def('tr_jm', { views: ['front', 'side'], occludeFront: BENCH.occludeFront, cam: { target: at(0.2, 0.3, 0), height: 0.6, dist: 2.6 }, view: 'front', t: '2-1-1', prof: P(2, 1, 1), move: (u, F) => { const m = benchPose(-90)(u * 0.85, F); return { pose: m.pose, ...HIPS(0.12) }; }, faults: { noLock: ['lockout'] } });
// petto sullo schienale a 30°, gomiti ai fianchi
def('cs_row', { view: 'side', t: '2-1-1', prof: P(1, 2, 1), move: (u, F) => { const e = lerp(8, F.partial ? 55 : 100, u), a = lerp(0, F.partial ? -20 : -60, u); return { pose: { pitch: 60, hip: 70, knee: 20, sh: a + 60, elbow: e }, anchor: ['Ltoe', 'Rtoe'], at: at(-0.7, 0.02, 0) }; }, faults: { partial: ['rom'] } });
// preacher: braccio appoggiato in avanti a 50°
const preacher = side => (u, F) => { const arm = { sh: 65, elbow: lerp(F.noBottom ? 50 : 14, F.partial ? 90 : 135, u) }; return { pose: Object.assign({ pitch: 18, hip: 18, knee: side ? 90 : 5 }, side ? { sh: 18, elbow: 20, R: arm } : arm), ...(side ? { anchor: ['Rkn', 'Lkn'], at: at(0, 0.05, 0) } : FEET) }; };
def('preacher', { view: 'side', t: '3-0-1', prof: P(1, 3), move: preacher(false), faults: { noBottom: ['rom'], partial: ['rom'] } });
def('tr_preacher', { view: 'right', t: '3-0-1', prof: P(1, 3), move: preacher(true), faults: { partial: ['rom'] } });
// curl di polso: avambracci sulle cosce, si muove solo la mano
const wristMove = u => ({ pose: { pitch: 25, hip: 115, knee: 90, sh: 45, elbow: 70, wrist: lerp(-45, 50, u) }, ...HIPS(0.5) });
def('wrist_curl', { view: 'side', t: '2-1-1', reps: 10, prof: P(1, 2, 1), move: wristMove }); def('tr_wrist', { view: 'side', t: '2-1-1', reps: 10, prof: P(1, 2, 1), move: wristMove });
// tibiali: talloni fermi, salgono le punte
def('tib_raise', { view: 'side', t: '1-1-2', reps: 10, prof: P(1, 2, 1), move: u => ({ pose: { pitch: -4, hip: -14, knee: 0, ankle: lerp(-8, -36, u), sh: 0, elbow: 10 }, anchor: ['Lheel', 'Rheel'], at: at(0.2, 0.02, 0) }) });
// hip thrust, a due e a una gamba: spalle sulla panca, il bacino sale
const thrust = one => (u, F) => { const pitch = lerp(-38, F.low ? -68 : -88, u), thA = lerp(118, 92, u), L = one ? { hip: thA + pitch, knee: 60 } : null; return { pose: Object.assign({ pitch, hip: lerp(F.low ? 88 : 80, F.low ? 40 : 4, u), knee: lerp(98, 92, u), sh: 20, elbow: 30 }, L ? { L } : {}), anchor: ['Lsh', 'Rsh'], at: at(-0.5, 0.45, 0) }; };
def('hip_thrust', { view: 'side', t: '2-2-1', prof: P(1, 2, 2), move: thrust(false), faults: { low: ['lockout'] } });
def('tr_hip1', { view: 'right', t: '2-2-1', prof: P(1, 2, 2), move: thrust(true), faults: { low: ['lockout'] } });
// affondo indietro: davanti la destra (piede fermo), la sinistra va dietro
const lunge = (u, F) => { const k = F.shallow ? 0.6 : 1, pitch = lerp(4, 14, u); return { pose: { pitch, R: { hip: lerp(2, 88 * k, u) + pitch, knee: lerp(4, 95 * k, u), ankle: lerp(-2, -7, u) }, L: { hip: lerp(2, -12, u) + pitch, knee: lerp(4, 98 * k, u), ankle: 20 * u }, sh: 40, elbow: 100 }, anchor: ['Rtoe'], at: at(0.2, 0.02, -0.11) }; };
def('lm_lunge', { view: 'right', t: '2-0-1', prof: P(2, 1), move: lunge, faults: { shallow: ['depth'] } }); def('tr_affondi', { view: 'right', t: '3-0-1', prof: P(3, 1), move: lunge, faults: { shallow: ['depth'] } });
def('bulgarian', { view: 'right', t: '2-0-1', prof: P(2, 1), move: (u, F) => { const m = lunge(u, F); m.pose.L = { hip: lerp(-20, -10, u) + m.pose.pitch, knee: lerp(75, 110, u), ankle: 30 }; return m; }, faults: { shallow: ['depth'] } });
// pistol: la gamba libera resta avanti
def('tr_pistol', { view: 'right', t: '3-0-1', prof: P(3, 1), move: u => { const th = lerp(4, 100, u), shn = lerp(-3, -34, u), pitch = lerp(6, 44, u); return { pose: { pitch, R: { hip: th + pitch, knee: th - shn, ankle: shn }, L: { hip: lerp(25, 95, u) + pitch, knee: 8 }, sh: 90, elbow: 5 }, anchor: ['Rtoe'], at: at(0.12, 0.25, -0.11) }; } });
// cossack: si piega una gamba, l'altra resta tesa di lato
def('tr_cossack', { view: 'front', t: '3-1-1', prof: P(3, 1, 1), move: u => ({ pose: { pitch: lerp(5, 30, u), R: { hip: lerp(5, 105, u), hipAbd: 20, knee: lerp(5, 115, u) }, L: { hip: 10, hipAbd: lerp(35, 62, u), knee: 3 }, sh: 70, elbow: 100 }, anchor: ['Rtoe'], at: at(0.12, 0.02, -0.5) }) });
// sissy: ginocchia avanti, busto indietro in linea con le cosce
def('sissy', { view: 'side', t: '3-1-1', prof: P(3, 1, 1), move: u => { const sA = lerp(-2, -62, u), thA = lerp(2, 42, u); return { pose: { pitch: -thA, hip: 0, knee: thA - sA, ankle: lerp(0, -20, u), sh: 60, elbow: 20 }, ...FEET }; } });
// leg curl con asciugamano: supino, bacino alto, i talloni scivolano verso i glutei
def('leg_curl_asc', { view: 'side', t: '2-0-1', prof: P(1, 2), move: (u, F) => ({ pose: { pitch: lerp(-92, -112, u), hip: lerp(2, F.short ? 4 : -2, u), knee: lerp(12, F.short ? 60 : 100, u), sh: -20, elbow: 0 }, anchor: ['Lsh', 'Rsh'], at: at(-0.5, 0.08, 0) }), faults: { short: ['rom'] } });
// pike push-up: anche alte, testa verso terra
def('tr_pike', { view: 'side', t: '3-0-1', prof: P(3, 1), move: (u, F) => ({ pose: { pitch: lerp(128, 134, u), hip: 80, knee: 0, ankle: 30, sh: lerp(172, 128, u), elbow: lerp(F.noLock ? 45 : 5, 95, u) }, ...HANDS(0.5, 0.02) }), faults: { noLock: ['lockout'] } });
// leg raise alla sbarra: gambe tese
def('leg_raise', { view: 'side', cam: { target: at(0, 1.45, 0), height: 1.4, dist: 3.8 }, t: '2-0-1', reps: 8, prof: P(1, 2), move: (u, F, x) => { const pitch = F.swing ? 16 * Math.sin(x * 2.2) : 0; return { pose: { pitch, hip: lerp(5, 95, u) + pitch, knee: 8, sh: 178 + pitch, elbow: 2 }, ...HANDS(0, 2.35) }; }, faults: { swing: ['swing'] } });
// piegamenti arcieri: lavora il braccio destro, il sinistro resta teso
def('tr_arciere', { view: 'front', cam: { target: at(0.4, 0.4, 0), height: 0.6, dist: 2.8 }, t: '3-1-1', prof: P(3, 1, 1), move: u => ({ pose: { pitch: lerp(66, 80, u), hip: 0, knee: 0, ankle: 40, L: { sh: 85, shAbd: lerp(35, 72, u), elbow: 4 }, R: { sh: lerp(85, 60, u), shAbd: lerp(35, 40, u), elbow: lerp(5, 105, u) } }, ...HANDS(0.5, 0.02) }) });
// strappo a un braccio: dal pavimento a sopra la testa
def('tr_snatch', { view: 'front', t: 'X', reps: 5, prof: P(0.7, 1.2, 0.4, 0.8), move: u => { const pitch = lerp(58, 0, u); return { pose: { pitch, hip: lerp(85, 0, u) + 0, knee: lerp(55, 4, u), ankle: lerp(-20, 0, u), sh: pitch, elbow: 20, R: { sh: lerp(58, 176, u), elbow: 5 + 95 * Math.sin(Math.PI * u), elbowDir: -60 } }, ...FEET }; } });
// tirata alta: dal ginocchio allo sterno con i gomiti alti
def('high_pull', { view: 'front', t: 'X', reps: 5, prof: P(0.6, 1, 0.1, 1.2), move: u => { const pitch = lerp(42, 0, u); return { pose: { pitch, hip: lerp(58, 0, u), knee: lerp(35, 2, u), sh: lerp(42, 12, u), shAbd: lerp(12, 88, u), elbow: lerp(5, 105, u), elbowDir: -70 }, ...FEET }; } });
// russian twist: seduto, busto indietro; ogni fianco toccato vale una ripetizione
def('russian', { view: 'front', cam: { target: at(0, 0.45, 0), height: 0.7, dist: 2.8 }, t: '1-0-1', reps: 8, touches: 2, prof: P(1, 1, 0, 0.1), move: (u, F, x, prof, rep) => { const T = prof.rest + prof.a + prof.p + prof.c, yaw = rep >= 0 ? 65 * Math.sin(2 * Math.PI * (x % T) / T) : 0; return { pose: { yaw, pitch: -35, hip: 80, knee: 80, sh: 50, elbow: 25 }, ...HIPS(0.12) }; } });

export { EX, lerp, FEET, HIPS, HANDS, BENCH };
