// node test/engine.test.mjs
import { SetTracker, buildQueue, parseTempo, angle, FAMILIES, CATALOG, CHECKS, CHECK_NAMES, catalogFor } from '../js/engine.js';
import { series } from '../js/synth.js';

let fail = 0;
const ok = (c, msg) => { console.log((c ? '  ok   ' : '  FAIL ') + msg); if (!c) fail++; };
function run(ex, frames) {
  const tr = new SetTracker(ex); const ev = [];
  for (const f of frames) ev.push(...tr.frame(f.w, f.img, f.t));
  return { tr, ev, reps: ev.filter(e => e.type === 'rep'), end: ev.find(e => e.type === 'setEnd') };
}

console.log('Squat: 5 ripetizioni, discesa 2", salita 1", fino a 50°');
{
  const fr = series({ reps: 5, prof: { a: 2, p: 0.3, c: 1, rest: 1 }, map: u => ({ knee: 176 - u * 126, lean: 10 + u * 30, elbow: 40, arm: 160 }) });
  const r = run({ id: 'squat_bil', n: 'Squat', t: '2-0-X' }, fr);
  ok(r.reps.length === 5, 'ripetizioni contate: ' + r.reps.length);
  ok(r.end && r.end.set.reps === 5, 'fine serie riconosciuta con 5 ripetizioni');
  ok(r.end && Math.abs(r.end.set.ecc - 2) < 0.5, 'discesa media ' + (r.end && r.end.set.ecc) + '"');
  ok(r.end && !r.end.set.faults.some(f => f.k === 'depth'), 'profondità sotto il parallelo: nessun errore');
}

console.log('Squat alto (solo fino a 120°): segnala la profondità');
{
  const fr = series({ reps: 4, prof: { a: 1.6, c: 1, rest: 1 }, map: u => ({ knee: 176 - u * 56, lean: 10 + u * 15, elbow: 40, arm: 160 }) });
  const r = run({ id: 'squat_bil', n: 'Squat', t: '2-0-X' }, fr);
  ok(r.reps.length === 4, 'ripetizioni contate anche con ampiezza ridotta: ' + r.reps.length);
  ok(r.end && r.end.set.faults.some(f => f.k === 'depth'), 'errore di profondità segnalato');
}

console.log('Curl: 8 ripetizioni con discesa troppo veloce (0,6" su 2")');
{
  const fr = series({ reps: 8, prof: { a: 0.9, c: 0.6, rest: 0.5 }, map: u => ({ elbow: 160 - u * 110 }) });
  const r = run({ id: 'curl_ez', n: 'Curl bilanciere EZ', t: '2-0-1' }, fr);
  ok(r.reps.length === 8, 'ripetizioni contate: ' + r.reps.length);
  ok(r.end && r.end.set.faults.some(f => f.k === 'ecc'), 'discesa troppo veloce segnalata');
  ok(r.reps.some(e => e.cue && /lento/.test(e.cue)), 'correzione vocale "più lento in discesa"');
  ok(r.reps.filter(e => e.cue).length <= 2, 'la stessa correzione al massimo 2 volte per serie');
}

console.log('Curl con slancio del busto');
{
  const fr = series({ reps: 6, prof: { a: 1, c: 2, rest: 0.6 }, map: u => ({ elbow: 160 - u * 110, lean: -u * 22 }) });
  const r = run({ id: 'curl_ez', n: 'Curl', t: '2-0-1' }, fr);
  ok(r.reps.length === 6, 'ripetizioni contate: ' + r.reps.length);
  ok(r.end && r.end.set.faults.some(f => f.k === 'swing'), 'slancio del busto segnalato');
}

console.log('Alzate laterali: 12 ripetizioni');
{
  const fr = series({ reps: 12, prof: { a: 1, c: 1.8, rest: 0.4 }, map: u => ({ abd: 10 + u * 80 }) });
  const r = run({ id: 'alz_lat', n: 'Alzate laterali', t: '2-0-1' }, fr);
  ok(r.reps.length === 12, 'ripetizioni contate: ' + r.reps.length);
}

console.log('Stacco rumeno: ginocchia troppo piegate');
{
  const fr = series({ reps: 5, prof: { a: 2, c: 1.2, rest: 1 }, map: u => ({ knee: 175 - u * 60, lean: u * 75, elbow: 170 }) });
  const r = run({ id: 'rdl_bil', n: 'Stacco rumeno', t: '2-0-1' }, fr);
  ok(r.reps.length === 5, 'ripetizioni contate: ' + r.reps.length);
  ok(r.end && r.end.set.faults.some(f => f.k === 'knees'), 'ginocchia troppo piegate segnalate');
}

