/**
 * MyQueue · servidor (Cloud Functions de Firebase, 2.ª generación).
 *
 * Tres fases por vídeo, todas con Gemini:
 *   1. text   → tema + nivel de atención a partir de título, canal y descripción (barato, en lotes).
 *   2. sample → Gemini "ve" 2 minutos del centro del vídeo y confirma el nivel de atención.
 *   3. full   → Gemini ve el vídeo entero: 3 ideas clave y los tramos que merecen la pena.
 *
 * Un presupuesto diario de segundos de vídeo mantiene el uso dentro del nivel gratuito
 * (8 h de vídeo de YouTube al día). Se reinicia a medianoche de California, como la cuota de Google.
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineSecret, defineString, defineInt } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.firestore();

const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const GEMINI_MODEL = defineString('GEMINI_MODEL', { default: 'gemini-3.1-flash-lite' });
const DAILY_VIDEO_SECONDS = defineInt('DAILY_VIDEO_SECONDS', { default: 27000 }); // 7,5 h de las 8 h gratuitas

const REGION = 'europe-west1';
const TEXT_BATCH = 40;
const SAMPLE_SECONDS = 120;
const MAX_FULL_SECONDS = 2.5 * 3600; // más largo que esto no cabe bien en una sola llamada

/* ---------------- Gemini ---------------- */
class QuotaError extends Error {}
class VideoError extends Error {}

async function gemini(parts, schema, { video = false } = {}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL.value()}:generateContent`;
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: schema,
      ...(video ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}),
    },
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY.value() },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 429) throw new QuotaError(json?.error?.message || 'Cuota de Gemini agotada');
  if (!res.ok) {
    const msg = json?.error?.message || `Gemini ${res.status}`;
    if (video && res.status === 400) throw new VideoError(msg); // privado, no disponible, demasiado largo…
    throw new Error(msg);
  }
  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) throw new Error('Gemini no devolvió respuesta' + (json?.promptFeedback?.blockReason ? ` (${json.promptFeedback.blockReason})` : ''));
  return JSON.parse(text);
}

const videoPart = (id, start, end) => ({
  fileData: { fileUri: `https://www.youtube.com/watch?v=${id}` },
  ...(start !== undefined ? { videoMetadata: { startOffset: `${Math.floor(start)}s`, endOffset: `${Math.floor(end)}s` } } : {}),
});

const ATTENTION_GUIDE = `Niveles de atención:
- "total": hay que mirar la pantalla para entenderlo (tutoriales con pantalla o código, demostraciones, gráficos, ejercicios que hay que ver, recetas paso a paso).
- "escucha": se entiende solo con el audio pero pide estar pendiente (charlas, entrevistas, podcasts con contenido denso, explicaciones habladas).
- "fondo": se puede tener puesto sin prestar mucha atención y perderse trozos no importa (tertulias ligeras, humor, recopilaciones, contenido muy repetitivo o relajado).`;

/* ---------------- Utilidades ---------------- */
function pacificDay() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
}
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tema';
const LEVELS = ['total', 'escucha', 'fondo'];

async function budget(uid) {
  const ref = db.doc(`users/${uid}/meta/processing`);
  const snap = await ref.get();
  const m = snap.data() || {};
  const day = pacificDay();
  const used = m.day === day ? m.secondsUsed || 0 : 0;
  return {
    left: DAILY_VIDEO_SECONDS.value() - used,
    async spend(sec) {
      if (m.day !== day) {
        m.day = day;
        await ref.set({ day, secondsUsed: sec }, { merge: true });
      } else {
        await ref.set({ day, secondsUsed: admin.firestore.FieldValue.increment(sec) }, { merge: true });
      }
      this.left -= sec;
    },
  };
}

async function setMeta(uid, patch) {
  await db.doc(`users/${uid}/meta/processing`).set({ ...patch, lastRunAt: Date.now() }, { merge: true });
}

async function oembed(id) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
    if (!r.ok) return null;
    const j = await r.json();
    return { title: j.title, channel: j.author_name, thumb: j.thumbnail_url };
  } catch { return null; }
}

