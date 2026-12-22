# KENSEI

Allenatore in tempo reale per iPad: segue il corpo con la fotocamera, conta da solo ripetizioni e serie, misura discesa, salita e recupero, ti corregge a voce e manda ogni serie al **Quaderno di allenamento**.

Pagina: https://angelo001099.github.io/Gym-Alert/

## Come funziona

- **Tracciamento**: [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) (33 punti del corpo), eseguito nel browser. Il video non lascia mai l’iPad.
- **Motore** (`js/engine.js`, `js/segment.js`): per ogni esercizio del Quaderno sa quale movimento seguire (ginocchio, anca, gomito, altezza del polso…). Non decide fotogramma per fotogramma: a ogni passo rilegge tutta la serie, la liscia, e tiene come ripetizioni i movimenti simili tra loro per ampiezza, durata e posizione. Così prendere e posare il peso, alzarsi dalla panca o un punto che salta non diventano ripetizioni, e se ti vede tardi recupera quelle già fatte. Se il numero cambia lo corregge sullo schermo, ma a voce non torna mai indietro.
- **Se non sei girato nel verso giusto** conta lo stesso, guardando quanto i punti salgono e scendono, ma non giudica l'ampiezza.
- **Quanto si fida**: a fine serie la misura è buona, discreta o scarsa (pochi fotogrammi, punti coperti o che tremano). Se è scarsa lo dice e non dà voto, errori né velocità.
- **Riscaldamento e avvicinamenti**: il Quaderno manda anche il riscaldamento generale e le serie di avvicinamento; KENSEI le guida (carico, ripetizioni, recupero breve) ma non le registra come serie di lavoro.
- **Voto da 0 a 100 per ogni ripetizione**: 100 meno 15 punti per ogni errore e 6 per ogni difetto, meno fino a 10 se l'ampiezza è più corta della tua migliore e fino a 7 se scendi più veloce del ritmo. A fine serie: le due cose fatte bene (i controlli superati in almeno 8 ripetizioni su 10) e la correzione che aiuta di più.
- **Velocità ed escursione del bilanciere**: dalla tua altezza (Impostazioni) KENSEI trasforma i punti dell'immagine in centimetri, con le proporzioni medie del corpo (Drillis e Contini). Per ogni ripetizione: escursione in cm e velocità media in m/s; nei salti, l'altezza in cm. Il punto seguito è il polso (bilanciere e manubri), le spalle (squat, trazioni, piegamenti, dip) o il bacino (hip thrust).
- **Riserva (RIR)**: la dici tu, a voce o con un tocco nel recupero. Sopra il 20% di velocità persa KENSEI aggiunge la sua stima, ma nel Quaderno finisce solo quello che hai detto tu.
- **Velocità in calo**: negli esercizi esplosivi avvisa quando hai perso il 20% di velocità; nei fondamentali quando la stima scende sotto la riserva prevista.
- **L'altra volta**: legge le sedute passate da Dropbox, mostra peso e ripetizioni della stessa serie, avvisa quando le superi e quando fai un record (massimale stimato con la formula di Epley, dopo almeno due sedute).
- **Mini-serie** (cluster, rest-pause, myo-rep): se riprendi lo stesso esercizio entro 30 secondi, o dici «continua», le ripetizioni si aggiungono alla serie appena finita.
- **Prove a tempo** (sospensione, plank): conto alla rovescia, tempo a voce ogni 10 secondi, stop automatico quando lasci la posizione; a un lato fa cambiare lato da solo.
- **Se qualcosa si blocca**: fotocamera e tracciamento ripartono da soli; dopo il primo uso la pagina si apre anche senza rete (`sw.js`).
- **Sul video, dal vivo**: le linee del movimento che conta diventano verdi, gialle o rosse secondo l'ultima ripetizione; l'angolo sull'articolazione; il percorso del bilanciere a puntini negli ultimi 4 secondi; un «fantasma» tratteggiato che mostra fin dove deve arrivare il segmento che si muove, negli esercizi in cui l'altro resta fermo: curl, estensioni dei tricipiti, leg extension, leg curl, alzate laterali (diventa verde quando ci arrivi); la velocità adesso e i voti delle ripetizioni già fatte.
- **Nel recupero**: il confronto con l'altra volta, la riserva, e una riga per ripetizione con voto, m/s, quanto sei sotto la più veloce, cm, discesa, salita e controlli mancati.
- **Ponte con il Quaderno** (`js/dropbox.js`): una cartella Dropbox dell’app. Il Quaderno ci mette l’allenamento del giorno (`piani/`), il Trainer ci scrive le serie (`live/AAAA-MM-GG.txt`) e il Quaderno le importa da solo.

