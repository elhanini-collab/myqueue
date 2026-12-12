// Capa de datos: Firebase (real) o localStorage (modo demo), con la misma interfaz.
import { CONFIG, DEMO } from './config.js';
import { DEMO_TOPICS, DEMO_VIDEOS, DEMO_LOGS } from './demo-data.js';

const FB = 'https://www.gstatic.com/firebasejs/11.0.2/';
const TOKEN_KEY = 'mq-yt-token';

function saveToken(token) {
  try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, exp: Date.now() + 55 * 60e3 })); } catch {}
}
export function getYouTubeToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    return t && t.exp > Date.now() ? t.token : null;
  } catch { return null; }
}

/* ---------------- Firebase ---------------- */
class FirebaseStore {
  async init() {
    const [{ initializeApp }, auth, fs, fn] = await Promise.all([
      import(FB + 'firebase-app.js'),
      import(FB + 'firebase-auth.js'),
      import(FB + 'firebase-firestore.js'),
      import(FB + 'firebase-functions.js'),
    ]);
    this.A = auth; this.F = fs; this.Fn = fn;
    this.app = initializeApp(CONFIG.firebase);
    this.auth = auth.getAuth(this.app);
    this.db = fs.initializeFirestore(this.app, { localCache: fs.persistentLocalCache() });
    this.functions = fn.getFunctions(this.app, CONFIG.functionsRegion);
    this.user = await new Promise((res) => {
      const off = auth.onAuthStateChanged(this.auth, (u) => { off(); res(u); });
    });
    return this.user;
  }

  /** Inicia sesión con Google pidiendo permiso de YouTube. Devuelve el token de YouTube. */
  async signIn() {
    const { GoogleAuthProvider, signInWithPopup } = this.A;
    const provider = new GoogleAuthProvider();
    provider.addScope(CONFIG.youtubeScope);
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(this.auth, provider);
    const cred = GoogleAuthProvider.credentialFromResult(result);
    this.user = result.user;
    if (cred?.accessToken) saveToken(cred.accessToken);
    const { doc, setDoc, serverTimestamp } = this.F;
    await setDoc(doc(this.db, 'users', this.user.uid), { email: this.user.email || '', active: true, lastSeen: serverTimestamp() }, { merge: true });
    return cred?.accessToken || null;
  }

  async signOut() { await this.A.signOut(this.auth); }

  col(name) { return this.F.collection(this.db, 'users', this.user.uid, name); }
  ref(name, id) { return this.F.doc(this.db, 'users', this.user.uid, name, id); }

  subscribe(cb) {
    const { onSnapshot, query, where, doc } = this.F;
    const state = { videos: [], topics: [], logs: [], meta: {}, profile: {} };
    const emit = () => cb({ ...state });
    const since = Date.now() - 60 * 864e5;
    const offs = [
      onSnapshot(this.col('videos'), (s) => { state.videos = s.docs.map((d) => d.data()); emit(); }),
      onSnapshot(this.col('topics'), (s) => { state.topics = s.docs.map((d) => ({ id: d.id, ...d.data() })); emit(); }),
      onSnapshot(query(this.col('logs'), where('at', '>=', since)), (s) => { state.logs = s.docs.map((d) => d.data()); emit(); }),
      onSnapshot(this.ref('meta', 'processing'), (d) => { state.meta = d.data() || {}; emit(); }),
      onSnapshot(doc(this.db, 'users', this.user.uid), (d) => { state.profile = d.data() || {}; emit(); }),
    ];
    return () => offs.forEach((f) => f());
  }

  async setProfile(patch) {
    await this.F.setDoc(this.F.doc(this.db, 'users', this.user.uid), patch, { merge: true });
  }

  /** Guarda o actualiza vídeos en lotes de 400 (merge: no pisa lo ya analizado). */
  async upsertVideos(list) {
    const { writeBatch } = this.F;
    for (let i = 0; i < list.length; i += 400) {
      const batch = writeBatch(this.db);
      for (const v of list.slice(i, i + 400)) batch.set(this.ref('videos', v.id), v, { merge: true });
      await batch.commit();
    }
  }

  async updateVideo(id, patch) { await this.F.setDoc(this.ref('videos', id), patch, { merge: true }); }
  async updateVideos(ids, patch) {
    const { writeBatch } = this.F;
    for (let i = 0; i < ids.length; i += 400) {
      const batch = writeBatch(this.db);
      ids.slice(i, i + 400).forEach((id) => batch.set(this.ref('videos', id), patch, { merge: true }));
      await batch.commit();
    }
  }
  async setTopic(id, patch) { await this.F.setDoc(this.ref('topics', id), patch, { merge: true }); }
  async deleteTopic(id) { await this.F.deleteDoc(this.ref('topics', id)); }
  async setChannelPref(channel, level) {
    if (!channel) return;
    await this.F.setDoc(this.ref('meta', 'channels'), { [channel]: level }, { merge: true });
  }
  async setChannelTopic(channel, topicId) {
    if (!channel) return;
    await this.F.setDoc(this.ref('meta', 'channelTopics'), { [channel]: topicId }, { merge: true });
  }
  async addLog(log) { await this.F.addDoc(this.col('logs'), log); }

  async queueRemoval(r) { await this.F.setDoc(this.ref('removals', `${r.playlistId}_${r.itemId}`), r); }
  async listRemovals() {
    const s = await this.F.getDocs(this.col('removals'));
    return s.docs.map((d) => ({ _id: d.id, ...d.data() }));
  }
  async clearRemoval(id) { await this.F.deleteDoc(this.ref('removals', id)); }