/* ---------------- Fase 1: temas y clasificación por texto ---------------- */
async function discoverTopics(uid, videos) {
  const lines = videos.slice(0, 1200).map((v) => `- ${v.title} — ${v.channel || ''}`).join('\n');
  const out = await gemini([{ text:
`Estas son las playlists de YouTube de una persona: vídeos que guardó para ver más tarde.
Propón entre 6 y 14 temas que agrupen bien estos vídeos. Nombres cortos en español (1 a 3 palabras).
Marca cada tema como "formativo" (le enseña algo útil: habilidades, IA, carrera y empleo, salud, deporte, cocina, finanzas, idiomas…) o "ocio" (humor, entretenimiento, show, reacciones, juegos, cotilleo, vídeos para pasar el rato).
Separa el ocio en pocos temas: como mucho 3.

Vídeos:
${lines}` }], {
    type: 'OBJECT',
    properties: {
      topics: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        name: { type: 'STRING' }, kind: { type: 'STRING', enum: ['formativo', 'ocio'] }, description: { type: 'STRING' },
      }, required: ['name', 'kind', 'description'] } },
    },
    required: ['topics'],
  });
  const batch = db.batch();
  const topics = [];
  for (const t of out.topics) {
    let id = slug(t.name);
    while (topics.some((x) => x.id === id)) id += '-2';
    topics.push({ id, name: t.name, kind: t.kind, description: t.description });
    batch.set(db.doc(`users/${uid}/topics/${id}`), { name: t.name, kind: t.kind, description: t.description });
  }
  await batch.commit();
  await setMeta(uid, { topicsDone: true });
  logger.info(`Temas para ${uid}: ${topics.map((t) => t.name).join(', ')}`);
  return topics;
}

/** Con temas ya creados: si entran vídeos que no encajan en ninguno, crea los temas nuevos necesarios. */
async function addMissingTopics(uid, topics, videos) {
  const minGroup = Math.max(3, Math.round(videos.length * 0.03));
  const topicList = topics.map((t) => `- ${t.name} (${t.kind}): ${t.description || ''}`).join('\n');
  const lines = videos.slice(0, 800).map((v) => `- ${v.title} — ${v.channel || ''}`).join('\n');
  const out = await gemini([{ text:
`Una persona ya tiene estos temas para organizar sus vídeos de YouTube pendientes:
${topicList}

Han entrado estos vídeos nuevos:
${lines}

¿Hay vídeos nuevos que NO encajan bien en ninguno de los temas actuales? Si hay un grupo de al menos ${minGroup} vídeos sobre algo que los temas actuales no cubren, propón temas nuevos para ellos (como mucho 5).
Nombres cortos en español (1 a 3 palabras), distintos de los actuales. Marca cada uno como "formativo" (enseña algo útil) u "ocio" (humor, entretenimiento, series, música, reacciones, pasar el rato).
No propongas un tema nuevo si los vídeos caben razonablemente en uno existente. Si no hace falta ninguno, devuelve la lista vacía.` }], {
    type: 'OBJECT',
    properties: {
      topics: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        name: { type: 'STRING' }, kind: { type: 'STRING', enum: ['formativo', 'ocio'] }, description: { type: 'STRING' },
      }, required: ['name', 'kind', 'description'] } },
    },
    required: ['topics'],
  });
  const added = [];
  const names = new Set(topics.map((t) => t.name.toLowerCase()));
  const batch = db.batch();
  for (const t of (out.topics || []).slice(0, 5)) {
    if (!t.name || names.has(t.name.toLowerCase())) continue;
    let id = slug(t.name);
    while (topics.some((x) => x.id === id) || added.some((x) => x.id === id)) id += '-2';
    const doc = { name: t.name, kind: t.kind, description: t.description, isNew: true, createdAt: Date.now() };
    added.push({ id, ...doc });
    names.add(t.name.toLowerCase());
    batch.set(db.doc(`users/${uid}/topics/${id}`), doc);
  }
  if (added.length) {
    await batch.commit();
    logger.info(`Temas nuevos para ${uid}: ${added.map((t) => t.name).join(', ')}`);
  }
  return added;
}

