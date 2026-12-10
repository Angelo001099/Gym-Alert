// Collegamento a Dropbox senza server: OAuth con PKCE, token di aggiornamento salvato su questo iPad.
// L'app Dropbox ha accesso solo alla sua cartella (Applicazioni/<nome app>): i percorsi qui partono da lì.
const K = { key: 'gymalert.dbx.appkey', refresh: 'gymalert.dbx.refresh', access: 'gymalert.dbx.access', exp: 'gymalert.dbx.exp', verifier: 'gymalert.dbx.verifier' };
const ls = {
  get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} }
};
// App key pubblica dell'app Dropbox di Angelo (con PKCE il segreto non serve e non va mai messo qui)
const DEFAULT_KEY = 'ix67be9k4e2t6ze';
const redirectUri = () => location.origin + location.pathname;
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// Dropbox-API-Arg accetta solo ASCII: i caratteri accentati vanno scritti come \uXXXX
const argHeader = o => JSON.stringify(o).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export const dbx = {
  appKey: () => ls.get(K.key) || DEFAULT_KEY,
  setAppKey(k) { ls.set(K.key, (k || '').trim() || null); },
  connected: () => !!ls.get(K.refresh),
  disconnect() { for (const k of [K.refresh, K.access, K.exp]) ls.set(k, null); },

  async connect() {
    const key = this.appKey(); if (!key) throw new Error('Manca la App key di Dropbox');
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    ls.set(K.verifier, verifier);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const q = new URLSearchParams({ client_id: key, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', token_access_type: 'offline', redirect_uri: redirectUri() });
    location.href = 'https://www.dropbox.com/oauth2/authorize?' + q;
  },
  // al ritorno da Dropbox: ?code=... nell'indirizzo
  async finishLogin() {
    const p = new URLSearchParams(location.search), code = p.get('code');
    if (!code) return p.get('error') ? { error: p.get('error_description') || p.get('error') } : null;
    history.replaceState(null, '', redirectUri());
    const body = new URLSearchParams({ code, grant_type: 'authorization_code', code_verifier: ls.get(K.verifier) || '', client_id: this.appKey(), redirect_uri: redirectUri() });
    const r = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) return { error: j.error_description || 'Dropbox non ha confermato il collegamento' };
    ls.set(K.refresh, j.refresh_token); this._save(j); ls.set(K.verifier, null);
    return { ok: true };
  },
  _save(j) { ls.set(K.access, j.access_token); ls.set(K.exp, String(Date.now() + (j.expires_in || 14400) * 1000 - 60000)); },
  async token() {
    const a = ls.get(K.access), e = Number(ls.get(K.exp) || 0);
    if (a && Date.now() < e) return a;
    const rt = ls.get(K.refresh); if (!rt) throw Object.assign(new Error('Dropbox non collegato'), { code: 'not_connected' });
    const r = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: this.appKey() }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { if (r.status === 400 || r.status === 401) this.disconnect(); throw Object.assign(new Error(j.error_description || 'Accesso a Dropbox scaduto'), { code: 'auth' }); }
    this._save(j); return j.access_token;
  },
  async rpc(path, arg) {
    const r = await fetch('https://api.dropboxapi.com/2/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + await this.token(), 'Content-Type': 'application/json' }, body: JSON.stringify(arg ?? null) });
    const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (e) {}
    if (!r.ok) throw Object.assign(new Error((j && j.error_summary) || txt || ('HTTP ' + r.status)), { status: r.status, summary: j && j.error_summary });
    return j;
  },
  async upload(path, text) {
    const r = await fetch('https://content.dropboxapi.com/2/files/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + await this.token(), 'Dropbox-API-Arg': argHeader({ path, mode: 'overwrite', mute: true }), 'Content-Type': 'application/octet-stream' }, body: new TextEncoder().encode(text) });
    if (!r.ok) throw Object.assign(new Error('Caricamento non riuscito (' + r.status + ')'), { status: r.status });
    return r.json();
  },
  async download(path) {
    const r = await fetch('https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { Authorization: 'Bearer ' + await this.token(), 'Dropbox-API-Arg': argHeader({ path }) } });
    if (!r.ok) throw Object.assign(new Error('Download non riuscito (' + r.status + ')'), { status: r.status });
    return r.text();
  },
  async ensureFolder(path) {
    try { await this.rpc('files/create_folder_v2', { path, autorename: false }); }
    catch (e) { if (!/conflict/.test(e.summary || e.message)) throw e; }
  },
  async list(path) {
    try { const j = await this.rpc('files/list_folder', { path, recursive: false }); return j.entries || []; }
    catch (e) { if (/not_found/.test(e.summary || e.message)) return []; throw e; }
  },
  async remove(path) { try { await this.rpc('files/delete_v2', { path }); } catch (e) {} },
  // prepara la cartella dell'app: piani dal quaderno, sedute dal trainer, un file che il quaderno usa per trovarla
  async setup() {
    await this.ensureFolder('/piani'); await this.ensureFolder('/live');
    await this.upload('/gym-alert.txt', 'Cartella di Gym Alert. piani: allenamenti mandati dal Quaderno. live: serie registrate dal Trainer.\n');
  },
  // l'ultimo piano mandato dal quaderno (i file si chiamano con data e ora, il più recente è l'ultimo in ordine alfabetico)
  async latestPlan() {
    const files = (await this.list('/piani')).filter(f => f['.tag'] === 'file' && /\.(txt|json)$/.test(f.name)).sort((a, b) => a.name < b.name ? 1 : -1);
    if (!files.length) return null;
    const txt = await this.download(files[0].path_lower);
    for (const old of files.slice(6)) this.remove(old.path_lower);
    try { return JSON.parse(txt); } catch (e) { return null; }
  }
};
