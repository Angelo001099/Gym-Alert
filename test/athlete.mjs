// Atleta virtuale in 3D per provare KENSEI su tutti gli esercizi della scheda, senza fotocamera.
// Cinematica diretta di uno scheletro con le lunghezze di un adulto, ripreso da una fotocamera virtuale
// (prospettiva, 16:9) e "sporcato" come MediaPipe: tremolio correlato nel tempo, lato nascosto con punti
// che vagano e visibilità bassa, 3D molto meno preciso del 2D (come misurato sui video reali), salti sporadici.

const deg = d => d * Math.PI / 180;
const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
const add = (a, b) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a, k) => v3(a.x * k, a.y * k, a.z * k);
const lin = (...p) => { let o = v3(); for (let i = 0; i < p.length; i += 2) o = add(o, mul(p[i], p[i + 1])); return o; };
const nrm = a => { const n = Math.hypot(a.x, a.y, a.z) || 1; return mul(a, 1 / n); };
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const rotY = (a, t) => v3(a.x * Math.cos(t) + a.z * Math.sin(t), a.y, -a.x * Math.sin(t) + a.z * Math.cos(t));

export const LEN = { torso: 0.5, shW: 0.19, hipW: 0.11, ua: 0.30, fa: 0.27, hand: 0.09, th: 0.44, sh: 0.44, heelB: 0.06, toeF: 0.17 };

// posa: angoli in gradi. Busto: pitch (avanti +, 90 = a pancia in giù orizzontale, -90 = supino), roll (inclinazione sul fianco), yaw (rotazione).
// Per lato (L/R, se mancano valgono quelli comuni): hip (flessione dell'anca: coscia in avanti rispetto al busto), hipAbd, knee (flessione),
// ankle (flessione plantare: + = tallone su), sh (flessione della spalla: 0 braccio lungo il busto, 90 avanti, 180 sopra la testa),
// shAbd (abduzione), elbow (flessione), elbowDir (verso in cui si piega il gomito, in gradi dal piano avanti: default 0)
export function skeleton(pose) {
  const P = Object.assign({ pitch: 0, roll: 0, yaw: 0, hip: 0, hipAbd: 0, knee: 0, ankle: 0, sh: 0, shAbd: 0, elbow: 0, elbowDir: 0 }, pose);
  const side = k => Object.assign({}, P, P[k] || {});
  // assi del busto
  const th = deg(P.pitch), ro = deg(P.roll), ya = deg(P.yaw);
  let u = lin(v3(0, 1, 0), Math.cos(th), v3(1, 0, 0), Math.sin(th));
  let f = lin(v3(0, 1, 0), -Math.sin(th), v3(1, 0, 0), Math.cos(th));
  let l = v3(0, 0, 1);
  // inclinazione sul fianco: ruota u e l attorno a f
  const u2 = lin(u, Math.cos(ro), l, Math.sin(ro)), l2 = lin(l, Math.cos(ro), u, -Math.sin(ro)); u = u2; l = l2;
  u = rotY(u, ya); f = rotY(f, ya); l = rotY(l, ya);
  const J = {};
  const hipC = v3(0, 0, 0), shC = mul(u, LEN.torso);
  J.nose = lin(shC, 1, u, 0.22, f, 0.09);
  J.lEar = lin(shC, 1, u, 0.19, l, 0.07); J.rEar = lin(shC, 1, u, 0.19, l, -0.07);
  J.mouthL = lin(J.nose, 1, u, -0.05, l, 0.025); J.mouthR = lin(J.nose, 1, u, -0.05, l, -0.025);
  for (const k of ['L', 'R']) {
    const S = side(k), sg = k === 'L' ? 1 : -1;
    // gamba
    const hip = lin(hipC, 1, l, sg * LEN.hipW);
    const a = deg(S.hip), ab = deg(S.hipAbd);
    let dT = lin(u, -Math.cos(a), f, Math.sin(a)); dT = nrm(lin(dT, Math.cos(ab), l, sg * Math.sin(ab)));
    const fL = nrm(lin(f, Math.cos(a), u, Math.sin(a)));
    const kn = lin(hip, 1, dT, LEN.th);
    const kk = deg(S.knee);
    const dS = nrm(lin(dT, Math.cos(kk), fL, -Math.sin(kk))), fS = nrm(lin(fL, Math.cos(kk), dT, Math.sin(kk)));
    const an = lin(kn, 1, dS, LEN.sh);
    const ap = deg(S.ankle), toeD = nrm(lin(fS, Math.cos(ap), dS, Math.sin(ap)));
    const heel = lin(an, 1, dS, 0.05, toeD, -LEN.heelB), toe = lin(an, 1, dS, 0.05, toeD, LEN.toeF);
    // braccio
    const sh = lin(shC, 1, l, sg * LEN.shW, u, S.shrug || 0);
    const fs = deg(S.sh), sa = deg(S.shAbd);
    let dU = lin(u, -Math.cos(fs), f, Math.sin(fs)); dU = nrm(lin(dU, Math.cos(sa), l, sg * Math.sin(sa)));
    // verso di piegatura del gomito: perpendicolare al braccio, nel piano "avanti" ruotato di elbowDir verso l'esterno
    let fA = lin(f, Math.cos(fs), u, Math.sin(fs));
    const ed = deg(S.elbowDir); fA = lin(fA, Math.cos(ed), l, sg * Math.sin(ed));
    fA = nrm(lin(fA, 1, dU, -dot(fA, dU)));
    const el = lin(sh, 1, dU, LEN.ua);
    // faDir: direzione fissa dell'avambraccio nelle coordinate del busto [testa, davanti, fuori] (panca: resta verticale)
    const e = deg(S.elbow), dF = S.faDir ? nrm(lin(u, S.faDir[0], f, S.faDir[1], l, sg * S.faDir[2])) : nrm(lin(dU, Math.cos(e), fA, Math.sin(e)));
    const wr = lin(el, 1, dF, LEN.fa), wa = deg(S.wrist || 0), idx = lin(wr, 1, dF, LEN.hand * Math.cos(wa), nrm(lin(dU, -Math.sin(e), fA, Math.cos(e))), LEN.hand * Math.sin(wa));
    Object.assign(J, { [k + 'hip']: hip, [k + 'kn']: kn, [k + 'an']: an, [k + 'heel']: heel, [k + 'toe']: toe, [k + 'sh']: sh, [k + 'el']: el, [k + 'wr']: wr, [k + 'idx']: idx });
  }
  return J;
}
const IDX = { nose: 0, lEar: 7, rEar: 8, mouthL: 9, mouthR: 10, Lsh: 11, Rsh: 12, Lel: 13, Rel: 14, Lwr: 15, Rwr: 16, Lidx: 19, Ridx: 20, Lhip: 23, Rhip: 24, Lkn: 25, Rkn: 26, Lan: 27, Ran: 28, Lheel: 29, Rheel: 30, Ltoe: 31, Rtoe: 32 };
const FILL = { 1: 'nose', 2: 'nose', 3: 'nose', 4: 'nose', 5: 'nose', 6: 'nose', 17: 'Lidx', 18: 'Ridx', 21: 'Lidx', 22: 'Ridx' };