async function classifyBatch(uid, topics, videos, channelPrefs = {}, channelTopics = {}) {
  const topicList = topics.map((t) => `- ${t.id}: ${t.name} (${t.kind}) ${t.description || ''}`).join('\n');
  const lines = videos.map((v) =>
    `[${v.id}] ${v.title} | canal: ${v.channel || '?'} | ${v.durationSec ? Math.round(v.durationSec / 60) + ' min' : 'duración ?'} | ${(v.description || '').replace(/\s+/g, ' ').slice(0, 280)}`).join('\n');
  const out = await gemini([{ text:
`Clasifica cada vídeo en UNO de estos temas (usa el id exacto; elige el que mejor encaje):
${topicList}

${ATTENTION_GUIDE}

Da también tu seguridad (0 a 1) sobre el nivel de atención: baja si el título no deja claro el formato.

Vídeos:
${lines}` }], {
    type: 'OBJECT',
    properties: {
      items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        id: { type: 'STRING' }, topicId: { type: 'STRING' },
        attention: { type: 'STRING', enum: LEVELS }, confidence: { type: 'NUMBER' },
      }, required: ['id', 'topicId', 'attention', 'confidence'] } },
    },
    required: ['items'],
  });
  const valid = new Set(topics.map((t) => t.id));
  const byId = new Map(out.items.map((i) => [i.id, i]));
  const batch = db.batch();
  for (const v of videos) {
    const r = byId.get(v.id);
    const ref = db.doc(`users/${uid}/videos/${v.id}`);
    if (!r) continue; // se reintenta en la próxima ronda
    const patch = { status: { text: true }, confidence: Math.max(0, Math.min(1, r.confidence)) };
    const chTopic = v.channel && valid.has(channelTopics[v.channel]) ? channelTopics[v.channel] : null;
    if (v.topicSource !== 'user') {
      if (chTopic) { patch.topicId = chTopic; patch.topicSource = 'channel'; }
      else patch.topicId = valid.has(r.topicId) ? r.topicId : topics[0].id;
    }
    const pref = v.channel && LEVELS.includes(channelPrefs[v.channel]) ? channelPrefs[v.channel] : null;
    if (pref && v.attentionSource !== 'user') { patch.attention = pref; patch.attentionSource = 'channel'; }
    else if (!v.attentionSource || v.attentionSource === 'text') { patch.attention = r.attention; patch.attentionSource = 'text'; }
    batch.set(ref, patch, { merge: true });
  }
  await batch.commit();
}

async function runText(uid, deadline) {
  const snap = await db.collection(`users/${uid}/videos`).where('status.text', '==', false).get();
  let pending = snap.docs.map((d) => d.data()).filter((v) => !v.dismissed);
  if (!pending.length) return 0;

  // Vídeos de la bandeja sin datos: título y canal con oEmbed
  for (const v of pending.filter((x) => !x.title)) {
    const info = await oembed(v.id);
    if (info) { Object.assign(v, info); await db.doc(`users/${uid}/videos/${v.id}`).set(info, { merge: true }); }
  }

  const topicSnap = await db.collection(`users/${uid}/topics`).get();
  let topics = topicSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (!topics.length) {
    const all = (await db.collection(`users/${uid}/videos`).get()).docs.map((d) => d.data());
    topics = await discoverTopics(uid, all);
  } else if (pending.length >= 3) {
    // Playlists o vídeos nuevos: crear los temas que hagan falta antes de clasificar
    topics = [...topics, ...(await addMissingTopics(uid, topics, pending))];
  }
  // Preferencias por canal que el usuario ha marcado al calibrar o corregir
  const channelPrefs = (await db.doc(`users/${uid}/meta/channels`).get()).data() || {};
  const channelTopics = (await db.doc(`users/${uid}/meta/channelTopics`).get()).data() || {};
  let done = 0;
  for (let i = 0; i < pending.length && Date.now() < deadline; i += TEXT_BATCH) {
    const chunk = pending.slice(i, i + TEXT_BATCH);
    await classifyBatch(uid, topics, chunk, channelPrefs, channelTopics);
    done += chunk.length;
  }
  return done;
}

