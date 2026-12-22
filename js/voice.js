// KENSEI: comandi a voce con il riconoscimento vocale del browser (Web Speech API).
// Su iPad funziona in Safari (iPadOS 14.5 o successivi) con Siri e Dettatura attivi: l'audio passa dal servizio di Apple.
// Non è disponibile nelle web app aggiunte alla schermata Home: lì restano i bottoni.
// Ascolta una frase alla volta e riparte da solo (la modalità continua su iPad ha dei difetti noti).

// "62,5" resta un numero solo: la virgola diventa _
const strip = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/(\d)[.,](\d)/g, '$1_$2').replace(/[^a-z0-9+_ ]/g, ' ').replace(/\s+/g, ' ').trim();

// numeri a parole da zero a duecento: "cinquantadue", "sessantuno", "centodieci"
const WORDS = (() => {
  const u = ['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci', 'undici', 'dodici', 'tredici', 'quattordici', 'quindici', 'sedici', 'diciassette', 'diciotto', 'diciannove'], d = ['', '', 'venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta'], o = { una: 1, un: 1, nessuna: 0, nessuno: 0 };
  for (let n = 0; n <= 200; n++) { const c = n >= 200 ? 'duecento' : n >= 100 ? 'cento' : '', r = n % 100, t = d[Math.floor(r / 10)], k = r % 10; o[c + (r < 20 ? (r || !c ? u[r] : '') : (k === 1 || k === 8 ? t.slice(0, -1) : t) + (k ? u[k] : ''))] = n; }
  return o;
})();
const NUM = '(\\d+(?:_\\d+)?|' + Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|') + ')( e mezz[oa])?';
const num = (x, half) => (/^\d/.test(x) ? Number(x.replace('_', '.')) : WORDS[x]) + (half ? 0.5 : 0);

// frase → comando. Le parole sono intere: "via" non scatta dentro "avviamento".
export const COMMANDS = [
  ['plus', /(?:^|\s)(?:piu|\+) ?(?:uno|una|1)\b/],
  ['minus', /(?:^|\s)meno ?(?:uno|una|1)\b/],
  ['rir', new RegExp('\\b(?:riserva|rir|in canna|ne avevo(?: ancora)?|ne avrei fatte(?: ancora)?|ancora) ?(?:di |a )?' + NUM + '\\b')],
  ['fail', /\bcedimento\b/],
  ['kg', new RegExp('\\b(?:peso|carico) ?(?:di |a |da )?' + NUM + '\\b')],
  ['kg', new RegExp('\\b' + NUM + ' (?:chili|chilo|kg|chilogrammi)\\b')],
  ['reps', new RegExp('\\b(?:erano|ne ho fatte|ho fatto|fatte) ' + NUM + '\\b')],
  ['info', /\b(?:ripeti|quanto manca|che esercizio|cosa devo fare|a che punto)\b/],
  ['next', /\b(?:prossimo esercizio|cambia esercizio|salta esercizio)\b/],
  ['end', /\b(?:fine serie|fine|stop|basta|finito|ho finito)\b/],
  ['pause', /\b(?:pausa|aspetta)\b/],
  ['resume', /\b(?:riprendi|continua|ripartiamo)\b/],
  ['undo', /\b(?:annulla|cancella)\b/],
  ['go', /\b(?:via|vai|inizia|inizio|parti|partenza|conta|go)\b/]
];
// { cmd, val }: vince il comando detto per ultimo. asked: KENSEI ha appena chiesto la riserva, basta un numero da solo
export function parse(text, asked = false) {
  const s = strip(text || ''); if (!s) return null;
  let best = null;
  for (const [cmd, re] of COMMANDS) for (const m of s.matchAll(new RegExp(re.source, 'g'))) if (!best || m.index > best.pos) best = { cmd, pos: m.index, val: m[1] != null ? num(m[1], m[2]) : null };
  if (best) return best.cmd === 'fail' ? { cmd: 'rir', val: 0 } : { cmd: best.cmd, val: best.val };
  const m = asked && s.match(new RegExp('^(?:circa |forse |direi |altre )?' + NUM + '(?: ripetizioni)?$'));
  return m ? { cmd: 'rir', val: num(m[1], m[2]) } : null;
}
export const parseCommand = text => { const p = parse(text); return p && p.cmd; };

