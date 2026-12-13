import { CONFIG, DEMO } from './config.js';
import { store, getYouTubeToken } from './db.js';
import * as YT from './youtube.js';
import {
  LEVELS, suggest, buildQueue, weekStats, effectiveSeconds, effectiveMinutes,
  isPending, processingProgress, fmtClock, fmtAgo,
} from './suggest.js';

/* ---------------- Estado ---------------- */
const ls = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

const S = {
  ready: false,
  user: null,
  data: { videos: [], topics: [], logs: [], meta: {}, profile: {} },
  view: location.hash.replace('#', '') || 'now',
  level: ls.get('mq-level', null),
  minutes: ls.get('mq-minutes', 20),
  mode: 'formativo',
  exclude: new Set(),
  currentId: null,
  showSummary: false,
  busy: '',          // texto de la operación en curso
  playlists: null,   // lista de playlists en el onboarding
  picked: null,      // Set de playlists elegidas
  analyzing: new Set(),
  calibrated: new Set(),
  cleanStats: { reviewed: 0, removed: 0 },
  cleanUndo: [],
};

const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet-root');
const $toast = document.getElementById('toast');

/* ---------------- Utilidades ---------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICON = {
  eye: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  ear: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z"/></svg>',
  wave: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/></svg>',
  play: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="#FFFFFF"><path d="M7 4l13 8-13 8z"/></svg>',
  lock: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  unlock: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>',
  chevron: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  chevronDown: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  x: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  home: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4l14 8-14 8z"/></svg>',
  inbox: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/></svg>',
  gear: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  queue: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h13M3 12h13M3 18h8"/><path d="M17 15l5 3-5 3z"/></svg>',
};
const LEVEL_ICON = { total: ICON.eye, escucha: ICON.ear, fondo: ICON.wave };

function toast(msg, ms = 2800) {
  $toast.textContent = msg;
  $toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $toast.hidden = true; }, ms);
}

const topicOf = (id) => S.data.topics.find((t) => t.id === id);
const kindOf = (v) => topicOf(v.topicId)?.kind || 'formativo';
const videoById = (id) => S.data.videos.find((v) => v.id === id);
const inboxVideos = () => S.data.videos.filter((v) => v.source === 'inbox' && !v.watched && !v.dismissed);

/* ---------------- Render ---------------- */
let lastHtml = '';
let touching = false;
let renderTimer = null;

// Los datos llegan del servidor a menudo mientras procesa: se agrupan y nunca se repinta
// la pantalla mientras tienes el dedo encima de un botón.
function renderSoon() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (touching || $sheet.innerHTML) return renderSoon();
    render();
  }, 250);
}
document.addEventListener('pointerdown', () => { touching = true; }, true);
const release = () => { setTimeout(() => { touching = false; }, 450); };
document.addEventListener('pointerup', release, true);
document.addEventListener('pointercancel', release, true);

function render() {
  clearTimeout(renderTimer);
  if (!S.ready) { $app.innerHTML = '<div class="empty"><div class="spinner"></div></div>'; lastHtml = ''; return; }
  const onboarded = S.user && S.data.profile.onboarded;
  $app.classList.toggle('no-nav', !onboarded);
  let html = DEMO ? '<div class="demo-banner">Modo demo: vídeos de ejemplo. Rellena js/config.js para conectar tu cuenta.</div>' : '';
  if (S.updateAvailable) {
    html += `<div class="update-banner" role="status"><span>Hay una versión nueva de MyQueue</span><button class="btn primary" style="min-height:36px;padding:0 14px;font-size:14px" data-action="update-app">Actualizar</button></div>`;
  }
  if (S.user && S.view === 'clean' && S.data.profile.importedAt) html += renderClean();
  else if (!onboarded) html += renderOnboarding();
  else if (S.view === 'inbox') html += renderInbox();
  else if (S.view === 'settings') html += renderSettings();
  else html += renderNow();
  // Si no ha cambiado nada visible, no se toca la página (así no se pierden toques)
  if (html !== lastHtml) { $app.innerHTML = html; lastHtml = html; }
  renderNav(onboarded && S.view !== 'clean');
  if (S.view === 'clean') bindSwipe();
}

function renderNav(show) {
  let nav = document.getElementById('nav');
  if (!show) { nav?.remove(); return; }
  if (!nav) { nav = document.createElement('nav'); nav.id = 'nav'; nav.className = 'nav'; nav.setAttribute('aria-label', 'Secciones'); document.body.appendChild(nav); }
  const n = inboxVideos().length;
  const item = (id, label, icon, extra = '') =>
    `<a href="#${id}" ${S.view === id ? 'aria-current="page"' : ''}>${icon}<span>${label}${extra}</span></a>`;
  nav.innerHTML = `<div class="nav-inner">${item('now', 'Ahora', ICON.home)}${item('inbox', 'Bandeja', ICON.inbox, n ? `<span class="badge">${n}</span>` : '')}${item('settings', 'Ajustes', ICON.gear)}</div>`;
}

/* ----- Onboarding ----- */
function progressBars(p, compact = false) {
  const etaSample = Math.ceil((p.total - p.sample) / 240);
  const etaFull = Math.ceil((p.total - p.full) / 24);
  const row = (label, done, eta) => {
    const pct = p.total ? Math.round((done / p.total) * 100) : 0;
    const right = done >= p.total && p.total ? '<span class="step-done">Hecho</span>' : `${done} de ${p.total}${eta ? ` · ${eta}` : ''}`;
    return `<div class="bar-item"><div class="bar-label"><span>${label}</span><span>${right}</span></div><div class="bar thick" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${label}"><span style="width:${pct}%"></span></div></div>`;
  };
  const days = (n) => (n <= 1 ? 'listo hoy' : n < 14 ? `listo en ${n} días` : `listo en ${Math.round(n / 7)} semanas`);
  return `
    ${row('Clasificado por tema', p.text, p.text < p.total ? 'en curso' : '')}
    ${row('Nivel de atención revisado', p.sample, p.sample < p.total ? days(etaSample) : '')}
    ${row(compact ? 'Análisis completo' : 'Análisis completo (resumen y minutos clave)', p.full, p.full < p.total ? days(etaFull) : '')}`;
}

