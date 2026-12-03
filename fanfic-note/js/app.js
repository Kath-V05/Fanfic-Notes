/* ===== app.js: interfaz, estados, editor, línea del tiempo y respaldo ===== */
import * as db from './db.js';
import { sanitize, plainToHtml, wordCount, replaceInHtml } from './text.js';

/* ===== SECCIÓN: utilidades y estado global ===== */
const $ = (s, r = document) => r.querySelector(s);
const uid = () => crypto.randomUUID(), now = () => new Date().toISOString();
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fd = d => new Date(d).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' });
const app = $('#app');
const ink = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#101B4D' : '#fff'; };   // texto oscuro o claro según el fondo
const HERO = '<div class="hero"><svg viewBox="0 0 120 100" width="120" aria-hidden="true"><path d="M60 20c-14-8-34-8-48-2v62c14-6 34-6 48 2 14-8 34-8 48-2V18c-14-6-34-6-48 2z" style="fill:var(--surface);stroke:var(--text);stroke-width:3;stroke-linejoin:round"/><path d="M60 20v62" style="stroke:var(--text);stroke-width:3"/><g style="fill:var(--coral)"><circle cx="98" cy="9" r="6"/><circle cx="106" cy="15" r="6"/><circle cx="103" cy="24" r="6"/><circle cx="93" cy="24" r="6"/><circle cx="90" cy="15" r="6"/></g><circle cx="98" cy="17" r="4.5" style="fill:var(--honey)"/></svg><h2>Tu historia empieza aquí</h2><p class="muted">Crea tu primera colección con el botón + y dentro tus historias y capítulos</p></div>';
const S = { folders: [], notes: [], statuses: [], settings: { id: 'main', timelineMode: 'left', timelineOpen: false, collapsed: {}, seeded: false, lastExportAt: null, stats: {}, goal: 500, remindDays: 7, author: '', hideMature: false, filter: {}, firstUse: null, view: 'list-simple', sort: { by: 'updatedAt', dir: 'desc' }, timelineFull: false, timelineSize: { w: 360, h: null }, theme: 'system', paletteV2: false, structureV2: false, focus: { size: 18, typewriter: false, dim: false } } };
let cur = null, pending = null;                                       // nota abierta y guardado pendiente
const saveSettings = () => db.put('settings', S.settings);

/* ===== SECCIÓN: avisos (toast) y hoja de acciones ===== */
function toast(msg, label, fn) {
  const t = $('#toast'); t.innerHTML = esc(msg) + (label ? ` <button>${esc(label)}</button>` : '');
  t.classList.add('show'); if (label) t.querySelector('button').onclick = () => { fn(); t.classList.remove('show'); };
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), label ? 9000 : 3000);
}
function sheet(title, items) {                                        // items: [[texto, función], ...]
  const d = document.createElement('dialog'); d.className = 'sheet';
  d.innerHTML = `<h3>${esc(title)}</h3>` + items.map((it, i) => `<button data-i="${i}">${esc(it[0])}</button>`).join('') + '<button data-i="x">Cancelar</button>';
  d.onclick = e => { const b = e.target.closest('button'); if (e.target === d || b?.dataset.i === 'x') return d.close(); if (b) { d.close(); items[b.dataset.i][1](); } };
  d.onclose = () => d.remove(); document.body.append(d); d.showModal();
}

/* ===== SECCIÓN: carga de datos desde IndexedDB ===== */
async function loadData() {
  S.folders = await db.all('folders'); S.notes = await db.all('notes');
  S.statuses = (await db.all('statuses')).sort((a, b) => a.order - b.order);
  const st = (await db.all('settings'))[0]; if (st) S.settings = { ...S.settings, ...st };
}

/* ===== SECCIÓN: estructura Colección > Historia > Capítulo ===== */
/* Colección = carpeta raíz · Historia = subcarpeta de una colección · Capítulo = archivo (nota) */
const isCol = f => !f.parentId && f.kind !== 'story';                 // una historia sin colección tiene kind 'story'
const standalone = () => S.folders.filter(f => f.kind === 'story' && !f.parentId);
const cols = () => S.folders.filter(isCol).sort((a, b) => a.name.localeCompare(b.name, 'es'));
const storiesOf = cid => S.folders.filter(f => f.parentId === cid);
const live = () => S.notes.filter(n => !n.archived && !n.deletedAt);                 // capítulos visibles
const chaptersOf = (sid, all = false) => S.notes.filter(n => n.folderId === sid && (all || (!n.archived && !n.deletedAt))).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || '').localeCompare(b.createdAt || ''));
const words = arr => arr.reduce((a, n) => a + (n.wordCount || 0), 0);
const lastUpd = f => chaptersOf(f.id).reduce((m, n) => n.updatedAt > m ? n.updatedAt : m, f.updatedAt);   // última actividad de una historia
const pathOf = id => { const p = []; for (let f = S.folders.find(x => x.id === id); f; f = S.folders.find(x => x.id === f.parentId)) p.unshift(f.name || 'Sin título'); return p.join(' › ') || 'Sin historia'; };
const list = v => v.split(',').map(x => x.trim()).filter(Boolean);
const nextOrder = a => a.length ? Math.max(...a.map(x => x.order ?? 0)) + 1 : 0;
const touch = async f => { f.updatedAt = now(); await db.put('folders', f); };

/* ===== SECCIÓN: migración desde carpetas y notas sueltas a Colección > Historia > Capítulo (idempotente) ===== */
const liftFandom = (folders, notes) => {                              // el fandom pertenece solo a la colección: se toma del primero que lo tenga
  for (const c of folders) if (!c.parentId && c.kind !== 'story' && !c.fandom) {
    const ids = folders.filter(x => x.parentId === c.id).map(x => x.id);
    c.fandom = folders.find(x => x.parentId === c.id && x.fandom)?.fandom || notes.find(n => ids.includes(n.folderId) && n.fandom)?.fandom || '';
  }
};
const progressOf = (n, sts = []) => {                                 // estado antiguo → completo / incompleto + sin empezar / en progreso
  if (n.progress != null) return n; const t = (sts.find(x => x.id === n.statusId)?.name || '').toLowerCase();
  return { ...n, progress: /progres|curso|revis/.test(t) ? 'en_progreso' : 'sin_empezar', complete: !!n.complete || /complet|termin/.test(t) };
};
function toStories(d) {
  const folders = d.folders.map(f => ({ ...f })), notes = d.notes.map(n => progressOf({ pairings: [], warnings: [], mature: false, complete: false, ...n }, d.statuses)), byId = new Map(folders.map(f => [f.id, f]));
  folders.forEach(f => { if (f.parentId && !byId.has(f.parentId)) { f.parentId = null; f.kind = 'story'; } });          // referencias rotas → colección
  const top = f => { let g = f, k = 0; while (g.parentId && k++ < 50) g = byId.get(g.parentId); return g; };
  folders.forEach(f => { if (f.parentId || f.kind === 'story') { if (f.parentId) f.parentId = top(f).id; Object.assign(f, { kind: 'story', progress: f.progress ?? 'sin_empezar', description: f.description ?? '', tags: f.tags ?? [], fandom: f.fandom ?? '', characters: f.characters ?? [], pairings: f.pairings ?? [], mature: !!f.mature, complete: !!f.complete, cover: f.cover ?? '' }); } });   // niveles profundos → historias
  let orphan;
  notes.forEach(n => {
    const f = byId.get(n.folderId); if (f && (f.parentId || f.kind === 'story')) return;                                 // ya es un capítulo de una historia
    const col = f;                                                    // sin carpeta → historia sin colección
    const s = { id: uid(), name: n.title || '', kind: 'story', progress: n.progress ?? 'sin_empezar', parentId: col ? col.id : null, description: n.description || '', tags: n.tags || [], fandom: n.fandom || '', characters: n.characters || [], pairings: [], mature: false, complete: false, cover: '', createdAt: n.createdAt, updatedAt: n.updatedAt };
    folders.push(s); byId.set(s.id, s); n.folderId = s.id; delete n.order;                       // cada nota suelta se vuelve una historia con 1 capítulo
  });
  const g = {}; notes.forEach(n => (g[n.folderId] ||= []).push(n));
  Object.values(g).forEach(l => l.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || (a.createdAt || '').localeCompare(b.createdAt || '')).forEach((n, k) => n.order = k));
  liftFandom(folders, notes);
  return { ...d, folders, notes };
}
async function migrateStructure() {                                   // una sola vez al abrir la app
  if (S.settings.structureV2) return;
  const before = S.settings.structureV2; S.settings.structureV2 = true;
  try {
    if (S.folders.length || S.notes.length) { const d = toStories({ folders: S.folders, notes: S.notes }); await db.replaceAll({ folders: d.folders, notes: d.notes, statuses: S.statuses, settings: [S.settings] }); S.folders = d.folders; S.notes = d.notes; }
    else await saveSettings();
  } catch (e) { console.error(e); S.settings.structureV2 = before; }
}

async function migrateFandom() {                                      // una vez: el fandom de historias y capítulos sube a su colección
  if (S.settings.fandomV1) return; S.settings.fandomV1 = true; liftFandom(S.folders, S.notes);
  for (const c of S.folders) if (isCol(c) && c.fandom) await db.put('folders', c);
  await saveSettings();
}
async function migrateProgress() {                                    // una vez: los estados antiguos pasan a completo/incompleto + sin empezar/en progreso
  if (S.settings.progressV1) return; S.settings.progressV1 = true;
  for (const n of S.notes) if (n.progress == null) { Object.assign(n, progressOf(n, S.statuses)); await db.put('notes', n); }
  for (const f of S.folders) if (!isCol(f) && f.progress == null) { f.progress = 'sin_empezar'; f.kind = 'story'; await db.put('folders', f); }
  await saveSettings();
}
async function migrateTitles() {                                        // una vez: el texto «Historia sin título» pasa de valor real a texto de ayuda
  if (S.settings.placeholdersV1) return; S.settings.placeholdersV1 = true;
  for (const f of S.folders) if (f.name === 'Historia sin título') { f.name = ''; await db.put('folders', f); }
  await saveSettings();
}

/* ===== SECCIÓN: crear, renombrar, mover y eliminar (colecciones, historias, capítulos) ===== */
async function newCol() {                                           // abre la pantalla de la nueva colección (título vacío, con texto de ayuda)
  const f = { id: uid(), name: '', description: '', tags: [], cover: '', parentId: null, order: nextOrder(S.folders.filter(isCol)), createdAt: now(), updatedAt: now() };
  S.folders.push(f); await db.put('folders', f); location.hash = '#/coleccion/' + f.id; return f;
}
async function newStory(colId) {                                      // colId: id de colección, 'none' (sin colección) o vacío para elegir
  if (!colId) {
    const o = cols(); if (!o.length) return newStory('none');
    return sheet('¿Dónde va la historia?', [['Sin colección', () => newStory('none')], ...o.map(c => [c.name || 'Colección sin título', () => newStory(c.id)])]);
  }
  const pid = colId === 'none' ? null : colId;
  const f = { id: uid(), kind: 'story', name: '', parentId: pid, description: '', tags: [], fandom: '', characters: [], pairings: [], mature: false, complete: false, progress: 'sin_empezar', cover: '', order: nextOrder(S.folders.filter(x => !isCol(x) && (x.parentId || null) === pid)), createdAt: now(), updatedAt: now() };
  S.folders.push(f); await db.put('folders', f); location.hash = '#/historia/' + f.id;
}
async function newChapter(sid) {
  const all = chaptersOf(sid, true), n = { id: uid(), folderId: sid, title: '', description: '', progress: 'sin_empezar', fandom: '', characters: [], tags: [], pairings: [], warnings: [], mature: false, complete: false, content: '', wordCount: 0, createdAt: now(), updatedAt: now(), archived: false, deletedAt: null, order: all.length ? Math.max(...all.map(x => x.order ?? 0)) + 1 : 0, timeline: [] };
  S.notes.push(n); await db.put('notes', n); location.hash = '#/capitulo/' + n.id;
}
async function renameF(id) { const f = S.folders.find(x => x.id === id), n = prompt('Nuevo nombre', f.name)?.trim(); if (!n) return; f.name = n; await touch(f); render(); }
async function moveStory(id) {                                        // mover una historia a otra colección o dejarla sin colección
  const f = S.folders.find(x => x.id === id), o = cols().filter(c => c.id !== f.parentId);
  const go = async pid => { f.parentId = pid; f.kind = 'story'; f.order = nextOrder(S.folders.filter(x => !isCol(x) && x.id !== id && (x.parentId || null) === pid)); await touch(f); render(); };
  sheet('Mover a…', [...(f.parentId ? [['Sin colección', () => go(null)]] : []), ...o.map(c => [c.name || 'Colección sin título', () => go(c.id)])]);
}
async function moveF(id, d) {                                         // sube o baja una colección o historia entre sus hermanas (activa el orden manual)
  const f = S.folders.find(x => x.id === id), sib = (isCol(f) ? S.folders.filter(isCol) : S.folders.filter(x => !isCol(x) && (x.parentId || null) === (f.parentId || null))).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || '').localeCompare(b.createdAt || ''));
  const i = sib.findIndex(x => x.id === id), j = i + d; if (j < 0 || j >= sib.length) return;
  [sib[i], sib[j]] = [sib[j], sib[i]]; for (const [k, x] of sib.entries()) { x.order = k; await db.put('folders', x); }
  S.settings.sort = { by: 'manual', dir: 'asc' }; await saveSettings(); render();
}
async function delFolder(id) {                                        // una colección o historia va a la papelera (se puede restaurar)
  const f = S.folders.find(x => x.id === id), ids = isCol(f) ? [id, ...storiesOf(id).map(x => x.id)] : [id];
  const ns = S.notes.filter(n => ids.includes(n.folderId)), fs = S.folders.filter(x => ids.includes(x.id));
  if (!confirm(`¿Mover «${f.name || 'sin título'}»${isCol(f) ? ' con sus historias' : ''} y ${ns.length} capítulos a la papelera?`)) return;
  const rec = { id: uid(), kind: isCol(f) ? 'colección' : 'historia', name: f.name || '', deletedAt: now(), folders: fs, notes: ns };
  await db.put('bin', rec); for (const n of ns) await db.del('notes', n.id); for (const x of fs) await db.del('folders', x.id);
  S.notes = S.notes.filter(n => !ids.includes(n.folderId)); S.folders = S.folders.filter(x => !ids.includes(x.id));
  location.hash === '#/' ? render() : location.hash = '#/';
  toast('Movido a la papelera.', 'Deshacer', () => restoreBin(rec.id));
}
function pickCover(f) {                                               // portada: se reduce a 400 px y se guarda como JPEG dentro de la historia
  const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*';
  i.onchange = () => {
    const file = i.files[0]; if (!file) return; const img = new Image();
    img.onload = async () => { const w = Math.min(400, img.width), h = Math.round(img.height * w / img.width), c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h); f.cover = c.toDataURL('image/jpeg', .75); URL.revokeObjectURL(img.src); await touch(f); storyView(f.id); };
    img.onerror = () => toast('No se pudo leer la imagen.'); img.src = URL.createObjectURL(file);
  };
  i.click();
}
async function moveCh(id, d) {                                        // sube o baja un capítulo en la tabla de contenidos
  const n = S.notes.find(x => x.id === id), l = chaptersOf(n.folderId), i = l.findIndex(x => x.id === id), j = i + d; if (j < 0 || j >= l.length) return;
  [l[i], l[j]] = [l[j], l[i]]; for (const [k, x] of l.entries()) { x.order = k; await db.put('notes', x); } render();
}

