// KENSEI: dal segnale di un movimento alle ripetizioni.
// Invece di decidere fotogramma per fotogramma, rilegge ogni volta tutta la serie: così una ripetizione si giudica
// rispetto alle altre (ampiezza e durata tipiche) e un punto che salta non ne crea una falsa.

const median = a => { if (!a.length) return NaN; const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
export { median };

/* ---------- un segnale nel tempo: grezzo → senza salti (Hampel) → liscio (regressione locale) ---------- */
export class Track {
  // sigma: ampiezza del filtro in secondi; floor: scarto sotto cui un valore non è mai considerato un salto
  constructor(sigma = 0.16, floor = 0) { Object.assign(this, { sigma, floor }); this.clear(); }
  clear() { this.T = []; this.V = []; this.W = []; this.H = []; this.X = []; }
  get n() { return this.T.length; }
  push(t, v, w) {
    const T = this.T, n = T.length;
    if (!Number.isFinite(v) || !(w > 0)) { v = n ? this.V[n - 1] : 0; w = 1e-4; }
    T.push(t); this.V.push(v); this.W.push(w); this.H.push(v); this.X.push(v);
    // cambiano solo i valori vicini al bordo destro: il resto è già definitivo
    const hw = 0.25; let i = n; while (i > 0 && t - T[i - 1] <= hw) i--;
    for (let k = i; k <= n; k++) this.H[k] = this._hampel(k, hw);
    let j = i; const r = 3 * this.sigma; while (j > 0 && t - T[j - 1] <= hw + r) j--;
    for (let k = j; k <= n; k++) this.X[k] = this._smooth(k, r);
  }
  _hampel(k, hw) {
    const { T, V, W } = this, a = [];
    for (let i = k; i >= 0 && T[k] - T[i] <= hw; i--) if (W[i] > 1e-3) a.push(V[i]);
    for (let i = k + 1; i < T.length && T[i] - T[k] <= hw; i++) if (W[i] > 1e-3) a.push(V[i]);
    if (a.length < 4) return V[k];
    const m = median(a), mad = median(a.map(x => Math.abs(x - m))) * 1.4826;
    return Math.abs(V[k] - m) > Math.max(3 * mad, this.floor) ? m : V[k];
  }
  _smooth(k, r) {
    const { T, H, W, sigma } = this, t = T[k]; let s0 = 0, s1 = 0, s2 = 0, y0 = 0, y1 = 0;
    const add = i => { const d = T[i] - t, g = W[i] * Math.exp(-0.5 * (d / sigma) ** 2); s0 += g; s1 += g * d; s2 += g * d * d; y0 += g * H[i]; y1 += g * d * H[i]; };
    for (let i = k; i >= 0 && t - T[i] <= r; i--) add(i);
    for (let i = k + 1; i < T.length && T[i] - t <= r; i++) add(i);
    if (s0 < 1e-6) return k ? this.X[k - 1] : H[k];
    const mean = y0 / s0, det = s0 * s2 - s1 * s1;
    // al bordo destro la retta locale toglie il ritardo; smorzata, perché amplifica il rumore
    if (det > 1e-9 * s0 * s0 && s2 / s0 > 1e-4) return mean + 0.7 * ((y0 * s2 - y1 * s1) / det - mean);
    return mean;
  }
  // indice del primo campione a partire da t
  at(t) { let a = 0, b = this.T.length; while (a < b) { const m = (a + b) >> 1; if (this.T[m] < t) a = m + 1; else b = m; } return a; }
}

/* ---------- massimi e minimi alternati, con un'ampiezza minima tra uno e l'altro ---------- */
export function pivots(U, i0, thr) {
  const out = []; let lo = i0, hi = i0, dir = 0;
  for (let i = i0 + 1; i < U.length; i++) {
    if (U[i] > U[hi]) hi = i; if (U[i] < U[lo]) lo = i;
    if (dir >= 0 && U[hi] - U[i] >= thr) { if (dir === 0 && lo < hi) out.push({ i: lo, k: -1 }); out.push({ i: hi, k: 1 }); dir = -1; lo = i; }
    else if (dir <= 0 && U[i] - U[lo] >= thr) { if (dir === 0 && hi < lo) out.push({ i: hi, k: 1 }); out.push({ i: lo, k: -1 }); dir = 1; hi = i; }
  }
  if (dir) out.push({ i: dir > 0 ? hi : lo, k: dir, open: true });
  return out;
}

/* ---------- ripetizioni: riposo → punto lontano → riposo ----------
   U: segnale normalizzato (0 = riposo atteso, 1 = punto lontano atteso), T: tempi, i0: da dove leggere
   mA: ampiezza minima di una ripetizione (in unità di U), minDur: durata minima tra due punti lontani */
export function findReps(U, T, i0, { mA, minDur = 0.8, full = 0.62 }) {
  if (U.length - i0 < 4) return { reps: [], partials: [], A: null };
  const cyc = piv => { const o = []; for (let j = 0; j < piv.length; j++) { if (piv[j].k !== 1) continue; const f = piv[j].i, r0 = j ? piv[j - 1].i : i0, nx = piv[j + 1];
    let r1 = nx ? nx.i : f; if (!nx) for (let q = f; q < U.length; q++) if (U[q] < U[r1]) r1 = q;
    const up = U[f] - U[r0], down = U[f] - U[r1];
    // inizio e fine vicini al movimento, non in mezzo alla pausa: conta dove eri, non dove sei andato dopo
    let a = f, b = f; while (a > r0 && U[a] > U[r0] + 0.1 * up) a--; while (b < r1 && U[b] > U[r1] + 0.1 * down) b++;
    o.push({ r0: a, f, r1: b, up, down, closed: !!(nx && !nx.open) }); } return o; };
  const typical = c => { const a = c.map(x => Math.min(x.up, x.down)).filter(x => x >= 0.7 * mA).sort((x, y) => x - y); if (!a.length) return { A: null, n: 0 }; const p80 = a[Math.floor(0.8 * (a.length - 1))], big = a.filter(x => x >= 0.55 * p80); return { A: median(big), n: big.length }; };
  let c = cyc(pivots(U, i0, 0.45 * mA)), ty = typical(c);
  if (ty.A != null && 0.35 * ty.A > 0.45 * mA) { c = cyc(pivots(U, i0, 0.35 * ty.A)); ty = typical(c); }
  // livello di riposo tipico: se dopo l'ultima ripetizione ti muovi ancora, la ripetizione finisce quando torni lì, non dopo
  if (ty.n >= 3) {
    const big = c.filter(x => Math.min(x.up, x.down) >= 0.6 * ty.A), L0 = median(big.flatMap(x => [U[x.f] - x.up, U[x.f] - x.down])) - 0.15 * ty.A;
    for (const x of c) {
      if (U[x.f] - x.up < L0 && U[x.f] - L0 > 0) { x.up = U[x.f] - L0; let a = x.f; while (a > x.r0 && U[a] > L0 + 0.1 * x.up) a--; x.r0 = a; }
      if (U[x.f] - x.down < L0 && U[x.f] - L0 > 0) { x.down = U[x.f] - L0; let b = x.f; while (b < x.r1 && U[b] > L0 + 0.1 * x.down) b++; x.r1 = b; }
    }
  }
  // con almeno tre ripetizioni simili vale la tua ampiezza, prima quella attesa per l'esercizio
  const need = ty.n >= 3 ? Math.max(0.9 * mA, 0.6 * ty.A) : Math.max(0.9 * mA, full);
  const reps = [], partials = [];
  for (const x of c) {
    // torna indietro di almeno il 70%: si può contare anche se non è ancora finita
    const lo = Math.min(x.up, x.down), hi = Math.max(x.up, x.down);
    if (ty.n >= 3 ? (x.closed ? lo : x.down >= 0.7 * x.up ? x.up : 0) >= need : hi >= need && lo >= 0.7 * hi && lo >= 0.8 * mA) reps.push(x);
    else if (x.closed && Math.min(x.up, x.down) >= Math.max(0.6 * mA, 0.3 * (ty.A || 1))) partials.push(x);
  }
  // due punti lontani troppo vicini: è la stessa ripetizione con un sobbalzo
  const gaps = reps.slice(1).map((x, i) => T[x.f] - T[reps[i].f]), gm = gaps.length >= 3 ? median(gaps) : null;
  const lim = gm ? Math.max(minDur, 0.4 * gm) : minDur;
  for (let i = 1; i < reps.length; i++) if (T[reps[i].f] - T[reps[i - 1].f] < lim) {
    const a = reps[i - 1], b = reps[i], keep = U[a.f] >= U[b.f] ? a : b;
    reps.splice(i - 1, 2, Object.assign({}, keep, { r0: a.r0, r1: b.r1, closed: b.closed, up: U[keep.f] - U[a.r0], down: U[keep.f] - U[b.r1] })); i--;
  }
  return { reps, partials, A: ty.A };
}

/* ---------- fasi: la rampa (partenza e arrivo dolci) che descrive meglio tutti i campioni ----------
   T, Y: campioni; ya, yb: livello prima e dopo. Restituisce [inizio, fine] del movimento */
export function fitRamp(T, Y, ya, yb) {
  const n = T.length; if (n < 4) return [T[0], T[n - 1]];
  const t0 = T[0], t1 = T[n - 1], d = yb - ya, cost = (a, b) => { let s = 0; for (let i = 0; i < n; i++) { const u = T[i] <= a ? 0 : T[i] >= b ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * (T[i] - a) / (b - a)); const e = Math.abs(Y[i] - ya - d * u); s += e; } return s; };
  let best = [t0, t1], bc = cost(t0, t1), step = (t1 - t0) / 10;
  for (let i = 0; i < 10; i++) for (let j = i + 1; j <= 10; j++) { const a = t0 + i * step, b = t0 + j * step, c = cost(a, b); if (c < bc) { bc = c; best = [a, b]; } }
  for (let k = 0; k < 3; k++) { step /= 2; const [a, b] = best; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const x = Math.max(t0, a + i * step), y = Math.min(t1, b + j * step); if (y - x < 0.05) continue; const c = cost(x, y); if (c < bc) { bc = c; best = [x, y]; } } }
  return best;
}