/* ---------------- Fase 2: muestra de 2 minutos ---------------- */
async function sampleOne(uid, v, b) {
  const dur = v.durationSec || 0;
  let start; let end;
  if (dur > SAMPLE_SECONDS * 2) { start = dur / 2 - SAMPLE_SECONDS / 2; end = start + SAMPLE_SECONDS; }
  else if (!dur) { start = 60; end = 60 + SAMPLE_SECONDS; }
  const cost = start !== undefined ? SAMPLE_SECONDS : Math.max(30, dur);
  const out = await gemini([
    videoPart(v.id, start, end),
    { text: `Esto es ${start !== undefined ? 'un fragmento de 2 minutos del centro' : 'el'} vídeo «${v.title}» de ${v.channel || 'YouTube'}.
${ATTENTION_GUIDE}
¿Qué nivel pide? Fíjate sobre todo en si hace falta mirar la pantalla para seguirlo.` },
  ], {
    type: 'OBJECT',
    properties: { attention: { type: 'STRING', enum: LEVELS }, reason: { type: 'STRING' } },
    required: ['attention', 'reason'],
  }, { video: true });
  await b.spend(cost);
  const patch = { status: { sample: true }, attentionReason: out.reason };
  if (v.attentionSource !== 'user' && v.attentionSource !== 'channel') { patch.attention = out.attention; patch.attentionSource = 'sample'; }
  await db.doc(`users/${uid}/videos/${v.id}`).set(patch, { merge: true });
}

/* ---------------- Fase 3: análisis completo ---------------- */
async function fullOne(uid, v, b) {
  const dur = v.durationSec || 0;
  const clipped = dur > MAX_FULL_SECONDS;
  const out = await gemini([
    clipped ? videoPart(v.id, 0, MAX_FULL_SECONDS) : videoPart(v.id),
    { text: `Analiza el vídeo «${v.title}» de ${v.channel || 'YouTube'} para alguien con poco tiempo. Responde en español.
1. summary: las 3 ideas más útiles, una frase clara cada una.
2. segments: los tramos que de verdad merecen la pena (1 a 4), con inicio y fin en SEGUNDOS desde el principio del vídeo y una razón breve. Deja fuera introducciones, patrocinios, despedidas y relleno. Si casi todo el vídeo vale, devuelve un único tramo largo.
3. attention: ${ATTENTION_GUIDE}
4. durationSec: duración total del vídeo en segundos si la sabes.` },
  ], {
    type: 'OBJECT',
    properties: {
      summary: { type: 'ARRAY', items: { type: 'STRING' } },
      segments: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        start: { type: 'INTEGER' }, end: { type: 'INTEGER' }, why: { type: 'STRING' },
      }, required: ['start', 'end', 'why'] } },
      attention: { type: 'STRING', enum: LEVELS },
      durationSec: { type: 'INTEGER' },
    },
    required: ['summary', 'segments', 'attention'],
  }, { video: true });
  const realDur = dur || out.durationSec || 0;
  await b.spend(clipped ? MAX_FULL_SECONDS : realDur || 600);
  const segments = (out.segments || [])
    .map((s) => ({ start: Math.max(0, s.start | 0), end: Math.max(0, s.end | 0), why: String(s.why || '').slice(0, 140) }))
    .filter((s) => s.end > s.start && (!realDur || s.start < realDur))
    .map((s) => (realDur ? { ...s, end: Math.min(s.end, realDur) } : s))
    .sort((a, c) => a.start - c.start)
    .slice(0, 4);
  const patch = {
    status: { full: true, sample: true },
    summary: (out.summary || []).slice(0, 3).map((s) => String(s).slice(0, 300)),
    segments,
    analyzedAt: Date.now(),
  };
  if (!dur && out.durationSec) patch.durationSec = out.durationSec;
  if (!v.status?.sample && v.attentionSource !== 'user' && v.attentionSource !== 'channel') { patch.attention = out.attention; patch.attentionSource = 'full'; }
  await db.doc(`users/${uid}/videos/${v.id}`).set(patch, { merge: true });
}

async function markVideoError(uid, v, msg) {
  logger.warn(`Vídeo ${v.id} no analizable: ${msg}`);
  await db.doc(`users/${uid}/videos/${v.id}`).set({ status: { sample: true, full: true, error: true }, errorMsg: String(msg).slice(0, 200) }, { merge: true });
}