/* ===== SECCIÓN: orden, búsqueda y resaltado ===== */
let Q = '', searchOpen = false;
const lc = t => (t || '').toLowerCase();
const rank = o => o.complete ? 2 : o.progress === 'en_progreso' ? 1 : 0;           // orden por progreso
const PL = { sin_empezar: 'Sin empezar', en_progreso: 'En progreso' };
const KEY = { name: n => lc(n.title), createdAt: n => n.createdAt, updatedAt: n => n.updatedAt, status: rank, folder: n => pathOf(n.folderId), words: n => n.wordCount || 0, manual: n => n.order ?? 0 };   // capítulos
const fStories = f => isCol(f) ? storiesOf(f.id) : [f];
const FKEY = { name: f => lc(f.name), createdAt: f => f.createdAt, updatedAt: f => fStories(f).reduce((m, x) => { const u = lastUpd(x); return u > m ? u : m; }, f.updatedAt), status: f => isCol(f) ? Math.max(0, ...storiesOf(f.id).map(rank)) : rank(f), folder: f => pathOf(f.id), words: f => fStories(f).reduce((a, x) => a + words(chaptersOf(x.id)), 0), manual: f => f.order ?? 0 };   // colecciones e historias: mismo orden
const SKEY = FKEY;
function sortBy(a, K, by = S.settings.sort.by, dir = S.settings.sort.dir) {
  return [...a].sort((x, y) => { const A = K[by](x), B = K[by](y), c = typeof A === 'number' ? A - B : String(A).localeCompare(String(B), 'es'); return dir === 'asc' ? c : -c; });
}
const plain = n => (n.content || '').replace(/<[^>]*>/g, ' ');
const hit = n => !Q || [n.title, n.description, plain(n)].some(t => lc(t).includes(lc(Q)));
const hitS = f => !Q || [f.name, f.description, f.fandom, (f.tags || []).join(' '), (f.characters || []).join(' ')].some(t => lc(t).includes(lc(Q)));
const hl = t => { const e = esc(t); return Q ? e.replace(new RegExp(esc(Q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`) : e; };
const ctx = t => { const i = lc(t).indexOf(lc(Q)); return i < 0 ? t.slice(0, 90) : '…' + t.slice(Math.max(0, i - 30), i + 60) + '…'; };
const chip = (n, fem) => n.complete ? `<span class="chip ok">${fem ? 'Completa' : 'Completo'}</span>` : `<span class="chip">${fem ? 'Incompleta' : 'Incompleto'}</span><span class="chip ${n.progress === 'en_progreso' ? 'prog' : ''}">${PL[n.progress || 'sin_empezar']}</span>`;

/* ===== SECCIÓN: tarjetas de historia, colecciones y tabla ===== */
const ph = t => `<span class="ph">${t}</span>`;                          // texto de ayuda que no es un valor real
const ttl = (n, h = 1) => n.title ? (h ? hl(n.title) : esc(n.title)) : ph('Capítulo sin título');
const grid = () => S.settings.view.startsWith('grid') ? 'ngrid' : '';
function storyCard(f) {
  const chs = chaptersOf(f.id), det = S.settings.view.endsWith('detail');
  return `<div class="nrow story" data-a="story" data-id="${f.id}">${f.cover ? `<img class="thumb" src="${f.cover}" alt="">` : ''}<div class="grow"><div class="rowtop">${dragOk() ? '<span class="grip gs" data-a="noop" aria-label="Arrastrar para reordenar">⠿</span>' : ''}<b>${f.name ? hl(f.name) : ph('Historia sin título')}</b><button class="ic" data-a="stmenu" data-id="${f.id}" aria-label="Opciones de historia">⋮</button></div>
    <div class="muted small">${chs.length} capítulos · ${words(chs)} palabras</div><div>${chip(f, 1)}${f.mature ? '<span class="chip warn">Madura</span>' : ''}</div>` +
    (det || Q ? `<div class="muted small">${hl(Q ? ctx(f.description || '') : (f.description || '').slice(0, 160))}</div><div class="muted small">${esc((f.tags || []).map(t => '#' + t).join(' '))} · ${fd(lastUpd(f))}</div>` : '') + '</div></div>';
}
const chapterResult = n => `<div class="nrow" data-a="chap" data-id="${n.id}"><div class="rowtop"><b>${ttl(n)}</b> ${chip(n)}</div><div class="muted small">${esc(pathOf(n.folderId))}</div><div class="muted small">${hl(Q ? ctx(hit(n) && lc(plain(n)).includes(lc(Q)) ? plain(n) : n.description || '') : '')}</div></div>`;
function colHTML(c) {
  const open = !S.settings.collapsed[c.id], ss = storiesOf(c.id).filter(passO);
  return `<div class="col" data-id="${c.id}"><div class="row fhead" data-a="toggle" data-id="${c.id}">${dragOk() ? '<span class="grip gc" data-a="noop" aria-label="Arrastrar para reordenar">⠿</span>' : ''}<b>${c.name ? esc(c.name) : ph('Colección sin título')}</b><span class="small">${c.fandom ? esc(c.fandom) + ' · ' : ''}${ss.length} historias</span><button class="ic" data-a="cmenu" data-id="${c.id}" aria-label="Opciones de colección">⋮</button><span aria-hidden="true">${open ? '▼' : '▲'}</span></div>` +
    (open ? `<div class="kids"><div class="${grid()}">${sortBy(ss, SKEY).map(storyCard).join('') || '<p class="muted small">Sin historias todavía.</p>'}</div></div>` : '') + '</div>';
}
function table() {                                                    // vista "Base de datos": capítulos con columnas ordenables
  const { by, dir } = S.settings.sort, C = [['name', 'Capítulo'], ['folder', 'Historia'], ['status', 'Progreso'], ['createdAt', 'Creación'], ['updatedAt', 'Actualización'], ['words', 'Palabras']];
  return `<div class="tbl"><table><thead><tr>${C.map(([k, l]) => `<th><button data-a="tsort" data-id="${k}">${l}${by === k ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}</tr></thead><tbody>` +
    sortBy(live().filter(hit).filter(passO), KEY).map(n => `<tr data-a="chap" data-id="${n.id}"><td>${ttl(n)}</td><td>${esc(pathOf(n.folderId))}</td><td>${chip(n)}</td><td>${fd(n.createdAt)}</td><td>${fd(n.updatedAt)}</td><td>${n.wordCount || 0}</td></tr>`).join('') + '</tbody></table></div>';
}
function listHTML() {
  if (S.settings.view === 'table') return table();
  if (Q) {                                                            // búsqueda: historias y capítulos
    const ss = S.folders.filter(f => !isCol(f) && hitS(f) && passO(f)), cs = live().filter(hit).filter(passO);
    return (ss.length ? `<h2>Historias</h2><div class="${grid()}">${sortBy(ss, SKEY).map(storyCard).join('')}</div>` : '') + (cs.length ? `<h2>Capítulos</h2>${sortBy(cs, KEY).map(chapterResult).join('')}` : '') || '<p class="muted">Sin resultados.</p>';
  }
  const sa = standalone().filter(passO);                                           // colecciones y historias sin colección, con el mismo orden
  return sortBy(S.folders.filter(isCol).filter(c => !filterActive() || storiesOf(c.id).some(passO)), FKEY).map(colHTML).join('') + (sa.length ? `<h2 class="sect">Historias sin colección</h2><div class="${grid()}">${sortBy(sa, SKEY).map(storyCard).join('')}</div>` : '');
}

/* ===== SECCIÓN: widgets de la pantalla principal (de una historia, de un capítulo o "continuar escribiendo") ===== */
const lastChapter = () => live().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];     // capítulo editado más recientemente
function wgTarget(w) {                                                // objeto al que apunta el widget (undefined si ya no existe)
  if (w.type === 'story') return S.folders.find(f => f.id === w.ref && !isCol(f));
  if (w.type === 'last') return lastChapter();
  return S.notes.find(n => n.id === w.ref && !n.deletedAt && !n.archived);
}
function widgetCard(w, o) {
  const menu = `<button class="ic" data-a="wgmenu" data-id="${w.id}" aria-label="Opciones del widget">⋮</button>`;
  if (w.type === 'story') {                                           // historia: portada, progreso, capítulos completos y botón para continuar
    const chs = chaptersOf(o.id), done = chs.filter(c => c.complete).length, pct = chs.length ? Math.round(done * 100 / chs.length) : 0, last = [...chs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    return `<article class="wg" data-a="story" data-id="${o.id}">${o.cover ? `<img class="thumb" src="${o.cover}" alt="">` : ''}<div class="grow"><div class="rowtop"><b>${o.name ? esc(o.name) : ph('Historia sin título')}</b>${menu}</div><div>${chip(o, 1)}${o.mature ? '<span class="chip warn">Madura</span>' : ''}</div><div class="muted small">${chs.length} capítulos · ${words(chs)} palabras</div>
      <div class="prog" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Capítulos completos"><div class="bar"><i style="width:${pct}%"></i></div><b>${pct}%</b><span>${done}/${chs.length}</span></div>
      <button class="btn" data-a="${last ? 'chap' : 'story'}" data-id="${last ? last.id : o.id}">${last ? 'Continuar' : 'Abrir'}</button></div></article>`;
  }
  const items = tlAll([o]);                                           // capítulo: datos y avance de su línea del tiempo
  return `<article class="wg" data-a="chap" data-id="${o.id}"><div class="grow"><div class="rowtop"><b>${ttl(o, 0)}</b>${menu}</div><div class="muted small">${w.type === 'last' ? 'Continuar escribiendo · ' : ''}${esc(pathOf(o.folderId))}</div><div>${chip(o)}${o.mature ? '<span class="chip warn">Maduro</span>' : ''}</div><div class="muted small">${o.wordCount || 0} palabras · ${fd(o.updatedAt)}</div>${items.length ? progHTML(items) : ''}<button class="btn" data-a="chap" data-id="${o.id}">Escribir</button></div></article>`;
}
function widgetsHTML() {
  const ws = (S.settings.widgets || []).map(w => [w, wgTarget(w)]).filter(x => x[1] && !(S.settings.hideMature && x[1].mature));
  return ws.length ? `<section class="widgets" aria-label="Widgets">${ws.map(([w, o]) => widgetCard(w, o)).join('')}<button class="wg add" data-a="newwg">+ Widget</button></section>` : '';
}
async function addWidget(type, ref) {
  S.settings.widgets = [...(S.settings.widgets || []), { id: uid(), type, ref }]; await saveSettings();
  toast('Widget añadido a la pantalla principal.', 'Ver', () => location.hash === '#/' ? render() : location.hash = '#/');
  if (location.hash === '#/' || location.hash === '') render();
}
function pickWidget() {                                               // elegir qué mostrará el widget
  const sts = S.folders.filter(f => !isCol(f)), ns = live();
  sheet('Nuevo widget', [
    ['Continuar escribiendo (último capítulo)', () => addWidget('last', null)],
    ['De una historia…', () => sts.length ? sheet('Elige la historia', sts.map(f => [pathOf(f.id), () => addWidget('story', f.id)])) : toast('Aún no hay historias.')],
    ['De un capítulo…', () => ns.length ? sheet('Elige el capítulo', ns.map(n => [`${n.title || 'Capítulo sin título'} · ${pathOf(n.folderId)}`, () => addWidget('chapter', n.id)])) : toast('Aún no hay capítulos.')]]);
}
async function moveWg(id, d) { const a = S.settings.widgets, i = a.findIndex(w => w.id === id), j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; await saveSettings(); render(); }
async function rmWg(id) { S.settings.widgets = S.settings.widgets.filter(w => w.id !== id); await saveSettings(); render(); }

/* ===== SECCIÓN: pantalla principal ===== */
function main() {
  const empty = !S.folders.length && !S.notes.length, nc = cols().length;
  app.innerHTML = `<header class="top"><button class="ic" data-a="menu" aria-label="Abrir menú">☰</button><div class="grow"><h1>Todas las historias</h1><small class="muted">${nc} Colecciones · ${S.folders.filter(f => !isCol(f)).length} Historias · ${live().length} Capítulos</small></div><button class="ic" data-a="filter" aria-label="Filtros">${FUNNEL}</button><button class="ic" data-a="theme" aria-label="Cambiar tema">◐</button><button class="ic" data-a="search" aria-label="Buscar">🔍</button></header>
  ${filterBar()}<div id="sbar" ${searchOpen ? '' : 'hidden'}><input id="q" type="search" placeholder="Buscar historias y capítulos" value="${esc(Q)}"></div>
  <main class="page ${S.settings.view === 'table' ? 'wide' : ''}">${empty ? HERO + '<div class="card"><p>No hay datos en este navegador. ¿Quieres restaurar un respaldo?</p><button class="btn" data-a="restore">Restaurar respaldo</button></div>' : ''}${widgetsHTML()}<div id="list">${listHTML()}</div></main>
  <button class="fab" data-a="fab" aria-label="Nuevo">+</button>`;
  $('#q').oninput = e => { Q = e.target.value.trim(); $('#list').innerHTML = listHTML(); };
  if (searchOpen) $('#q').focus();
  sortable($('#list'), '.nrow.story', '.gs', reorderFolders); sortable($('#list'), '.col', '.gc', reorderFolders);
}

/* ===== SECCIÓN: pantallas de edición de colección e historia (portada, datos, interruptores y listas) ===== */
const coverRow = (f, what) => `<div class="cover-row"><button class="cover" data-a="cover" data-id="${f.id}" aria-label="Editar la portada">${f.cover ? `<img src="${f.cover}" alt="Portada">` : '🖼'}</button><button class="linkbtn" data-a="cover" data-id="${f.id}">Editar la portada de ${what}</button></div>`;
const swHTML = (id, on) => `<label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span></span></label>`;
const fld = (id, label, val, ph, req) => `<label class="fld">${label}${req ? ' <i>*</i>' : ''}<input id="${id}" value="${esc(val)}" placeholder="${esc(ph)}"></label>`;
function saver(o, store) {                                            // autoguardado con retardo de 400 ms
  return () => { $('#saved').textContent = 'Guardando…'; clearTimeout(saver.t); pending = async () => { clearTimeout(saver.t); pending = null; o.updatedAt = now(); await db.put(store, o); const e = $('#saved'); if (e) e.textContent = 'Guardado'; }; saver.t = setTimeout(pending, 400); };
}
const bindIn = (sel, fn, save) => $(sel).addEventListener('input', e => { fn(e.target); save(); });

function collView(id) {                                               // colección: portada, título, descripción, etiquetas e historias
  const c = S.folders.find(x => x.id === id); if (!c || !isCol(c)) { location.hash = '#/'; return; }
  const ss = sortBy(storiesOf(id), SKEY);
  app.innerHTML = `<header class="top"><button class="ic" data-a="back" aria-label="Volver">←</button><h1 class="grow">Editar colección</h1><span id="saved" class="muted small">Guardado</span><button class="ic" data-a="newstory" data-id="${id}" aria-label="Nueva historia">+</button><button class="ic" data-a="cmenu" data-id="${id}" aria-label="Más opciones">⋮</button></header>
  <main class="page">${coverRow(c, 'la colección')}${fld('c-name', 'Título de la colección', c.name, 'Colección sin título', 1)}${fld('c-fandom', 'Fandom', c.fandom || '', 'Ej. Harry Potter')}
  <label class="fld">Descripción de la colección<textarea id="c-desc" placeholder="Describe de qué trata esta colección">${esc(c.description || '')}</textarea></label>
  ${fld('c-tags', 'Etiquetas', (c.tags || []).join(', '), 'separadas por coma')}
  <section class="toc"><div class="tochead"><h2>Historias</h2><button class="ic" data-a="newstory" data-id="${id}" aria-label="Nueva historia">+</button></div>` +
    (ss.map(f => `<div class="chrow" data-a="story" data-id="${f.id}"><span class="grip gs2" data-a="noop" aria-label="Arrastrar para reordenar">⠿</span>${f.cover ? `<img class="thumb sm" src="${f.cover}" alt="">` : ''}<div class="grow"><b>${f.name ? esc(f.name) : ph('Historia sin título')}</b><div class="muted small">${chaptersOf(f.id).length} capítulos · ${words(chaptersOf(f.id))} palabras · ${f.complete ? 'Completa' : 'Incompleta · ' + PL[f.progress || 'sin_empezar']}</div></div><button class="ic" data-a="stmenu" data-id="${f.id}" aria-label="Opciones de historia">⋮</button></div>`).join('') || '<p class="muted">Aún no hay historias. Pulsa + para crear la primera.</p>') + '</section></main>';
  const save = saver(c, 'folders');
  bindIn('#c-name', e => c.name = e.value, save); bindIn('#c-desc', e => c.description = e.value, save); bindIn('#c-tags', e => c.tags = list(e.value), save); bindIn('#c-fandom', e => c.fandom = e.value, save);
  attachSuggest($('#c-tags'), 'tags'); sortable($('.toc'), '.chrow', '.gs2', reorderFolders);
}
function storyView(id) {                                              // historia: como "Editar historia" + tabla de contenidos
  const f = S.folders.find(x => x.id === id); if (!f || isCol(f)) { location.hash = '#/'; return; }
  const chs = chaptersOf(id);
  app.innerHTML = `<header class="top"><button class="ic" data-a="back" aria-label="Volver">←</button><h1 class="grow">Editar historia</h1><span id="saved" class="muted small">Guardado</span><button class="ic" data-a="stl" data-id="${id}" aria-label="Línea del tiempo de la historia">⏱</button><button class="ic" data-a="newch" data-id="${id}" aria-label="Nuevo capítulo">+</button><button class="ic" data-a="stmenu" data-id="${id}" aria-label="Más opciones">⋮</button></header>
  <main class="page">${coverRow(f, 'la historia')}${fld('s-name', 'Título de la historia', f.name, 'Historia sin título', 1)}
  <label class="fld">Descripción de la historia <i>*</i><textarea id="s-desc" placeholder="¿De qué trata tu historia?">${esc(f.description)}</textarea></label>
  <div id="dd" class="panels">${ddHTML(f, false)}</div>
  <details class="tagsdd"><summary>Etiquetas</summary>
    ${fld('s-tags', 'Etiquetas', (f.tags || []).join(', '), 'separadas por coma', 1)}${fld('s-chars', 'Personajes', (f.characters || []).join(', '), 'separados por coma')}${fld('s-pair', 'Parejas', (f.pairings || []).join(', '), 'Ej. A × B')}
    <div class="swrow"><div><b>Madura</b><p class="muted small">Marca la historia si contiene contenido para adultos.</p></div>${swHTML('s-mature', f.mature)}</div></details>
  <section class="toc"><div class="tochead"><h2>Tabla de contenidos</h2><button class="ic" data-a="newch" data-id="${id}" aria-label="Nuevo capítulo">+</button></div>` +
    (chs.map(n => `<div class="chrow" data-a="chap" data-id="${n.id}"><span class="grip gch" data-a="noop" aria-label="Arrastrar para reordenar">⠿</span><div class="grow"><b>${ttl(n, 0)}</b><div class="muted small">${chip(n)}${n.mature ? '<span class="chip warn">Maduro</span>' : ''}${(n.pubs || []).map(p => `<span class="chip">${esc(p.site)}</span>`).join('')} · actualizado ${fd(n.updatedAt)} · ${n.wordCount || 0} palabras</div></div><button class="ic" data-a="nmenu" data-id="${n.id}" aria-label="Opciones del capítulo">⋮</button></div>`).join('') || '<p class="muted">Aún no hay capítulos. Pulsa + para escribir el primero.</p>') + '</section></main>';
  const save = saver(f, 'folders');
  bindIn('#s-name', e => f.name = e.value, save); bindIn('#s-desc', e => f.description = e.value, save); bindIn('#s-tags', e => f.tags = list(e.value), save);
  bindIn('#s-chars', e => f.characters = list(e.value), save); bindIn('#s-pair', e => f.pairings = list(e.value), save);
  $('#s-mature').onchange = e => { f.mature = e.target.checked; save(); };
  attachSuggest($('#s-tags'), 'tags'); attachSuggest($('#s-chars'), 'characters'); attachSuggest($('#s-pair'), 'pairings'); sortable($('.toc'), '.chrow', '.gch', reorderCh);
}

/* ===== SECCIÓN: archivado y papelera (capítulos) ===== */
async function bin(kind) {                                            // kind: 'archivado' | 'papelera'
  const t = kind === 'papelera', ns = sortBy(S.notes.filter(n => t ? n.deletedAt : n.archived && !n.deletedAt), KEY, 'updatedAt', 'desc');
  const recs = t ? (await db.all('bin')).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)) : [], empty = !ns.length && !recs.length;
  app.innerHTML = `<header class="top"><button class="ic" data-a="back" aria-label="Volver">←</button><h1 class="grow">${t ? 'Papelera' : 'Archivado'}</h1>${t && !empty ? '<button class="ic" data-a="emptyBin" aria-label="Vaciar papelera">🗑</button>' : ''}</header><main class="page">` +
    (recs.length ? '<h2>Historias y colecciones</h2>' + recs.map(r => `<div class="nrow"><b>${r.name ? esc(r.name) : ph('Sin título')}</b> <span class="chip">${r.kind}</span><div class="muted small">${r.notes.length} capítulos · eliminada el ${fd(r.deletedAt)}</div><button class="btn alt" data-a="restoreB" data-id="${r.id}">Restaurar</button><button class="btn" data-a="purgeB" data-id="${r.id}">Eliminar definitivamente</button></div>`).join('') : '') +
    (ns.length ? (recs.length ? '<h2>Capítulos</h2>' : '') + ns.map(n => `<div class="nrow"><b>${ttl(n, 0)}</b> ${chip(n)}<div class="muted small">${esc(pathOf(n.folderId))} · ${fd(n.updatedAt)}</div><button class="btn alt" data-a="restoreN" data-id="${n.id}">${t ? 'Restaurar' : 'Desarchivar'}</button>${t ? `<button class="btn" data-a="purge" data-id="${n.id}">Eliminar definitivamente</button>` : ''}</div>`).join('') : '') +
    (empty ? '<p class="muted">Aquí no hay nada.</p>' : '') + '</main>';
}
async function setN(id, p) { const n = S.notes.find(x => x.id === id); Object.assign(n, p); await db.put('notes', n); render(); }

/* ===== SECCIÓN: editor de notas con autoguardado ===== */
function clean(html) {                                                // quita scripts y atributos on* (importante al importar)
  const t = document.createElement('template'); t.innerHTML = html;
  t.content.querySelectorAll('script,iframe,object,embed').forEach(x => x.remove());
  t.content.querySelectorAll('*').forEach(x => [...x.attributes].forEach(a => { if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) x.removeAttribute(a.name); }));
  return t.innerHTML;
}
/* ===== SECCIÓN: paneles de datos del capítulo y botones desplegables ===== */
const ddHTML = (o, chap) => {                                          // "Completo/Incompleto" y "Progreso": botones desplegables (capítulo e historia)
  const done = !!o.complete;
  return `<button class="dp dd" data-a="dd" data-id="complete" data-n="${o.id}" aria-haspopup="menu"><b>${chap ? (done ? 'Completo' : 'Incompleto') : (done ? 'Historia completa' : 'Historia incompleta')}</b> ▾</button>` +
    `<button class="dp dd" data-a="dd" data-id="progress" data-n="${o.id}" aria-haspopup="menu" ${done ? 'disabled' : ''}><b>Progreso</b><span>${PL[o.progress || 'sin_empezar']}</span> ▾</button>`;
};
const lp = (k, l, a) => `<button class="dp ${a.length ? '' : 'empty'}" data-a="dp" data-id="${k}"><b>${a.length ? l : '+ ' + l}</b>${a.length ? `<span>${esc(a.join(', '))}</span>` : ''}</button>`;
const pubBtn = n => `<button class="dp ${(n.pubs || []).length ? '' : 'empty'}" data-a="pubs"><b>${(n.pubs || []).length ? 'Publicado' : '+ Publicación'}</b>${(n.pubs || []).length ? `<span>${esc([...new Set(n.pubs.map(p => p.site))].join(', '))}</span>` : ''}</button>`;
const dataPanels = n => `<span id="dd" class="ddg">${ddHTML(n, true)}</span>` + lp('tags', 'Etiquetas', n.tags || []) + lp('chars', 'Personajes', n.characters || []) + lp('pair', 'Parejas', n.pairings || []) + pubBtn(n);   // franja superior (una sola línea)
const navData = n => `<button class="ic ${(n.warnings || []).length ? 'has' : ''}" data-a="dp" data-id="warn" aria-label="Advertencias" title="${esc((n.warnings || []).join(', ') || 'Advertencias')}">⚠</button><button class="ic txt" data-a="dp" data-id="mature" aria-pressed="${!!n.mature}" aria-label="Contenido maduro" title="Contenido maduro">18+</button>`;   // barra superior
const askText = (title, value, ph, field, type = 'text') => new Promise(ok => {   // ventana pequeña para editar un valor (con sugerencias si es una lista)
  const d = document.createElement('dialog'); d.className = 'sheet'; let r = null;
  d.innerHTML = `<h3>${esc(title)}</h3><input type="${type}" value="${esc(value)}" placeholder="${esc(ph)}" ${type === 'password' ? 'inputmode="numeric" autocomplete="off" maxlength="8"' : 'lang="es-MX" spellcheck="true"'}><div class="btnrow"><button class="btn" data-y>Guardar</button><button class="btn alt" data-n>Cancelar</button></div>`;
  const inp = d.querySelector('input'); if (field) attachSuggest(inp, field);
  d.onclick = e => { const b = e.target.closest('button'); if (!b || b.hasAttribute('data-v')) return; if (b.hasAttribute('data-y')) r = inp.value; d.close(); };
  d.addEventListener('keydown', e => { if (e.key === 'Enter') { r = inp.value; d.close(); } });
  d.onclose = () => { d.remove(); ok(r); }; document.body.append(d); d.showModal(); inp.focus();
});

/* ===== SECCIÓN: editor de capítulo ===== */
let LAST = null;                                                      // último rango de selección dentro del texto
document.addEventListener('selectionchange', () => { const b = $('#body'), s = getSelection(); if (b && s.rangeCount && b.contains(s.anchorNode)) LAST = s.getRangeAt(0).cloneRange(); });
function insertAtCaret(html) {                                        // inserta en la posición del cursor aunque un diálogo le haya quitado el foco
  const b = $('#body'); if (!b) return; b.focus(); const s = getSelection();
  if (LAST && b.contains(LAST.startContainer)) { s.removeAllRanges(); s.addRange(LAST); }
  document.execCommand('insertHTML', false, html);
}
function editor(id) {
  const n = cur = S.notes.find(x => x.id === id); if (!n) { location.hash = '#/'; return; }
  const sib = chaptersOf(n.folderId), i = sib.findIndex(x => x.id === id); n.wordCount = wordCount(n.content);   // base para contar solo lo que se escribe hoy
  app.innerHTML = `<header class="top"><button class="ic" data-a="back" aria-label="Volver a la historia">←</button><button class="ic" data-a="prevch" aria-label="Capítulo anterior" ${i > 0 ? '' : 'disabled'}>‹</button><button class="ic" data-a="nextch" aria-label="Capítulo siguiente" ${i >= 0 && i < sib.length - 1 ? '' : 'disabled'}>›</button><span class="grow muted" id="saved">Guardado</span><span id="navdata" class="navdata">${navData(n)}</span><button class="ic" data-a="focus" aria-label="Modo enfoque">◎</button><button class="ic" data-a="tl" aria-label="Línea del tiempo">⏱</button></header>
  <div class="ed"><main class="page">
    <div class="hd"><div class="muted small">${esc(pathOf(n.folderId))}</div><input id="title" class="title" value="${esc(n.title)}" placeholder="Capítulo sin título" aria-label="Título del capítulo" lang="es-MX" spellcheck="true">
    <div class="muted small">Creado ${fd(n.createdAt)} · Actualizado <span id="upd">${fd(n.updatedAt)}</span> · <span id="goal"></span></div><div id="panels" class="panels">${dataPanels(n)}</div></div>
    <details class="meta"><summary>Resumen</summary><textarea id="desc" class="plain" rows="1" placeholder="Escribe un resumen del capítulo…" lang="es-MX" spellcheck="true">${esc(n.description)}</textarea></details>
    <details open><summary>Texto del capítulo</summary><div id="body" contenteditable="true" role="textbox" aria-multiline="true" lang="es-MX" spellcheck="true"></div><div id="wc" class="muted small"></div></details>
  </main><aside id="tlp" class="panel ${S.settings.timelineOpen ? 'open' : ''}" aria-label="Línea del tiempo">${tlHTML(n)}</aside></div>
  <nav class="bottom"><button class="ic" data-a="fmt" data-id="bold" aria-label="Negrita"><b>B</b></button><button class="ic" data-a="fmt" data-id="italic" aria-label="Cursiva"><i>I</i></button><button class="ic" data-a="fmt" data-id="underline" aria-label="Subrayado"><u>U</u></button><button class="ic" data-a="ins" aria-label="Insertar">＋</button><button class="ic" data-a="read" aria-label="Leer en voz alta">🔊</button><span class="grow"></span><button class="ic" data-a="more" aria-label="Más opciones">⋯</button></nav>`;
  const body = $('#body'); body.innerHTML = clean(n.content); tidyAnchors(body, n); $('#wc').textContent = n.wordCount + ' palabras'; updGoal();
  let dirty = false;
  const flushSave = async () => {                                     // el HTML se serializa solo al guardar (no en cada tecla): así los capítulos largos no se traban
    clearTimeout(queue.t); pending = null;
    if (dirty && $('#body')) { n.content = $('#body').innerHTML.replace(/ class="cur"/g, ''); dirty = false; }
    const wc = wordCount(n.content), d = wc - (n.wordCount || 0); n.wordCount = wc; n.updatedAt = now();
    await db.put('notes', n); if (d > 0) addWords(d); await autoSnapshot(n);
    const u = $('#upd'); if (u) { u.textContent = fd(n.updatedAt); $('#saved').textContent = 'Guardado'; $('#wc').textContent = wc + ' palabras'; }
  };
  const queue = (isBody) => { if (isBody) dirty = true; $('#saved').textContent = 'Guardando…'; clearTimeout(queue.t); pending = flushSave; queue.t = setTimeout(flushSave, Math.min(2500, 400 + Math.floor((n.content || '').length / 200))); };   // más espera si el capítulo es muy largo
  bindIn('#title', e => n.title = e.value, () => queue(false)); bindIn('#desc', e => n.description = e.value, () => queue(false)); bindIn('#body', () => {}, () => queue(true));
  body.addEventListener('paste', e => { e.preventDefault(); const c = e.clipboardData, h = c.getData('text/html'); document.execCommand('insertHTML', false, h ? sanitize(h) : plainToHtml(c.getData('text/plain'))); });   // pegado limpio (Word, Docs, web)
  body.addEventListener('click', async e => { const k = e.target.closest('.tlk'); if (k) { const x = n.timeline.findIndex(v => v.id === k.dataset.ev); if (x >= 0) editEv(n, x); return; } const s = e.target.closest('sup.fn'); if (!s) return; const v = await askText('Nota al pie', s.dataset.note || '', 'Texto de la nota'); if (v === null) return; s.dataset.note = v; body.dispatchEvent(new Event('input')); });
  const grow = () => { const t = $('#desc'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };   // el resumen se comporta como el texto: sin caja y crece al escribir
  $('#desc').addEventListener('input', grow); $('#desc').closest('details').addEventListener('toggle', grow);
  tlLayout(); sortable($('#tlp'), 'li[data-id]', '.gt', ids => reorderEv(n, ids));
  if (JUMP) { const j = JUMP; JUMP = null; setTimeout(() => flashAnchor(j), 250); }      // viene de un punto vinculado en otra pantalla
  $('.bottom').onmousedown = e => e.preventDefault();                 // mantiene la selección al dar formato
}

/* ===== SECCIÓN: línea del tiempo — puntos, progreso, panel lateral y ventana emergente ===== */
const tlAll = chs => chs.flatMap(n => (n.timeline || []).map((e, i) => ({ n, e, i })));   // todos los puntos de uno o varios capítulos
function progHTML(items) {                                            // barra superior: porcentaje recorrido y puntos marcados / total
  const total = items.length, done = items.filter(x => x.e.done).length, pct = total ? Math.round(done * 100 / total) : 0;
  return `<div class="prog" role="progressbar" aria-label="Progreso de la línea del tiempo" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="bar"><i style="width:${pct}%"></i></div><b>${pct}%</b><span>${done}/${total}</span></div>`;
}
function tlList(items, a, mode, grouped) {                            // a: 'a' (panel) o 'w' (ventana); grouped: separa por capítulo
  let last = null;
  return `<ol class="tl ${mode}">` + items.map(({ n, e, i }, k) => {
    const head = grouped && n.id !== last ? (last = n.id, `<li class="chap-h"><b>${ttl(n, 0)}</b></li>`) : '', at = `data-n="${n.id}" data-id="${i}"`, linked = hasAnchor(n, e.id);
    return head + `<li class="${e.done ? 'done' : ''}" data-id="${e.id}"><div class="t" data-${a}="evedit" ${at}>${grouped ? '' : `<span class="grip gt" data-${a}="noop" aria-label="Arrastrar para reordenar">⠿</span> `}<b>${esc(e.title)}</b></div><button class="node" data-${a}="ev" ${at} aria-label="Marcar punto ${k + 1}">${k + 1}</button><div class="s" data-${a}="evedit" ${at}>${esc(e.summary)} ${linked ? `<button class="ic x lk" data-${a}="evgo" ${at} aria-label="Ir al lugar del texto" title="Ir al lugar del texto">⚑</button>` : ''}<button class="ic x" data-${a}="evdel" ${at} aria-label="Eliminar punto">✕</button></div></li>`;
  }).join('') + `<li><div class="t"></div><button class="node add" data-${a}="addev" aria-label="Añadir punto">+</button><div class="s"></div></li></ol>`;
}
function tlHTML(n) {                                                  // panel lateral del capítulo
  const items = tlAll([n]);
  return '<div class="pin">' + `<header><b>Línea del tiempo</b><button class="ic" data-a="mode" aria-label="Cambiar modo">⇄</button><button class="ic" data-a="full" aria-label="Abrir en ventana emergente">⤢</button><button class="ic" data-a="tl" aria-label="Cerrar panel">✕</button></header>${progHTML(items)}<p class="muted small">Selecciona el punto para marcar. Al marcarse se pone gris</p>${tlList(items, 'a', S.settings.timelineMode, false)}` +
    '</div><div class="rz rz-l" data-rz="w" title="Arrastra para cambiar el ancho"></div><div class="rz rz-c" data-rz="wh" title="Arrastra desde la esquina (doble clic: tamaño original)"></div>';
}
let WIN = null;                                                       // función que redibuja la ventana emergente abierta
const noteById = id => S.notes.find(n => n.id === id);
async function saveTl(n = cur) { n.updatedAt = now(); await db.put('notes', n); const p = $('#tlp'); if (p && cur) p.innerHTML = tlHTML(cur); WIN?.(); }
/* ===== SECCIÓN: vincular puntos de la línea del tiempo a un lugar del texto (marcador ⚑ dentro del capítulo) ===== */
let JUMP = null;                                                      // punto al que saltar cuando se abra el capítulo
const hasAnchor = (n, id) => (n.content || '').includes(`data-ev="${id}"`);
function tidyAnchors(b, n) {                                          // quita marcadores sin punto y marcadores repetidos
  const seen = new Set();
  b.querySelectorAll('.tlk').forEach(a => { const id = a.dataset.ev; if (!n.timeline.some(e => e.id === id) || seen.has(id)) a.remove(); else seen.add(id); });
}
function linkEvent(n, id) {                                           // pone (o mueve) el marcador del punto en la posición del cursor
  const b = $('#body'); if (cur !== n || !b) { toast('Abre el capítulo y coloca el cursor en el texto para vincular.'); return false; }
  if (!LAST || !b.contains(LAST.startContainer)) { toast('Coloca el cursor en el texto donde ocurre el punto y vuelve a intentarlo.'); return false; }
  b.querySelectorAll(`.tlk[data-ev="${id}"]`).forEach(a => a.remove());            // un punto solo tiene un marcador
  insertAtCaret(`<span class="tlk" data-ev="${id}" contenteditable="false"></span>`);
  n.content = b.innerHTML.replace(/ class="cur"/g, ''); toast('Punto vinculado al texto.'); return true;
}
function stripAnchor(n, id) {                                         // quita el marcador de un punto (al desvincularlo o eliminarlo)
  const b = cur === n ? $('#body') : null;
  if (b) { b.querySelectorAll(`.tlk[data-ev="${id}"]`).forEach(a => a.remove()); n.content = b.innerHTML.replace(/ class="cur"/g, ''); b.dispatchEvent(new Event('input')); }
  else n.content = (n.content || '').replace(new RegExp(`<span[^>]*data-ev="${id}"[^>]*></span>`, 'g'), '');
}
function flashAnchor(id) {                                            // lleva el texto al marcador y lo resalta un momento
  const a = $(`#body .tlk[data-ev="${id}"]`); if (!a) return toast('No se encontró el marcador en el texto.');
  if (innerWidth < 1024 && S.settings.timelineOpen) { S.settings.timelineOpen = false; tlLayout(); saveSettings(); }   // en pantallas pequeñas el panel tapa el texto
  a.scrollIntoView({ block: 'center', behavior: 'smooth' }); a.classList.remove('flash'); void a.offsetWidth; a.classList.add('flash'); setTimeout(() => a.classList.remove('flash'), 2000);
}
function jumpEv(n, i) { const id = n.timeline[i].id; if (cur === n && $('#body')) return flashAnchor(id); JUMP = id; location.hash = '#/capitulo/' + n.id; }   // abre el capítulo y salta
function linkMenu() {                                                 // desde "Insertar": crear un punto aquí o vincular uno existente al cursor
  if (!cur) return;
  sheet('Vincular un punto al cursor', [['＋ Nuevo punto aquí', () => addEv([cur], 'set')], ...cur.timeline.map(e => [`${hasAnchor(cur, e.id) ? '⚑ ' : ''}${e.title}`, async () => { if (linkEvent(cur, e.id)) await saveTl(cur); }])]);
}

const eventForm = ({ ev, chapters = [cur], defLink = '' } = {}) => new Promise(ok => {   // ventana para añadir o editar los datos de un punto
  const canLink = chapters.length === 1 && chapters[0] === cur && !!$('#body'), linked = !!ev && hasAnchor(chapters[0], ev.id);
  const d = document.createElement('dialog'); d.className = 'sheet'; let r = null;
  d.innerHTML = `<h3>${ev ? 'Editar punto' : 'Nuevo punto de la línea del tiempo'}</h3>` +
    (chapters.length > 1 && !ev ? `<label class="fld">Capítulo<select name="nid">${chapters.map(n => `<option value="${n.id}">${ttl(n, 0).replace(/<[^>]*>/g, '')}</option>`).join('')}</select></label>` : '') +
    `<label class="fld">Título<input name="title" placeholder="Qué ocurre" value="${esc(ev?.title)}"></label><label class="fld">Resumen<textarea name="summary" placeholder="Describe brevemente el punto">${esc(ev?.summary)}</textarea></label>` +
    (canLink ? `<label class="fld">Vínculo con el texto<select name="lk">${ev ? `<option value="">${linked ? 'Vinculado (sin cambios)' : 'Sin vínculo (sin cambios)'}</option><option value="set">${linked ? 'Mover al cursor del texto' : 'Vincular al cursor del texto'}</option>${linked ? '<option value="unset">Quitar el vínculo</option>' : ''}` : `<option value="">Sin vincular</option><option value="set" ${defLink === 'set' ? 'selected' : ''}>Vincular al cursor del texto</option>`}</select></label><p class="muted small">Antes de abrir esta ventana, coloca el cursor en el lugar del texto donde ocurre el punto.</p>` : '') +
    `<div class="btnrow"><button class="btn" data-y>Guardar</button>${ev ? '<button class="btn alt" data-del>Eliminar</button>' : ''}<button class="btn alt" data-no>Cancelar</button></div>`;
  const g = k => d.querySelector(`[name=${k}]`);
  d.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-y')) { const t = g('title').value.trim(); if (!t) { g('title').focus(); return; } r = { title: t, summary: g('summary').value.trim(), nid: g('nid')?.value || chapters[0].id, lk: g('lk')?.value || '' }; d.close(); }
    else if (b.hasAttribute('data-del')) { if (confirm('¿Eliminar este punto?')) { r = { del: true }; d.close(); } }
    else d.close();
  };
  d.onclose = () => { d.remove(); ok(r); }; document.body.append(d); d.showModal(); g('title').focus();
});
async function addEv(chs, defLink) {
  const r = await eventForm({ chapters: chs, defLink }); if (!r) return; const n = noteById(r.nid), e = { id: uid(), title: r.title, summary: r.summary, done: false, order: n.timeline.length };
  n.timeline.push(e); if (r.lk === 'set') linkEvent(n, e.id); await saveTl(n);
}
async function editEv(n, i) {
  const ev = n.timeline[i], r = await eventForm({ ev, chapters: [n] }); if (!r) return;
  if (r.del) { n.timeline.splice(i, 1); stripAnchor(n, ev.id); }
  else { Object.assign(ev, { title: r.title, summary: r.summary }); if (r.lk === 'set') linkEvent(n, ev.id); else if (r.lk === 'unset') stripAnchor(n, ev.id); }
  await saveTl(n);
}
async function toggleEv(n, i) { n.timeline[i].done = !n.timeline[i].done; saveTl(n); }
async function delEv(n, i) { if (!confirm('¿Eliminar este punto?')) return; const id = n.timeline[i].id; n.timeline.splice(i, 1); stripAnchor(n, id); await saveTl(n); }
function tlWindow(title, chs) {                                       // ventana emergente (de un capítulo o de toda la historia)
  const d = document.createElement('dialog'); d.className = 'win'; d.setAttribute('aria-label', 'Línea del tiempo');
  const draw = () => {
    const sc = d.querySelector('.winb')?.scrollTop || 0, items = tlAll(chs);
    d.innerHTML = `<header class="winh"><h2 class="grow">Línea del tiempo${title ? ' · ' + esc(title) : ''}</h2><button class="ic" data-w="mode" aria-label="Cambiar modo">⇄</button><button class="ic" data-w="close" aria-label="Cerrar">✕</button></header>${progHTML(items)}<div class="winb"><p class="muted small">Selecciona el punto para marcar. Al marcarse se pone gris</p>${tlList(items, 'w', S.settings.timelineMode, chs.length > 1)}</div>`;
    d.querySelector('.winb').scrollTop = sc;
  };
  d.onclick = e => {
    const t = e.target.closest('[data-w]'); if (!t) return; const n = noteById(t.dataset.n), i = +t.dataset.id;
    ({ close: () => d.close(), ev: () => toggleEv(n, i), evedit: () => editEv(n, i), evdel: () => delEv(n, i), addev: () => addEv(chs), evgo: () => { d.close(); jumpEv(n, i); },
       mode: () => { S.settings.timelineMode = S.settings.timelineMode === 'left' ? 'center' : 'left'; saveSettings(); draw(); const p = $('#tlp'); if (p && cur) p.innerHTML = tlHTML(cur); } })[t.dataset.w]?.();
  };
  d.onclose = () => { WIN = null; d.remove(); };
  if (chs.length === 1) sortable(d, 'li[data-id]', '.gt', ids => reorderEv(chs[0], ids));
  WIN = draw; draw(); document.body.append(d); d.showModal();
}

/* ===== SECCIÓN: copia de seguridad (exportar con checksum) ===== */
const sha = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
async function exportDB() {                                           // respaldo en Excel (.xlsx): una hoja por tipo de dato
  try {
    if (pending) await pending();
    const blob = await (await import('./backup.js')).exportXlsx(S);
    const a = document.createElement('a'), stamp = now().slice(0, 16).replace(/[-:]/g, '').replace('T', '_');
    a.href = URL.createObjectURL(blob); a.download = `FanficNote_respaldo_${stamp}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) { console.error(e); return toast('No se pudo crear el respaldo.'); }
  S.settings.lastExportAt = now(); await saveSettings(); drawerInfo();
  toast('Respaldo en Excel creado. Guárdalo FUERA del navegador (Drive, correo o PC).');
}

/* ===== SECCIÓN: importar y restaurar (validar, reemplazar o combinar, deshacer) ===== */
const newest = (cur, inc) => { const m = new Map(cur.map(x => [x.id, x])); inc.forEach(x => { const o = m.get(x.id); if (!o || x.updatedAt > o.updatedAt) m.set(x.id, x); }); return [...m.values()]; };
async function importDB(file) {
  let j;                                                              // acepta Excel (.xlsx) y los respaldos JSON antiguos
  if (/\.xlsx$/i.test(file.name)) { try { j = await (await import('./backup.js')).readXlsx(file); } catch (e) { console.error(e); return toast('No se pudo leer el Excel. ¿Es un respaldo de Fanfic Note?'); } }
  else { try { j = JSON.parse(await file.text()); } catch { return toast('El archivo no es un respaldo válido.'); } }
  if (j?.meta?.app !== 'FanficNote' || !j.data) return toast('Ese archivo no es un respaldo de Fanfic Note.');
  if (j.meta.schemaVersion > 5) return toast('Respaldo de una versión más nueva: actualiza la app.');
  if (!(j.meta.xlsx ? j.meta.checksumOk : await sha(JSON.stringify(j.data)) === j.meta.checksum) && !confirm('El archivo parece dañado o modificado. ¿Continuar bajo tu riesgo?')) return;
  let d = { folders: j.data.folders || [], notes: j.data.notes || [], statuses: j.data.statuses || [], settings: j.data.settings || [] };
  if ((j.meta.schemaVersion || 1) < 2) d = toStories(d);                // respaldos antiguos → colección > historia > capítulo
  const c = j.meta.counts || {};
  sheet(`Respaldo del ${fd(j.meta.exportedAt)}: ${d.folders.filter(f => !f.parentId && f.kind !== 'story').length} colecciones, ${d.folders.filter(f => f.parentId || f.kind === 'story').length} historias, ${d.notes.length} capítulos`, [
    ['Reemplazar todo (recomendado tras un borrado)', () => { if (!S.notes.length && !S.folders.length || prompt('Escribe RESTAURAR para reemplazar los datos actuales') === 'RESTAURAR') apply(d, false); }],
    ['Combinar con lo que ya tengo', () => apply(d, true)]]);
}
async function apply(d, merge) {
  const snap = structuredClone({ folders: S.folders, notes: S.notes, statuses: S.statuses, settings: [S.settings] });  // red de seguridad en memoria
  let { folders, notes, statuses } = d, settings = d.settings[0] || S.settings;
  if (merge) {                                                        // los estados coinciden por nombre; el resto por ID y fecha
    const byName = new Map(S.statuses.map(s => [s.name.toLowerCase(), s.id])), remap = {}, sts = [...S.statuses];
    statuses.forEach(s => { const o = byName.get(s.name.toLowerCase()); if (o) remap[s.id] = o; else sts.push(s); });
    notes = notes.map(n => ({ ...n, statusId: remap[n.statusId] || n.statusId }));
    folders = newest(S.folders, folders); notes = newest(S.notes, notes); statuses = sts; settings = S.settings;
  }
  const fids = new Set(folders.map(f => f.id)), sids = new Set(statuses.map(s => s.id)); // repara referencias rotas
  notes = notes.map(n => ({ ...n, content: clean(n.content || ''), folderId: fids.has(n.folderId) ? n.folderId : null, statusId: sids.has(n.statusId) ? n.statusId : null }));
  ({ folders, notes } = toStories({ folders, notes, statuses }));               // repara capítulos huérfanos
  try { await db.replaceAll({ folders, notes, statuses, settings: [{ ...settings, id: 'main', structureV2: true }] }); }
  catch { return toast('No se pudo restaurar. Tus datos actuales siguen intactos.'); }
  await loadData(); navigator.storage?.persist?.(); location.hash = '#/'; render();
  toast('Restauración completa.', 'Deshacer', async () => { await db.replaceAll(snap); await loadData(); render(); });
}

/* ===== SECCIÓN: barra lateral ===== */
function drawerInfo() { const t = S.settings.lastExportAt; $('#bk').textContent = t ? 'Último respaldo: ' + fd(t) : 'Nunca has hecho un respaldo'; $('#bk').style.color = t ? '' : 'var(--accent)'; }
const drawer = v => { document.body.classList.toggle('drawer', v); if (v) { drawerInfo(); drawerSync(); } };
$('#scrim').onclick = () => drawer(false); $('#exp').onclick = () => { drawer(false); exportDB(); };
$('#imp').onclick = () => { drawer(false); $('#file').click(); };
$('#file').onchange = e => { if (e.target.files[0]) importDB(e.target.files[0]); e.target.value = ''; };
$('#impt').onclick = () => { drawer(false); $('#file2').click(); };
$('#file2').onchange = e => { if (e.target.files[0]) importText(e.target.files[0]); e.target.value = ''; };

/* ===== SECCIÓN: barra lateral — ordenar y opciones de vista ===== */
const VIEWS = [['list-simple', 'Lista sencilla'], ['list-detail', 'Lista detallada'], ['grid-simple', 'Cuadrícula sencilla'], ['grid-detail', 'Cuadrícula detallada'], ['table', 'Base de datos']];
$('#views').innerHTML = VIEWS.map(([v, l]) => `<button class="btn alt" data-v="${v}">${l}</button>`).join('');
function drawerSync() {
  $('#sby').value = S.settings.sort.by; $('#sdir').textContent = S.settings.sort.dir === 'asc' ? 'Ascendente ▲' : 'Descendente ▼';
  document.querySelectorAll('#views [data-v]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === S.settings.view));
}
const refresh = () => { saveSettings(); drawerSync(); if (!/^#\/(capitulo|historia|coleccion|archivado|papelera|ajustes|estadisticas)/.test(location.hash)) render(); };
$('#sby').onchange = e => { S.settings.sort.by = e.target.value; refresh(); };
$('#sdir').onclick = () => { const s = S.settings.sort; s.dir = s.dir === 'asc' ? 'desc' : 'asc'; refresh(); };
$('#views').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { S.settings.view = b.dataset.v; refresh(); } };
$('#drawer').addEventListener('click', e => { if (e.target.closest('a')) drawer(false); });
addEventListener('hashchange', () => drawer(false));

/* ===== SECCIÓN: modo enfoque (solo se escribe el texto; el resto se oculta con CSS) ===== */
const body$ = () => document.body.classList, F = () => S.settings.focus;
let ft;
function focusUI() {                                                  // mini barra flotante y contador, creados una sola vez
  if ($('#fbar')) return;
  const b = [['exit', '✕', 'Salir'], ['smaller', 'A−', 'Letra más pequeña'], ['bigger', 'A+', 'Letra más grande'], ['type', '⌨', 'Máquina de escribir'], ['dim', '◐', 'Atenuar lo demás'], ['undo', '↶', 'Deshacer'], ['redo', '↷', 'Rehacer'], ['fs', '⛶', 'Pantalla completa']];
  document.body.insertAdjacentHTML('beforeend', `<div id="fbar" role="toolbar" aria-label="Controles de enfoque">${b.map(([k, t, l]) => `<button class="ic" data-f="${k}" aria-label="${l}">${t}</button>`).join('')}</div><div id="fwc" aria-live="off"></div>`);
  $('#fbar').onclick = e => { const k = e.target.closest('[data-f]')?.dataset.f; if (k) FA[k](); };
}
const syncFocus = () => { body$().toggle('tw', F().typewriter); body$().toggle('dim', F().dim); document.body.style.setProperty('--fsz', F().size + 'px'); saveSettings(); };
const FA = {
  exit: () => { body$().remove('focus'); if (document.fullscreenElement) document.exitFullscreen(); },
  smaller: () => { F().size = Math.max(14, F().size - 2); syncFocus(); }, bigger: () => { F().size = Math.min(32, F().size + 2); syncFocus(); },
  type: () => { F().typewriter = !F().typewriter; syncFocus(); }, dim: () => { F().dim = !F().dim; syncFocus(); },
  undo: () => { $('#body').focus(); document.execCommand('undo'); }, redo: () => { $('#body').focus(); document.execCommand('redo'); },
  fs: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(),
};
function focusOn() { if (!$('#body')) return; focusUI(); body$().add('focus'); syncFocus(); $('#body').focus(); }
const flash = (el, ms = 3000) => { el.classList.add('show'); clearTimeout(el.t); el.t = setTimeout(() => el.classList.remove('show'), ms); };
const wake = () => { if (!body$().contains('focus')) return; const w = $('#fwc'); w.textContent = ($('#body').innerText.trim().split(/\s+/).filter(Boolean).length) + ' palabras'; flash(w); };
addEventListener('mousemove', e => { if (body$().contains('focus') && e.clientY < 50) flash($('#fbar')); wake(); });   // mini barra al acercar el mouse arriba
addEventListener('touchstart', e => { if (body$().contains('focus') && e.touches[0].clientY < 40) flash($('#fbar')); wake(); }, { passive: true });
document.addEventListener('input', wake);
document.addEventListener('selectionchange', () => {                  // párrafo activo (atenuar) y línea centrada (máquina de escribir)
  const b = $('#body'), sel = getSelection(); if (!b || !body$().contains('focus') || !sel.rangeCount || !b.contains(sel.anchorNode)) return;
  b.querySelectorAll('.cur').forEach(x => x.classList.remove('cur'));
  let el = sel.anchorNode; while (el && el.parentNode !== b) el = el.parentNode; if (el?.nodeType === 1) el.classList.add('cur');
  if (F().typewriter) { const r = sel.getRangeAt(0).getClientRects()[0] || el?.getBoundingClientRect?.(), p = $('.ed .page'); if (r && p) p.scrollTop += r.top - (p.getBoundingClientRect().top + p.clientHeight / 2); }
});
addEventListener('keydown', e => {                                    // atajos: Esc, Ctrl+Shift+F (enfoque), Ctrl+Shift+L (línea del tiempo)
  if (e.key === 'Escape') { if (body$().contains('focus')) FA.exit(); else if (S.settings.timelineFull && $('#tlp')) A.full(); }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'f' && $('#body')) { e.preventDefault(); body$().contains('focus') ? FA.exit() : focusOn(); }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l' && $('#tlp')) { e.preventDefault(); A.tl(); }
});

/* ===== SECCIÓN: ajustes (apariencia, escritura, respaldo y privacidad) ===== */
function settingsView() {
  const T = S.settings, op = (v, l, c) => `<option value="${v}" ${String(c) === String(v) ? 'selected' : ''}>${l}</option>`;
  app.innerHTML = `<header class="top"><button class="ic" data-a="back" aria-label="Volver">←</button><h1 class="grow">Ajustes</h1></header>
  <main class="page"><section class="cardx"><h2>Apariencia</h2><div class="seg">${THEMES.map(([k, l]) => `<button class="btn alt" data-a="settheme" data-id="${k}" aria-pressed="${T.theme === k}">${l}</button>`).join('')}</div></section>
  <section class="cardx"><h2>Escritura</h2>${fld('set-author', 'Nombre de autor (para EPUB y Word)', T.author || '', 'Tu nombre')}<label class="fld">Meta diaria de palabras (0 = sin meta)<input id="set-goal" type="number" min="0" step="50" value="${T.goal}"></label></section>
  <section class="cardx"><h2>Respaldo</h2><label class="fld">Recordarme hacer un respaldo<select id="set-rem">${op(0, 'Nunca', T.remindDays)}${op(3, 'Cada 3 días', T.remindDays)}${op(7, 'Cada 7 días', T.remindDays)}${op(14, 'Cada 14 días', T.remindDays)}${op(30, 'Cada 30 días', T.remindDays)}</select></label></section>
  <section class="cardx"><h2>Privacidad</h2><div class="swrow"><div><b>Ocultar contenido maduro</b><p class="muted small">Oculta lo marcado como maduro en listas, búsquedas y widgets.</p></div>${swHTML('set-hide', T.hideMature)}</div>
    <p class="muted small">El PIN bloquea la app al abrirla y tras 1 minuto en segundo plano. Es una pantalla de bloqueo: no cifra tus textos.</p>
    <button class="btn alt" data-a="pin">${T.pinHash ? 'Cambiar PIN' : 'Crear PIN'}</button>${T.pinHash ? '<button class="btn alt" data-a="unpin">Quitar PIN</button>' : ''}</section></main>`;
  $('#set-author').oninput = e => { S.settings.author = e.target.value; saveSettings(); };
  $('#set-goal').onchange = e => { S.settings.goal = Math.max(0, +e.target.value || 0); saveSettings(); };
  $('#set-rem').onchange = e => { S.settings.remindDays = +e.target.value; saveSettings(); };
  $('#set-hide').onchange = e => { S.settings.hideMature = e.target.checked; saveSettings(); };
}

/* ===== SECCIÓN: tema claro / oscuro / sistema ===== */
const THEMES = [['system', 'Sistema'], ['light', 'Claro'], ['dark', 'Oscuro']];
function applyTheme() {                                               // 'system' sigue la preferencia del dispositivo
  const t = S.settings.theme, r = document.documentElement;
  t === 'system' ? r.removeAttribute('data-theme') : r.dataset.theme = t;
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('meta[name=theme-color]').content = dark ? '#000000' : '#FFFBF8';
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

/* ===== SECCIÓN: panel de línea del tiempo — tamaño, posición y redimensión (borde izquierdo y esquina) ===== */
function tlLayout() {                                                 // aplica abierto / ampliado / tamaño guardado
  const p = $('#tlp'); if (!p) return;
  const z = S.settings.timelineSize, f = S.settings.timelineFull, o = S.settings.timelineOpen;
  p.className = 'panel' + (o ? ' open' : '') + (f ? ' full' : '') + (z.h && !f ? ' sized' : '');
  document.body.style.setProperty('--tlw', z.w + 'px'); document.body.style.setProperty('--tlh', (z.h || 0) + 'px');
  document.body.classList.toggle('tlopen', o && !f);
}
function startResize(e, mode) {                                       // mode: 'w' (borde) o 'wh' (esquina inferior izquierda)
  const r = $('#tlp').getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
  e.preventDefault(); e.target.setPointerCapture?.(e.pointerId);
  const move = ev => {
    const z = S.settings.timelineSize;
    z.w = Math.round(Math.min(innerWidth - 16, Math.max(260, r.width + (x0 - ev.clientX))));     // arrastrar a la izquierda = más ancho
    if (mode === 'wh') z.h = Math.round(Math.min(innerHeight - r.top - 8, Math.max(180, r.height + (ev.clientY - y0))));
    tlLayout();
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); saveSettings(); };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}
app.addEventListener('pointerdown', e => { const h = e.target.closest('[data-rz]'); if (h) startResize(e, h.dataset.rz); });
app.addEventListener('dblclick', e => { if (e.target.closest('[data-rz]')) { S.settings.timelineSize = { w: 360, h: null }; tlLayout(); saveSettings(); } });   // doble clic: tamaño original

/* ===== SECCIÓN: fechas, metas de escritura y estadísticas ===== */
const fdt = d => new Date(d).toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const dayKey = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
function addWords(n) {                                                // suma palabras nuevas al día de hoy (máx. 400 días guardados)
  const st = S.settings.stats ||= {}, k = dayKey(); st[k] = (st[k] || 0) + n;
  const ks = Object.keys(st).sort(); while (ks.length > 400) delete st[ks.shift()];
  saveSettings(); updGoal();
}
const todayWords = () => (S.settings.stats || {})[dayKey()] || 0;
function streaks() {                                                  // racha actual y mejor racha (días seguidos con palabras)
  const st = S.settings.stats || {}, days = Object.keys(st).filter(k => st[k] > 0).sort(); let best = 0, run = 0, prev = null;
  for (const k of days) { run = prev && Date.parse(k) - Date.parse(prev) === 864e5 ? run + 1 : 1; best = Math.max(best, run); prev = k; }
  let cur = 0, d = new Date(); if (!st[dayKey(d)]) d = new Date(Date.now() - 864e5);
  while ((st[dayKey(d)] || 0) > 0) { cur++; d = new Date(d.getTime() - 864e5); }
  return { cur, best };
}
function updGoal() {
  const e = $('#goal'); if (!e) return; const g = S.settings.goal, { cur } = streaks();
  e.textContent = `Hoy: ${todayWords()}${g ? ' / ' + g : ''} palabras${cur ? ' · racha ' + cur + ' d' : ''}`;
}
function statsView() {
  const st = S.settings.stats || {}, g = S.settings.goal, tw = todayWords(), { cur, best } = streaks();
  const days = Array.from({ length: 30 }, (_, i) => dayKey(new Date(Date.now() - (29 - i) * 864e5))), vals = days.map(k => st[k] || 0), max = Math.max(g || 0, ...vals, 1);
  const avg = Math.round(vals.slice(-7).reduce((a, b) => a + b, 0) / 7), total = live().reduce((a, n) => a + (n.wordCount || 0), 0), pct = g ? Math.min(100, Math.round(tw * 100 / g)) : 0, gy = 110 - Math.round((g || 0) / max * 100);
  const bars = vals.map((v, i) => { const h = Math.round(v / max * 100); return `<rect class="bar-r ${g && v >= g ? 'hit' : ''}" x="${i * 12 + 2}" y="${110 - h}" width="9" height="${h}"><title>${days[i]}: ${v} palabras</title></rect>`; }).join('');
  const per = sortBy(S.folders.filter(f => !isCol(f)), SKEY, 'words', 'desc').slice(0, 8).map(f => `<div class="chrow"><div class="grow"><b>${f.name ? esc(f.name) : ph('Historia sin título')}</b></div><span class="muted">${words(chaptersOf(f.id))} palabras</span></div>`).join('');
  app.innerHTML = `<header class="top"><button class="ic" data-a="back" aria-label="Volver">←</button><h1 class="grow">Estadísticas</h1></header><main class="page">
  <section class="cardx"><h2>Hoy</h2>${g ? `<div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Meta diaria"><div class="bar"><i style="width:${pct}%"></i></div><b>${pct}%</b><span>${tw}/${g}</span></div>` : `<p>${tw} palabras</p>`}<p class="muted small">Racha actual: <b>${cur}</b> días · Mejor racha: <b>${best}</b> días</p></section>
  <section class="cardx"><h2>Últimos 30 días</h2><svg viewBox="0 0 360 120" class="chart" role="img" aria-label="Palabras escritas por día">${g ? `<line class="goal-l" x1="0" x2="360" y1="${gy}" y2="${gy}"/>` : ''}${bars}</svg><p class="muted small">Promedio de 7 días: ${avg} palabras/día · Total en la biblioteca: ${total} palabras</p></section>
  <section class="cardx"><h2>Meta diaria</h2><label class="fld">Palabras por día (0 = sin meta)<input id="goalIn" type="number" min="0" step="50" value="${g}"></label></section>
  <section class="cardx"><h2>Historias con más palabras</h2>${per || '<p class="muted">Aún no hay historias.</p>'}</section></main>`;
  $('#goalIn').onchange = e => { S.settings.goal = Math.max(0, +e.target.value || 0); saveSettings(); statsView(); };
}

/* ===== SECCIÓN: filtros (progreso, fecha, etiqueta y contenido maduro) ===== */
const FUNNEL = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4-2v-4z" fill="currentColor"/></svg>';
const F0 = () => S.settings.filter || {};
const filterActive = () => { const F = F0(); return !!(F.prog || F.when || F.tag || F.mature); };
const dragOk = () => !Q && !filterActive() && S.settings.view !== 'table';       // solo se puede arrastrar sin búsqueda ni filtros
function passO(o) {                                                   // o: historia o capítulo
  const F = F0(), isCh = 'timeline' in o;
  if (F.prog === 'complete' && !o.complete) return false;
  if (F.prog === 'sin_empezar' && (o.complete || o.progress === 'en_progreso')) return false;
  if (F.prog === 'en_progreso' && (o.complete || o.progress !== 'en_progreso')) return false;
  const days = { today: 1, w: 7, m: 30 }[F.when];
  if (days && Date.parse(isCh ? o.updatedAt : lastUpd(o)) < Date.now() - days * 864e5) return false;
  if (F.tag && !(o.tags || []).some(t => lc(t) === lc(F.tag))) return false;
  if (F.mature === 'only' && !o.mature) return false;
  if ((F.mature === 'hide' || S.settings.hideMature) && o.mature) return false;
  return true;
}
function filterBar() {
  if (!filterActive()) return '';
  const F = F0(), L = { sin_empezar: 'Sin empezar', en_progreso: 'En progreso', complete: 'Completo', today: 'Últimas 24 h', w: '7 días', m: '30 días', only: 'Solo maduro', hide: 'Sin maduro' };
  return `<div class="filters"><span class="muted">Filtros:</span>${[F.prog, F.when, F.tag && '#' + F.tag, F.mature].filter(Boolean).map(v => `<span class="chip">${esc(L[v] || v)}</span>`).join('')}<button class="dp" data-a="clrf">Quitar filtros</button></div>`;
}
function filterDialog() {
  const d = document.createElement('dialog'), F = F0(); d.className = 'sheet';
  const sel = (k, label, opts) => `<label class="fld">${label}<select name="${k}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${(F[k] || '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  d.innerHTML = '<h3>Filtros</h3>' + sel('prog', 'Progreso', [['', 'Todos'], ['sin_empezar', 'Sin empezar'], ['en_progreso', 'En progreso'], ['complete', 'Completo']]) + sel('when', 'Actualizado', [['', 'Cualquier fecha'], ['today', 'Últimas 24 horas'], ['w', 'Últimos 7 días'], ['m', 'Últimos 30 días']]) +
    sel('tag', 'Etiqueta', [['', 'Todas'], ...catalog('tags').map(t => [t, t])]) + sel('mature', 'Contenido maduro', [['', 'Todo'], ['only', 'Solo maduro'], ['hide', 'Ocultar maduro']]) +
    '<div class="btnrow"><button class="btn" data-y>Aplicar</button><button class="btn alt" data-c>Limpiar</button><button class="btn alt" data-n>Cancelar</button></div>';
  d.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-y')) S.settings.filter = Object.fromEntries([...d.querySelectorAll('select')].map(s => [s.name, s.value])); else if (b.hasAttribute('data-c')) S.settings.filter = {}; else return d.close();
    await saveSettings(); d.close(); render();
  };
  d.onclose = () => d.remove(); document.body.append(d); d.showModal();
}

/* ===== SECCIÓN: etiquetas reutilizables (catálogo + autocompletado) ===== */
function catalog(field) {                                             // valores ya usados; manda la mayúscula/minúscula más frecuente
  const m = new Map();
  for (const x of [...S.folders, ...S.notes]) for (const v of x[field] || []) { const t = String(v).trim(), k = t.toLowerCase(); if (!k) continue; const e = m.get(k) || { n: 0, c: {} }; e.n++; e.c[t] = (e.c[t] || 0) + 1; m.set(k, e); }
  return [...m.values()].sort((a, b) => b.n - a.n).map(e => Object.entries(e.c).sort((a, b) => b[1] - a[1])[0][0]);
}
function attachSuggest(input, field) {                                // sugerencias bajo un campo de lista separada por comas
  const box = document.createElement('div'); box.className = 'sug'; input.after(box);
  const draw = () => {
    const parts = input.value.split(','), tail = parts.pop().trim().toLowerCase(), used = new Set(parts.map(x => x.trim().toLowerCase()));
    box.innerHTML = catalog(field).filter(v => !used.has(lc(v)) && lc(v).includes(tail) && lc(v) !== tail).slice(0, 8).map(v => `<button type="button" class="dp" data-v="${esc(v)}">${esc(v)}</button>`).join('');
  };
  box.onpointerdown = e => e.preventDefault();                        // no le quita el foco al campo
  box.onclick = e => {
    const b = e.target.closest('[data-v]'); if (!b) return; const done = input.value.split(',').slice(0, -1).map(x => x.trim()).filter(Boolean);
    input.value = [...done, b.dataset.v].join(', ') + ', '; input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); draw();
  };
  input.addEventListener('input', draw); input.addEventListener('focus', draw); input.addEventListener('blur', () => setTimeout(() => { box.innerHTML = ''; }, 200));
}

/* ===== SECCIÓN: reordenar arrastrando (funciona con mouse y con el dedo) ===== */
function sortable(root, itemSel, handleSel, onDrop) {
  root.addEventListener('pointerdown', e => {
    const h = e.target.closest(handleSel), item = h?.closest(itemSel); if (!h || !item || !root.contains(item)) return;
    e.preventDefault(); h.setPointerCapture(e.pointerId); item.classList.add('dragging');
    const move = ev => {
      const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(itemSel); if (!t || t === item || t.parentElement !== item.parentElement) return;
      const r = t.getBoundingClientRect(), after = ev.clientY > r.top + r.height / 2 || (Math.abs(ev.clientY - (r.top + r.height / 2)) < r.height / 2 && ev.clientX > r.left + r.width / 2);
      after ? t.after(item) : t.before(item);
    };
    const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); item.classList.remove('dragging'); onDrop([...item.parentElement.children].filter(c => c.matches(itemSel)).map(c => c.dataset.id)); };
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
  });
}
async function reorderCh(ids) { for (const [i, id] of ids.entries()) { const n = noteById(id); n.order = i; await db.put('notes', n); } }
async function reorderFolders(ids) {
  for (const [i, id] of ids.entries()) { const f = S.folders.find(x => x.id === id); f.order = i; await db.put('folders', f); }
  S.settings.sort = { by: 'manual', dir: 'asc' }; await saveSettings(); drawerSync();
}
async function reorderEv(n, ids) { n.timeline = ids.map(id => n.timeline.find(e => e.id === id)).filter(Boolean); n.timeline.forEach((e, i) => { e.order = i; }); await saveTl(n); }

