// Configuración de MyQueue.
// Rellena "firebase" con los datos de tu proyecto (Consola de Firebase › Configuración del proyecto › Tus apps › Web).
// Mientras apiKey esté vacío, la app funciona en MODO DEMO con vídeos de ejemplo guardados en este navegador.

export const CONFIG = {
  firebase: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: '',
  },
  // Región de las Cloud Functions (debe coincidir con functions/index.js)
  functionsRegion: 'europe-west1',
  // Permiso de YouTube: leer playlists y quitar vídeos ya vistos
  youtubeScope: 'https://www.googleapis.com/auth/youtube',
  // Reglas de la app
  rewardEvery: 30,      // minutos formativos…
  rewardMinutes: 10,    // …que dan estos minutos de ocio
  inboxLimit: 10,       // vídeos máximos en la bandeja
  staleMonths: 12,      // a partir de cuántos meses un vídeo se propone para borrar
  minuteOptions: [10, 20, 30, 60],
};

export const DEMO = !CONFIG.firebase.apiKey;