## Collegare Dropbox (una volta)

1. https://www.dropbox.com/developers/apps/create → **Scoped access**, **App folder**, nome `KENSEI Angelo`.
2. **Permissions**: `files.metadata.read`, `files.content.write`, `files.content.read` → Submit.
3. **Settings → Redirect URIs**: `https://angelo001099.github.io/Gym-Alert/`
4. Copia la **App key** nel Trainer (Impostazioni) e tocca **Collega Dropbox**.

## Esercizi della scheda e cosa controlla

I criteri vengono dalle indicazioni tecniche di NSCA, ACE, NASM, Starting Strength ed ExRx, con un margine per l'errore di MediaPipe (3–9° sugli angoli, secondo gli studi di confronto con la motion capture).

| Esercizio | Fotocamera | Cosa conta | Cosa corregge |
|---|---|---|---|
| Squat con bilanciere | di lato | angolo del ginocchio | anca sotto il ginocchio, talloni a terra, petto alto, ritmo di discesa |
| Squat con landmine | di lato | angolo del ginocchio | anca sotto il ginocchio, talloni a terra, busto dritto, ritmo di discesa |
| Squat jump con manubri | di lato | angolo del ginocchio | piegata prima del salto, altezza del salto in cm |
| Leg extension alla panca | di lato | angolo del ginocchio | estensione completa, ritorno a ginocchio piegato, bacino fermo, ritmo di discesa |
| Stacco rumeno con bilanciere | di lato | angolo dell’anca | ginocchia quasi tese, ginocchia ferme, discesa fino ai femorali, anca chiusa in alto, ritmo di discesa |
| Leg curl sdraiato alla panca | di lato | angolo del ginocchio | talloni ai glutei (90° o più), gambe quasi distese in basso, bacino sul cuscino, ritmo di discesa |
| Calf raise in piedi a 1 gamba | di lato | altezza del tallone, per lato | tallone sotto il gradino, in alto sulla punta, gamba tesa, ritmo di discesa |
| Curl bilanciere EZ | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, gomiti fermi, niente slancio col busto, ritmo di discesa |
| Curl a martello | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, gomiti fermi, niente slancio col busto, ritmo di discesa |
| Curl presa prona con EZ | di lato | angolo del gomito | braccio disteso in basso, gomiti fermi, niente slancio col busto, ritmo di discesa |
| Curl su panca inclinata a 45° | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, gomiti fermi, ritmo di discesa |
| Spider curl su panca a 45° | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, braccio verticale, ritmo di discesa |
| Curl a martello trasversale | di fronte (va bene anche altrove) | angolo del gomito | braccio disteso in basso, niente slancio col busto, ritmo di discesa |
| Alzate laterali | di fronte | apertura del braccio | fino alla linea delle spalle, non sopra le spalle, niente slancio col busto, spalle basse, ritmo di discesa |
| JM press con EZ | ai piedi della panca (gambe ignorate) o di lato | angolo del gomito | braccia distese, avambraccio al bicipite, ritmo di discesa |
| Crunch zavorrato | di lato | sollevamento del busto | scapole staccate, non diventa un sit-up, ritmo di discesa |
| Panca piana bilanciere | ai piedi della panca (gambe ignorate) o di lato | angolo del gomito | braccia distese, giù fino al petto, ritmo di discesa |
| Panca inclinata con bilanciere a 30° | ai piedi della panca (gambe ignorate) o di lato | angolo del gomito | braccia distese, giù fino al petto, ritmo di discesa |
| Distensioni con manubri su panca a 30° | ai piedi della panca (gambe ignorate) o di lato | angolo del gomito | braccia distese, giù fino al petto, ritmo di discesa |
| Piegamenti diamante | di lato | angolo del gomito | bacino in linea (né giù né su), braccia distese, petto vicino a terra, ritmo di discesa |
| Piegamenti con battito di mani | di lato | angolo del gomito | bacino in linea (né giù né su) |
| Trazioni zavorrate, presa prona | di fronte | angolo del gomito | braccia tese in basso, mento sopra le mani, niente slancio con le gambe, ritmo di discesa |
| Trazioni presa larga | di fronte | angolo del gomito | braccia tese in basso, mento sopra le mani, niente slancio con le gambe, ritmo di discesa |
| Trazioni esplosive | di fronte | angolo del gomito | braccia tese in basso, mento sopra le mani |
| Rematore bilanciere | di lato | angolo del gomito | busto a 45°, busto fermo, gomito oltre il busto, allungamento in basso, ritmo di discesa |
| Rematore a T con landmine | di lato | angolo del gomito | busto inclinato, busto fermo, gomito oltre il busto, allungamento in basso, ritmo di discesa |
| Rematore a 1 braccio con manubrio | di lato | angolo del gomito, per lato | gomito oltre il busto, allungamento in basso, busto fermo, ritmo di discesa |
| Meadows row con landmine | di lato | angolo del gomito, per lato | gomito oltre il busto, allungamento in basso, busto fermo, ritmo di discesa |
| Alzate posteriori con petto su panca a 30° | di fronte | altezza del polso | fino alla linea delle spalle, ritmo di discesa |
| Alzate posteriori a busto flesso | di fronte | altezza del polso | fino alla linea delle spalle, busto fermo, ritmo di discesa |
| Y-raise su panca a 30° | di lato (va bene anche altrove) | altezza del polso | braccia in linea col busto, ritmo di discesa |
| Alzate laterali sul fianco su panca a 45° | di fronte (va bene anche altrove) | altezza del polso, per lato | ritmo di discesa |
| Tirata al mento presa larga con EZ | di fronte | altezza del gomito | gomiti fino alle spalle, gomiti non sopra le spalle, ritmo di discesa |
| Croci su panca a 30° | ai piedi della panca (gambe ignorate) | apertura delle braccia | apertura fino al petto, gomiti leggermente piegati e fermi, ritmo di discesa |
| Landmine press a 1 braccio | di lato | angolo del gomito, per lato | braccio disteso, non inclinarti indietro, ritmo di discesa |
| Push press con landmine a 1 braccio | di lato | angolo del gomito, per lato | braccio disteso |
| Rotazioni esplosive con landmine | di fronte | rotazione |  |
| Ginocchia al petto alle parallele | di lato | angolo dell’anca | ginocchia sopra le anche, niente oscillazioni, ritmo di discesa |
| Stacco rumeno a 1 gamba con manubri | di lato | angolo dell’anca, per lato | discesa fino ai femorali, ginocchio d’appoggio quasi teso, gamba libera in linea col busto, ritmo di discesa |
| Dip alle parallele, busto dritto | di lato | angolo del gomito | braccia distese, braccio parallelo, non oltre il parallelo, busto dritto, ritmo di discesa |
| Squat jump | di lato | angolo del ginocchio | piegata prima del salto, altezza del salto in cm |
| Squat con 2 manubri alle spalle | di lato | angolo del ginocchio | anca sotto il ginocchio, talloni a terra, petto alto, ritmo di discesa |
| Chin-up, presa supina | di fronte | angolo del gomito | braccia tese in basso, mento sopra le mani, niente slancio con le gambe, ritmo di discesa |
| Calf raise a 1 gamba | di lato | altezza del tallone, per lato | tallone sotto il gradino, in alto sulla punta, gamba tesa, ritmo di discesa |
| Stacco rumeno a 1 gamba | di lato | angolo dell’anca, per lato | discesa fino ai femorali, ginocchio d’appoggio quasi teso, gamba libera in linea col busto, ritmo di discesa |
| Zottman curl | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, gomiti fermi, niente slancio col busto, ritmo di discesa |
| Piegamenti zavorrati con zaino | di lato | angolo del gomito | bacino in linea (né giù né su), braccia distese, petto vicino a terra, ritmo di discesa |
| Piegamenti stretti | di lato | angolo del gomito | bacino in linea (né giù né su), braccia distese, petto vicino a terra, ritmo di discesa |
| Rematore a 1 braccio | di lato | angolo del gomito, per lato | gomito oltre il busto, allungamento in basso, busto fermo, ritmo di discesa |
| Rematore a 1 braccio, presa neutra | di lato | angolo del gomito, per lato | gomito oltre il busto, allungamento in basso, busto fermo, ritmo di discesa |
| Distensioni JM press con manubri, a terra | davanti ai piedi (gambe ignorate) | angolo del gomito | braccia distese, ritmo di discesa |
| Rematore con petto appoggiato su panca a 30° | di lato | angolo del gomito | gomito oltre il busto, allungamento in basso, ritmo di discesa |
| Preacher curl con EZ, dietro lo schienale | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, gomiti fermi, ritmo di discesa |
| Preacher curl a un braccio, gomito sul divano | di lato | angolo del gomito, per lato | braccio disteso in basso, chiusura completa, ritmo di discesa |
| Curl di polso con EZ | di lato (va bene anche altrove) | altezza della mano | ritmo di discesa |
| Curl di polso con manubri | di lato (va bene anche altrove) | altezza della mano | ritmo di discesa |
| Tibialis raise al muro | di lato | altezza della punta | ritmo di discesa |
| Hip thrust con bilanciere | di lato | angolo dell’anca | bacino spinto fino in alto, ritmo di discesa |
| Hip thrust a 1 gamba | di lato | angolo dell’anca, per lato | bacino spinto fino in alto, ritmo di discesa |
| Affondo indietro con landmine | di lato | angolo del ginocchio, per lato | ginocchio a 90°, ritmo di discesa |
| Affondi indietro in deficit con 2 manubri | di lato | angolo del ginocchio, per lato | ginocchio a 90°, ritmo di discesa |
| Bulgarian split squat con manubri | di lato | angolo del ginocchio, per lato | ginocchio a 90°, ritmo di discesa |
| Pistol squat su rialzo | di lato | angolo del ginocchio, per lato | ritmo di discesa |
| Cossack squat con 1 manubrio | di fronte | angolo del ginocchio, per lato | ritmo di discesa |
| Sissy squat | di lato | angolo del ginocchio | ritmo di discesa |
| Leg curl con asciugamano | di lato | angolo del ginocchio | talloni ai glutei (90° o più), ritmo di discesa |
| Pike push-up a piedi rialzati | di lato | angolo del gomito | braccia distese, ritmo di discesa |
| Leg raise alla sbarra | di lato | angolo dell’anca | niente oscillazioni, ritmo di discesa |
| Piegamenti arcieri | di fronte (va bene anche altrove) | angolo del gomito, per lato | ritmo di discesa |
| Strappo a un braccio con manubrio | di fronte (va bene anche altrove) | altezza del polso, per lato |  |
| Tirata alta esplosiva con bilanciere | di fronte (va bene anche altrove) | altezza del gomito | gomiti fino alle spalle |
| Russian twist con disco | di fronte | rotazione |  |
| Copenhagen plank, Sospensione alla sbarra, Farmer walk pesante, Suitcase carry | dove ti vede tutto | secondi (metri nelle camminate) | si ferma da solo quando lasci la posizione |