/* ===== SECCIÓN: historial de versiones por capítulo ===== */
const SNAP = {};                                                      // última copia guardada por capítulo: { at, content }
async function lastVersion(id) { const v = (await db.allBy('versions', 'noteId', id)).sort((a, b) => a.at.localeCompare(b.at)).at(-1); return { at: v ? Date.parse(v.at) : 0, content: v?.content }; }
async function autoSnapshot(n, force) {                               // copia automática cada 10 min (o forzada); se guardan las últimas 30
  const last = SNAP[n.id] ||= await lastVersion(n.id), txt = n.content || '';
  if (txt.length < 40 || last.content === txt || (!force && Date.now() - last.at < 6e5)) return;
  const v = { id: uid(), noteId: n.id, at: now(), title: n.title || '', content: txt, words: n.wordCount || 0 };
  await db.put('versions', v); SNAP[n.id] = { at: Date.parse(v.at), content: txt };
  const all = (await db.allBy('versions', 'noteId', n.id)).sort((a, b) => a.at.localeCompare(b.at));
  for (const old of all.slice(0, Math.max(0, all.length - 30))) await db.del('versions', old.id);
}
async function delVersions(noteId) { for (const v of await db.allBy('versions', 'noteId', noteId)) await db.del('versions', v.id); delete SNAP[noteId]; }
async function versionsDialog(n) {
  if (pending) await pending();
  const vs = (await db.allBy('versions', 'noteId', n.id)).sort((a, b) => b.at.localeCompare(a.at));
  if (!vs.length) return toast('Aún no hay versiones: se guardan solas mientras escribes.');
  sheet('Historial de versiones', vs.map(v => [`${fdt(v.at)} · ${v.words} palabras`, async () => {
    const prev = (v.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!confirm(`¿Restaurar la versión del ${fdt(v.at)}?\nAntes se guarda una copia de la versión actual.\n\n${prev}…`)) return;
    await autoSnapshot(n, true); n.content = v.content; if (v.title) n.title = v.title; n.wordCount = wordCount(n.content); n.updatedAt = now(); await db.put('notes', n); delete SNAP[n.id]; render(); toast('Versión restaurada.');
  }]));
}