function renderOnboarding() {
  if (!S.user || (S.needToken && !S.data.profile.importedAt)) {
    return `
      <div class="hero">
        <div class="brand" style="font-size:28px">MyQueue</div>
        <h1>Tus playlists, por fin vistas.</h1>
        <p>Te propongo un solo vídeo cada vez, según tu nivel de atención y el tiempo que tengas, repartiendo por igual entre tus temas. El ocio se gana viendo contenido formativo.</p>
      </div>
      <div class="box">
        <div class="box-title">Para empezar</div>
        <p>Conecta tu cuenta de YouTube. Solo leo tus playlists y, cuando tú lo digas, quito los vídeos que ya has visto.</p>
        <button class="btn primary block" data-action="connect" ${S.busy ? 'disabled' : ''}>${S.busy ? esc(S.busy) : 'Conectar con YouTube'}</button>
      </div>`;
  }
  if (!S.data.profile.importedAt) {
    if (!S.playlists) {
      return `<div class="hero"><h1>Elige tus playlists</h1><p>${S.busy ? esc(S.busy) : 'Cargando tus playlists…'}</p></div><div class="empty"><div class="spinner"></div></div>`;
    }
    const total = S.playlists.filter((p) => S.picked.has(p.id)).reduce((a, p) => a + p.count, 0);
    return `
      <div class="hero"><h1>Elige tus playlists</h1><p>Marca las que quieres que MyQueue te ayude a ver. "Ver más tarde" no se puede leer desde fuera de YouTube.</p></div>
      <div class="box">
        ${playlistRows('pick')}
      </div>
      ${playlistLinkForm()}
      <button class="btn primary block" data-action="import" ${S.busy || !S.picked.size ? 'disabled' : ''}>${S.busy ? esc(S.busy) : `Importar unos ${total} vídeos`}</button>`;
  }
  const p = processingProgress(S.data.videos);
  const canStart = p.total > 0 && p.text >= p.total;
  const topics = S.data.topics;
  return `
    <div class="hero"><h1>Preparando tus vídeos</h1><p>La IA está clasificando tus vídeos. Puedes empezar en cuanto termine el primer paso: lo demás sigue solo en segundo plano.</p></div>
    ${realityBox()}
    <div class="box">${progressBars(p)}</div>
    ${cleanEntryBox(true)}
    ${topics.length ? `
      <div class="box">
        <div class="box-head"><span class="box-title">Revisa los temas</span><span class="small">opcional</span></div>
        <p class="small">La IA ha agrupado tus vídeos así. Cambia el nombre, junta dos temas o marca cuáles son de ocio. Morado: formativo, reparto a partes iguales. Ámbar: ocio, se gana con ${CONFIG.rewardMinutes} min por cada ${CONFIG.rewardEvery} formativos.</p>
        ${topicsEditor()}
      </div>` : ''}
    ${calibrationBox()}
    ${S.data.meta.lastError ? `<p class="small" style="color:var(--ocio-text)">Último aviso del servidor: ${esc(S.data.meta.lastError)}</p>` : ''}
    <button class="btn primary block" data-action="finish-onboarding" ${canStart ? '' : 'disabled'}>${canStart ? 'Empezar a usar MyQueue' : 'Clasificando…'}</button>
    <p class="small" style="text-align:center">Los vídeos que aún no tengan análisis completo se analizan al momento cuando te toquen.</p>`;
}

function playlistRows(mode) {
  return S.playlists.map((p) => `
    <label class="check">
      <input type="checkbox" ${mode === 'pick' ? 'data-action="pick"' : 'class="pl"'} data-id="${esc(p.id)}" value="${esc(p.id)}" ${S.picked.has(p.id) ? 'checked' : ''}>
      <span style="flex:1;min-width:0">${esc(p.title)}${p.external ? `<br><span class="small">de ${esc(p.channel || 'otro canal')}</span>` : ''}</span>
      <span class="small">${p.count}</span>
    </label>`).join('');
}

function playlistLinkForm() {
  return `
    <form class="box" data-form="playlist-add">
      <label class="box-title" for="pl-url">¿Una playlist de otro canal?</label>
      <p class="small">Pega su enlace. Vale cualquier playlist pública u oculta, por ejemplo las de Blog Del Fotógrafo.</p>
      <div class="field">
        <input id="pl-url" class="input" name="url" placeholder="https://www.youtube.com/playlist?list=…" autocomplete="off">
        <button class="btn" type="submit">Añadir</button>
      </div>
    </form>`;
}

async function addPlaylistByLink(text) {
  const id = YT.extractPlaylistId(text);
  if (!id) return toast('No reconozco ese enlace de playlist.');
  if (S.playlists?.some((p) => p.id === id)) { S.picked.add(id); render(); return toast('Esa playlist ya está en la lista.'); }
  try {
    const token = getYouTubeToken() || (DEMO ? 'demo' : null);
    if (!token) return toast('Primero conecta YouTube.');
    const info = await YT.playlistInfo(token, id);
    const extra = [...(S.data.profile.extraPlaylists || []).filter((p) => p.id !== id), info];
    await store.setProfile({ extraPlaylists: extra });
    S.playlists = [...(S.playlists || []), info];
    S.picked.add(id);
    render();
    toast(`Añadida: ${info.title}`);
  } catch (e) {
    toast(e.message || String(e), 5000);
  }
}

/* ----- Piezas del onboarding (también en Ajustes y Bandeja) ----- */
const pendingQueue = () => S.data.videos.filter((v) => !v.watched && !v.dismissed);

function realityBox() {
  const q = pendingQueue();
  if (!q.length) return '';
  const hours = q.reduce((a, v) => a + (v.durationSec || 0), 0) / 3600;
  const months = hours / 30;
  const removed = S.data.videos.filter((v) => v.dismissed && v.reviewed).length;
  const when = months < 1.5 ? `unas ${Math.max(1, Math.round(hours))} jornadas de 1 hora` : months < 18 ? `unos ${Math.round(months)} meses` : `más de ${Math.floor(months / 12)} ${Math.floor(months / 12) === 1 ? 'año' : 'años'}`;
  return `
    <div class="box">
      <div class="box-head"><span class="box-title">Tu cola</span>${removed ? `<span class="small">${removed} quitados al limpiar</span>` : ''}</div>
      <div style="display:flex;gap:16px;align-items:baseline;flex-wrap:wrap">
        <span style="font-size:32px;font-weight:800;letter-spacing:-1px">${q.length}</span><span class="meta">vídeos</span>
        <span style="font-size:32px;font-weight:800;letter-spacing:-1px">${Math.round(hours)}</span><span class="meta">horas</span>
      </div>
      <p>Viendo <strong>1 hora al día</strong>, sin añadir nada nuevo, tardarías <strong>${when}</strong>.</p>
    </div>`;
}

const cleanQueue = () => S.data.videos
  .filter((v) => !v.watched && !v.dismissed && !v.reviewed && v.source !== 'inbox')
  .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));

function cleanEntryBox(onboarding) {
  const left = cleanQueue().length;
  const total = pendingQueue().filter((v) => v.source !== 'inbox').length;
  if (!total) return '';
  const reviewed = S.data.videos.filter((v) => v.reviewed && v.source !== 'inbox').length;
  if (!left) return `<div class="box"><div class="box-title">Limpieza</div><p class="small">Has revisado toda tu cola. Buen trabajo.</p></div>`;
  return `
    <div class="box">
      <div class="box-head"><span class="box-title">${onboarding ? 'Mientras esperas: limpia tu cola' : 'Limpieza'}</span>${reviewed ? `<span class="small">${reviewed} revisados</span>` : ''}</div>
      <p class="small">Te enseño tus vídeos uno a uno, del más antiguo al más reciente. "Me lo quedo" o "Fuera". Puedes parar cuando quieras y seguir otro día.</p>
      <a class="btn primary block" href="#clean">${reviewed ? `Seguir limpiando · quedan ${left}` : `Empezar a limpiar · ${left} vídeos`}</a>
    </div>`;
}

function topicsEditor() {
  const counts = {};
  pendingQueue().forEach((v) => { counts[v.topicId] = (counts[v.topicId] || 0) + 1; });
  const pen = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';
  return S.data.topics
    .slice().sort((a, b) => (a.kind === 'ocio') - (b.kind === 'ocio') || (counts[b.id] || 0) - (counts[a.id] || 0))
    .map((t) => `
      <div style="display:flex;align-items:center;gap:4px;min-height:44px">
        <span style="flex:1;min-width:0;font-size:14px;font-weight:600">${esc(t.name)} <span class="small">· ${counts[t.id] || 0}</span>${t.isNew ? ` <button class="tag accent" style="min-height:24px;padding:2px 8px;font-size:11px" data-action="topic-seen" data-id="${esc(t.id)}" aria-label="Tema nuevo: ${esc(t.name)}. Marcar como revisado">Nuevo ✓</button>` : ''}</span>
        <button class="tag ${t.kind === 'ocio' ? 'ocio' : 'accent'}" data-action="toggle-kind" data-id="${esc(t.id)}" aria-label="${esc(t.name)}: ${t.kind === 'ocio' ? 'ocio' : 'formativo'}. Cambiar">${t.kind === 'ocio' ? 'Ocio' : 'Formativo'}</button>
        <button class="icon-btn" data-action="rename-topic" data-id="${esc(t.id)}" aria-label="Renombrar ${esc(t.name)}">${pen}</button>
        <button class="tag" data-action="merge-topic" data-id="${esc(t.id)}" aria-label="Juntar ${esc(t.name)} con otro tema">Juntar</button>
      </div>`).join('') || '<p class="small">Aún no hay temas.</p>';
}