  async processNow() {
    const call = this.Fn.httpsCallable(this.functions, 'processNow', { timeout: 540e3 });
    return (await call({})).data;
  }
  async analyzeVideo(videoId) {
    const call = this.Fn.httpsCallable(this.functions, 'analyzeVideo', { timeout: 300e3 });
    return (await call({ videoId })).data;
  }
}

/* ---------------- Demo (localStorage) ---------------- */
const DEMO_KEY = 'mq-demo-v1';
class DemoStore {
  async init() {
    this.listeners = new Set();
    this.load();
    this.user = this.data.signedIn ? { uid: 'demo', email: 'demo@myqueue' } : null;
    return this.user;
  }
  load() {
    try { this.data = JSON.parse(localStorage.getItem(DEMO_KEY) || 'null'); } catch { this.data = null; }
    if (!this.data) {
      this.data = { signedIn: false, videos: {}, topics: {}, logs: [], meta: {}, profile: {}, removals: {} };
    }
  }
  save() {
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(this.data)); } catch {}
    const snap = this.snapshot();
    this.listeners.forEach((cb) => cb(snap));
  }
  snapshot() {
    const d = this.data;
    return {
      videos: Object.values(d.videos),
      topics: Object.entries(d.topics).map(([id, t]) => ({ id, ...t })),
      logs: d.logs,
      meta: d.meta,
      profile: d.profile,
    };
  }
  async signIn() {
    this.data.signedIn = true;
    this.user = { uid: 'demo', email: 'demo@myqueue' };
    this.save();
    saveToken('demo-token');
    return 'demo-token';
  }
  async signOut() { localStorage.removeItem(DEMO_KEY); this.load(); this.user = null; }
  subscribe(cb) {
    this.listeners.add(cb);
    cb(this.snapshot());
    return () => this.listeners.delete(cb);
  }
  async setProfile(patch) { Object.assign(this.data.profile, patch); this.save(); }
  async upsertVideos(list) {
    for (const v of list) this.data.videos[v.id] = deepMerge(this.data.videos[v.id] || {}, v);
    this.save();
  }
  async updateVideo(id, patch) { this.data.videos[id] = deepMerge(this.data.videos[id] || { id }, patch); this.save(); }
  async updateVideos(ids, patch) { ids.forEach((id) => { this.data.videos[id] = deepMerge(this.data.videos[id] || { id }, patch); }); this.save(); }
  async setTopic(id, patch) { this.data.topics[id] = { ...(this.data.topics[id] || {}), ...patch }; this.save(); }
  async deleteTopic(id) { delete this.data.topics[id]; this.save(); }
  async setChannelPref(channel, level) { this.data.channels = { ...(this.data.channels || {}), [channel]: level }; this.save(); }
  async setChannelTopic(channel, topicId) { this.data.channelTopics = { ...(this.data.channelTopics || {}), [channel]: topicId }; this.save(); }
  async addLog(log) { this.data.logs.push(log); this.save(); }
  async queueRemoval(r) { this.data.removals[`${r.playlistId}_${r.itemId}`] = r; this.save(); }
  async listRemovals() { return Object.entries(this.data.removals).map(([_id, r]) => ({ _id, ...r })); }
  async clearRemoval(id) { delete this.data.removals[id]; this.save(); }

  /** Simula el servidor: temas al momento, muestras y análisis poco a poco. */
  async processNow() {
    const vids = this.data.videos;
    if (!Object.keys(this.data.topics).length) DEMO_TOPICS.forEach((t) => { this.data.topics[t.id] = { name: t.name, kind: t.kind }; });
    for (const id of Object.keys(vids)) {
      const seed = DEMO_VIDEOS.find((d) => d.id === id);
      if (!vids[id].status?.text) {
        vids[id] = deepMerge(vids[id], { topicId: seed?.topicId || 'ia', attention: seed?.attention || 'escucha', confidence: 0.7, attentionSource: 'text', status: { text: true } });
      }
    }
    if (!this.data.logs.length) this.data.logs = [...DEMO_LOGS];
    this.save();
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const pending = Object.values(this.data.videos).filter((v) => !v.status?.full);
      if (!pending.length) return clearInterval(this.timer);
      const v = pending[0];
      const seed = DEMO_VIDEOS.find((d) => d.id === v.id) || {};
      if (!v.status.sample) v.status.sample = true;
      else {
        v.status.full = true;
        if (!v.summary?.length) v.summary = seed.summary?.length ? seed.summary : ['Resumen de ejemplo: idea principal del vídeo.', 'Segunda idea clave.', 'Tercera idea clave.'];
        if (!v.segments?.length) v.segments = seed.segments?.length ? seed.segments : [{ start: 60, end: Math.min(v.durationSec, 60 + v.durationSec * 0.45), why: 'Parte central' }];
      }
      this.save();
    }, 1500);
    return { ok: true };
  }
  async analyzeVideo(videoId) {
    const v = this.data.videos[videoId];
    if (v && !v.status.full) {
      v.status = { ...v.status, sample: true, full: true };
      v.summary = v.summary?.length ? v.summary : ['Resumen de ejemplo: idea principal del vídeo.', 'Segunda idea clave.', 'Tercera idea clave.'];
      v.segments = v.segments?.length ? v.segments : [{ start: 45, end: Math.min(v.durationSec, 45 + v.durationSec * 0.4), why: 'Parte central' }];
      this.save();
    }
    return { ok: true };
  }
}

function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, val] of Object.entries(b)) {
    out[k] = val && typeof val === 'object' && !Array.isArray(val) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])
      ? deepMerge(a[k], val) : val;
  }
  return out;
}

export const store = DEMO ? new DemoStore() : new FirebaseStore();