async function runVideoStage(uid, stage, deadline, b) {
  if (b.left <= 0) return { done: 0, stop: 'budget' };
  const q = db.collection(`users/${uid}/videos`).where(`status.${stage}`, '==', false).where('status.text', '==', true).limit(80);
  const docs = (await q.get()).docs.map((d) => d.data());
  // Lo visto o descartado se marca sin gastar presupuesto
  const skip = docs.filter((v) => v.watched || v.dismissed);
  if (skip.length) {
    const batch = db.batch();
    skip.forEach((v) => batch.set(db.doc(`users/${uid}/videos/${v.id}`), { status: { [stage]: true }, skipped: true }, { merge: true }));
    await batch.commit();
  }
  let todo = docs.filter((v) => !v.watched && !v.dismissed);
  if (stage === 'sample') todo.sort((a, c) => (a.confidence ?? 0.5) - (c.confidence ?? 0.5)); // primero las dudas
  else todo.sort((a, c) => (a.source === 'inbox' ? -1 : 0) - (c.source === 'inbox' ? -1 : 0) || (a.addedAt || 0) - (c.addedAt || 0));

  let done = 0;
  for (const v of todo) {
    if (Date.now() > deadline) return { done, stop: 'time' };
    const cost = stage === 'sample' ? SAMPLE_SECONDS : Math.min(v.durationSec || 600, MAX_FULL_SECONDS);
    if (b.left < cost) return { done, stop: 'budget' };
    try {
      if (stage === 'sample') await sampleOne(uid, v, b); else await fullOne(uid, v, b);
      done++;
    } catch (e) {
      if (e instanceof QuotaError) return { done, stop: 'quota', error: e.message };
      if (e instanceof VideoError) { await markVideoError(uid, v, e.message); continue; }
      logger.error(`Error en ${stage} de ${v.id}`, e);
      await db.doc(`users/${uid}/videos/${v.id}`).set({ retries: admin.firestore.FieldValue.increment(1) }, { merge: true });
      if ((v.retries || 0) >= 2) await markVideoError(uid, v, e.message);
    }
  }
  return { done, stop: todo.length ? 'time' : 'empty' };
}

async function runPipeline(uid, seconds) {
  const deadline = Date.now() + seconds * 1000;
  const report = { text: 0, sample: 0, full: 0 };
  let lastError = '';
  try {
    report.text = await runText(uid, deadline);
    const b = await budget(uid);
    for (const stage of ['sample', 'full']) {
      if (Date.now() > deadline) break;
      const r = await runVideoStage(uid, stage, deadline, b);
      report[stage] = r.done;
      if (r.stop === 'quota') { lastError = 'Límite gratuito de Gemini alcanzado por hoy. Sigue mañana.'; break; }
      if (r.stop === 'budget' || r.stop === 'time') break;
    }
  } catch (e) {
    lastError = e.message || String(e);
    logger.error(`Pipeline ${uid}`, e);
  }
  await setMeta(uid, { lastError, lastReport: report });
  return report;
}

/* ---------------- Puntos de entrada ---------------- */
const common = { region: REGION, secrets: [GEMINI_API_KEY], timeoutSeconds: 540, memory: '512MiB' };

// Cada 15 minutos sigue avanzando con lo que falte, para todos los usuarios activos.
exports.scheduledProcess = onSchedule({ ...common, schedule: 'every 15 minutes', timeZone: 'Europe/Madrid' }, async () => {
  const users = await db.collection('users').where('active', '==', true).get();
  const per = Math.max(60, Math.floor(480 / Math.max(1, users.size)));
  for (const u of users.docs) await runPipeline(u.id, per);
});

// Desde la app tras importar o al pulsar "Procesar ahora".
exports.processNow = onCall(common, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión');
  const r = await runPipeline(req.auth.uid, 480);
  return { ok: true, report: r, message: `Ronda terminada: ${r.text} clasificados, ${r.sample} muestras, ${r.full} análisis.` };
});

// Análisis completo al momento del vídeo que la app te va a sugerir.
exports.analyzeVideo = onCall({ ...common, timeoutSeconds: 300 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión');
  const id = String(req.data?.videoId || '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new HttpsError('invalid-argument', 'Vídeo no válido');
  const uid = req.auth.uid;
  const snap = await db.doc(`users/${uid}/videos/${id}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'No encuentro ese vídeo');
  const v = snap.data();
  if (v.status?.full) return { ok: true, cached: true };
  const b = await budget(uid);
  try {
    await fullOne(uid, v, b);
    return { ok: true };
  } catch (e) {
    if (e instanceof QuotaError) throw new HttpsError('resource-exhausted', 'Límite gratuito de Gemini alcanzado por hoy');
    if (e instanceof VideoError) { await markVideoError(uid, v, e.message); throw new HttpsError('failed-precondition', 'Este vídeo no se puede analizar (¿privado u oculto?)'); }
    logger.error('analyzeVideo', e);
    throw new HttpsError('internal', e.message || 'Error al analizar');
  }
});