function calibrationCandidates() {
  const seen = new Set();
  return pendingQueue()
    .filter((v) => v.status?.text && (v.attentionSource === 'text' || !v.attentionSource) && !S.calibrated.has(v.id))
    .sort((a, b) => (a.confidence ?? 0.5) - (b.confidence ?? 0.5))
    .filter((v) => { const k = v.channel || v.id; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 6 - Math.min(6, S.calibrated.size));
}

function calibrationBox() {
  const p = processingProgress(S.data.videos);
  if (!p.total || p.text < p.total) return '';
  const list = calibrationCandidates();
  if (!list.length) {
    return S.calibrated.size ? '<div class="box"><div class="box-title">Calibración hecha</div><p class="small">Gracias. Lo he aplicado también a los demás vídeos de esos canales.</p></div>' : '';
  }
  return `
    <div class="box">
      <div class="box-head"><span class="box-title">Ayuda a la IA</span><span class="small">${S.calibrated.size} de 6</span></div>
      <p class="small">En estos vídeos la IA duda. ¿Qué atención piden? Lo aplico a todo su canal.</p>
      ${list.map((v) => `
        <div style="display:flex;flex-direction:column;gap:8px;padding:10px 0;border-top:1px solid var(--border)">
          <div><div style="font-size:14px;font-weight:600;line-height:1.3">${esc(v.title)}</div><div class="small">${esc(v.channel || '')}${v.durationSec ? ` · ${Math.round(v.durationSec / 60)} min` : ''}</div></div>
          <div class="chips" role="group" aria-label="Atención para ${esc(v.title)}">
            ${Object.entries(LEVELS).map(([k, l]) => `<button class="chip" style="font-size:13px" data-action="calibrate" data-id="${esc(v.id)}" data-level="${k}" aria-pressed="${v.attention === k}">${l.short}</button>`).join('')}
          </div>
        </div>`).join('')}
    </div>`;
}

/* ----- Limpieza uno a uno ----- */
function renderClean() {
  const queue = cleanQueue();
  const v = queue[0];
  S.cleanShownId = v?.id || null;
  const st = S.cleanStats;
  const head = `
    <div class="header"><div class="brand">Limpieza</div><a class="btn ghost" style="min-height:36px;padding:0 4px" href="#${S.data.profile.onboarded ? 'inbox' : ''}" data-action="clean-done">Terminar</a></div>
    <div class="segment-row"><span>${st.reviewed} revisados hoy · ${st.removed} fuera</span><span>quedan ${queue.length}</span></div>`;
  if (!v) {
    return head + `<div class="box empty"><h2>Cola revisada</h2><p>Has repasado todos tus vídeos. Lo que has quitado desaparecerá de tus playlists de YouTube.</p><a class="btn primary" href="#${S.data.profile.onboarded ? 'inbox' : ''}" data-action="clean-done">Volver</a></div>`;
  }
  const topic = topicOf(v.topicId);
  const date = v.addedAt ? new Date(v.addedAt).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' }) : '';
  return head + `
    <div class="card clean-card" id="clean-card" style="touch-action:pan-y">
      <div class="thumb">${v.thumb ? `<img src="${esc(v.thumb)}" alt="">` : ''}<span class="dur">${fmtClock(v.durationSec || 0)}</span></div>
      <div class="card-body">
        <div class="video-title">${esc(v.title)}</div>
        <div class="meta">${esc(v.channel || '')}</div>
        <div class="tags">
          <span class="tag">Guardado ${esc(date)} · ${fmtAgo(v.addedAt)}</span>
          ${topic ? `<span class="tag ${topic.kind === 'ocio' ? 'ocio' : 'accent'}">${esc(topic.name)}</span>` : ''}
        </div>
        ${v.summary?.length ? `<ul class="summary">${v.summary.slice(0, 2).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      </div>
    </div>
    <div class="btn-row">
      <button class="btn danger" style="min-height:56px;font-size:16px" data-action="clean-out">Fuera</button>
      <button class="btn primary" style="min-height:56px;font-size:16px" data-action="clean-keep">Me lo quedo</button>
    </div>
    <p class="small" style="text-align:center">También puedes deslizar la tarjeta: a la izquierda, fuera; a la derecha, te lo quedas.</p>
    ${S.cleanUndo.length ? '<button class="btn ghost block" data-action="clean-undo">Deshacer el último</button>' : ''}`;
}

function bindSwipe() {
  const card = document.getElementById('clean-card');
  if (!card) return;
  let x0 = null; let dx = 0;
  card.addEventListener('pointerdown', (e) => { x0 = e.clientX; dx = 0; card.setPointerCapture(e.pointerId); card.style.transition = 'none'; });
  card.addEventListener('pointermove', (e) => {
    if (x0 === null) return;
    dx = e.clientX - x0;
    card.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)`;
    card.style.opacity = String(1 - Math.min(0.5, Math.abs(dx) / 400));
  });
  const end = () => {
    if (x0 === null) return;
    x0 = null;
    card.style.transition = 'transform .2s, opacity .2s';
    if (Math.abs(dx) > 90) {
      card.style.transform = `translateX(${dx > 0 ? 500 : -500}px)`;
      card.style.opacity = '0';
      setTimeout(() => actions[dx > 0 ? 'clean-keep' : 'clean-out'](), 150);
    } else { card.style.transform = ''; card.style.opacity = ''; }
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}

/* ----- Ahora ----- */
function pickCurrent() {
  if (!S.level) return null;
  const cur = S.currentId && videoById(S.currentId);
  if (cur && isPending(cur) && !S.exclude.has(cur.id) && kindOf(cur) === S.mode) return { video: cur, reason: 'ok' };
  // Alterna: una vez el más antiguo que encaje, la siguiente el más reciente
  const prefer = ls.get('mq-prefer', 'new');
  const res = suggest({ videos: S.data.videos, topics: S.data.topics, logs: S.data.logs, level: S.level, minutes: S.minutes, mode: S.mode, exclude: S.exclude, prefer });
  if (res.video && res.video.id !== S.currentId) ls.set('mq-prefer', prefer === 'new' ? 'old' : 'new');
  S.currentId = res.video?.id || null;
  S.showSummary = false;
  if (res.video && !res.video.status?.full) analyze(res.video.id, true);
  return res;
}

function renderNow() {
  const stats = weekStats(S.data.logs, S.data.topics);
  const ocioPill = stats.ocioBalance > 0
    ? `<button class="pill ocio ${S.mode === 'ocio' ? 'active' : ''}" data-action="toggle-ocio" aria-pressed="${S.mode === 'ocio'}">${ICON.unlock} Ocio desbloqueado · ${stats.ocioBalance} min</button>`
    : `<button class="pill locked" data-action="ocio-info">${ICON.lock} Ocio en ${stats.nextIn} min</button>`;

  const tiles = Object.entries(LEVELS).map(([k, l]) =>
    `<button class="tile" data-action="level" data-level="${k}" aria-pressed="${S.level === k}">${LEVEL_ICON[k]}${l.label}</button>`).join('');
  const chips = CONFIG.minuteOptions.map((m) =>
    `<button class="chip" data-action="minutes" data-min="${m}" aria-pressed="${S.minutes === m}">${m}'</button>`).join('');

  let main;
  if (!S.level) {
    main = `<div class="box empty"><h2>¿Cuánta atención tienes ahora?</h2><p>Elige arriba y te doy un vídeo.</p></div>`;
  } else {
    const res = pickCurrent();
    main = `<div class="box-head"><span class="label">${S.mode === 'ocio' ? 'Tu rato de ocio' : 'Tu siguiente vídeo'}</span>${S.mode === 'ocio' ? '<button class="btn ghost" style="min-height:32px;padding:0" data-action="toggle-ocio">Volver a formativo</button>' : ''}</div>`;
    main += res.video ? renderVideoCard(res.video, res.reason) : renderEmpty(res.reason, stats);
    if (res.video && S.level !== 'total') {
      const q = buildQueue({ videos: S.data.videos, topics: S.data.topics, logs: S.data.logs, level: S.level, minutes: S.minutes, mode: S.mode });
      if (q.length > 1) {
        const mins = Math.round(q.reduce((a, v) => a + effectiveSeconds(v), 0) / 60);
        main += `<button class="btn block" data-action="play-queue">${ICON.queue} Reproducir en cola · ${q.length} vídeos · ${mins} min</button>`;
      }
    }
  }

  const p = processingProgress(S.data.videos);
  const procCard = p.total && p.full < p.total
    ? `<div class="box"><div class="box-head"><span class="box-title">Procesando tus vídeos</span><span class="small">${Math.round((p.full / p.total) * 100)}%</span></div>${progressBars(p, true)}</div>` : '';

  const fresh = S.data.topics.filter((t) => t.isNew);
  const freshBox = fresh.length ? `
    <a class="update-banner" href="#settings" style="text-decoration:none">
      <span>${fresh.length === 1 ? 'Tema nuevo' : `${fresh.length} temas nuevos`}: ${fresh.map((t) => esc(t.name)).join(', ')}</span>
      <span class="btn primary" style="min-height:36px;padding:0 14px;font-size:14px">Revisar</span>
    </a>` : '';
  return `
    <div class="header"><div class="brand">MyQueue</div>${ocioPill}</div>
    ${freshBox}
    <div class="tiles" role="group" aria-label="Nivel de atención">${tiles}</div>
    <div class="chips" role="group" aria-label="Minutos disponibles">${chips}</div>
    ${main}
    ${procCard}
    ${renderWeek(stats)}`;
}

function renderVideoCard(v, reason) {
  const topic = topicOf(v.topicId);
  const isOcio = topic?.kind === 'ocio';
  const segs = (v.segments || []).filter((s) => s.end > s.start);
  const dur = v.durationSec || 1;
  const effMin = effectiveMinutes(v);
  const analyzing = S.analyzing.has(v.id);
  const statusTag = v.status?.full ? 'Resumen listo' : analyzing ? 'Analizando…' : 'Sin analizar';

  let segHtml = '';
  if (segs.length) {
    const first = segs[0];
    const last = segs[segs.length - 1];
    segHtml = `
      <div style="display:flex;flex-direction:column;gap:6px">
        <div class="segment-row"><span>Lo que importa: ${fmtClock(first.start)} a ${fmtClock(last.end)}${segs.length > 1 ? ` (${segs.length} tramos)` : ''}</span><span>${effMin} de ${Math.round(dur / 60)} min</span></div>
        <div class="segment-bar" aria-hidden="true">${segs.map((s) => `<span style="left:${(s.start / dur) * 100}%;width:${Math.max(1, ((s.end - s.start) / dur) * 100)}%"></span>`).join('')}</div>
      </div>`;
  }

  let summaryHtml;
  if (v.summary?.length) {
    summaryHtml = `<button class="row-btn" data-action="toggle-summary" aria-expanded="${S.showSummary}">Leer resumen con IA · ${v.summary.length} ideas ${S.showSummary ? ICON.chevronDown : ICON.chevron}</button>`;
    if (S.showSummary) {
      summaryHtml += `<ul class="summary">${v.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`;
      if (segs.length) summaryHtml += `<ul class="summary" style="list-style:none;padding:0">${segs.map((s) => `<li><strong>${fmtClock(s.start)}–${fmtClock(s.end)}</strong> ${esc(s.why || '')}</li>`).join('')}</ul>`;
    }
  } else {
    summaryHtml = `<button class="row-btn" data-action="analyze" ${analyzing ? 'disabled' : ''}>${analyzing ? 'Analizando el vídeo con IA…' : 'Analizar ahora con IA'} ${analyzing ? '<span class="spinner"></span>' : ICON.chevron}</button>`;
  }

  const tooLong = reason === 'too-long' ? `<p class="small">Ninguno cabe en ${S.minutes} min. Este es el más corto del tema que toca.</p>` : '';

  return `
    <div class="card">
      <div class="thumb">
        ${v.thumb ? `<img src="${esc(v.thumb)}" alt="">` : ''}
        <button class="play" data-action="watch" aria-label="Ver ${segs.length ? 'lo importante' : 'vídeo'}">${ICON.play}</button>
        <span class="dur">${fmtClock(dur)}</span>
      </div>
      <div class="card-body">
        <div style="display:flex;flex-direction:column;gap:4px">
          <div class="video-title">${esc(v.title)}</div>
          <div class="meta">${esc(v.channel || '')}${v.channel ? ' · ' : ''}${v.source === 'inbox' ? 'de tu bandeja' : `guardado ${fmtAgo(v.addedAt)}`}</div>
        </div>
        <div class="tags">
          <button class="tag ${isOcio ? 'ocio' : 'accent'}" data-action="edit-topic" aria-label="Tema: ${esc(topic?.name || 'Sin tema')}. Cambiar">${esc(topic?.name || 'Sin tema')}</button>
          <button class="tag" data-action="edit-attention" aria-label="Atención: ${esc(LEVELS[v.attention || 'total'].label)}. Cambiar">${esc(LEVELS[v.attention || 'total'].label)}</button>
          <span class="tag">${statusTag}</span>
        </div>
        ${tooLong}
        ${segHtml}
        ${summaryHtml}
        <div class="btn-row">
          <button class="btn primary" data-action="watch">${segs.length ? 'Ver lo importante' : 'Ver vídeo'}</button>
          <button class="btn" data-action="next">Otro vídeo</button>
        </div>
        <div class="btn-row">
          ${v.summary?.length ? '<button class="btn ghost" data-action="summary-enough">Me basta el resumen</button>' : '<span></span>'}
          <button class="btn ghost danger" data-action="dismiss">Descartar</button>
        </div>
      </div>
    </div>`;
}

function renderEmpty(reason, stats) {
  const msgs = {
    'ocio-locked': ['El ocio está bloqueado', `Te faltan ${stats.nextIn} min de contenido formativo para ganar ${CONFIG.rewardMinutes} min de ocio.`],
    'ocio-too-long': ['Ningún vídeo de ocio cabe', `Tienes ${stats.ocioBalance} min de ocio y todos los vídeos de ocio son más largos.`],
    none: S.mode === 'ocio'
      ? ['No hay vídeos de ocio para este nivel', 'Prueba con otro nivel de atención.']
      : ['No hay vídeos para este nivel', S.level === 'fondo' ? 'No tengo vídeos formativos que se puedan seguir de fondo. Prueba con "Solo escucho".' : 'Prueba con otro nivel de atención o revisa tus playlists en Ajustes.'],
  };
  const [t, d] = msgs[reason] || msgs.none;
  const reset = S.exclude.size ? '<button class="btn" data-action="reset-skips">Volver a ver los que he saltado</button>' : '';
  return `<div class="box empty"><h2>${t}</h2><p>${d}</p>${reset}</div>`;
}

function renderWeek(stats) {
  const formTopics = S.data.topics.filter((t) => t.kind !== 'ocio');
  const total = stats.formativo || 0;
  const target = formTopics.length ? 100 / formTopics.length : 0;
  const rows = formTopics.map((t) => {
    const min = stats.byTopic[t.id] || 0;
    const pct = total ? Math.round((min / total) * 100) : 0;
    return `<div class="bar-item"><div class="bar-label"><span>${esc(t.name)}</span><span>${min} min · ${pct}%</span></div><div class="bar"><span style="width:${pct}%"></span><i style="left:${target}%" title="Reparto igual"></i></div></div>`;
  }).join('');
  const ocioPct = stats.ocioEarned ? Math.min(100, Math.round((stats.ocioSpent / stats.ocioEarned) * 100)) : 0;
  return `
    <div class="box">
      <div class="box-head"><span class="box-title">Tu semana</span><span class="small">${total} min formativos · marca: reparto igual</span></div>
      ${rows || '<p class="small">Aún no hay temas.</p>'}
      <div class="bar-item"><div class="bar-label"><span>Ocio</span><span style="color:var(--ocio-text)">${stats.ocioSpent} de ${stats.ocioEarned} min ganados</span></div><div class="bar ocio"><span style="width:${ocioPct}%"></span></div></div>
    </div>`;
}

/* ----- Bandeja ----- */
function renderInbox() {
  const items = inboxVideos();
  const full = items.length >= CONFIG.inboxLimit;
  return `
    <div class="header"><div class="brand">Bandeja</div><span class="pill ${full ? 'ocio' : ''}">${items.length}/${CONFIG.inboxLimit}</span></div>
    <p>Lo nuevo entra aquí, no en tus playlists. Compártelo desde YouTube a MyQueue o pega el enlace. Con la bandeja llena, primero mira o descarta algo.</p>
    <form class="field" data-form="inbox-add">
      <label for="inbox-url" class="small" style="position:absolute;left:-9999px">Enlace de YouTube</label>
      <input id="inbox-url" class="input" name="url" placeholder="Pega un enlace de YouTube" autocomplete="off" ${full ? 'disabled' : ''}>
      <button class="btn primary" type="submit" ${full ? 'disabled' : ''}>Añadir</button>
    </form>
    <div class="list">
      ${items.length ? items.map((v) => listItem(v, `<button class="icon-btn" data-action="dismiss-id" data-id="${esc(v.id)}" aria-label="Descartar ${esc(v.title)}">${ICON.x}</button>`)).join('') : '<p class="small">La bandeja está vacía.</p>'}
    </div>
    ${cleanEntryBox(false)}`;
}

function listItem(v, actions) {
  return `<div class="list-item">${v.thumb ? `<img src="${esc(v.thumb)}" alt="">` : '<img alt="">'}<div class="grow"><span class="t">${esc(v.title || 'Vídeo')}</span><span class="small">${esc(topicOf(v.topicId)?.name || (v.status?.text ? '' : 'Clasificando…'))}${v.durationSec ? ` · ${Math.round(v.durationSec / 60)} min` : ''}${v.addedAt ? ` · ${fmtAgo(v.addedAt)}` : ''}</span></div>${actions}</div>`;
}

/* ----- Ajustes ----- */
function renderSettings() {
  const p = processingProgress(S.data.videos);
  const last = S.data.profile.lastSync ? fmtAgo(S.data.profile.lastSync) : 'nunca';
  const proc = S.data.meta;
  return `
    <div class="header"><div class="brand">Ajustes</div></div>
    <div class="box">
      <div class="box-head"><span class="box-title">Temas</span><span class="small">tipo, nombre o juntar</span></div>
      ${topicsEditor()}
    </div>
    <div class="box">
      <div class="box-title">Playlists</div>
      <p class="small">Última sincronización: ${last}. ${(S.data.profile.playlists || []).length} playlists conectadas.</p>
      <div class="btn-row">
        <button class="btn primary" data-action="sync" ${S.busy ? 'disabled' : ''}>${S.busy ? esc(S.busy) : 'Sincronizar'}</button>
        <button class="btn" data-action="change-playlists" ${S.busy ? 'disabled' : ''}>Cambiar playlists</button>
      </div>
    </div>
    <div class="box">
      <div class="box-head"><span class="box-title">Procesamiento</span><span class="small">${proc.lastRunAt ? 'última ronda ' + fmtAgo(proc.lastRunAt) : ''}</span></div>
      ${progressBars(p, true)}
      ${proc.lastError ? `<p class="small" style="color:var(--ocio-text)">${esc(proc.lastError)}</p>` : ''}
      <button class="btn block" data-action="process-now">Procesar ahora</button>
    </div>
    <div class="box">
      <div class="box-title">Cuenta</div>
      <p class="small">${esc(S.user?.email || '')}</p>
      <label class="check"><input type="checkbox" data-action="pref-remove" ${ls.get('mq-remove', true) ? 'checked' : ''}> Quitar de YouTube los vídeos que marco como vistos</label>
      <button class="btn danger" data-action="signout">Cerrar sesión</button>
    </div>
    <p class="small" style="text-align:center">MyQueue · versión ${esc(loadedVersion || '…')}</p>`;
}

/* ---------------- Hojas (sheets) ---------------- */
function openSheet(html, onClick) {
  $sheet.innerHTML = `<div class="scrim" data-sheet="scrim"><div class="sheet" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${html}</div></div>`;
  const scrim = $sheet.firstElementChild;
  scrim.addEventListener('click', (e) => {
    if (e.target === scrim) return closeSheet();
    const b = e.target.closest('[data-sheet-action]');
    if (b) onClick(b.dataset.sheetAction, b, scrim);
  });
  scrim.querySelector('button')?.focus();
}
function closeSheet() { $sheet.innerHTML = ''; }

function sheetAttention(v) {
  const sameChannel = S.data.videos.filter((x) => x.channel && x.channel === v.channel && x.id !== v.id && isPending(x) && x.attentionSource !== 'user').length;
  openSheet(`
    <h2>¿Qué atención pide este vídeo?</h2>
    <p class="small">${esc(v.title)}</p>
    ${Object.entries(LEVELS).map(([k, l]) => `<button class="btn block ${v.attention === k ? 'primary' : ''}" data-sheet-action="set" data-level="${k}">${l.label}</button>`).join('')}
    ${sameChannel ? `<label class="check"><input type="checkbox" id="apply-channel" checked> Aplicar también a ${sameChannel} vídeos más de ${esc(v.channel)}</label>` : ''}
    <button class="btn ghost" data-sheet-action="close">Cancelar</button>`, async (act, b, root) => {
    if (act === 'close') return closeSheet();
    const level = b.dataset.level;
    const patch = { attention: level, attentionSource: 'user' };
    await store.updateVideo(v.id, patch);
    if (root.querySelector('#apply-channel')?.checked) {
      const ids = S.data.videos.filter((x) => x.channel === v.channel && x.id !== v.id && x.attentionSource !== 'user').map((x) => x.id);
      if (ids.length) await store.updateVideos(ids, { attention: level, attentionSource: 'channel' });
      await store.setChannelPref(v.channel, level);
    }
    closeSheet();
    toast('Corregido. Lo tendré en cuenta.');
  });
}

function sheetTopic(v) {
  const sameChannel = S.data.videos.filter((x) => x.channel && x.channel === v.channel && x.id !== v.id && isPending(x) && x.topicSource !== 'user').length;
  const topics = S.data.topics.slice().sort((a, b) => (a.kind === 'ocio') - (b.kind === 'ocio') || a.name.localeCompare(b.name));
  openSheet(`
    <h2>¿De qué tema es?</h2>
    <p class="small">${esc(v.title)}</p>
    ${sameChannel ? `<label class="check"><input type="checkbox" id="topic-channel" checked> Aplicar también a ${sameChannel} vídeos más de ${esc(v.channel)}</label>` : ''}
    ${topics.map((t) => `<button class="btn block ${v.topicId === t.id ? 'primary' : ''}" data-sheet-action="set" data-id="${esc(t.id)}">${esc(t.name)} <span class="small" style="color:inherit;opacity:.8">· ${t.kind === 'ocio' ? 'ocio' : 'formativo'}</span></button>`).join('')}
    <div class="box" style="padding:12px;gap:8px">
      <label class="box-title" for="new-topic">¿Ninguno encaja? Crea un tema</label>
      <input id="new-topic" class="input" style="flex:none" placeholder="Nombre del tema nuevo" autocomplete="off">
      <div class="btn-row">
        <button class="btn" data-sheet-action="create" data-kind="formativo">Crear formativo</button>
        <button class="btn" data-sheet-action="create" data-kind="ocio">Crear de ocio</button>
      </div>
    </div>
    <button class="btn ghost" data-sheet-action="close">Cancelar</button>`, async (act, b, root) => {
    if (act === 'close') return closeSheet();
    let topicId = b.dataset.id;
    if (act === 'create') {
      const name = root.querySelector('#new-topic').value.trim();
      if (!name) return toast('Escribe un nombre para el tema.');
      const existing = S.data.topics.find((t) => t.name.toLowerCase() === name.toLowerCase());
      if (existing) topicId = existing.id;
      else {
        topicId = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tema';
        while (S.data.topics.some((t) => t.id === topicId)) topicId += '-2';
        await store.setTopic(topicId, { name, kind: b.dataset.kind, description: '', createdBy: 'user', createdAt: Date.now() });
      }
    }
    const applyChannel = root.querySelector('#topic-channel')?.checked;
    closeSheet();
    await store.updateVideo(v.id, { topicId, topicSource: 'user' });
    let n = 0;
    if (applyChannel && v.channel) {
      const ids = S.data.videos.filter((x) => x.channel === v.channel && x.id !== v.id && x.topicSource !== 'user').map((x) => x.id);
      n = ids.length;
      if (ids.length) await store.updateVideos(ids, { topicId, topicSource: 'channel' });
      await store.setChannelTopic(v.channel, topicId);
    }
    S.currentId = null;
    toast(n ? `Tema cambiado en ${n + 1} vídeos.` : 'Tema cambiado.');
    render();
  });
}

function sheetAfterWatch(pending) {
  const elapsedMin = Math.round((Date.now() - pending.openedAt) / 60e3);
  const vids = pending.ids.map(videoById).filter(Boolean);
  if (!vids.length) { ls.del('mq-pending'); return; }
  const single = vids.length === 1;
  const remove = ls.get('mq-remove', true);
  openSheet(`
    <h2>${single ? '¿Qué tal el vídeo?' : '¿Cuánto escuchaste de la cola?'}</h2>
    <p class="small">${single ? esc(vids[0].title) : `${vids.length} vídeos · han pasado ${elapsedMin} min`}</p>
    <button class="btn primary block" data-sheet-action="all">${single ? 'Lo vi' : 'Toda la cola'}</button>
    <button class="btn block" data-sheet-action="part">${single ? 'Solo una parte' : `Una parte (unos ${elapsedMin} min)`}</button>
    <button class="btn ghost block" data-sheet-action="none">No lo vi</button>
    <label class="check"><input type="checkbox" id="rm-yt" ${remove ? 'checked' : ''}> Quitar de mis playlists de YouTube lo que haya visto</label>`, async (act, b, root) => {
    const rm = root.querySelector('#rm-yt')?.checked;
    ls.set('mq-remove', !!rm);
    ls.del('mq-pending');
    closeSheet();
    if (act === 'none') return;
    let budget = act === 'all' ? Infinity : Math.max(1, elapsedMin);
    const done = [];
    for (const v of vids) {
      if (budget <= 0) break;
      const eff = effectiveMinutes(v);
      const mins = Math.min(eff, budget);
      await logWatch(v, mins);
      budget -= mins;
      if (act === 'all' || mins >= eff * 0.8) done.push(v);
    }
    for (const v of done) await markWatched(v, rm);
    S.currentId = null;
    toast(done.length ? `Hecho: ${done.length === 1 ? 'vídeo visto' : done.length + ' vídeos vistos'}.` : 'Apuntado el tiempo.');
    render();
  });
}

/* ---------------- Acciones ---------------- */
async function logWatch(v, minutes) {
  await store.addLog({ videoId: v.id, topicId: v.topicId || '', kind: kindOf(v), minutes: Math.round(minutes), at: Date.now() });
}

async function markWatched(v, removeFromYT) {
  await store.updateVideo(v.id, { watched: true, watchedAt: Date.now() });
  if (removeFromYT) await removeEverywhere(v);
}

async function removeEverywhere(v) {
  const entries = Object.entries(v.playlistItems || {});
  if (!entries.length) return;
  const token = getYouTubeToken();
  for (const [playlistId, itemId] of entries) {
    try {
      if (!token) throw new Error('sin token');
      await YT.removeFromPlaylist(token, itemId);
    } catch (e) {
      if (e instanceof YT.YouTubeForbiddenError) continue; // playlist de otro canal: solo se marca en MyQueue
      await store.queueRemoval({ videoId: v.id, playlistId, itemId });
    }
  }
}

async function flushRemovals(token) {
  const list = await store.listRemovals();
  for (const r of list) {
    try { await YT.removeFromPlaylist(token, r.itemId); await store.clearRemoval(r._id); } catch (e) {
      if (e instanceof YT.YouTubeAuthError) break;
      if (e instanceof YT.YouTubeForbiddenError) await store.clearRemoval(r._id); // sin permiso: no reintentar
    }
  }
}

async function analyze(id, silent = false) {
  if (S.analyzing.has(id)) return;
  S.analyzing.add(id);
  if (!silent) render();
  try {
    await store.analyzeVideo(id);
  } catch (e) {
    if (!silent) toast('No he podido analizarlo: ' + (e.message || e));
  } finally {
    S.analyzing.delete(id);
    render();
  }
}

async function ensureToken() {
  return getYouTubeToken() || store.signIn();
}

async function loadPlaylists() {
  const token = getYouTubeToken();
  if (!token) { S.needToken = true; S.playlists = null; render(); return; }
  S.needToken = false;
  try {
    const own = await YT.listPlaylists(token);
    const extras = (S.data.profile.extraPlaylists || []).filter((x) => !own.some((p) => p.id === x.id));
    S.playlists = [...own, ...extras];
    const saved = S.data.profile.playlists;
    S.picked = new Set(saved?.length ? saved : S.playlists.map((p) => p.id));
  } catch (e) {
    toast('No he podido leer tus playlists: ' + (e.message || e));
    S.playlists = [];
    S.picked = new Set();
  }
  render();
}

async function sync(playlistIds, { quiet = false } = {}) {
  S.busy = 'Conectando…';
  render();
  try {
    const token = await ensureToken();
    const rows = await YT.fetchVideos(token, playlistIds, (msg) => { S.busy = msg; render(); });
    const existing = new Map(S.data.videos.map((v) => [v.id, v]));
    const toSave = rows.map((r) => {
      const prev = existing.get(r.id);
      if (prev) {
        // No pisar el análisis; actualizar las playlists en las que está
        const { playlistItems, ...rest } = r;
        return { ...rest, playlistItems, ...(prev.gone ? { gone: false, dismissed: false } : {}) };
      }
      return { ...r, status: { text: false, sample: false, full: false }, watched: false, dismissed: false, summary: [], segments: [] };
    });
    S.busy = `Guardando ${toSave.length} vídeos…`;
    render();
    await store.upsertVideos(toSave);
    const seen = new Set(rows.map((r) => r.id));
    const gone = S.data.videos.filter((v) => v.source === 'playlist' && !seen.has(v.id) && !v.watched && !v.dismissed).map((v) => v.id);
    if (gone.length) await store.updateVideos(gone, { dismissed: true, gone: true });
    await flushRemovals(token);
    await store.setProfile({ playlists: playlistIds, lastSync: Date.now(), ...(S.data.profile.importedAt ? {} : { importedAt: Date.now() }) });
    S.busy = '';
    render();
    store.processNow().catch((e) => console.warn('processNow', e));
    if (!quiet) toast(`Sincronizado: ${rows.length} vídeos.`);
  } catch (e) {
    S.busy = '';
    render();
    toast('Error al sincronizar: ' + (e.message || e), 5000);
  }
}

function openWatch(v) {
  const segs = (v.segments || []).filter((s) => s.end > s.start);
  ls.set('mq-pending', { ids: [v.id], openedAt: Date.now() });
  store.updateVideo(v.id, { lastSuggestedAt: Date.now() });
  window.open(YT.watchUrl(v.id, segs[0]?.start || 0), '_blank', 'noopener');
}

function openQueue() {
  const q = buildQueue({ videos: S.data.videos, topics: S.data.topics, logs: S.data.logs, level: S.level, minutes: S.minutes, mode: S.mode });
  if (!q.length) return;
  ls.set('mq-pending', { ids: q.map((v) => v.id), openedAt: Date.now() });
  window.open(YT.queueUrl(q.map((v) => v.id)), '_blank', 'noopener');
}

async function addToInbox(text) {
  const id = YT.extractVideoId(text);
  if (!id) return toast('No reconozco ese enlace de YouTube.');
  const existing = videoById(id);
  if (existing && !existing.dismissed && !existing.watched) return toast('Ese vídeo ya lo tienes pendiente.');
  if (inboxVideos().length >= CONFIG.inboxLimit) return toast(`Bandeja llena (${CONFIG.inboxLimit}). Mira o descarta uno antes.`, 4000);
  let info = { id, title: '', channel: '', durationSec: 0, thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` };
  try { const tok = getYouTubeToken(); if (tok || DEMO) info = { ...info, ...(await YT.fetchOne(tok, id)) }; } catch {}
  await store.upsertVideos([{ ...info, id, source: 'inbox', addedAt: Date.now(), playlistItems: {}, status: { text: false, sample: false, full: false }, watched: false, dismissed: false, summary: [], segments: [] }]);
  store.processNow().catch(() => {});
  toast('Añadido a la bandeja.');
}

const actions = {
  async connect() {
    S.busy = 'Abriendo Google…';
    render();
    try {
      await store.signIn();
      S.user = store.user;
      S.busy = '';
      if (unsub) loadPlaylists(); else startSubscription();
    } catch (e) {
      S.busy = '';
      render();
      toast('No se pudo conectar: ' + (e.message || e), 5000);
    }
  },
  pick(el) {
    el.checked ? S.picked.add(el.dataset.id) : S.picked.delete(el.dataset.id);
    render();
  },
  import() { sync([...S.picked]); },
  async 'finish-onboarding'() { await store.setProfile({ onboarded: true }); location.hash = 'now'; },
  level(el) { S.level = el.dataset.level; ls.set('mq-level', S.level); S.currentId = null; render(); },
  minutes(el) { S.minutes = +el.dataset.min; ls.set('mq-minutes', S.minutes); S.currentId = null; render(); },
  'toggle-ocio'() { S.mode = S.mode === 'ocio' ? 'formativo' : 'ocio'; S.currentId = null; render(); },
  'ocio-info'() { const s = weekStats(S.data.logs, S.data.topics); toast(`Te faltan ${s.nextIn} min formativos para ganar ${CONFIG.rewardMinutes} min de ocio.`); },
  'toggle-summary'() { S.showSummary = !S.showSummary; render(); },
  analyze() { if (S.currentId) analyze(S.currentId); },
  watch() { const v = videoById(S.currentId); if (v) openWatch(v); },
  'play-queue'() { openQueue(); },
  next() {
    if (S.currentId) {
      S.exclude.add(S.currentId);
      store.updateVideo(S.currentId, { lastSuggestedAt: Date.now() });
    }
    S.currentId = null; render();
  },
  'reset-skips'() { S.exclude.clear(); S.currentId = null; render(); },
  async 'summary-enough'() {
    const v = videoById(S.currentId);
    if (!v) return;
    await logWatch(v, 2);
    await markWatched(v, ls.get('mq-remove', true));
    S.currentId = null;
    toast('Hecho: te quedas con el resumen.');
  },
  async dismiss() {
    const v = videoById(S.currentId);
    if (!v) return;
    await store.updateVideo(v.id, { dismissed: true });
    if (ls.get('mq-remove', true)) await removeEverywhere(v);
    S.currentId = null;
    toast('Descartado.');
  },
  async 'dismiss-id'(el) { await store.updateVideo(el.dataset.id, { dismissed: true }); },
  async calibrate(el) {
    const v = videoById(el.dataset.id);
    const level = el.dataset.level;
    if (!v) return;
    S.calibrated.add(v.id);
    await store.updateVideo(v.id, { attention: level, attentionSource: 'user' });
    if (v.channel) {
      const ids = S.data.videos.filter((x) => x.channel === v.channel && x.id !== v.id && x.attentionSource !== 'user').map((x) => x.id);
      if (ids.length) await store.updateVideos(ids, { attention: level, attentionSource: 'channel' });
      await store.setChannelPref(v.channel, level);
    }
    render();
  },
  'merge-topic'(el) {
    const from = topicOf(el.dataset.id);
    const others = S.data.topics.filter((t) => t.id !== from.id);
    if (!others.length) return toast('No hay otro tema con el que juntarlo.');
    openSheet(`
      <h2>Juntar «${esc(from.name)}» con…</h2>
      <p class="small">Sus vídeos pasarán al tema que elijas y «${esc(from.name)}» desaparecerá.</p>
      ${others.map((t) => `<button class="btn block" data-sheet-action="merge" data-id="${esc(t.id)}">${esc(t.name)} <span class="small" style="color:inherit;opacity:.8">· ${t.kind === 'ocio' ? 'ocio' : 'formativo'}</span></button>`).join('')}
      <button class="btn ghost" data-sheet-action="close">Cancelar</button>`, async (act, b) => {
      closeSheet();
      if (act !== 'merge') return;
      const ids = S.data.videos.filter((v) => v.topicId === from.id).map((v) => v.id);
      if (ids.length) await store.updateVideos(ids, { topicId: b.dataset.id, topicSource: 'merge' });
      await store.deleteTopic(from.id);
      toast(`Juntado: ${ids.length} vídeos movidos.`);
    });
  },
  async 'clean-keep'() {
    const v = videoById(S.cleanShownId);
    if (!v || v.reviewed || S.cleanBusy) return;
    S.cleanBusy = true; setTimeout(() => { S.cleanBusy = false; }, 250);
    S.cleanUndo.push({ id: v.id, action: 'keep' });
    S.cleanStats.reviewed++;
    const w = store.updateVideo(v.id, { reviewed: true });
    render();
    await w;
  },
  async 'clean-out'() {
    const v = videoById(S.cleanShownId);
    if (!v || v.reviewed || S.cleanBusy) return;
    S.cleanBusy = true; setTimeout(() => { S.cleanBusy = false; }, 250);
    S.cleanUndo.push({ id: v.id, action: 'out' });
    S.cleanStats.reviewed++;
    S.cleanStats.removed++;
    const w = store.updateVideo(v.id, { reviewed: true, dismissed: true });
    render();
    await w;
    // Se quita de YouTube al terminar (así "Deshacer" no deja nada a medias)
    for (const [playlistId, itemId] of Object.entries(v.playlistItems || {})) await store.queueRemoval({ videoId: v.id, playlistId, itemId });
  },
  async 'clean-undo'() {
    const last = S.cleanUndo.pop();
    if (!last) return;
    const v = videoById(last.id);
    S.cleanStats.reviewed = Math.max(0, S.cleanStats.reviewed - 1);
    if (last.action === 'out') {
      S.cleanStats.removed = Math.max(0, S.cleanStats.removed - 1);
      for (const [playlistId, itemId] of Object.entries(v?.playlistItems || {})) await store.clearRemoval(`${playlistId}_${itemId}`);
      await store.updateVideo(last.id, { reviewed: false, dismissed: false });
    } else {
      await store.updateVideo(last.id, { reviewed: false });
    }
  },
  async 'clean-done'(el) {
    S.cleanUndo = [];
    location.hash = el.getAttribute('href').slice(1) || 'now';
    const token = getYouTubeToken();
    if (S.cleanStats.removed && token) {
      try { await flushRemovals(token); toast(S.cleanStats.removed === 1 ? 'Quitado 1 vídeo de tus playlists de YouTube.' : `Quitados ${S.cleanStats.removed} vídeos de tus playlists de YouTube.`); } catch {}
    } else if (S.cleanStats.removed) {
      toast('Los quitaré de YouTube en la próxima sincronización.');
    }
    S.cleanStats = { reviewed: 0, removed: 0 };
  },
  'edit-attention'() { const v = videoById(S.currentId); if (v) sheetAttention(v); },
  'edit-topic'() { const v = videoById(S.currentId); if (v) sheetTopic(v); },
  async 'toggle-kind'(el) {
    const t = topicOf(el.dataset.id);
    await store.setTopic(t.id, { kind: t.kind === 'ocio' ? 'formativo' : 'ocio', kindSource: 'user', isNew: false });
  },
  'rename-topic'(el) {
    const t = topicOf(el.dataset.id);
    openSheet(`
      <h2>Renombrar tema</h2>
      <label class="small" for="topic-name">Nombre</label>
      <input id="topic-name" class="input" value="${esc(t.name)}">
      <div class="btn-row"><button class="btn ghost" data-sheet-action="close">Cancelar</button><button class="btn primary" data-sheet-action="save">Guardar</button></div>`, async (act, b, root) => {
      if (act === 'save') {
        const name = root.querySelector('#topic-name').value.trim();
        if (name) await store.setTopic(t.id, { name, nameSource: 'user', isNew: false });
      }
      closeSheet();
    });
  },
  sync() { sync(S.data.profile.playlists || []); },
  async 'change-playlists'() {
    S.playlists = null;
    try { await ensureToken(); } catch (e) { return toast('Sin permiso de YouTube: ' + (e.message || e)); }
    openSheet('<h2>Cargando playlists…</h2><div class="empty"><div class="spinner"></div></div>', () => {});
    await loadPlaylists();
    if (!S.playlists) return closeSheet();
    actions['reopen-playlists']();
  },
  'reopen-playlists'() {
    openSheet(`
      <h2>Tus playlists</h2>
      ${playlistRows('sheet')}
      <p class="small">Para añadir una playlist de otro canal, pega su enlace en el paso de elegir playlists o aquí:</p>
      <div class="field"><input id="pl-url-sheet" class="input" placeholder="Enlace de la playlist" autocomplete="off"><button class="btn" data-sheet-action="add-link">Añadir</button></div>
      <div class="btn-row"><button class="btn ghost" data-sheet-action="close">Cancelar</button><button class="btn primary" data-sheet-action="save">Guardar y sincronizar</button></div>`, (act, b, root) => {
      if (act === 'add-link') {
        // Conserva lo marcado y vuelve a abrir la hoja con la playlist nueva
        S.picked = new Set([...root.querySelectorAll('.pl:checked')].map((i) => i.value));
        const val = root.querySelector('#pl-url-sheet').value;
        addPlaylistByLink(val).then(() => { closeSheet(); actions['reopen-playlists'](); });
      } else if (act === 'save') {
        const ids = [...root.querySelectorAll('.pl:checked')].map((i) => i.value);
        closeSheet();
        if (ids.length) sync(ids);
      } else closeSheet();
    });
  },
  async 'process-now'() {
    toast('Procesando en el servidor…');
    try { const r = await store.processNow(); toast(r?.message || 'Ronda terminada.'); } catch (e) { toast('Error: ' + (e.message || e), 5000); }
  },
  'pref-remove'(el) { ls.set('mq-remove', el.checked); },
  async 'topic-seen'(el) { await store.setTopic(el.dataset.id, { isNew: false }); },
  async 'update-app'() {
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      await reg?.update();
      reg?.waiting?.postMessage('skip-waiting');
    } catch {}
    location.reload();
  },
  async signout() { await store.signOut(); location.reload(); },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.closest('#sheet-root')) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  if (el.tagName !== 'INPUT') e.preventDefault();
  Promise.resolve(fn(el)).catch((err) => toast(err.message || String(err))).finally(() => render());
});

document.addEventListener('submit', (e) => {
  const plForm = e.target.closest('[data-form="playlist-add"]');
  if (plForm) {
    e.preventDefault();
    const input = plForm.querySelector('input');
    addPlaylistByLink(input.value);
    return;
  }
  const form = e.target.closest('[data-form="inbox-add"]');
  if (!form) return;
  e.preventDefault();
  const input = form.querySelector('input');
  addToInbox(input.value).then(() => { input.value = ''; });
});

window.addEventListener('hashchange', () => { S.view = location.hash.replace('#', '') || 'now'; render(); window.scrollTo(0, 0); });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const pending = ls.get('mq-pending', null);
  if (pending && Date.now() - pending.openedAt > 20e3 && !$sheet.innerHTML) sheetAfterWatch(pending);
});

/* ---------------- Arranque ---------------- */
let unsub = null;
let firstData = true;
function startSubscription() {
  unsub?.();
  unsub = store.subscribe((data) => {
    S.data = data;
    if (firstData) render(); else renderSoon();
    if (firstData) {
      firstData = false;
      afterFirstData();
    }
  });
}

async function afterFirstData() {
  const prof = S.data.profile;
  if (!prof.importedAt) { loadPlaylists(); return; }
  // Compartido desde YouTube (share target)
  const params = new URLSearchParams(location.search);
  if (params.has('share')) {
    const text = [params.get('url'), params.get('text'), params.get('title')].filter(Boolean).join(' ');
    history.replaceState(null, '', location.pathname + location.hash);
    if (text) await addToInbox(text);
    location.hash = 'inbox';
  }
  // Sincronización silenciosa si hay permiso y hace más de 6 h
  if (getYouTubeToken() && Date.now() - (prof.lastSync || 0) > 6 * 36e5 && prof.playlists?.length) {
    sync(prof.playlists, { quiet: true });
  }
  const pending = ls.get('mq-pending', null);
  if (pending && Date.now() - pending.openedAt > 20e3) sheetAfterWatch(pending);
}

async function boot() {
  render();
  try {
    S.user = await store.init();
  } catch (e) {
    $app.innerHTML = `<div class="box empty"><h2>No se pudo arrancar</h2><p>${esc(e.message || e)}</p></div>`;
    return;
  }
  S.ready = true;
  if (S.user) startSubscription();
  else render();
}

/* ---------------- Aviso de versión nueva ---------------- */
let loadedVersion = null;
async function checkVersion() {
  try {
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const { version } = await r.json();
    if (!loadedVersion) { loadedVersion = version; if (S.view === 'settings') render(); return; }
    if (version !== loadedVersion && !S.updateAvailable) { S.updateAvailable = true; render(); }
  } catch {}
}
checkVersion();
setInterval(checkVersion, 10 * 60e3);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot();
