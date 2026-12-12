# MyQueue

PWA para ver tus playlists de YouTube de forma útil: eliges tu nivel de atención y el tiempo que tienes, y te da **un solo vídeo**. Reparte el tiempo a partes iguales entre tus temas formativos y el ocio se gana: 10 min por cada 30 formativos.

- **App** (`index.html`, `js/`, `css/`): HTML y JS sin frameworks, se publica en GitHub Pages.
- **Servidor** (`functions/`): Cloud Functions de Firebase que usan Gemini para clasificar y analizar los vídeos.
- **Datos**: Firestore, en `users/{uid}/…`.

Sin configurar, la app arranca en **modo demo** con vídeos de ejemplo.

## Cómo funciona el procesamiento

1. **Temas y clasificación por texto**: la IA propone los temas a partir de los títulos y clasifica cada vídeo (tema y nivel de atención). Se hace el primer día, en minutos.
2. **Muestra de 2 minutos**: Gemini ve un trozo del centro de cada vídeo para confirmar si hace falta mirar la pantalla. Unos 4 días para 900 vídeos.
3. **Análisis completo**: 3 ideas clave y los tramos que merecen la pena. Avanza en segundo plano cada 15 minutos (unas 5-6 semanas para 900 vídeos) y, si te toca un vídeo sin analizar, se analiza en ese momento.

El servidor gasta como máximo `DAILY_VIDEO_SECONDS` (7,5 h por defecto) de vídeo al día, para no salir del nivel gratuito de Gemini (8 h/día).

## Puesta en marcha

### 1. Firebase
1. Crea el proyecto `myqueue` en https://console.firebase.google.com y pásalo al plan **Blaze** (hace falta para Functions; con este uso no deberías pagar nada).
2. **Authentication** › Método de acceso › activa **Google**. En *Configuración › Dominios autorizados* añade `elhanini-collab.github.io`.
3. **Firestore Database** › Crear base de datos (modo producción, región `eur3` o `europe-west1`).
4. *Configuración del proyecto › Tus apps* › añade una app **Web** y copia el objeto de configuración en `js/config.js` (`firebase: {…}`).

### 2. YouTube Data API
1. En https://console.cloud.google.com, con el mismo proyecto seleccionado, ve a *APIs y servicios › Biblioteca* y activa **YouTube Data API v3**.
2. *Pantalla de consentimiento de OAuth*: tipo **Externo**, en modo **Prueba**, añade tu correo como usuario de prueba y el permiso `https://www.googleapis.com/auth/youtube`.

(El inicio de sesión de Firebase ya crea el cliente OAuth web; no hace falta otro.)

### 3. Gemini
1. Crea una clave en https://aistudio.google.com/apikey usando este mismo proyecto.
2. Guárdala como secreto del servidor:
   ```bash
   firebase functions:secrets:set GEMINI_API_KEY
   ```

### 4. Desplegar el servidor
```bash
npm install -g firebase-tools
firebase login
firebase use --add            # elige el proyecto myqueue
cd functions && npm install && cd ..
firebase deploy --only functions,firestore
```
Opcional: cambia el modelo con el parámetro `GEMINI_MODEL` (por defecto `gemini-3.1-flash-lite`) cuando te lo pida el despliegue o en `functions/.env`.

### 5. Publicar la app
GitHub › Settings › Pages › *Deploy from a branch* › `main` / raíz. Queda en https://elhanini-collab.github.io/myqueue/

## Uso
- **Ahora**: nivel de atención + minutos → un vídeo. "Ver lo importante" abre YouTube en el tramo bueno. Al volver, la app te pregunta qué tal y apunta el tiempo.
- **Escucho / De fondo**: "Reproducir en cola" encadena varios vídeos en YouTube.
- **Bandeja**: lo nuevo entra aquí (compartir desde YouTube a MyQueue en Android, o pegar enlace). Límite de 10.
- **Limpieza**: vídeos de hace más de 12 meses sin ver, para borrar o mantener.
- Toca la etiqueta de tema o de atención de un vídeo para corregirla (se puede aplicar a todo el canal).
