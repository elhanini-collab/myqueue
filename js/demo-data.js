// Datos de ejemplo para el MODO DEMO (sin Firebase). No son vídeos reales.
const DAY = 864e5;
const now = Date.now();

export const DEMO_TOPICS = [
  { id: 'ia', name: 'IA y automatización', kind: 'formativo' },
  { id: 'empleo', name: 'Búsqueda de empleo', kind: 'formativo' },
  { id: 'fitness', name: 'Fitness', kind: 'formativo' },
  { id: 'cocina', name: 'Cocina saludable', kind: 'formativo' },
  { id: 'humor', name: 'Humor', kind: 'ocio' },
  { id: 'show', name: 'Entretenimiento', kind: 'ocio' },
];

const v = (id, title, channel, min, topicId, attention, monthsAgo, extra = {}) => ({
  id, title, channel, durationSec: Math.round(min * 60), topicId, attention,
  attentionSource: extra.full ? 'sample' : 'text', confidence: 0.8,
  addedAt: now - monthsAgo * 30 * DAY, source: 'playlist', thumb: null,
  playlistItems: { demo: 'item-' + id },
  status: { text: true, sample: !!extra.sample || !!extra.full, full: !!extra.full },
  summary: extra.summary || [], segments: extra.segments || [],
  watched: false, dismissed: false,
});

export const DEMO_VIDEOS = [
  v('demo01', 'Cómo montar tu primer agente con IA, paso a paso', 'Canal de ejemplo IA', 24.2, 'ia', 'total', 5, {
    full: true,
    summary: [
      'Un agente es un modelo con herramientas y un bucle: decide, actúa y revisa el resultado.',
      'Empieza con una sola herramienta bien descrita antes de añadir más.',
      'Registra cada paso para poder ver por qué el agente se equivoca.',
    ],
    segments: [{ start: 250, end: 750, why: 'Montaje del agente en directo' }],
  }),
  v('demo02', 'Entrevista: cómo se usa la IA en recursos humanos hoy', 'Podcast de ejemplo', 48, 'ia', 'escucha', 9, { sample: true }),
  v('demo03', 'Prompts que funcionan: 7 patrones explicados', 'Canal de ejemplo IA', 16, 'ia', 'total', 2, {
    full: true,
    summary: ['Dar contexto y ejemplos mejora más que pedir "sé experto".', 'Pide el formato de salida de forma explícita.', 'Divide tareas largas en pasos.'],
    segments: [{ start: 60, end: 420, why: 'Los patrones con ejemplos' }, { start: 780, end: 900, why: 'Resumen final' }],
  }),
  v('demo04', 'Entrevistas para puestos de dirección: las preguntas que siempre salen', 'Canal de ejemplo carrera', 31, 'empleo', 'escucha', 8, {
    full: true,
    summary: ['Prepara 5 historias con resultado medible.', 'Ante "¿por qué te fuiste?", responde breve y mira al futuro.', 'Lleva tus propias preguntas sobre el primer año.'],
    segments: [{ start: 220, end: 920, why: 'Las preguntas y cómo responderlas' }],
  }),
  v('demo05', 'LinkedIn para perfiles senior: lo que miran los headhunters', 'Canal de ejemplo carrera', 19, 'empleo', 'total', 14),
  v('demo06', 'Negociar salario sin quemar la oferta', 'Podcast de ejemplo', 42, 'empleo', 'fondo', 4, { sample: true }),
  v('demo07', 'Rutina de torso en 40 minutos para hipertrofia', 'Canal de ejemplo fitness', 12, 'fitness', 'total', 6),
  v('demo08', 'Por qué no ganas músculo: 5 errores comunes', 'Canal de ejemplo fitness', 22, 'fitness', 'escucha', 11, { sample: true }),
  v('demo09', 'Batch cooking de domingo: 5 táperes en una hora', 'Canal de ejemplo cocina', 18, 'cocina', 'total', 3),
  v('demo10', 'Charla sobre nutrición y proteína con un dietista', 'Podcast de ejemplo', 55, 'cocina', 'fondo', 16),
  v('demo11', 'Los mejores momentos del programa, recopilación', 'Canal de ejemplo humor', 14, 'humor', 'fondo', 1),
  v('demo12', 'Monólogo completo sobre las reuniones de trabajo', 'Canal de ejemplo humor', 9, 'humor', 'fondo', 7),
  v('demo13', 'Reacciones a los anuncios más raros del año', 'Canal de ejemplo show', 21, 'show', 'fondo', 2),
  v('demo14', 'Tertulia semanal de tecnología', 'Podcast de ejemplo', 65, 'ia', 'fondo', 13),
  v('demo15', 'Excel para RR. HH.: tablas dinámicas en 10 minutos', 'Canal de ejemplo datos', 10, 'empleo', 'total', 20),
  v('demo16', 'Movilidad de cadera para gente que trabaja sentada', 'Canal de ejemplo fitness', 8, 'fitness', 'total', 15),
];

export const DEMO_LOGS = [
  { videoId: 'x1', topicId: 'ia', kind: 'formativo', minutes: 35, at: now - 3 * 36e5 },
  { videoId: 'x2', topicId: 'empleo', kind: 'formativo', minutes: 20, at: now - 2 * 36e5 },
  { videoId: 'x3', topicId: 'humor', kind: 'ocio', minutes: 10, at: now - 2 * 36e5 },
];