/* ===== SECCIÓN: papelera de historias y colecciones ===== */
async function restoreBin(rid) {
  const rec = await db.get('bin', rid); if (!rec) return; const have = new Set(S.folders.map(x => x.id)), fs = rec.folders.map(x => ({ ...x }));
  for (const x of fs) if (x.parentId && !have.has(x.parentId) && !fs.some(y => y.id === x.parentId)) { x.parentId = null; x.kind = 'story'; }   // su colección ya no existe: queda sin colección
  for (const x of fs) await db.put('folders', x); for (const n of rec.notes) await db.put('notes', n);
  S.folders.push(...fs); S.notes.push(...rec.notes); await db.del('bin', rid); render();
}

/* ===== SECCIÓN: recordatorio de respaldo ===== */
let reminded = false;
function remindBackup() {
  const d = S.settings.remindDays; if (!d || reminded || !S.notes.length) return; reminded = true;
  const days = Math.floor((Date.now() - new Date(S.settings.lastExportAt || S.settings.firstUse || now())) / 864e5);
  if (days >= d) toast(`Hace ${days} días que no haces un respaldo.`, 'Exportar ahora', exportDB);
}

/* ===== SECCIÓN: bloqueo con PIN (pantalla de bloqueo; no cifra los datos) ===== */
const checkPin = async v => v !== null && !!S.settings.pinHash && await sha(S.settings.pinSalt + ':' + v) === S.settings.pinHash;
function lockScreen() {
  if (!S.settings.pinHash || $('#lock')) return;
  document.body.insertAdjacentHTML('beforeend', '<div id="lock" role="dialog" aria-modal="true" aria-label="Bloqueo"><div class="lockbox"><h2>Fanfic Note</h2><p class="muted">Escribe tu PIN</p><input id="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" aria-label="PIN"><p id="pinerr" class="muted small"></p><button class="btn" id="pinok">Desbloquear</button><p class="muted small">¿Olvidaste el PIN? Solo se quita borrando los datos del sitio en el navegador (se pierde lo que no tenga respaldo).</p></div></div>');
  const go = async () => { if (await checkPin($('#pin').value)) $('#lock').remove(); else { $('#pinerr').textContent = 'PIN incorrecto'; $('#pin').value = ''; } };
  $('#pinok').onclick = go; $('#pin').addEventListener('keydown', e => { if (e.key === 'Enter') go(); }); $('#pin').focus();
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {                 // guarda al ocultar la pestaña y bloquea tras 1 minuto fuera
  if (document.hidden) { hiddenAt = Date.now(); if (pending) pending(); } else if (S.settings.pinHash && Date.now() - hiddenAt > 60000) lockScreen();
});