// ancoraggio: sposta lo scheletro perché un punto (o la media di più punti) resti fermo nella stanza
export function place(J, anchor, at) {
  const ids = Array.isArray(anchor) ? anchor : [anchor];
  let c = v3(); for (const k of ids) c = add(c, J[k]); c = mul(c, 1 / ids.length);
  const d = v3(at.x - c.x, at.y - c.y, at.z - c.z);
  const out = {}; for (const [k, p] of Object.entries(J)) out[k] = add(p, d); return out;
}

// rumore correlato nel tempo (processo AR(1)) per ogni punto e asse
export function noiseField(seed) {
  let s = seed >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const st = {};
  return { rnd, gauss, ar(key, sigma, rho) { const o = st[key] || 0; const n = rho * o + sigma * Math.sqrt(1 - rho * rho) * gauss(); st[key] = n; return n; } };
}

// fotocamera: dove sta rispetto all'atleta (che guarda verso +x) e a che distanza
// view: 'left' (alla sua sinistra), 'right', 'front', 'back'
export function camera(view, { dist = 3.2, height = 0.9, target = v3(0, 0.9, 0), hfov = 70, aspect = 16 / 9, tilt = 0 } = {}) {
  const dir = { left: v3(0, 0, 1), right: v3(0, 0, -1), front: v3(1, 0, 0), back: v3(-1, 0, 0) }[view];
  const pos = v3(target.x + dir.x * dist, height, target.z + dir.z * dist);
  const fwd = nrm(v3(target.x - pos.x, target.y - pos.y + tilt, target.z - pos.z));
  const right = nrm(v3(-fwd.z, 0, fwd.x)), up = v3(right.y * fwd.z - right.z * fwd.y, right.z * fwd.x - right.x * fwd.z, right.x * fwd.y - right.y * fwd.x);
  const fx = 0.5 / Math.tan(deg(hfov) / 2);
  return { view, pos, fwd, right, up, fx, aspect };
}

