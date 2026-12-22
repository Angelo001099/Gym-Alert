// node test/exercises.test.mjs
// Ogni esercizio della scheda (programma "Casa, torso-arti V-taper"), eseguito da un atleta virtuale in 3D:
// - esecuzione corretta: KENSEI deve contare esattamente le ripetizioni e non segnalare errori;
// - per ogni errore tipico (dalle indicazioni tecniche): KENSEI lo deve segnalare.
// Ripreso dalla vista indicata, da entrambi i lati quando è di lato, a 30 e a 15 fotogrammi al secondo.
import { SetTracker, FAMILIES, catalogFor } from '../js/engine.js';
const FAMILIES_ECC = ex => FAMILIES[catalogFor(ex.id).f].awayIsEcc;
import { film } from './athlete.mjs';
import { EX } from './moves.mjs';

const ARGS = process.argv.slice(2);
let fail = 0, pass = 0;
/* ---------- esecuzione ---------- */
const views = (v, ex) => ex && ex.views ? ex.views.flatMap(x => x === 'side' ? ['left', 'right'] : [x]) : v === 'side' ? ['left', 'right'] : [v];
const await_engine = await import('../js/engine.js');
function run(ex, F, view, fps, seed) {
  const prof = ex.prof;
  const frames = film({ move: (u, t, rep) => {
    const x = (t - 2.5) % (prof.rest + prof.a + prof.p + prof.c);
    return ex.move(u, F, x < 0 ? 0 : x, prof, rep);
  }, reps: ex.reps, prof, view, fps, seed, camOpts: view === 'front' || view === 'back' ? ex.cam || {} : {}, occlude: view === 'front' ? ex.occludeFront : null });
  const tr = new SetTracker({ id: ex.id, n: ex.id, t: ex.t, r: [ex.reps, ex.reps] });
  let set = null, armed = null, reps = 0, partials = 0;
  const trace = ARGS.includes('--trace');
  for (const f of frames) {
    for (const e of tr.frame(f.w, f.img, f.t)) {
      if (trace) console.log('   ', f.t.toFixed(2), e.type, e.rep ? (e.rep.from || '') + ' s ' + e.rep.s + ' f ' + e.rep.f + ' amp ' + (+e.rep.amp).toFixed(2) + ' ' + (e.rep.faults ? e.rep.faults.map(x => x.k).join(',') : '') : '', e.type === 'armed' ? e.view + ' ' + e.mode + ' ' + tr.lead : '');
      if (e.type === 'armed') armed = e;
      if (e.type === 'rep') reps++;
      if (e.type === 'partial') partials++;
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
    console.log('      voti', tr.reps.map(r => r.score).join(' '), '| serie', sm.score, '| bene:', sm.good.join(', '), '| correggi:', sm.fix, '| velocità persa', sm.vl);
    for (const r of tr.reps) {
      const W = frames.filter(f => f.t >= r.tStart - 0.3 && f.t <= r.tEnd + 0.3), p0 = pos(W[0]);
      const far = Math.max(...W.map(f => { const q = pos(f); return Math.hypot(q.x - p0.x, q.y - p0.y, q.z - p0.z); }));
      console.log('      rip', 'escursione', r.travel, 'cm (vera', Math.round(far * 100) + ')', 'v media', r.vMean, '(vera', (far / conc).toFixed(2) + ')', 'salita', r.conc, '(vera', conc + ')');
    }
  }
  return { set, armed, reps, partials, tr };
}
const only = ARGS[0];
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
    const want = ex.reps * (ex.touches || 1), ok = n === want && !extra.length;
    ok ? pass++ : fail++;
    const ef = ex.prof && (FAMILIES_ECC(ex) ? ex.prof.a : ex.prof.c);
    if (ARGS.includes('--tempo') && r.set) rows.push('        discesa misurata ' + r.set.ecc + '" (vera ' + ef + '"), salita ' + r.set.conc + '"' + (r.set.faults.some(f => f.k === 'ecc') ? ' → segnala "più lento in discesa"' : ''));
    rows.push((ok ? '  ok   ' : '  FAIL ') + view + ' ' + fps + 'fps: ' + n + '/' + want + ' rip' + (extra.length ? ', errori non attesi: ' + extra.join(' ') : '') + (r.armed ? ' (vista ' + r.armed.view + ', ' + r.armed.mode + ')' : ' (mai pronto)') + (r.partials ? ', parziali ' + r.partials : ''));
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
