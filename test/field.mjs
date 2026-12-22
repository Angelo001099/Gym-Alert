// Una serie ripresa come in una seduta vera, non come in laboratorio. Le condizioni sono tarate sulla registrazione
// dell'11 dicembre 2026 (28 serie, iPad appoggiato in casa): pochi fotogrammi e irregolari, punti coperti da bilanciere,
// dischi e panca, lati scambiati, fotocamera storta, ampiezza e ritmo che cambiano da una ripetizione all'altra,
// attesa breve prima di partire e movimenti prima e dopo la serie (prendere e posare il peso, sedersi, camminare).
import { skeleton, place, camera, observe, noiseField } from './athlete.mjs';

const ease = u => { u = Math.min(1, Math.max(0, u)); return 0.5 - 0.5 * Math.cos(Math.PI * u); };
const rotAbout = (J, ang, c) => { const co = Math.cos(ang), si = Math.sin(ang), o = {}; for (const [k, p] of Object.entries(J)) { const x = p.x - c.x, z = p.z - c.z; o[k] = { x: c.x + x * co + z * si, y: p.y, z: c.z - x * si + z * co }; } return o; };
const blend = (A, B, k) => { const o = {}; for (const n of Object.keys(A)) o[n] = { x: A[n].x + (B[n].x - A[n].x) * k, y: A[n].y + (B[n].y - A[n].y) * k, z: A[n].z + (B[n].z - A[n].z) * k }; return o; };
// in piedi, e piegato a prendere o posare il peso
const STAND = skeleton({ pitch: 2, sh: 8, elbow: 15 }), BEND = skeleton({ pitch: 62, hip: 85, knee: 42, sh: 62, elbow: 8 });
const FOOT = { x: 0.12, y: 0.02, z: 0 };
const stand = dx => place(STAND, ['Ltoe', 'Rtoe'], { ...FOOT, x: FOOT.x + dx }), bend = () => place(BEND, ['Ltoe', 'Rtoe'], FOOT);
const PAIRS = [['sh', 11, 12], ['el', 13, 14], ['wr', 15, 16], ['idx', 19, 20], ['hip', 23, 24], ['kn', 25, 26], ['an', 27, 28], ['heel', 29, 30], ['toe', 31, 32]];