### Cosa non può vedere

Con una sola fotocamera non si misurano bene: la schiena che si arrotonda (MediaPipe non ha punti sulla colonna), le ginocchia che cedono verso l'interno quando sei ripreso di lato, le scapole, la presa e i polsi. Visto di fronte, l'oscillazione avanti-indietro del busto si nota solo sopra i 20° circa.

Negli esercizi a un lato, gira verso la fotocamera il lato che lavora.

Nella panca (piana, inclinata, con manubri), nella JM press e nelle croci KENSEI segue solo spalle, gomiti e polsi: metti l'iPad ai piedi della panca, rivolto verso di te. Le gambe possono uscire dall'inquadratura o essere coperte, il conteggio non cambia.

## Comandi a voce

In Impostazioni, **Comandi a voce**:

- **Sì, e la serie parte anche da sola** quando resti fermo in posizione.
- **Sì, e la serie parte solo quando dico «via»**: KENSEI non conta niente finché non dici «via» (o tocchi il bottone verde **Via**). «Via» durante il recupero lo chiude e parti subito.

| Dici | Fa |
|---|---|
| «via», «fine», «pausa», «riprendi», «annulla» | quello che dicono |
| «più uno», «meno uno», «erano otto» | corregge le ripetizioni della serie in corso o appena finita |
| «riserva due», «cedimento» (o solo il numero, quando te lo chiede) | segna la riserva |
| «peso cinquanta», «62,5 chili» | peso della prossima serie |
| «continua» (nel recupero) | aggiunge ripetizioni alla serie appena finita |
| «quanto manca?», «ripeti» | dice recupero rimasto e cosa c'è da fare |
| «prossimo esercizio» | passa avanti |