/* ===== SECCIÓN: lectura en voz alta ===== */
let TTS = null;
const chunkText = t => { const out = []; let cur = ''; for (const s of t.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+/)) { if (cur && (cur + ' ' + s).length > 220) { out.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s; } if (cur) out.push(cur); return out; };
function ttsSpeak() {
  if (!TTS) return; const g = TTS.gen, u = new SpeechSynthesisUtterance(TTS.parts[TTS.i]); u.lang = 'es-MX'; if (TTS.voice) u.voice = TTS.voice; u.rate = TTS.rate;
  u.onend = () => { if (!TTS || TTS.gen !== g) return; TTS.i++; TTS.i < TTS.parts.length ? ttsSpeak() : stopRead(); }; speechSynthesis.speak(u);
}
function stopRead() { if (TTS) { TTS.gen++; TTS = null; } if ('speechSynthesis' in window) speechSynthesis.cancel(); $('#tts')?.remove(); }
function readAloud() {                                                // lee la selección o, si no hay, todo el capítulo
  if (!('speechSynthesis' in window)) return toast('Tu navegador no admite lectura en voz alta.');
  const b = $('#body'); if (!b) return; stopRead();
  const parts = chunkText(getSelection().toString().trim() || b.innerText); if (!parts.length) return toast('No hay texto para leer.');
  const vs = speechSynthesis.getVoices(); TTS = { parts, i: 0, rate: 1, gen: 0, voice: vs.find(v => /^es[-_]MX/i.test(v.lang)) || vs.find(v => /^es/i.test(v.lang)) };
  document.body.insertAdjacentHTML('beforeend', '<div id="tts" role="group" aria-label="Lectura en voz alta"><button class="ic" data-t="pause" aria-label="Pausar">⏸</button><button class="ic" data-t="stop" aria-label="Detener">⏹</button><select data-t="rate" aria-label="Velocidad"><option value="0.8">0.8×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option></select></div>');
  const bar = $('#tts');
  bar.onclick = e => { const t = e.target.closest('button[data-t]')?.dataset.t; if (t === 'stop') stopRead(); if (t === 'pause') { speechSynthesis.paused ? speechSynthesis.resume() : speechSynthesis.pause(); e.target.textContent = speechSynthesis.paused ? '▶' : '⏸'; } };
  bar.onchange = e => { if (TTS) { TTS.rate = +e.target.value; TTS.gen++; speechSynthesis.cancel(); ttsSpeak(); } };
  ttsSpeak();
}
addEventListener('hashchange', stopRead);

