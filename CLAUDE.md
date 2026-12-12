# MyQueue · notas para trabajar en el repo

- App: HTML + JS sin frameworks (módulos ES), publicada con GitHub Pages desde `main`.
- Servidor: `functions/` (Cloud Functions 2.ª gen, Node 22). Se despliega solo con `.github/workflows/deploy.yml` al tocar `functions/**` o las reglas.
- Proyecto de Firebase: `myqueue-dbdd5`.
- Todo el texto de la interfaz va en español.

## En cada cambio de la app
1. Sube el número de `version.json` (formato `AAAA-MM-DD.N`). La app lo compara cada 10 min y muestra "Hay una versión nueva".
2. Sube también `CACHE` en `sw.js` (`myqueue-vN`).

## Probar en local
Copia el repo, deja `apiKey: ''` en `js/config.js` (modo demo) y sirve la carpeta con `python3 -m http.server`.
