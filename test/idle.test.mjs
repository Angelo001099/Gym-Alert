// node test/idle.test.mjs
// Tra una serie e l'altra: cammini, ti chini a cambiare i dischi, bevi, ti sistemi. KENSEI non deve registrare serie che non hai fatto.
import { SetTracker, catalogFor, FAMILIES } from '../js/engine.js';
import { EX } from './moves.mjs';
import { skeleton, place, camera, observe, noiseField } from './athlete.mjs';
const e = u => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u))), up = (x, d) => x < d ? e(x / d) : 1;
let sets = 0, reps = 0, min = 0; const bad = {};
for (const ex of EX) {
  const cfg = catalogFor(ex.id, ex.id); if (FAMILIES[cfg.f].timeOnly) continue;
  for (const seed of [1, 2, 3]) {
    const nf = noiseField(seed * 7717 + 3), R = nf.rnd, v0 = ex.view || ex.views[0], view = v0 === 'side' ? 'left' : v0, cam = camera(view, {}), tr = new SetTracker({ id: ex.id, n: ex.id, t: ex.t, r: [8, 12] });
    // copione: gesti a caso per 90 secondi
    let t = 0, x = 0, end = 0, act = null;
    for (; t < 90; t += 1 / 20) {
      if (t >= end) { x = act && act.x1 != null ? act.x1 : x; act = { k: ['fermo', 'cammina', 'chinati', 'bevi', 'braccia', 'mezzo'][Math.floor(R() * 6)], t0: t, d: 1.5 + 3 * R(), x0: x }; act.x1 = act.k === 'cammina' ? -0.8 + 1.6 * R() : x; end = t + act.d; }
      const u = (t - act.t0) / act.d, hump = u < 0.4 ? up(u, 0.4) : u < 0.6 ? 1 : 1 - up(u - 0.6, 0.4), px = act.x0 + (act.x1 - act.x0) * e(u), g = Math.sin(t * 6);
      const p = act.k === 'cammina' ? { pitch: 4, L: { hip: 25 * g, knee: 25 + 20 * Math.max(0, -g), sh: -18 * g, elbow: 25 }, R: { hip: -25 * g, knee: 25 + 20 * Math.max(0, g), sh: 18 * g, elbow: 25 } } : act.k === 'chinati' ? { pitch: 65 * hump, hip: 88 * hump, knee: 45 * hump, sh: 62 * hump, elbow: 8 } : act.k === 'bevi' ? { pitch: 0, R: { sh: 40 * hump, elbow: 15 + 115 * hump }, elbow: 15 } : act.k === 'braccia' ? { pitch: 0, sh: 60 * hump, shAbd: 50 * hump, elbow: 20 } : act.k === 'mezzo' ? { pitch: 12 * hump, hip: 30 * hump, knee: 28 * hump, sh: 10, elbow: 20 } : { pitch: 2, sh: 8, elbow: 15 };
      const o = observe(place(skeleton(p), ['Ltoe', 'Rtoe'], { x: 0.12 + px, y: 0.02, z: 0 }), cam, nf, { jitter: 1.6 });
      for (const v of tr.frame(o.w, o.img, t)) if (v.type === 'setEnd') { sets++; reps += v.set.reps; (bad[ex.id] = bad[ex.id] || []).push(v.set.reps); tr.reset(); }
    }
    min += 1.5;
  }
}
console.log('serie inventate: ' + sets + ' in ' + min + ' minuti di pause (' + reps + ' ripetizioni)', process.argv.includes('-v') ? bad : '');
process.exitCode = sets > min / 10 ? 1 : 0;
