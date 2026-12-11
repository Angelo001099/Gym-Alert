# KENSEI

Allenatore in tempo reale per iPad: segue il corpo con la fotocamera, conta da solo ripetizioni e serie, misura discesa, salita e recupero, ti corregge a voce e manda ogni serie al **Quaderno di allenamento**.

Pagina: https://angelo001099.github.io/Gym-Alert/

## Come funziona

- **Tracciamento**: [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) (33 punti del corpo), eseguito nel browser. Il video non lascia mai l’iPad.
- **Motore** (`js/engine.js`): per ogni esercizio del Quaderno sa quale angolo seguire (ginocchio, anca, gomito, altezza del polso…), conta le ripetizioni con una macchina a stati che si calibra sulla tua ampiezza, separa discesa e salita dalla velocità, riconosce fine serie (7" fermo), lato destro e sinistro negli esercizi a un braccio o una gamba, e controlla l’esecuzione (profondità, blocco, slancio, gomiti fermi, tempo di discesa, pause).
- **Riscaldamento e avvicinamenti**: il Quaderno manda anche il riscaldamento generale e le serie di avvicinamento; KENSEI le guida (carico, ripetizioni, recupero breve) ma non le registra come serie di lavoro.
- **Voto da 0 a 100 per ogni ripetizione**: 100 meno 15 punti per ogni errore e 6 per ogni difetto, meno fino a 10 se l'ampiezza è più corta della tua migliore e fino a 7 se scendi più veloce del ritmo. A fine serie: le due cose fatte bene (i controlli superati in almeno 8 ripetizioni su 10) e la correzione che aiuta di più.
- **Velocità ed escursione del bilanciere**: dalla tua altezza (Impostazioni) KENSEI trasforma i punti dell'immagine in centimetri, con le proporzioni medie del corpo (Drillis e Contini). Per ogni ripetizione: escursione in cm, velocità media e di picco in m/s. Il punto seguito è il polso (bilanciere e manubri), le spalle (squat, trazioni, piegamenti, dip) o il bacino (hip thrust).
- **RIR stimato** dalla velocità di picco persa tra la ripetizione più veloce delle prime tre e le ultime due: si corregge con un tocco durante il recupero.
- **Sul video, dal vivo**: le linee del movimento che conta diventano verdi, gialle o rosse secondo l'ultima ripetizione; l'angolo sull'articolazione; il percorso del bilanciere a puntini negli ultimi 4 secondi; un «fantasma» tratteggiato che mostra fin dove deve arrivare il segmento che si muove, negli esercizi in cui l'altro resta fermo: curl, estensioni dei tricipiti, leg extension, leg curl, alzate laterali (diventa verde quando ci arrivi); la velocità adesso e i voti delle ripetizioni già fatte.
- **Nel recupero**: una riga per ripetizione con voto, m/s, quanto sei sotto la più veloce, cm, discesa, salita e controlli mancati.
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
| Piegamenti con battito di mani | di lato | angolo del gomito | bacino in linea (né giù né su) |
| Panca piana bilanciere | ai piedi della panca (gambe ignorate) o di lato | angolo del gomito | braccia distese, giù fino al petto, ritmo di discesa |
| Trazioni zavorrate | di fronte | angolo del gomito | braccia tese in basso, mento sopra le mani, niente slancio con le gambe, ritmo di discesa |
| Distensioni manubri panca 30° | ai piedi della panca (gambe ignorate) o di lato | angolo del gomito | braccia distese, giù fino al petto, ritmo di discesa |
| Rematore a T con landmine | di lato | angolo del gomito | busto inclinato, busto fermo, gomito oltre il busto, allungamento in basso, ritmo di discesa |
| Alzate laterali | di fronte | apertura del braccio | fino alla linea delle spalle, non sopra le spalle, niente slancio col busto, spalle basse, ritmo di discesa |
| Croci su panca a 30° | ai piedi della panca (gambe ignorate) | apertura delle braccia | apertura fino al petto, gomiti leggermente piegati e fermi, ritmo di discesa |
| Rematore a 1 braccio | di lato | angolo del gomito, per lato | gomito oltre il busto, allungamento in basso, busto fermo, ritmo di discesa |
| Alzate posteriori su panca a 30° | di fronte | altezza del polso | fino alla linea delle spalle, ritmo di discesa |
| Squat jump con manubri | di lato | angolo del ginocchio | piegata prima del salto |
| Squat con bilanciere | di lato | angolo del ginocchio | anca sotto il ginocchio, talloni a terra, petto alto, ritmo di discesa |
| Leg extension alla panca | di lato | angolo del ginocchio | estensione completa, ritorno a ginocchio piegato, bacino fermo, ritmo di discesa |
| Stacco rumeno con bilanciere | di lato | angolo dell’anca | ginocchia quasi tese, ginocchia ferme, discesa fino ai femorali, anca chiusa in alto, ritmo di discesa |
| Leg curl sdraiato alla panca | di lato | angolo del ginocchio | talloni ai glutei (90° o più), gambe quasi distese in basso, bacino sul cuscino, ritmo di discesa |
| Calf raise in piedi a 1 gamba | di lato | altezza del tallone, per lato | tallone sotto il gradino, in alto sulla punta, gamba tesa, ritmo di discesa |
| Curl bilanciere EZ | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, gomiti fermi, niente slancio col busto, ritmo di discesa |
| Alzate laterali (leggere) | di fronte | apertura del braccio | fino alla linea delle spalle, non sopra le spalle, niente slancio col busto, spalle basse, ritmo di discesa |
| JM press con EZ | ai piedi della panca (gambe ignorate) o di lato | angolo del gomito | braccia distese, avambraccio al bicipite, ritmo di discesa |
| Curl su panca inclinata 45° | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, gomiti fermi, ritmo di discesa |
| Crunch zavorrato | di lato | sollevamento del busto | scapole staccate, non diventa un sit-up, ritmo di discesa |
| Push press landmine a 1 braccio | di lato | angolo del gomito, per lato | braccio disteso |
| Landmine press a 1 braccio | di lato | angolo del gomito, per lato | braccio disteso, non inclinarti indietro, ritmo di discesa |
| Panca inclinata bilanciere 30° | ai piedi della panca (gambe ignorate) o di lato | angolo del gomito | braccia distese, giù fino al petto, ritmo di discesa |
| Trazioni presa larga | di fronte | angolo del gomito | braccia tese in basso, mento sopra le mani, niente slancio con le gambe, ritmo di discesa |
| Alzate laterali sul fianco 45° | di fronte | altezza del polso, per lato | ritmo di discesa |
| Meadows row | di lato | angolo del gomito, per lato | gomito oltre il busto, allungamento in basso, busto fermo, ritmo di discesa |
| Tirata al mento presa larga | di fronte | altezza del gomito | gomiti fino alle spalle, gomiti non sopra le spalle, ritmo di discesa |
| Y-raise su panca 30° | di lato | altezza del polso | braccia in linea col busto, ritmo di discesa |
| Ginocchia al petto alle parallele | di lato | angolo dell’anca | ginocchia sopra le anche, niente oscillazioni, ritmo di discesa |
| Rotazioni con landmine | di fronte | rotazione |  |
| Squat con landmine | di lato | angolo del ginocchio | anca sotto il ginocchio, talloni a terra, busto dritto, ritmo di discesa |
| Stacco rumeno a 1 gamba | di lato | angolo dell’anca, per lato | discesa fino ai femorali, ginocchio d’appoggio quasi teso, gamba libera in linea col busto, ritmo di discesa |
| Spider curl | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, braccio verticale, ritmo di discesa |
| Curl a martello trasversale | di fronte | angolo del gomito | braccio disteso in basso, niente slancio col busto, ritmo di discesa |
| Dip alle parallele | di lato | angolo del gomito | braccia distese, braccio parallelo, non oltre il parallelo, busto dritto, ritmo di discesa |
| Curl presa prona EZ | di lato | angolo del gomito | braccio disteso in basso, gomiti fermi, niente slancio col busto, ritmo di discesa |
| Trazioni esplosive | di fronte | angolo del gomito | braccia tese in basso, mento sopra le mani |
| Alzate posteriori a busto flesso | di fronte | altezza del polso | fino alla linea delle spalle, busto fermo, ritmo di discesa |
| Piegamenti diamante | di lato | angolo del gomito | bacino in linea (né giù né su), braccia distese, petto vicino a terra, ritmo di discesa |
| Curl a martello | di lato | angolo del gomito | braccio disteso in basso, chiusura completa, gomiti fermi, niente slancio col busto, ritmo di discesa |
| Rematore bilanciere | di lato | angolo del gomito | busto a 45°, busto fermo, gomito oltre il busto, allungamento in basso, ritmo di discesa |


### Cosa non può vedere

Con una sola fotocamera non si misurano bene: la schiena che si arrotonda (MediaPipe non ha punti sulla colonna), le ginocchia che cedono verso l'interno quando sei ripreso di lato, le scapole, la presa e i polsi. Visto di fronte, l'oscillazione avanti-indietro del busto si nota solo sopra i 20° circa.

Negli esercizi a un lato, gira verso la fotocamera il lato che lavora.

Nella panca (piana, inclinata, con manubri), nella JM press e nelle croci KENSEI segue solo spalle, gomiti e polsi: metti l'iPad ai piedi della panca, rivolto verso di te. Le gambe possono uscire dall'inquadratura o essere coperte, il conteggio non cambia.

## Comandi a voce

In Impostazioni, **Comandi a voce**:

- **Sì**: puoi dire «via», «fine», «pausa», «riprendi», «annulla», «più uno», «meno uno». La serie parte anche da sola quando resti fermo in posizione.
- **Sì, e la serie parte solo quando dico «via»**: KENSEI non conta niente finché non dici «via» (o tocchi il bottone verde **Via**). «Via» durante il recupero lo chiude e parti subito.

Funziona in **Safari** su iPad (iPadOS 14.5 o successivi) con **Siri e Dettatura** attivi: l'audio va al servizio di riconoscimento di Apple. Non funziona se apri KENSEI dall'icona sulla schermata Home: lì restano i bottoni. Il microfono sente anche la voce di KENSEI: un comando che KENSEI sta pronunciando in quel momento non vale.

## Come è stato verificato

- **Video reali da GitHub** passati in MediaPipe come sull'iPad: squat di lato e di fronte, curl di lato, di tre quarti e di fronte, piegamenti, trazioni, alzate laterali. KENSEI ha contato 80 ripetizioni su 81. Quella mancata cadeva mentre le mani erano fuori dall'inquadratura. Ha segnalato la profondità solo a chi restava sopra il parallelo e il bacino che cade solo nei piegamenti etichettati come sbagliati.
- **Atleta virtuale in 3D** (`test/athlete.mjs`) con il rumore misurato sui video reali. Fa tutti i 41 esercizi della scheda da entrambi i lati, a 30 e a 15 fotogrammi al secondo, correttamente e con gli errori tipici; la panca anche vista dai piedi, con le gambe coperte: 229 prove (`node test/exercises.test.mjs`).
- Da questi dati: gli angoli si calcolano sull'immagine (2D) quando la vista è quella giusta, perché il 3D di MediaPipe comprime l'ampiezza (nel curl di circa 40°).
- **Velocità ed escursione contro la verità dell'atleta virtuale** (squat, curl, panca dai piedi, stacco rumeno, alzate laterali, leg extension): escursione entro il 10% (di solito 2-6 cm in meno), velocità di picco entro l'8%, velocità media entro il 10-15%. A ripetizioni identiche la velocità media sbagliava la perdita fino al 17%, quella di picco al massimo dell'8%: per questo il RIR si stima dal picco. I valori assoluti in m/s sono indicativi; conta come cambiano dentro la serie.

## Prove

```
node test/engine.test.mjs       # motore: conteggio, fermo, entrata in scena, superserie
node test/exercises.test.mjs    # tutti gli esercizi della scheda con l'atleta virtuale
node test/exercises.test.mjs squat_bil --why   # perché un esercizio non parte
node test/exercises.test.mjs squat_bil left --fault= --vel   # cm e m/s misurati contro quelli veri, voti
```

La modalità **Prova senza fotocamera** (`?demo`) usa lo scheletro sintetico di `js/synth.js`.
