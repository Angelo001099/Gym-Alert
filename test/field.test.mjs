// node test/field.test.mjs [id] [--seeds=6] [--from=1] [--hard=1] [--min=90] [--engine=/percorso/engine.js] [-v]
// Serie riprese come in una seduta vera (vedi field.mjs): quante ne conta giuste KENSEI da solo?
import { EX } from './moves.mjs';
import { fieldFilm } from './field.mjs';
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const E = await import(arg('engine', '../js/engine.js'));
const only = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : null, V = process.argv.includes('-v');
const from = Number(arg('from', 1)), seeds = from - 1 + Number(arg('seeds', 6)), hard = Number(arg('hard', 1)), MIN = Number(arg('min', 0));
const viewsOf = ex => ex.views ? ex.views.map(x => x === 'side' ? 'left' : x) : [ex.view === 'side' ? 'left' : ex.view];
let ok = 0, near = 0, missed = 0, tot = 0; const per = {}, eccErr = [], falseEcc = { n: 0, of: 0 }, vlErr = [];
for (const ex of EX) {
  if (only && ex.id !== only) continue;
  const cfg = E.catalogFor(ex.id, ex.id), fam = E.FAMILIES[cfg.f]; ex.eccFirst = !!fam.awayIsEcc;
  for (let s = from; s <= seeds; s++) {
    const vs = viewsOf(ex), view = vs[s % vs.length], reps = ex.side || cfg.side ? ex.reps : 6 + (s * 5) % 7;
    const F = fieldFilm(ex, view, s, { hard, reps });
    const tr = new E.SetTracker({ id: ex.id, n: ex.id, t: ex.t, r: [reps, reps] }, { idleEnd: 7 });
    let set = null;
    for (const f of F.frames) { for (const e of tr.frame(f.w, f.img, f.t)) if (e.type === 'setEnd' && !set) set = e.set; if (set) break; }
    if (!set && tr.reps.length) set = tr.summary(F.frames[F.frames.length - 1].t, 'fine');
    const n = (set ? set.reps : 0) / (ex.touches || 1), p = per[ex.label || ex.id] || (per[ex.label || ex.id] = { ok: 0, n: 0, d: [] });
    tot++; p.n++; p.d.push(n - reps); if (n === reps) { ok++; p.ok++; } if (Math.abs(n - reps) <= 1) near++; if (!n) missed++;
    if (set && set.ecc != null && !F.expl) { const te = ex.eccFirst ? F.truth.a : F.truth.c; eccErr.push(set.ecc / te - 1); falseEcc.of++; if (te >= 1.2 && set.faults.some(f => f.k === 'ecc')) falseEcc.n++; }
    if (V) console.log('  ', ex.id, view, 'seme', s, n + '/' + reps, 'fps', F.fps.toFixed(0), 'yaw', F.yaw.toFixed(0), set ? 'ecc ' + set.ecc + ' (vera ' + (ex.eccFirst ? F.truth.a : F.truth.c).toFixed(1) + ') vl ' + set.vl + ' q ' + (set.quality ? set.quality.level : '-') + ' ' + set.faults.map(f => f.k + '×' + f.n).join(' ') : 'mai partita');
  }
}
if (!only) for (const [k, p] of Object.entries(per)) if (p.ok < p.n) console.log(k.padEnd(28), p.ok + '/' + p.n, 'scarti', p.d.join(' '));
const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : NaN; };
console.log('\nserie contate giuste ' + ok + '/' + tot + ' (' + Math.round(100 * ok / tot) + '%), entro 1 ' + Math.round(100 * near / tot) + '%, mai partite ' + missed
  + ' | discesa misurata: errore mediano ' + Math.round(100 * med(eccErr)) + '%, "più lento in discesa" a torto ' + falseEcc.n + '/' + falseEcc.of);
if (MIN && 100 * ok / tot < MIN) process.exitCode = 1;