/* ===== SECCIÓN: insertar imagen, descargar archivos, copiar al portapapeles y exportar para publicar ===== */
function pickImage() {                                                // la imagen se reduce a 900 px y se guarda dentro del texto
  const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*';
  i.onchange = () => {
    const file = i.files[0]; if (!file) return; const img = new Image();
    img.onload = () => { const w = Math.min(900, img.width), h = Math.round(img.height * w / img.width), c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h); URL.revokeObjectURL(img.src); insertAtCaret(`<p><img src="${c.toDataURL('image/jpeg', .82)}" alt=""></p>`); };
    img.onerror = () => toast('No se pudo leer la imagen.'); img.src = URL.createObjectURL(file);
  };
  i.click();
}
function downloadBlob(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
const fileName = (s, ext) => `FanficNote_${(s || 'sin_titulo').replace(/[^\p{L}\p{N}\- ]/gu, '').trim().replace(/\s+/g, '_') || 'sin_titulo'}_${now().slice(0, 10)}.${ext}`;
async function copyClip(html, text) {
  try { if (html) await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]); else await navigator.clipboard.writeText(text); toast('Copiado.'); }
  catch { try { await navigator.clipboard.writeText(text); toast('Copiado como texto.'); } catch { toast('No se pudo copiar.'); } }
}
const pub = async fn => { try { if (pending) await pending(); await fn(await import('./publish.js')); } catch (e) { console.error(e); toast('No se pudo completar la acción.'); } };
const chapterDocx = n => pub(async m => downloadBlob(m.buildDocx({ title: n.title || 'Capítulo sin título', author: S.settings.author, description: '', titlePage: false, chapters: [{ title: n.title || '', content: n.content || '' }] }), fileName(n.title, 'docx')));
const chapterCopy = (n, mode) => pub(async m => { const r = m.siteCopy(n.content || '', mode); await copyClip(r.html, r.text); });
async function pubStory(id, kind) {                                   // EPUB o Word de toda una historia
  const f = S.folders.find(x => x.id === id), chs = chaptersOf(id); if (!chs.length) return toast('La historia no tiene capítulos.');
  const author = await askText('Nombre del autor', S.settings.author || '', 'Tu nombre'); if (author === null) return; S.settings.author = author.trim(); saveSettings();
  await pub(async m => { const meta = { title: f.name || 'Historia sin título', author: S.settings.author, description: f.description || '', cover: f.cover, chapters: chs.map(c => ({ title: c.title || '', content: c.content || '' })) }; downloadBlob(kind === 'epub' ? m.buildEpub(meta) : m.buildDocx(meta), fileName(meta.title, kind)); });
}
async function importText(file) {                                     // importar .txt, .md o .docx dividiendo en capítulos
  let r; try { r = await (await import('./publish.js')).parseImport(file); } catch (e) { console.error(e); return toast('No se pudo leer el archivo: ' + (e.message || 'formato no válido')); }
  const go = async pid => {
    const f = { id: uid(), kind: 'story', name: r.title || '', parentId: pid, description: '', tags: [], fandom: '', characters: [], pairings: [], mature: false, complete: false, progress: 'sin_empezar', cover: '', order: nextOrder(S.folders.filter(x => !isCol(x) && (x.parentId || null) === pid)), createdAt: now(), updatedAt: now() };
    S.folders.push(f); await db.put('folders', f);
    for (const [i, c] of r.chapters.entries()) { const n = { id: uid(), folderId: f.id, title: c.title, description: '', progress: 'sin_empezar', fandom: '', characters: [], tags: [], pairings: [], warnings: [], mature: false, complete: false, content: sanitize(c.html), wordCount: c.wordCount, createdAt: now(), updatedAt: now(), archived: false, deletedAt: null, order: i, timeline: [] }; S.notes.push(n); await db.put('notes', n); }
    toast(`Importados ${r.chapters.length} capítulos.`); location.hash = '#/historia/' + f.id;
  };
  sheet(`«${r.title}»: ${r.chapters.length} capítulos, ${r.chapters.reduce((a, c) => a + c.wordCount, 0)} palabras. ¿Dónde se guarda?`, [['Sin colección', () => go(null)], ...cols().map(c => [c.name || 'Colección sin título', () => go(c.id)])]);
}

