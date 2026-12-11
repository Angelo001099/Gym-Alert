// KENSEI: comandi a voce con il riconoscimento vocale del browser (Web Speech API).
// Su iPad funziona in Safari (iPadOS 14.5 o successivi) con Siri e Dettatura attivi: l'audio passa dal servizio di Apple.
// Non è disponibile nelle web app aggiunte alla schermata Home: lì restano i bottoni.
// Ascolta una frase alla volta e riparte da solo (la modalità continua su iPad ha dei difetti noti).

const strip = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9+ ]/g, ' ').replace(/\s+/g, ' ').trim();

// frase → comando. Le parole sono intere: "via" non scatta dentro "avviamento".
export const COMMANDS = [
  ['plus', /(?:^|\s)(piu|\+) ?(uno|1)\b/],
  ['minus', /(?:^|\s)(meno|-) ?(uno|1)\b/],
  ['end', /\b(fine serie|fine|stop|basta|finito|ho finito)\b/],
  ['pause', /\b(pausa|aspetta)\b/],
  ['resume', /\b(riprendi|continua|ripartiamo)\b/],
  ['undo', /\b(annulla|cancella)\b/],
  ['go', /\b(via|vai|inizia|inizio|parti|partenza|conta|go)\b/]
];
export function parseCommand(text) {
  const s = strip(text || '');
  if (!s) return null;
  // "riprendi" prima di "via" se li dici insieme; vince il comando più a destra (l'ultima cosa detta)
  let best = null;
  for (const [cmd, re] of COMMANDS) {
    const all = [...s.matchAll(new RegExp(re.source, 'g'))];
    if (all.length) { const pos = all[all.length - 1].index; if (!best || pos > best.pos) best = { cmd, pos }; }
  }
  return best && best.cmd;
}

// tutti i comandi che compaiono in una frase (serve a riconoscere l'eco di quello che dice KENSEI)
export function commandsIn(text) { const s = strip(text || ''); return new Set(COMMANDS.filter(([, re]) => re.test(s)).map(([c]) => c)); }

export function supported() { return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition); }
// web app aperta dalla schermata Home di iPad/iPhone: lì il riconoscimento non c'è
export function homeScreenApp() { return typeof navigator !== 'undefined' && (navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)); }

export function createListener({ lang = 'it-IT', onCommand, onState }) {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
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
    fired = null;
    rec.onstart = () => { active = true; retry = 0; state('ascolto'); };
    rec.onresult = e => {
      // mentre KENSEI parla il microfono sente anche lui: un comando che c'è nella sua frase è la sua eco e non vale;
      // gli altri sì (dici «pausa» mentre conta «tre»)
      said = said.filter(o => o.until > now());
      const echo = new Set(); for (const o of said) o.cmds.forEach(c => echo.add(c));
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        for (let a = 0; a < r.length; a++) {
          const cmd = parseCommand(r[a].transcript);
          if (!cmd || echo.has(cmd)) continue;
          // un comando per frase: la stessa frase arriva più volte mentre la dici
          const key = i + ':' + cmd; if (fired === key) return;
          fired = key;
          try { onCommand(cmd, r[a].transcript); } catch (x) {}
          try { rec.abort(); } catch (x) {}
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
    rec.onend = () => { active = false; if (!on) { state('spento'); return; } timer = setTimeout(begin, Math.min(5000, 250 * (1 + retry * retry))); };
    try { rec.start(); } catch (e) { timer = setTimeout(begin, 1000); }
  }
  return {
    // già acceso: riparte solo se l'ascolto si è fermato senza avvisare (succede tornando sulla pagina)
    start() { if (!Rec) { state('assente'); return false; } if (on && (active || now() - lastBegin < 3000)) return true; on = true; begin(); return true; },
    stop() { on = false; clearTimeout(timer); try { rec && rec.abort(); } catch (e) {} state('spento'); },
    get on() { return on; },
    // non ascoltare per ms millisecondi (KENSEI sta per parlare)
    // KENSEI sta per dire text: per ms millisecondi (stima) i comandi che contiene non valgono; done() quando ha finito davvero
    echo(text, ms) {
      const o = { cmds: commandsIn(text), until: now() + ms }; if (o.cmds.size) said.push(o);
      return { done() { o.until = Math.min(o.until, now() + 700); } };
    }
  };
}