Funziona in **Safari** su iPad (iPadOS 14.5 o successivi) con **Siri e Dettatura** attivi: l'audio va al servizio di riconoscimento di Apple. Non funziona se apri KENSEI dall'icona sulla schermata Home: lì restano i bottoni. Il microfono sente anche la voce di KENSEI: un comando che KENSEI sta pronunciando in quel momento non vale.

## Quanto è preciso

- **Allenamento vero dell'11 dicembre 2026** (versione precedente): 14 serie giuste su 28, 4 mai partite. È da lì che è stato rifatto il conteggio. La versione attuale non è ancora stata provata in una seduta vera.
- **Seduta simulata** (`test/field.mjs`): 79 varianti di esercizi per 6 serie, con i difetti di quella giornata (pochi fotogrammi e irregolari, punti coperti dal bilanciere, iPad storto, ritmo che cambia, peso preso e posato). Su serie mai usate per la messa a punto: **94% contate giuste** (98% entro una ripetizione) contro il 38% della versione precedente. «Più lento in discesa» detto a torto in 9 serie su 419, prima 193 su 292.
- **Pause simulate** (`test/idle.test.mjs`): 6 ore a camminare, chinarsi e bere davanti alla fotocamera, senza il blocco del recupero: 30 serie inventate. Nell'app sono meno, perché durante il recupero parte solo se vede ripetizioni vere.
- **Video reali da GitHub**: 73 ripetizioni su 73 partendo da solo in 7 video (squat, curl, piegamenti, trazioni, alzate laterali). In altri 3 con conteggio noto non parte da solo; dando il via ne conta 4 su 4, 2 su 3 (il video ha un taglio) e, nel terzo, l'unica ripetizione, che però non segna come serie: una sola, quando ne servono almeno quattro, la considera un movimento per sistemarsi.
- **Atleta virtuale pulito** (`test/athlete.mjs`): tutti gli esercizi dei programmi attuali, corretti e con gli errori tipici, da entrambi i lati, a 30 e 15 fotogrammi al secondo: 386 prove.
- Discesa misurata in media il 5% più corta di quella vera. Escursione entro il 7%, altezza del salto entro 3 cm. I m/s sono indicativi: conta come cambiano dentro la serie.
- I più deboli: piegamenti arcieri, cossack squat, rotazioni e russian twist, JM press visto dai piedi, stacco a una gamba.

**Per tararlo su di te**: Impostazioni → «Registra i movimenti». Salva nella tua cartella Dropbox (`tracce/`) solo i punti del corpo di ogni serie, mai il video. `node test/replay.mjs traccia.txt` rilegge la serie con il motore e la confronta con il numero che hai corretto tu. È spento finché non lo accendi.

## Prove

```
node test/engine.test.mjs       # motore: conteggio, fermo, entrata in scena, superserie
node test/voice.test.mjs        # comandi e numeri a voce
node test/exercises.test.mjs    # tutti gli esercizi con l'atleta virtuale, in condizioni pulite
node test/field.test.mjs        # le stesse serie come in una seduta vera (--from=41 per serie nuove, -v per i dettagli)
node test/idle.test.mjs         # pause: nessuna serie inventata
node test/replay.mjs FILE       # serie registrate dall'iPad
```

La modalità **Prova senza fotocamera** (`?demo`) usa lo scheletro sintetico di `js/synth.js`.