console.log('Velocità che cala: RIR stimato');
{
  // la salita rallenta da 0,7" a 2" (curl: la salita è la fase "lontana")
  const reps = 8, frames = [];
  let t = 0; const fps = 30;
  const tr = new SetTracker({ id: 'curl_ez', n: 'Curl', t: '2-0-1' });
  const { frame } = await import('../js/synth.js');
  const push = (e, dur) => { for (let i = 0; i < dur * fps; i++) { frames.push({ t, ...frame({ elbow: e(i / (dur * fps)) }, 0.003) }); t += 1 / fps; } };
  push(() => 160, 1.5);
  for (let k = 0; k < reps; k++) { const up = 0.7 + k * 0.2; push(u => 160 - 110 * (0.5 - 0.5 * Math.cos(Math.PI * u)), up); push(u => 50 + 110 * (0.5 - 0.5 * Math.cos(Math.PI * u)), 2); push(() => 160, 0.4); }
  push(() => 160, 9);
  const ev = []; for (const f of frames) ev.push(...tr.frame(f.w, f.img, f.t));
  const end = ev.find(e => e.type === 'setEnd');
  ok(end && end.set.reps === 8, 'ripetizioni: ' + (end && end.set.reps));
  ok(end && end.set.vl > 0.4 && end.set.rirEst <= 1, 'velocità persa ' + (end && end.set.vl) + ', RIR stimato ' + (end && end.set.rirEst));
}

console.log('Rematore a un braccio: 8 a sinistra, pausa di 6", 7 a destra');
{
  const { frame } = await import('../js/synth.js');
  const fps = 30, frames = []; let t = 0;
  const push = (fn, dur) => { for (let i = 0; i < dur * fps; i++) { frames.push({ t, ...frame(fn(i / (dur * fps)), 0.003) }); t += 1 / fps; } };
  const e = u => 160 - 85 * (0.5 - 0.5 * Math.cos(Math.PI * u));
  push(() => ({ lean: 60, arm: 0, elbow: 160 }), 1.5);
  for (let k = 0; k < 8; k++) { push(u => ({ lean: 60, elbow: e(u), right: { elbow: 160 } }), 1); push(u => ({ lean: 60, elbow: e(1 - u), right: { elbow: 160 } }), 1.5); push(() => ({ lean: 60, elbow: 160 }), 0.4); }
  push(() => ({ lean: 60, elbow: 160 }), 6);
  for (let k = 0; k < 7; k++) { push(u => ({ lean: 60, elbow: 160, right: { elbow: e(u) } }), 1); push(u => ({ lean: 60, elbow: 160, right: { elbow: e(1 - u) } }), 1.5); push(() => ({ lean: 60, elbow: 160 }), 0.4); }
  push(() => ({ lean: 60, elbow: 160 }), 9);
  const tr = new SetTracker({ id: 'rem_1b', n: 'Rematore a 1 braccio', t: '2-0-1' }); const ev = [];
  for (const f of frames) ev.push(...tr.frame(f.w, f.img, f.t));
  const ends = ev.filter(x => x.type === 'setEnd');
  ok(ends.length === 1, 'una serie sola, non due: ' + ends.length);
  ok(ends[0] && ends[0].set.sides.L === 8 && ends[0].set.sides.R === 7, 'per lato ' + JSON.stringify(ends[0] && ends[0].set.sides));
  ok(ends[0] && ends[0].set.reps === 7, 'registra il lato più debole: ' + (ends[0] && ends[0].set.reps));
}

console.log('Squat visto da entrambi i lati: nessun doppio conteggio');
{
  const fr = series({ reps: 6, prof: { a: 1.5, c: 1, rest: 0.8 }, map: u => ({ knee: 176 - u * 120, lean: 10 + u * 30, elbow: 40, arm: 160 }) });
  const r = run({ id: 'squat_bil', n: 'Squat', t: '2-0-X' }, fr);
  ok(r.end && r.end.set.reps === 6, 'ripetizioni ' + (r.end && r.end.set.reps));
}

console.log('Fermo davanti alla fotocamera, con tremolio e punti che saltano: nessuna ripetizione');
{
  const { frame } = await import('../js/synth.js');
  for (const ex of [{ id: 'squat_bil', n: 'Squat', t: '2-0-X' }, { id: 'curl_ez', n: 'Curl', t: '2-0-1' }, { id: 'alz_lat', n: 'Alzate', t: '2-0-1' }]) {
    const tr = new SetTracker(ex); let reps = 0;
    for (let i = 0; i < 30 * 60; i++) {
      const t = i / 30, f = frame({ knee: 176 + Math.sin(t * 7) * 2, elbow: 160 + Math.sin(t * 5) * 3, lean: 5 }, 0.012);
      // ogni 2,5 secondi un ginocchio o un gomito "salta" per un fotogramma, come fa MediaPipe con un punto coperto
      if (i % 75 === 0) { f.w[25].y += 0.3; f.w[13].x += 0.25; f.w[15].y -= 0.3; }
      reps += tr.frame(f.w, f.img, t).filter(e => e.type === 'rep').length;
    }
    ok(reps === 0, ex.n + ': ripetizioni contate stando fermo un minuto: ' + reps);
  }
}

