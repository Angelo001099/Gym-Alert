// Scheletro sintetico visto di lato: genera i 33 punti di MediaPipe (world in metri, image 0..1)
// per provare il motore senza fotocamera. Usato dai test e dalla modalità demo della pagina.
const N = 33;
const blank = () => Array.from({ length: N }, () => ({ x: 0, y: 0, z: 0, visibility: 0.99 }));
const rad = d => d * Math.PI / 180;

// knee = angolo del ginocchio, hip = flessione del busto in avanti (gradi dalla verticale), elbow = angolo del gomito,
// arm = angolo del braccio dalla verticale verso l’avanti (0 = lungo il fianco, 180 = in alto), abd = abduzione laterale (alzate)
export function pose({ knee = 178, lean = 0, elbow = 165, arm = 0, abd = 0, heel = 0, armUp = false } = {}) {
  const g = Array.from({ length: N }, () => [0, 0]);
  // tibia in avanti per il 35% della flessione, coscia indietro per il 65%: a 60° la coscia è quasi orizzontale
  const bd = Math.min(38, (180 - knee) * 0.35), b = rad(bd), c = rad(180 - knee - bd);
  const A = [0, 0.08], K = [A[0] + 0.45 * Math.sin(b), A[1] + 0.45 * Math.cos(b)], H = [K[0] - 0.45 * Math.sin(c), K[1] + 0.45 * Math.cos(c)];
  const t = rad(lean), S = [H[0] + 0.52 * Math.sin(t), H[1] + 0.52 * Math.cos(t)];
  // braccio: parte dalla spalla, direzione "arm" rispetto al basso
  const a = rad(arm);
  const ab = rad(abd);
  const E = [S[0] + 0.3 * Math.sin(a) * Math.cos(ab), S[1] - 0.3 * Math.cos(a) * Math.cos(ab) + 0.3 * Math.sin(ab) * 0];
  // flessione del gomito: l’avambraccio ruota in avanti e in alto
  const fa = a + rad(180 - elbow);
  const W = [E[0] + 0.27 * Math.sin(fa), E[1] - 0.27 * Math.cos(fa)];
  const P = { sh: S, el: E, wr: W, idx: [W[0] + 0.08 * Math.sin(fa), W[1] - 0.08 * Math.cos(fa)], hip: H, kn: K, an: A, heel: [A[0] - 0.05, A[1] - 0.06 + heel], toe: [A[0] + 0.17, A[1] - 0.07] };
  return { P, nose: [S[0] + 0.12 * Math.sin(t), S[1] + 0.22], abd: ab };
}
// converte in world (origine tra le anche, y verso il basso) e image
export function frame(o, jitter = 0) {
  const w = blank(), img = blank();
  const base = pose(o), right = o.right ? pose(Object.assign({}, o, o.right)) : base;
  const { nose } = base;
  const r = () => (Math.random() - 0.5) * 2 * jitter;
  const put = (i, p, z) => { w[i] = { x: p[0] + r(), y: -(p[1] + r()), z, visibility: 0.99 }; };
  for (const [side, z] of [['L', -0.11], ['R', 0.11]]) {
    const ids = side === 'L' ? { sh: 11, el: 13, wr: 15, idx: 19, hip: 23, kn: 25, an: 27, heel: 29, toe: 31 } : { sh: 12, el: 14, wr: 16, idx: 20, hip: 24, kn: 26, an: 28, heel: 30, toe: 32 };
    const { P, abd } = side === 'R' ? right : base;
    for (const [k, i] of Object.entries(ids)) {
      let p = P[k], zz = z;
      // alzate laterali: braccio che si apre di lato (asse z)
      if (abd && (k === 'el' || k === 'wr' || k === 'idx')) {
        const L = k === 'el' ? 0.3 : k === 'wr' ? 0.57 : 0.65;
        p = [P.sh[0], P.sh[1] - L * Math.cos(abd)]; zz = z + Math.sign(z) * L * Math.sin(abd);
      }
      put(i, p, zz);
    }
  }
  put(0, nose, 0);
  // immagine 16:9: 2,6 m di campo verticale, piedi fermi a terra come in una ripresa vera (o.shiftX sposta tutto il corpo)
  const sx = o.shiftX || 0;
  for (let i = 0; i < N; i++) img[i] = { x: 0.5 + (w[i].x + sx) / (2.6 * 16 / 9), y: 0.92 + w[i].y / 2.6, z: 0, visibility: 0.99 };
  // world: origine tra le anche
  const hx = (w[23].x + w[24].x) / 2, hy = (w[23].y + w[24].y) / 2;
  for (const p of w) { p.x -= hx; p.y -= hy; }
  return { w, img };
}
// profilo di una ripetizione: riposo → lontano (durata a) → pausa (p) → ritorno (c)
export function repProfile(t, { a, p = 0, c, rest = 1 }) {
  const T = rest + a + p + c, x = t % T;
  if (x < rest) return 0;
  if (x < rest + a) return ease((x - rest) / a);
  if (x < rest + a + p) return 1;
  return 1 - ease((x - rest - a - p) / c);
}
const ease = u => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)));
// genera una serie: fn(u) → opzioni della posa, u = 0 riposo, 1 punto lontano
export function series({ reps, prof, map, fps = 30, after = 9, jitter = 0.004, before = 1.5 }) {
  const T = (prof.rest ?? 1) + prof.a + (prof.p || 0) + prof.c, out = [];
  const total = before + reps * T + after;
  for (let i = 0; i * (1 / fps) < total; i++) {
    const t = i / fps; let u = 0;
    if (t >= before && t < before + reps * T) u = repProfile(t - before, prof);
    out.push({ t, ...frame(map(u, t), jitter) });
  }
  return out;
}
