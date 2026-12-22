// node test/replay.mjs traccia.txt [altre.txt ...] [--live=seduta.txt] [--engine=/percorso/engine.js]
// Rilegge con il motore le serie registrate dall'iPad (cartella /tracce su Dropbox: solo i punti del corpo) e confronta il conteggio con quello corretto da te
import fs from 'node:fs';
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a && a.split('=')[1]; };
const { SetTracker } = await import(arg('engine') || '../js/engine.js');
const live = arg('live') ? JSON.parse(fs.readFileSync(arg('live'), 'utf8')).sets : [];
let ok = 0, n = 0;
for (const f of process.argv.slice(2).filter(x => !x.startsWith('--'))) {
  const T = JSON.parse(fs.readFileSync(f, 'utf8')), P = T.pts.length, set = live.find(s => s.id === T.set), want = set ? (set.parts ? set.parts[0] : set.reps) : T.reps;
  const tr = new SetTracker({ id: T.ex, n: T.n, t: T.t, r: T.r, side: T.side }, { aspect: T.aspect, height: (T.height || 175) / 100 }); let end = null, t = 0;
  for (const r of T.f) {
    t = r[0] / 1000; if (r.length < 2) { for (const e of tr.frame(null, null, t)) if (e.type === 'setEnd') end = e.set; if (end) break; continue; }
    const img = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0 })), w = img.map(p => ({ ...p }));
    T.pts.forEach((i, k) => { const o = 1 + k * 6; img[i] = { x: r[o] / 1e4, y: r[o + 1] / 1e4, z: 0, visibility: r[o + 2] / 100 }; w[i] = { x: r[o + 3] / 1e3, y: r[o + 4] / 1e3, z: r[o + 5] / 1e3, visibility: r[o + 2] / 100 }; });
    for (const e of tr.frame(w, img, t)) if (e.type === 'setEnd') end = e.set; if (end) break;
  }
  const s = end || (tr.reps.length ? tr.summary(t, 'fine') : null), got = s ? s.reps : 0; n++; if (got === want) ok++;
  console.log((got === want ? '  ok   ' : '  NO   ') + T.ex.padEnd(16) + got + '/' + want + (s && s.quality ? '  ' + s.quality.level + ' ' + s.quality.fps + ' fps  discesa ' + s.ecc + '"  ' + s.faults.map(x => x.k + '×' + x.n).join(' ') : ''));
}
console.log(ok + ' serie giuste su ' + n);
