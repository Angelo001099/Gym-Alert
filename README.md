# KENSEI

Allenatore in tempo reale per iPad: segue il corpo con la fotocamera, conta da solo ripetizioni e serie, misura discesa, salita e recupero, ti corregge a voce e manda ogni serie al **Quaderno di allenamento**.

Pagina: https://angelo001099.github.io/Gym-Alert/

## Come funziona

- **Tracciamento**: [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) (33 punti del corpo), eseguito nel browser. Il video non lascia mai l’iPad.
- **Motore** (`js/engine.js`): per ogni esercizio del Quaderno sa quale angolo seguire (ginocchio, anca, gomito, altezza del polso…), conta le ripetizioni con una macchina a stati che si calibra sulla tua ampiezza, separa discesa e salita dalla velocità, riconosce fine serie (7" fermo), lato destro e sinistro negli esercizi a un braccio o una gamba, e controlla l’esecuzione (profondità, blocco, slancio, gomiti fermi, tempo di discesa, pause).
- **Riscaldamento e avvicinamenti**: il Quaderno manda anche il riscaldamento generale e le serie di avvicinamento; KENSEI le guida (carico, ripetizioni, recupero breve) ma non le registra come serie di lavoro.
- **RIR stimato** dalla velocità persa tra la ripetizione più veloce e l’ultima: si corregge con un tocco durante il recupero.
- **Ponte con il Quaderno** (`js/dropbox.js`): una cartella Dropbox dell’app. Il Quaderno ci mette l’allenamento del giorno (`piani/`), il Trainer ci scrive le serie (`live/AAAA-MM-GG.txt`) e il Quaderno le importa da solo.

## Collegare Dropbox (una volta)

1. https://www.dropbox.com/developers/apps/create → **Scoped access**, **App folder**, nome `KENSEI Angelo`.
2. **Permissions**: `files.metadata.read`, `files.content.write`, `files.content.read` → Submit.
3. **Settings → Redirect URIs**: `https://angelo001099.github.io/Gym-Alert/`
4. Copia la **App key** nel Trainer (Impostazioni) e tocca **Collega Dropbox**.

## Prove

```
node test/engine.test.mjs
```

I test usano uno scheletro sintetico (`js/synth.js`), lo stesso della modalità **Prova senza fotocamera** (`?demo`).