// da scheletro nella stanza a landmark MediaPipe: img (0..1) e world (metri, centrato sulle anche, assi della fotocamera)
export function observe(J, cam, nf, o = {}) {
  const jit = o.jitter ?? 1, hideFar = o.hideFar ?? true;
  const img = [], w = [];
  const toCam = p => { const d = v3(p.x - cam.pos.x, p.y - cam.pos.y, p.z - cam.pos.z); return v3(dot(d, cam.right), -dot(d, cam.up), dot(d, cam.fwd)); };
  // lato lontano dalla fotocamera: nascosto se la vista è di lato
  const dL = toCam(J.Lsh).z, dR = toCam(J.Rsh).z, far = Math.abs(dL - dR) > 0.15 ? (dL > dR ? 'L' : 'R') : null;
  const hipC = mul(add(toCam(J.Lhip), toCam(J.Rhip)), 0.5);
  for (let i = 0; i < 33; i++) {
    const name = Object.keys(IDX).find(k => IDX[k] === i) || FILL[i] || 'nose';
    const p = J[name], c = toCam(p);
    const hidden = hideFar && far && name.startsWith(far);
    // gambe coperte o fuori inquadratura (iPad ai piedi della panca): punti spinti fuori dal fotogramma, visibilità bassa
    const occl = o.occlude && o.occlude.some(k => name.slice(1) === k);
    const distal = /wr|idx|an|heel|toe/.test(name);
    // rumore misurato sui video reali: 0,1–0,5% dell'altezza del corpo per i punti visibili, fino a 1,5% per quelli nascosti
    const sig = (hidden ? 0.004 : distal ? 0.0025 : 0.002) * jit;
    // x in larghezze del fotogramma, y in altezze
    let x = 0.5 + cam.fx * c.x / c.z, y = 0.5 + cam.fx * cam.aspect * c.y / c.z;
    x += nf.ar(i + 'x', sig, 0.7); y += nf.ar(i + 'y', sig, 0.7);
    if (hidden) { x += nf.ar(i + 'dx', 0.008 * jit, 0.98); y += nf.ar(i + 'dy', 0.008 * jit, 0.98); }
    // salto sporadico di un punto (errore tipico di MediaPipe)
    if (nf.rnd() < 0.003 * jit) { x += (nf.rnd() - 0.5) * 0.15; y += (nf.rnd() - 0.5) * 0.15; }
    if (occl) { y += 0.35 + nf.ar(i + 'oy', 0.05, 0.9); x += nf.ar(i + 'ox', 0.05, 0.9); }
    const visib = occl ? 0.05 + 0.2 * nf.rnd() : hidden ? 0.2 + 0.4 * nf.rnd() : 0.88 + 0.11 * nf.rnd();
    img.push({ x, y, z: 0, visibility: visib });
    // 3D: errori molto più grandi, soprattutto in profondità (sui video reali il 3D comprime gli angoli del gomito di ~40°)
    const wc = v3(c.x - hipC.x, c.y - hipC.y, c.z - hipC.z);
    const ws = (hidden ? 0.04 : distal ? 0.025 : 0.015) * jit;
    w.push({ x: wc.x + nf.ar(i + 'wx', ws, 0.85), y: wc.y + nf.ar(i + 'wy', ws, 0.85), z: wc.z * 0.6 + nf.ar(i + 'wz', ws * 2.5, 0.9), visibility: visib });
  }
  return { img, w };
}

// profilo di una ripetizione: riposo (rest) → punto lontano (a) → pausa (p) → ritorno (c)
const ease = u => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)));
export function phase(t, { a, p = 0, c, rest = 1 }) {
  const T = rest + a + p + c, x = t % T;
  if (x < rest) return 0;
  if (x < rest + a) return ease((x - rest) / a);
  if (x < rest + a + p) return 1;
  return 1 - ease((x - rest - a - p) / c);
}

// una serie completa: si entra in scena camminando (opzionale), si sta fermi, si fanno le ripetizioni, si resta fermi
// move(u, t, rep) → { pose, anchor, at }
export function film({ move, reps, prof, view, fps = 30, seed = 1, walkIn = 0, stillBefore = 2.5, after = 9, jitter = 1, camOpts = {}, occlude = null }) {
  const cam = camera(view, camOpts), nf = noiseField(seed * 7919 + reps), out = [];
  const T = (prof.rest ?? 1) + prof.a + (prof.p || 0) + prof.c;
  const t0 = walkIn + stillBefore, total = t0 + reps * T + after;
  for (let i = 0; i * (1 / fps) < total; i++) {
    const t = i / fps;
    let u = 0, rep = -1;
    if (t >= t0 && t < t0 + reps * T) { u = phase(t - t0, prof); rep = Math.floor((t - t0) / T); }
    const m = move(u, t, rep);
    let J = skeleton(m.pose);
    J = place(J, m.anchor, m.at);
    if (t < walkIn) { const k = 1 - t / walkIn; for (const p of Object.values(J)) p.x += k * 1.6; }
    out.push({ t, ...observe(J, cam, nf, { jitter, occlude }), J });
  }
  return out;
}
export const at = (x, y, z) => v3(x, y, z);