// tutti i comandi che compaiono in una frase (serve a riconoscere l'eco di quello che dice KENSEI)
export function commandsIn(text) { const s = strip(text || ''); return new Set(COMMANDS.filter(([, re]) => re.test(s)).map(([c]) => c === 'fail' ? 'rir' : c)); }

export function supported() { return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition); }
// web app aperta dalla schermata Home di iPad/iPhone: lì il riconoscimento non c'è
export function homeScreenApp() { return typeof navigator !== 'undefined' && (navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)); }

export function createListener({ lang = 'it-IT', onCommand, onState }) {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let askUntil = 0, pend = null, pendT = null;
  let rec = null, on = false, retry = 0, timer = null, fired = null, active = false, lastBegin = -1e9;
  // frasi di KENSEI ancora nell'aria: il microfono le sente, quindi i loro comandi non valgono
  let said = [];
  const state = s => { try { onState && onState(s); } catch (e) {} };
  const now = () => performance.now();
  function begin() {
    if (!on || !Rec) return;
    clearTimeout(timer); lastBegin = now();
    rec = new Rec();
    rec.lang = lang; rec.continuous = false; rec.interimResults = true; rec.maxAlternatives = 3;
    fired = null; pend = null; clearTimeout(pendT);
    const fire = (p, heard) => { pend = null; clearTimeout(pendT); try { onCommand(p.cmd, heard, p.val); } catch (x) {} try { rec.abort(); } catch (x) {} };
    rec.onstart = () => { active = true; retry = 0; state('ascolto'); };
    rec.onresult = e => {
      // mentre KENSEI parla il microfono sente anche lui: un comando che c'è nella sua frase è la sua eco e non vale;
      // gli altri sì (dici «pausa» mentre conta «tre»)
      said = said.filter(o => o.until > now());
      const echo = new Set(); for (const o of said) o.cmds.forEach(c => echo.add(c));
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        for (let a = 0; a < r.length; a++) {
          const heard = r[a].transcript, p = parse(heard, askUntil > now());
          if (!p || echo.has(p.cmd)) continue;
          // un numero arriva a pezzi ("peso 5", "peso 52"): aspetta la frase finita, o che non cambi per un attimo
          if (p.val != null && !r.isFinal) { pend = p; clearTimeout(pendT); pendT = setTimeout(() => { if (pend === p) { fired = i + ':' + p.cmd; fire(p, heard); } }, 900); return; }
          // un comando per frase: la stessa frase arriva più volte mentre la dici
          const key = i + ':' + p.cmd; if (fired === key) return;
          fired = key; fire(p, heard);
          return;
        }
      }
    };
    rec.onerror = e => {
      const err = e.error || '';
      if (err === 'not-allowed' || err === 'service-not-allowed') { on = false; state('negato'); return; }
      if (err === 'audio-capture') { on = false; state('nomic'); return; }
      if (err === 'network') { retry++; state('rete'); }
    };
    rec.onend = () => { active = false; if (pend) { const p = pend; pend = null; clearTimeout(pendT); try { onCommand(p.cmd, '', p.val); } catch (x) {} } if (!on) { state('spento'); return; } timer = setTimeout(begin, Math.min(5000, 250 * (1 + retry * retry))); };
    try { rec.start(); } catch (e) { timer = setTimeout(begin, 1000); }
  }
  return {
    // già acceso: riparte solo se l'ascolto si è fermato senza avvisare (succede tornando sulla pagina)
    start() { if (!Rec) { state('assente'); return false; } if (on && (active || now() - lastBegin < 3000)) return true; on = true; begin(); return true; },
    stop() { on = false; clearTimeout(timer); try { rec && rec.abort(); } catch (e) {} state('spento'); },
    get on() { return on; },
    // per un po' un numero detto da solo è la risposta alla domanda sulla riserva
    ask(ms = 12000) { askUntil = now() + ms; },
    // KENSEI sta per dire text: per ms millisecondi (stima) i comandi che contiene non valgono; done() quando ha finito davvero
    echo(text, ms) {
      const o = { cmds: commandsIn(text), until: now() + ms }; if (o.cmds.size) said.push(o);
      return { done() { o.until = Math.min(o.until, now() + 700); } };
    }
  };
}