/* ===== SECCIÓN: seguimiento de publicación y buscar/reemplazar ===== */
function pubDialog(n) {
  const d = document.createElement('dialog'); d.className = 'sheet';
  const draw = () => {
    d.innerHTML = '<h3>Publicación del capítulo</h3>' + ((n.pubs || []).map((p, i) => `<div class="pubrow"><b>${esc(p.site)}</b>${p.url ? ` <a href="${esc(p.url)}" target="_blank" rel="noopener">enlace</a>` : ''}<span class="muted small">${p.date ? fd(p.date) : ''}</span><button class="ic" data-d="${i}" aria-label="Quitar">✕</button></div>`).join('') || '<p class="muted small">Aún no registras dónde está publicado.</p>') +
      `<label class="fld">Sitio<select name="site">${['AO3', 'Wattpad', 'FanFiction.net', 'Tumblr', 'Otro'].map(s => `<option>${s}</option>`).join('')}</select></label><label class="fld">Enlace<input name="url" type="url" placeholder="https://…"></label><label class="fld">Fecha<input name="date" type="date" value="${now().slice(0, 10)}"></label><div class="btnrow"><button class="btn" data-add>Añadir</button><button class="btn alt" data-x>Cerrar</button></div>`;
  };
  const refresh = () => { const p = $('#panels'); if (p && cur === n) p.innerHTML = dataPanels(n); };
  d.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.d !== undefined) { n.pubs.splice(+b.dataset.d, 1); await db.put('notes', n); draw(); refresh(); }
    else if (b.hasAttribute('data-add')) { const g = k => d.querySelector(`[name=${k}]`), url = g('url').value.trim(); (n.pubs ||= []).push({ id: uid(), site: g('site').value, url: /^https?:\/\//i.test(url) ? url : '', date: g('date').value }); n.updatedAt = now(); await db.put('notes', n); draw(); refresh(); }
    else d.close();
  };
  d.onclose = () => d.remove(); draw(); document.body.append(d); d.showModal();
}
function replaceDialog(sid) {                                         // buscar y reemplazar en todos los capítulos de una historia
  const chs = chaptersOf(sid, true), d = document.createElement('dialog'); d.className = 'sheet';
  d.innerHTML = '<h3>Buscar y reemplazar</h3><p class="muted small">Se aplica al texto de todos los capítulos de la historia. Antes de cambiar se guarda una versión de cada capítulo.</p><label class="fld">Buscar<input name="f" lang="es-MX"></label><label class="fld">Reemplazar con<input name="r" lang="es-MX"></label><label class="chk"><input type="checkbox" name="cs"> Distinguir mayúsculas</label><label class="chk"><input type="checkbox" name="w"> Palabra completa</label><p id="rres" class="muted small"></p><div class="btnrow"><button class="btn alt" data-c>Contar</button><button class="btn" data-y>Reemplazar todo</button><button class="btn alt" data-n>Cerrar</button></div>';
  const q = k => d.querySelector(`[name=${k}]`);
  d.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return; if (b.hasAttribute('data-n')) return d.close();
    const f = q('f').value, o = { cs: q('cs').checked, word: q('w').checked }; if (!f) return toast('Escribe qué buscar.'); let total = 0, aff = 0;
    for (const n of chs) {
      const res = replaceInHtml(n.content || '', f, q('r').value, o); if (!res.count) continue; total += res.count; aff++;
      if (b.hasAttribute('data-y')) { await autoSnapshot(n, true); n.content = res.html; n.wordCount = wordCount(n.content); n.updatedAt = now(); await db.put('notes', n); }
    }
    $('#rres', d).textContent = `${b.hasAttribute('data-y') ? 'Reemplazadas' : 'Encontradas'} ${total} coincidencias en ${aff} capítulos.`;
  };
  d.onclose = () => d.remove(); document.body.append(d); d.showModal();
}