// hard: quanto sono difficili le condizioni (0 = laboratorio, 1 = come l'11 dicembre)
export function fieldFilm(ex, view, seed, { hard = 1, reps = ex.reps } = {}) {
  const nf = noiseField(seed * 104729 + 17), R = nf.rnd, G = nf.gauss;
  const expl = /^X$/.test(ex.t), P = ex.prof;
  const fps = 30 - hard * (8 + 10 * R());
  const cam = camera(view, Object.assign({}, view === 'front' || view === 'back' ? ex.cam || {} : {}));
  const yaw = hard * (R() - 0.5) * 50 * Math.PI / 180;
  // copione della serie: ogni ripetizione con la sua ampiezza e i suoi tempi
  const plan = []; let t = 1 + 1.5 * R();
  const setup = t; t += 1.6; const hold = 0.7 + 2.2 * R(); const start = t + hold; t = start;
  const speed = expl ? 1 : 1 - hard * 0.35 * R();
  for (let i = 0; i < reps; i++) {
    const fat = 1 + hard * 0.7 * Math.max(0, i / reps - 0.4), k = Math.min(1.05, Math.max(0.86, 1 + hard * 0.05 * G()));
    const a = P.a * speed * Math.exp(hard * 0.14 * G()), c = P.c * speed * Math.exp(hard * 0.14 * G());
    const eccFirst = ex.eccFirst, aa = eccFirst ? a : a * fat, cc = eccFirst ? c * fat : c;
    const far = (P.p || 0) + hard * 0.25 * R(), rest = i ? (P.rest || 0.4) * (0.5 + R()) + hard * (R() < 0.25 ? 1.8 * R() : 0) : 0;
    const t0 = t + rest; plan.push({ t0, a: aa, p: far, c: cc, k }); t = t0 + aa + far + cc;
  }
  const end = t, leave = end + 0.5 + 0.9 * R(), total = leave + 1.6 + 2.5 + 8;
  // punti coperti a tratti (bilanciere, dischi, panca): di solito gomito, polso, caviglia o anca
  const occ = [], cand = ['el', 'wr', 'wr', 'an', 'hip', 'kn'];
  for (let i = 0; i < Math.round(hard * total * 0.22); i++) occ.push({ j: cand[Math.floor(R() * cand.length)], t0: R() * total, d: 0.2 + 0.9 * R(), side: R() < 0.5 ? 0 : 1 });
  const swaps = []; for (let i = 0; i < Math.round(hard * total * 0.05); i++) swaps.push({ t0: R() * total, d: 0.08 + 0.3 * R() });
  const bodyAt = tt => {
    let u = 0, rep = -1;
    for (let i = 0; i < plan.length; i++) { const r = plan[i], x = tt - r.t0; if (x >= 0 && x < r.a + r.p + r.c) { u = r.k * (x < r.a ? ease(x / r.a) : x < r.a + r.p ? 1 : 1 - ease((x - r.a - r.p) / r.c)); rep = i; } }
    const m = ex.move(u, {}, rep >= 0 ? tt - plan[rep].t0 + (P.rest || 0) : 0, P, rep);
    return place(skeleton(m.pose), m.anchor, m.at);
  };
  const out = []; let tt = 0, frozen = null;
  while (tt < total) {
    let J;
    if (tt < setup) J = tt < setup * 0.5 ? stand(1.4 * (1 - 2 * tt / setup)) : blend(stand(0), bend(), ease((tt / setup - 0.5) * 2));
    else if (tt < setup + 1.6) J = blend(bend(), bodyAt(start - 0.01), ease((tt - setup) / 1.6));
    else if (tt < leave) J = bodyAt(tt);
    else if (tt < leave + 1.3) J = blend(bodyAt(leave), bend(), ease((tt - leave) / 1.3));
    else if (tt < leave + 2.3) J = blend(bend(), stand(0), ease((tt - leave - 1.3) / 1));
    else J = stand(Math.min(1.9, (tt - leave - 2.3) * 0.8));
    J = rotAbout(J, yaw, { x: 0, z: 0 });
    // piccoli movimenti del corpo
    const sway = hard * 0.012; const sx = nf.ar('sx', sway, 0.97), sz = nf.ar('sz', sway, 0.97); for (const p of Object.values(J)) { p.x += sx; p.z += sz; }
    const o = observe(J, cam, nf, { jitter: 1 + hard * 1.2, occlude: view === 'front' ? ex.occludeFront : null });
    for (const q of occ) if (tt >= q.t0 && tt < q.t0 + q.d) {
      const pr = PAIRS.find(x => x[0] === q.j), i = pr[1 + q.side], key = 'o' + occ.indexOf(q);
      const ex_ = nf.ar(key + 'x', 0.028 * hard, 0.85), ey = nf.ar(key + 'y', 0.04 * hard, 0.85);
      o.img[i].x += ex_; o.img[i].y += ey; o.img[i].visibility = Math.min(o.img[i].visibility, 0.35 + 0.45 * R());
      o.w[i].x += ex_ * 3; o.w[i].y += ey * 2; o.w[i].visibility = o.img[i].visibility;
    }
    if (swaps.some(q => tt >= q.t0 && tt < q.t0 + q.d)) for (const [, a, b] of PAIRS) { [o.img[a], o.img[b]] = [o.img[b], o.img[a]]; [o.w[a], o.w[b]] = [o.w[b], o.w[a]]; }
    // fotogrammi persi: per un attimo MediaPipe non ti trova
    if (R() < 0.004 * hard) frozen = tt + 0.15 + 0.3 * R();
    out.push(frozen && tt < frozen ? { t: tt, w: null, img: null } : { t: tt, ...o });
    tt += (1 / fps) * (1 + hard * 0.35 * (R() - 0.5)) + (R() < 0.01 * hard ? 0.12 : 0);
  }
  const mean = f => plan.reduce((s, r) => s + f(r), 0) / plan.length;
  return { frames: out, truth: { reps, start, end, a: mean(r => r.a), c: mean(r => r.c), plan }, fps, yaw: yaw * 180 / Math.PI, expl };
}
