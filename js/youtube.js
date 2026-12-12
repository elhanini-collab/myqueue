// Acceso a YouTube Data API v3 con el token del usuario.
import { DEMO } from './config.js';
import { DEMO_VIDEOS } from './demo-data.js';

const API = 'https://www.googleapis.com/youtube/v3/';

export class YouTubeAuthError extends Error {}
export class YouTubeForbiddenError extends Error {}

async function yt(token, path, params = {}, method = 'GET') {
  const url = new URL(API + path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw new YouTubeAuthError('El permiso de YouTube ha caducado');
  if (method === 'DELETE') {
    if (res.status === 204 || res.status === 404) return null; // 404: ya no estaba
    if (res.status === 403) throw new YouTubeForbiddenError('Sin permiso para quitarlo de esa playlist');
    throw new Error(`YouTube ${res.status}`);
  }
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error?.message || `YouTube ${res.status}`);
  return body;
}

async function paged(token, path, params) {
  const out = [];
  let pageToken = '';
  do {
    const body = await yt(token, path, { ...params, maxResults: 50, ...(pageToken ? { pageToken } : {}) });
    out.push(...(body.items || []));
    pageToken = body.nextPageToken || '';
  } while (pageToken);
  return out;
}

export function parseDuration(iso) {
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
  if (!m) return 0;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

export async function listPlaylists(token) {
  if (DEMO) {
    return [
      { id: 'demo', title: 'Aprender IA', count: 6 },
      { id: 'demo2', title: 'Trabajo', count: 4 },
      { id: 'demo3', title: 'Para luego', count: 6 },
    ];
  }
  const items = await paged(token, 'playlists', { part: 'snippet,contentDetails', mine: 'true' });
  return items.map((p) => ({ id: p.id, title: p.snippet.title, count: p.contentDetails.itemCount }));
}

export function extractPlaylistId(text) {
  if (!text) return null;
  const m = /[?&]list=([A-Za-z0-9_-]+)/.exec(text);
  if (m) return m[1];
  const bare = /^(PL|UU|FL|OL|LL)[A-Za-z0-9_-]{8,}$/.exec(text.trim());
  return bare ? bare[0] : null;
}

/** Datos de una playlist cualquiera (pública u oculta), sea del canal que sea. */
export async function playlistInfo(token, id) {
  if (id === 'WL' || id === 'LL') throw new Error('YouTube no deja leer "Ver más tarde" ni "Me gusta" desde fuera');
  if (DEMO) return { id, title: 'Playlist añadida por enlace', count: 0, channel: 'Otro canal', external: true };
  const [pl, me] = await Promise.all([
    yt(token, 'playlists', { part: 'snippet,contentDetails', id }),
    yt(token, 'channels', { part: 'id', mine: 'true' }).catch(() => ({ items: [] })),
  ]);
  const p = pl.items?.[0];
  if (!p) throw new Error('No encuentro esa playlist. ¿Es privada de otro canal?');
  return {
    id: p.id, title: p.snippet.title, count: p.contentDetails.itemCount, channel: p.snippet.channelTitle,
    external: p.snippet.channelId !== me.items?.[0]?.id,
  };
}

/**
 * Lee las playlists elegidas y devuelve los vídeos listos para guardar (sin pisar el análisis).
 * onProgress(texto) para ir mostrando el avance.
 */
export async function fetchVideos(token, playlistIds, onProgress = () => {}) {
  if (DEMO) {
    return DEMO_VIDEOS.map((d) => ({
      id: d.id, title: d.title, channel: d.channel, durationSec: d.durationSec, addedAt: d.addedAt,
      source: 'playlist', thumb: null, playlistItems: { demo: 'item-' + d.id }, description: '',
    }));
  }
  const byId = new Map();
  for (const [i, pid] of playlistIds.entries()) {
    onProgress(`Leyendo playlist ${i + 1} de ${playlistIds.length}…`);
    const items = await paged(token, 'playlistItems', { part: 'snippet,contentDetails,status', playlistId: pid });
    for (const it of items) {
      const vid = it.contentDetails?.videoId;
      const privacy = it.status?.privacyStatus;
      if (!vid || privacy === 'private' || privacy === 'privacyStatusUnspecified') continue;
      const addedAt = Date.parse(it.snippet?.publishedAt) || Date.now();
      const prev = byId.get(vid);
      if (prev) {
        prev.playlistItems[pid] = it.id;
        prev.addedAt = Math.min(prev.addedAt, addedAt);
      } else {
        byId.set(vid, { id: vid, addedAt, playlistItems: { [pid]: it.id }, source: 'playlist' });
      }
    }
  }
  const ids = [...byId.keys()];
  for (let i = 0; i < ids.length; i += 50) {
    onProgress(`Leyendo detalles de vídeos ${Math.min(i + 50, ids.length)} de ${ids.length}…`);
    const body = await yt(token, 'videos', { part: 'snippet,contentDetails', id: ids.slice(i, i + 50).join(',') });
    for (const v of body.items || []) {
      const row = byId.get(v.id);
      row.title = v.snippet.title;
      row.channel = v.snippet.channelTitle;
      row.channelId = v.snippet.channelId;
      row.description = (v.snippet.description || '').slice(0, 1500);
      row.durationSec = parseDuration(v.contentDetails.duration);
      row.categoryId = v.snippet.categoryId || '';
      row.thumb = v.snippet.thumbnails?.medium?.url || v.snippet.thumbnails?.default?.url || null;
      row.live = v.snippet.liveBroadcastContent !== 'none';
    }
  }
  // Fuera los que YouTube ya no devuelve (borrados) y los directos en curso
  return [...byId.values()].filter((v) => v.title && !v.live).map(({ live, ...v }) => v);
}

/** Datos básicos de un vídeo suelto (para la bandeja). */
export async function fetchOne(token, videoId) {
  if (DEMO || !token) return { id: videoId, title: 'Vídeo añadido a la bandeja', channel: '', durationSec: 600, thumb: null };
  const body = await yt(token, 'videos', { part: 'snippet,contentDetails', id: videoId });
  const v = body.items?.[0];
  if (!v) throw new Error('No encuentro ese vídeo (¿es privado?)');
  return {
    id: v.id, title: v.snippet.title, channel: v.snippet.channelTitle, channelId: v.snippet.channelId,
    description: (v.snippet.description || '').slice(0, 1500), durationSec: parseDuration(v.contentDetails.duration),
    categoryId: v.snippet.categoryId || '', thumb: v.snippet.thumbnails?.medium?.url || null,
  };
}

export async function removeFromPlaylist(token, itemId) {
  if (DEMO) return;
  await yt(token, 'playlistItems', { id: itemId }, 'DELETE');
}

export function extractVideoId(text) {
  if (!text) return null;
  const m = /(?:youtu\.be\/|v=|\/shorts\/|\/live\/|\/embed\/)([A-Za-z0-9_-]{11})/.exec(text);
  if (m) return m[1];
  const bare = /^[A-Za-z0-9_-]{11}$/.exec(text.trim());
  return bare ? bare[0] : null;
}

export const watchUrl = (id, startSec = 0) =>
  `https://www.youtube.com/watch?v=${id}${startSec > 0 ? `&t=${Math.floor(startSec)}s` : ''}`;

// Lista temporal de YouTube con varios vídeos seguidos (para escuchar o de fondo)
export const queueUrl = (ids) => `https://www.youtube.com/watch_videos?video_ids=${ids.join(',')}`;