/* ===== SECCIÓN: acciones de la interfaz (delegación de clics por data-a) ===== */
/* Carga export.js solo cuando se necesita (y guarda antes cualquier cambio pendiente) */
const run = async fn => { try { if (pending) await pending(); await fn(await import('./export.js')); } catch (e) { console.error(e); toast('No se pudo generar el archivo.'); } };
const A = {
  menu: () => drawer(true), dl: () => run(m => m.noteDownload(S, cur)), restore: () => $('#file').click(), back: () => location.hash = '#/', note: id => location.hash = '#/nota/' + id,
  toggle: id => { S.settings.collapsed[id] = !S.settings.collapsed[id]; saveSettings(); render(); },
  fmt: cmd => { $('#body').focus(); document.execCommand(cmd); $('#body').dispatchEvent(new Event('input')); },
  tl: () => { const o = S.settings.timelineOpen = !S.settings.timelineOpen; if (!o) S.settings.timelineFull = false; tlLayout(); $('#tlp').innerHTML = tlHTML(cur); saveSettings(); },
  full: () => { S.settings.timelineFull = !S.settings.timelineFull; S.settings.timelineOpen = true; tlLayout(); $('#tlp').innerHTML = tlHTML(cur); saveSettings(); },
  theme: () => { const k = THEMES.map(t => t[0]); S.settings.theme = k[(k.indexOf(S.settings.theme) + 1) % k.length]; applyTheme(); saveSettings(); toast('Tema: ' + THEMES.find(t => t[0] === S.settings.theme)[1]); },
  settheme: k => { S.settings.theme = k; applyTheme(); saveSettings(); settingsView(); },
  focus: focusOn, search: () => { searchOpen = !searchOpen; if (!searchOpen) Q = ''; main(); },
  nmenu: id => sheet(S.notes.find(n => n.id === id).title, [['Archivar', () => setN(id, { archived: true })], ['Mover a la papelera', () => setN(id, { deletedAt: now() })]]),
  tsort: k => { const o = S.settings.sort; o.dir = o.by === k && o.dir === 'asc' ? 'desc' : 'asc'; o.by = k; saveSettings(); main(); },
  restoreN: id => { const n = S.notes.find(x => x.id === id); setN(id, { archived: false, deletedAt: null, folderId: S.folders.some(f => f.id === n.folderId) ? n.folderId : null }); },
  purge: async id => { if (!confirm('¿Eliminar definitivamente esta nota?')) return; await db.del('notes', id); S.notes = S.notes.filter(n => n.id !== id); render(); },
  emptyBin: async () => { if (!confirm('¿Vaciar la papelera?')) return; for (const n of S.notes.filter(n => n.deletedAt)) await db.del('notes', n.id); S.notes = S.notes.filter(n => !n.deletedAt); render(); },
  mode: () => { S.settings.timelineMode = S.settings.timelineMode === 'left' ? 'center' : 'left'; saveSettings(); $('#tlp').innerHTML = tlHTML(cur); },
  ev: i => { cur.timeline[i].done = !cur.timeline[i].done; saveTl(); },
  addev: () => { const t = prompt('Título del evento'); if (!t) return; cur.timeline.push({ id: uid(), title: t, summary: prompt('Resumen') || '', done: false, order: cur.timeline.length }); saveTl(); },
  evedit: i => { const e = cur.timeline[i], t = prompt('Título', e.title); if (t === null) return; e.title = t; e.summary = prompt('Resumen', e.summary) ?? e.summary; saveTl(); },
  evdel: i => { if (confirm('¿Eliminar evento?')) { cur.timeline.splice(i, 1); saveTl(); } },
};
/* ===== SECCIÓN: acciones de colecciones, historias, capítulos y línea del tiempo ===== */
const navCh = d => { const l = chaptersOf(cur.folderId), t = l[l.findIndex(x => x.id === cur.id) + d]; if (t) location.hash = '#/capitulo/' + t.id; };
const fname = id => S.folders.find(f => f.id === id).name || 'Sin título';
const LISTS = { tags: ['Etiquetas', 'tags', 'separadas por coma'], chars: ['Personajes', 'characters', 'separados por coma'], pair: ['Parejas', 'pairings', 'Ej. A × B'], warn: ['Advertencias', 'warnings', 'separadas por coma'] };
Object.assign(A, {
  back: () => { location.hash = /^#\/capitulo\//.test(location.hash) && cur ? '#/historia/' + cur.folderId : '#/'; },
  chap: id => location.hash = '#/capitulo/' + id, story: id => location.hash = '#/historia/' + id, note: id => location.hash = '#/capitulo/' + id,
  prevch: () => navCh(-1), nextch: () => navCh(1), newch: id => newChapter(id), newstory: id => newStory(id), cover: id => pickCover(S.folders.find(f => f.id === id)),
  fab: () => sheet('Nuevo', [['Nueva colección', () => newCol()], ['Nueva historia', () => newStory()], ['Nuevo widget', () => pickWidget()]]),
  cmenu: id => sheet(fname(id), [['Editar colección', () => location.hash = '#/coleccion/' + id], ['Nueva historia aquí', () => newStory(id)], ['Subir', () => moveF(id, -1)], ['Bajar', () => moveF(id, 1)], ['Descargar colección (PDF)', () => run(m => m.folderPdf(S, id))], ['Descargar colección (Excel)', () => run(m => m.folderExcel(S, id))], ['Renombrar', () => renameF(id)], ['Eliminar', () => delFolder(id)]]),
  stmenu: id => sheet(fname(id), [['Nuevo capítulo', () => newChapter(id)], ['Crear widget de la historia', () => addWidget('story', id)], ['Línea del tiempo de la historia', () => A.stl(id)], ['Subir', () => moveF(id, -1)], ['Bajar', () => moveF(id, 1)], ['Exportar EPUB', () => pubStory(id, 'epub')], ['Exportar Word (.docx)', () => pubStory(id, 'docx')], ['Buscar y reemplazar', () => replaceDialog(id)], ['Descargar historia (PDF)', () => run(m => m.folderPdf(S, id))], ['Descargar historia (Excel)', () => run(m => m.folderExcel(S, id))], ['Renombrar', () => renameF(id)], ['Mover a otra colección', () => moveStory(id)], ['Eliminar', () => delFolder(id)]]),
  nmenu: id => sheet(S.notes.find(n => n.id === id).title || 'Capítulo sin título', [['Abrir', () => A.chap(id)], ['Crear widget del capítulo', () => addWidget('chapter', id)], ['Historial de versiones', () => versionsDialog(S.notes.find(x => x.id === id))], ['Subir', () => moveCh(id, -1)], ['Bajar', () => moveCh(id, 1)],
    ['Mover a otra historia', () => { const n = S.notes.find(x => x.id === id); sheet('Mover a…', S.folders.filter(f => !isCol(f) && f.id !== n.folderId).map(f => [pathOf(f.id), () => setN(id, { folderId: f.id, order: chaptersOf(f.id, true).length })])); }],
    ['Archivar', () => setN(id, { archived: true })], ['Mover a la papelera', () => setN(id, { deletedAt: now() })]]),
  dp: async id => {                                                   // datos del capítulo: etiquetas, personajes, parejas, advertencias y maduro
    const n = cur, L = LISTS[id];
    if (L) { const [l, k, ph] = L, v = await askText(l, (n[k] || []).join(', '), ph); if (v === null) return; n[k] = list(v); }
    else if (id === 'mature') n.mature = !n.mature;
    n.updatedAt = now(); await db.put('notes', n); $('#panels').innerHTML = dataPanels(n); $('#navdata').innerHTML = navData(n); const u = $('#upd'); if (u) u.textContent = fd(n.updatedAt);
  },
  dd: (k, t) => {                                                     // botones desplegables: completo/incompleto y progreso (capítulo e historia)
    const id = t.dataset.n, n = noteById(id), o = n || S.folders.find(x => x.id === id), fem = !n;
    const set = p => async () => { Object.assign(o, p); o.updatedAt = now(); await db.put(n ? 'notes' : 'folders', o); $('#dd').innerHTML = ddHTML(o, !!n); };
    sheet(k === 'complete' ? (fem ? 'Historia' : 'Capítulo') : 'Progreso', k === 'complete'
      ? [[fem ? 'Historia completa' : 'Completo', set({ complete: true })], [fem ? 'Historia incompleta' : 'Incompleto', set({ complete: false })]]
      : [['Sin empezar', set({ progress: 'sin_empezar' })], ['En progreso', set({ progress: 'en_progreso' })]]);
  },
  newwg: () => pickWidget(), wgmenu: id => sheet('Widget', [['Mover antes', () => moveWg(id, -1)], ['Mover después', () => moveWg(id, 1)], ['Quitar widget', () => rmWg(id)]]),
  stl: id => { const f = S.folders.find(x => x.id === id), chs = chaptersOf(id); chs.length ? tlWindow(f.name, chs) : toast('Primero añade un capítulo.'); },
  full: () => tlWindow(cur.title, [cur]),                             // el botón ⤢ abre la línea del tiempo como ventana emergente
  ev: (i, t) => toggleEv(noteById(t.dataset.n) || cur, +i), evedit: (i, t) => editEv(noteById(t.dataset.n) || cur, +i), evdel: (i, t) => delEv(noteById(t.dataset.n) || cur, +i), addev: () => addEv([cur]),
});
/* ===== SECCIÓN: acciones nuevas (filtros, insertar, más opciones, papelera, PIN) ===== */
Object.assign(A, {
  noop: () => {},                                                     // los controles de arrastre no hacen nada al tocarlos
  filter: () => filterDialog(), clrf: async () => { S.settings.filter = {}; await saveSettings(); render(); },
  ins: () => sheet('Insertar', [
    ['Separador de escena', () => insertAtCaret('<hr><p><br></p>')],
    ['Nota del autor', () => insertAtCaret('<blockquote class="an">Escribe aquí tu nota…</blockquote><p><br></p>')],
    ['Nota al pie', async () => { const v = await askText('Nota al pie', '', 'Texto de la nota'); if (v) insertAtCaret(`<sup class="fn" data-note="${esc(v)}" contenteditable="false"></sup>&#8203;`); }],
    ['Punto de la línea del tiempo…', () => linkMenu()],
    ['Imagen', () => pickImage()]]),
  read: () => readAloud(),
  more: () => sheet('Capítulo', [['Descargar en PDF', () => A.dl()], ['Descargar en Word (.docx)', () => chapterDocx(cur)], ['Copiar para AO3 (código HTML)', () => chapterCopy(cur, 'ao3')], ['Copiar con formato (Wattpad y otros)', () => chapterCopy(cur, 'rich')],
    ['Historial de versiones', () => versionsDialog(cur)], ['Publicación', () => pubDialog(cur)], ['Crear widget del capítulo', () => addWidget('chapter', cur.id)]]),
  pubs: () => pubDialog(cur),
  restoreB: id => restoreBin(id),
  purgeB: async id => { if (!confirm('¿Eliminar definitivamente?')) return; const r = await db.get('bin', id); for (const n of r?.notes || []) await delVersions(n.id); await db.del('bin', id); render(); },
  purge: async id => { if (!confirm('¿Eliminar definitivamente este capítulo?')) return; await db.del('notes', id); await delVersions(id); S.notes = S.notes.filter(n => n.id !== id); render(); },
  emptyBin: async () => {
    if (!confirm('¿Vaciar la papelera? Se elimina todo definitivamente.')) return;
    for (const n of S.notes.filter(n => n.deletedAt)) { await db.del('notes', n.id); await delVersions(n.id); } S.notes = S.notes.filter(n => !n.deletedAt);
    for (const r of await db.all('bin')) { for (const n of r.notes) await delVersions(n.id); await db.del('bin', r.id); } render();
  },
  pin: async () => {
    if (S.settings.pinHash && !(await checkPin(await askText('PIN actual', '', '••••', null, 'password')))) return toast('PIN incorrecto.');
    const a = await askText('Nuevo PIN (de 4 a 8 números)', '', '••••', null, 'password'); if (a === null) return; if (!/^\d{4,8}$/.test(a)) return toast('Usa de 4 a 8 números.');
    if (a !== await askText('Repite el PIN', '', '••••', null, 'password')) return toast('Los PIN no coinciden.');
    const salt = uid(); S.settings.pinSalt = salt; S.settings.pinHash = await sha(salt + ':' + a); await saveSettings(); toast('PIN guardado.'); settingsView();
  },
  unpin: async () => { if (!(await checkPin(await askText('PIN actual', '', '••••', null, 'password')))) return toast('PIN incorrecto.'); S.settings.pinHash = ''; await saveSettings(); settingsView(); },
});

Object.assign(A, { evgo: (i, t) => jumpEv(noteById(t.dataset.n) || cur, +i) });   // ⚑ del panel: salta al lugar del texto
app.onclick = e => { const t = e.target.closest('[data-a]'); if (t) A[t.dataset.a]?.(t.dataset.id, t); };

/* ===== SECCIÓN: router por hash (#/ y #/nota/:id) ===== */
async function render() {
  if (pending) await pending();
  const h = location.hash, c = h.match(/^#\/capitulo\/(.+)$/), st = h.match(/^#\/historia\/(.+)$/), co = h.match(/^#\/coleccion\/(.+)$/);
  if (h === '#/continuar') { const l = lastChapter(); location.replace(l ? '#/capitulo/' + l.id : '#/'); if (!l) toast('Aún no hay capítulos.'); return; }   // acceso directo del icono
  if (h === '#/nueva') { location.replace('#/'); newStory(); return; }
  if (!c) body$().remove('focus');
  c ? editor(c[1]) : st ? storyView(st[1]) : co ? collView(co[1]) : /^#\/(archivado|papelera)$/.test(h) ? bin(h.slice(2)) : h === '#/ajustes' ? settingsView() : h === '#/estadisticas' ? statsView() : main();
}
addEventListener('hashchange', render);

/* ===== SECCIÓN: arranque (BD, almacenamiento persistente y service worker) ===== */
(async () => {
  await db.open(); await loadData(); applyTheme(); await migrateStructure(); await migrateTitles(); await migrateProgress(); await migrateFandom();
  if (navigator.storage?.persist && !(await navigator.storage.persist())) toast('El navegador podría borrar los datos: haz respaldos con frecuencia.');
  S.settings.firstUse ||= now(); saveSettings(); lockScreen(); render(); remindBackup();
  if ('serviceWorker' in navigator) {
    const r = await navigator.serviceWorker.register('service-worker.js');
    r.onupdatefound = () => { const w = r.installing; w.onstatechange = () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Nueva versión disponible', 'Recargar', () => w.postMessage('SKIP')); }; };
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
  }
})();
