// Lógica pura de sugerencias: sin DOM ni red, para poder probarla aparte.
import { CONFIG } from './config.js';

export const LEVELS = {
  total: { label: 'Atención total', short: 'Total' },
  escucha: { label: 'Solo escucho', short: 'Escucho' },
  fondo: { label: 'De fondo', short: 'De fondo' },
};

// Qué niveles de vídeo valen para cada nivel de atención del usuario
const COMPATIBLE = {
  total: ['total', 'escucha', 'fondo'],
  escucha: ['escucha', 'fondo'],
  fondo: ['fondo'],
};

export function weekStart(now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const day = (d.getDay() + 6) % 7; // lunes = 0
  d.setDate(d.getDate() - day);
  return d.getTime();
}

export function effectiveSeconds(v) {
  if (Array.isArray(v.segments) && v.segments.length) {
    const s = v.segments.reduce((acc, seg) => acc + Math.max(0, (seg.end || 0) - (seg.start || 0)), 0);
    if (s > 0) return s;
  }
  return v.durationSec || 0;
}

export const effectiveMinutes = (v) => Math.max(1, Math.round(effectiveSeconds(v) / 60));

export function isPending(v) {
  return !v.watched && !v.dismissed && v.status?.text && !v.status?.error;
}

export function weekStats(logs, topics, now = new Date()) {
  const from = weekStart(now);
  const kindOf = Object.fromEntries(topics.map((t) => [t.id, t.kind]));
  const byTopic = {};
  let formativo = 0;
  let ocioSpent = 0;
  for (const l of logs) {
    if (l.at < from) continue;
    const kind = l.kind || kindOf[l.topicId] || 'formativo';
    if (kind === 'ocio') ocioSpent += l.minutes;
    else {
      formativo += l.minutes;
      byTopic[l.topicId] = (byTopic[l.topicId] || 0) + l.minutes;
    }
  }
  const ocioEarned = Math.floor(formativo / CONFIG.rewardEvery) * CONFIG.rewardMinutes;
  const nextIn = CONFIG.rewardEvery - (formativo % CONFIG.rewardEvery);
  return { byTopic, formativo, ocioSpent, ocioEarned, ocioBalance: Math.max(0, ocioEarned - ocioSpent), nextIn };
}

function candidates(videos, level, exclude) {
  const ok = COMPATIBLE[level];
  return videos.filter((v) => isPending(v) && ok.includes(v.attention || 'total') && !exclude.has(v.id));
}

function score(v, level, minutes, now, prefer = 'old') {
  let s = 0;
  if ((v.attention || 'total') === level) s += 3;              // encaja justo con tu atención
  const eff = effectiveSeconds(v) / 60;
  if (eff <= minutes) s += 2 + Math.min(1, eff / minutes);      // cabe y aprovecha el hueco
  else s -= Math.min(4, (eff - minutes) / minutes * 3);         // no cabe: penaliza
  if (v.status?.full) s += 1;                                   // tiene resumen y minutos clave
  const ageMonths = (now - (v.addedAt || now)) / (30 * 864e5);
  const age = Math.min(2, ageMonths / 24);
  s += prefer === 'new' ? 2 - age : age;                        // se alterna: uno antiguo, uno reciente
  if (v.lastSuggestedAt) s -= Math.max(0, 1 - (now - v.lastSuggestedAt) / (7 * 864e5)); // no repetir
  return s;
}

/**
 * Elige UN vídeo.
 * mode 'formativo': reparte por igual entre temas formativos (el que menos minutos lleva esta semana).
 * mode 'ocio': solo vídeos de ocio que quepan en el saldo ganado.
 */
export function suggest({ videos, topics, logs, level, minutes, mode = 'formativo', exclude = new Set(), now = Date.now(), prefer = 'old' }) {
  const kindOf = Object.fromEntries(topics.map((t) => [t.id, t.kind]));
  const stats = weekStats(logs, topics, new Date(now));
  let pool = candidates(videos, level, exclude).filter((v) => (kindOf[v.topicId] || 'formativo') === mode);

  if (mode === 'ocio') {
    const budget = Math.min(minutes, stats.ocioBalance);
    if (budget <= 0) return { video: null, reason: 'ocio-locked', stats };
    const fit = pool.filter((v) => effectiveSeconds(v) / 60 <= budget * 1.15);
    if (!fit.length) return { video: null, reason: pool.length ? 'ocio-too-long' : 'none', stats };
    fit.sort((a, b) => score(b, level, budget, now, prefer) - score(a, level, budget, now, prefer));
    return { video: fit[0], reason: 'ok', stats };
  }

  if (!pool.length) return { video: null, reason: 'none', stats };

  // Temas formativos con vídeos disponibles, ordenados por minutos vistos esta semana
  const topicIds = [...new Set(pool.map((v) => v.topicId))];
  topicIds.sort((a, b) => (stats.byTopic[a] || 0) - (stats.byTopic[b] || 0));

  // Recorre temas de menos a más visto y se queda con el primero que tenga algo que quepa
  for (const tid of topicIds) {
    const inTopic = pool.filter((v) => v.topicId === tid);
    const fits = inTopic.filter((v) => effectiveSeconds(v) / 60 <= minutes * 1.15);
    if (fits.length) {
      fits.sort((a, b) => score(b, level, minutes, now, prefer) - score(a, level, minutes, now, prefer));
      return { video: fits[0], reason: 'ok', stats, topicId: tid };
    }
  }
  // Nada cabe: el más corto del tema menos visto
  const t0 = pool.filter((v) => v.topicId === topicIds[0]);
  t0.sort((a, b) => effectiveSeconds(a) - effectiveSeconds(b));
  return { video: t0[0], reason: 'too-long', stats, topicId: topicIds[0] };
}

/** Cola continua para escuchar o de fondo: encadena vídeos hasta llenar los minutos. */
export function buildQueue(args) {
  const exclude = new Set(args.exclude || []);
  const queue = [];
  let left = args.minutes;
  for (let i = 0; i < 25 && left > 2; i++) {
    const { video } = suggest({ ...args, minutes: left, exclude, prefer: i % 2 ? 'new' : 'old' });
    if (!video) break;
    const eff = effectiveSeconds(video) / 60;
    if (eff > left * 1.15 && queue.length) break;
    queue.push(video);
    exclude.add(video.id);
    left -= eff;
  }
  return queue;
}

/** Vídeos viejos que nunca se han sugerido: candidatos a borrar. */
export function staleVideos(videos, now = Date.now()) {
  const limit = CONFIG.staleMonths * 30 * 864e5;
  return videos
    .filter((v) => !v.watched && !v.dismissed && !v.keepOld && v.source !== 'inbox' && now - (v.addedAt || now) > limit)
    .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
}

export function processingProgress(videos) {
  const real = videos.filter((v) => !v.dismissed);
  const total = real.length;
  const done = (k) => real.filter((v) => v.status?.[k] || v.status?.error).length;
  return { total, text: done('text'), sample: done('sample'), full: done('full') };
}

// Utilidades de formato
export function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

export function fmtAgo(ms, now = Date.now()) {
  if (!ms) return '';
  const days = Math.floor((now - ms) / 864e5);
  if (days < 1) return 'hoy';
  if (days < 30) return `hace ${days} ${days === 1 ? 'día' : 'días'}`;
  const months = Math.floor(days / 30);
  if (months < 12) return `hace ${months} ${months === 1 ? 'mes' : 'meses'}`;
  const years = Math.floor(months / 12);
  return `hace ${years} ${years === 1 ? 'año' : 'años'}`;
}
