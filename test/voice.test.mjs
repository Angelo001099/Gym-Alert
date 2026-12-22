// node test/voice.test.mjs
import { parse, commandsIn } from '../js/voice.js';
let fail = 0; const ok = (t, cmd, val = null, asked) => { const p = parse(t, asked), good = cmd == null ? p == null : p && p.cmd === cmd && p.val === val; console.log((good ? '  ok   ' : '  FAIL ') + '«' + t + '» → ' + (p ? p.cmd + (p.val != null ? ' ' + p.val : '') : 'niente')); if (!good) fail++; };
ok('via', 'go'); ok('Ok, via!', 'go'); ok('avviamento', null); ok('fine serie', 'end'); ok('più uno', 'plus'); ok('meno una', 'minus'); ok('riprendi', 'resume'); ok('annulla', 'undo');
ok('peso cinquanta', 'kg', 50); ok('peso 62,5', 'kg', 62.5); ok('sessantadue chili e via', 'go'); ok('metto 48 kg', 'kg', 48); ok('peso ventotto e mezzo', 'kg', 28.5); ok('carico centodieci', 'kg', 110); ok('peso ventuno', 'kg', 21);
ok('riserva due', 'rir', 2); ok('RIR 1', 'rir', 1); ok('ne avevo ancora tre', 'rir', 3); ok('cedimento', 'rir', 0); ok('due', null); ok('due', 'rir', 2, true); ok('circa tre', 'rir', 3, true); ok('nessuna', 'rir', 0, true);
ok('erano otto', 'reps', 8); ok('ne ho fatte 12', 'reps', 12); ok('quanto manca?', 'info'); ok('prossimo esercizio', 'next'); ok('ciao come va', null); ok('due minuti fa ho bevuto', null, null, true);
const e = commandsIn('Recupero due minuti. Prossima serie: 50 chili. Quante ne avevi in riserva?'); if (!e.has('kg') || e.has('rir')) { fail++; console.log('  FAIL eco', [...e]); }
console.log(fail ? fail + ' test falliti' : 'Tutti i test passati'); process.exitCode = fail ? 1 : 0;