console.log('Di lato: il braccio coperto "vaga" (succede con MediaPipe), quello visibile è fermo: nessuna ripetizione');
{
  const { frame } = await import('../js/synth.js');
  const tr = new SetTracker({ id: 'curl_ez', n: 'Curl', t: '2-0-1' }); let reps = 0;
  for (let i = 0; i < 30 * 60; i++) {
    const t = i / 30, f = frame({ elbow: 160, right: { elbow: 150 - 55 * (0.5 - 0.5 * Math.cos(t * 2.1)) } }, 0.004);
    for (const k of [12, 14, 16, 20, 24, 26, 28, 30, 32]) { f.img[k].visibility = 0.55; f.w[k].visibility = 0.55; }
    reps += tr.frame(f.w, f.img, t).filter(e => e.type === 'rep').length;
  }
  ok(reps === 0, 'ripetizioni contate in un minuto: ' + reps);
}

console.log('Cammino davanti alla fotocamera, mi sistemo, poi faccio 3 squat: contate solo le 3');
{
  const { frame } = await import('../js/synth.js');
  const tr = new SetTracker({ id: 'squat_bil', n: 'Squat', t: '2-0-X' }); const ev = []; let t = 0;
  const push = (fn, dur) => { for (let i = 0; i < dur * 30; i++) { const f = frame(fn(i / (dur * 30), t), 0.004); ev.push(...tr.frame(f.w, f.img, t)); t += 1 / 30; } };
  // entra camminando da sinistra: le ginocchia si piegano a turno fino a 115°
  push((u, tt) => ({ shiftX: -1.4 + u * 1.4, knee: 180 - 65 * Math.max(0, Math.sin(tt * 6)), right: { knee: 180 - 65 * Math.max(0, -Math.sin(tt * 6)) }, lean: 8 }), 5);
  // si sistema: piccoli aggiustamenti e un passo indietro
  push((u, tt) => ({ shiftX: u < 0.5 ? 0 : -0.15 * (u - 0.5) * 2, knee: 170 - 12 * Math.abs(Math.sin(tt * 3)), lean: 5 }), 3);
  push(() => ({ shiftX: -0.15, knee: 176, lean: 8 }), 2.5);
  const e = u => 176 - 126 * (0.5 - 0.5 * Math.cos(Math.PI * u));
  for (let k = 0; k < 3; k++) { push(u => ({ shiftX: -0.15, knee: e(u), lean: 10 + 30 * (1 - e(u) / 176) }), 2); push(u => ({ shiftX: -0.15, knee: e(1 - u), lean: 10 + 30 * (1 - e(1 - u) / 176) }), 1); push(() => ({ shiftX: -0.15, knee: 176, lean: 10 }), 1); }
  push(() => ({ shiftX: -0.15, knee: 176, lean: 8 }), 9);
  const reps = ev.filter(x => x.type === 'rep').length, end = ev.find(x => x.type === 'setEnd');
  ok(reps === 3, 'ripetizioni contate: ' + reps);
  ok(end && end.set.reps === 3, 'serie registrata con 3 ripetizioni');
  ok(ev.findIndex(x => x.type === 'armed') > -1, 'parte a contare solo dopo che sei fermo in posizione');
}

console.log('Superserie: ordine alternato');
{
  const q = buildQueue({ ex: [{ id: 'a', s: 2 }, { id: 'b', s: 3, ss: 1 }, { id: 'c', s: 3, ss: 2 }, { id: 'd', s: 1 }] });
  ok(q.map(x => x.exId).join('') === 'aabcbcbcd', 'coda ' + q.map(x => x.exId).join(''));
}

console.log('Tempo e catalogo');
ok(parseTempo('3-1-X').ecc === 3 && parseTempo('3-1-X').expl, 'parse 3-1-X');
ok(parseTempo('X').expl, 'parse X');
ok(Math.round(angle({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })) === 90, 'angolo 90°');
ok(Object.values(CATALOG).every(c => FAMILIES[c.f]), 'ogni esercizio del catalogo ha una famiglia');
ok(catalogFor('nuovo', 'Curl a martello').f === 'curl' && catalogFor('x', 'Leg curl seduto').f === 'legcurl' && catalogFor('x', 'Calf raise').f === 'calf', 'esercizio nuovo riconosciuto dal nome');
ok(Object.values(CATALOG).every(c => (c.checks || []).every(k => CHECKS[k] && CHECK_NAMES[k])), 'ogni controllo esiste e ha un nome leggibile');

console.log(fail ? '\n' + fail + ' test falliti' : '\nTutti i test passati');
process.exit(fail ? 1 : 0);
