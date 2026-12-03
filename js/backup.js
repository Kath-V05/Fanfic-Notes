/* ===== backup.js: copia de seguridad y restauración en Excel (.xlsx) ===== */
import { lib } from './export.js';

/* ===== SECCIÓN: estructura del libro (una hoja por tipo de dato) ===== */
const sheetsFor = ver => Object.fromEntries(Object.entries(SHEETS).filter(([k]) => ver < 4 || k !== 'Estados'));   // desde el esquema 4 ya no hay hoja de estados
const LEN = { 1: { 'Carpetas': 5, 'Estados': 5, 'Notas': 14, 'Textos': 4, 'Línea del tiempo': 6, 'Ajustes': 2 }, 2: { 'Carpetas': 10, 'Estados': 5, 'Notas': 15, 'Textos': 4, 'Línea del tiempo': 6, 'Ajustes': 2 }, 3: { 'Carpetas': 11, 'Estados': 5, 'Notas': 19, 'Textos': 4, 'Línea del tiempo': 6, 'Ajustes': 2 }, 4: { 'Carpetas': 14, 'Estados': 5, 'Notas': 19, 'Textos': 4, 'Línea del tiempo': 6, 'Ajustes': 2 } };   // columnas de esquemas antiguos (para verificar su checksum)
const LIM = 30000;                                                    // máx. de caracteres por celda (Excel permite 32 767)
const SHEETS = {
  'Carpetas': ['ID', 'Carpeta padre ID', 'Nombre', 'Creación', 'Actualización', 'Etiquetas', 'Fandom', 'Personajes', 'Madura', 'Completa', 'Parejas', 'Progreso', 'Orden', 'Tipo'],   // colecciones (sin padre) e historias
  'Estados': ['ID', 'Nombre', 'Color', 'Orden', 'Creación'],
  'Notas': ['ID', 'Carpeta ID', 'Carpeta', 'Título', 'Progreso', 'Progreso (texto)', 'Fandom', 'Personajes', 'Etiquetas', 'Palabras', 'Creación', 'Actualización', 'Archivada', 'Eliminada', 'Orden', 'Parejas', 'Advertencias', 'Madura', 'Completa', 'Publicado'],
  'Textos': ['Nota ID', 'Campo', 'Parte', 'Texto'],                   // descripción y texto del fanfic, partidos en trozos de 30 000 caracteres
  'Línea del tiempo': ['Nota ID', 'Evento ID', 'N.º', 'Título', 'Resumen', 'Completado'],
  'Ajustes': ['Clave', 'Valor'],
};

/* ===== SECCIÓN: utilidades (limpieza de texto, lectura de celdas, hash, trozos) ===== */
const T = v => typeof v === 'number' ? v : String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');   // evita caracteres que corrompen el XML
const N = v => v == null ? '' : typeof v === 'object' ? (v.richText ? v.richText.map(t => t.text).join('') : v instanceof Date ? v.toISOString() : String(v.text ?? v.result ?? '')) : String(v);
const sha = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
const chunks = s => { const o = []; for (let i = 0; i < s.length; i += LIM) o.push(s.slice(i, i + LIM)); return o; };
const signature = (R, ver = 5) => sha(JSON.stringify(Object.keys(sheetsFor(ver)).map(k => R[k].map(r => (LEN[ver] ? r.slice(0, LEN[ver][k]) : r).map(String)))));   // huella de todas las hojas de datos

/* ===== SECCIÓN: de los datos de la app a filas de Excel ===== */
function build(S) {
  const fn = id => S.folders.find(f => f.id === id)?.name || '';
  const R = {
    'Carpetas': S.folders.map(f => [f.id, f.parentId || '', f.name, f.createdAt, f.updatedAt, JSON.stringify(f.tags || []), f.fandom || '', JSON.stringify(f.characters || []), f.mature ? 'Sí' : 'No', f.complete ? 'Sí' : 'No', JSON.stringify(f.pairings || []), f.progress || 'sin_empezar', f.order ?? 0, !f.parentId && f.kind !== 'story' ? 'coleccion' : 'historia']),
    'Notas': S.notes.map(n => [n.id, n.folderId || '', fn(n.folderId), n.title, n.progress || 'sin_empezar', ({ sin_empezar: 'Sin empezar', en_progreso: 'En progreso' })[n.progress || 'sin_empezar'], n.fandom || '', JSON.stringify(n.characters || []), JSON.stringify(n.tags || []), n.wordCount || 0, n.createdAt, n.updatedAt, n.archived ? 'Sí' : 'No', n.deletedAt || '', n.order ?? 0, JSON.stringify(n.pairings || []), JSON.stringify(n.warnings || []), n.mature ? 'Sí' : 'No', n.complete ? 'Sí' : 'No', JSON.stringify(n.pubs || [])]),
    'Textos': [...S.folders.flatMap(f => [['descripcion', f.description || ''], ['portada', f.cover || '']].flatMap(([k, t]) => chunks(T(t)).map((c, i) => [f.id, k, i + 1, c]))), ...S.notes.flatMap(n => [['descripcion', n.description || ''], ['contenido', n.content || '']].flatMap(([k, t]) => chunks(T(t)).map((c, i) => [n.id, k, i + 1, c])))],
    'Línea del tiempo': S.notes.flatMap(n => (n.timeline || []).map((e, i) => [n.id, e.id, i + 1, (e.title || '').slice(0, LIM), (e.summary || '').slice(0, LIM), e.done ? 'Sí' : 'No'])),
    'Ajustes': chunks(JSON.stringify(S.settings)).map(c => ['ajustes', c]),   // en trozos: las estadísticas pueden hacerlo largo
  };
  for (const k in R) R[k] = R[k].map(r => r.map(T));
  return R;
}

/* ===== SECCIÓN: exportar (genera el .xlsx con checksum) ===== */
export async function exportXlsx(S) {
  await lib('vendor/exceljs.min.js');
  const R = build(S), wb = new ExcelJS.Workbook();
  const sheet = (title, cols, rows, wide) => {
    const ws = wb.addWorksheet(title); ws.columns = cols.map((c, i) => ({ header: c, key: 'c' + i })); ws.addRows(rows);
    ws.getRow(1).eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC94A41' } }; });
    ws.views = [{ state: 'frozen', ySplit: 1 }]; ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    ws.columns.forEach((c, i) => { let w = cols[i].length; c.eachCell(x => w = Math.max(w, String(x.value ?? '').length)); c.width = Math.min(wide === i ? 90 : 45, w + 2); });
  };
  sheet('Info', ['Clave', 'Valor'], [['App', 'FanficNote'], ['Versión del esquema', 5], ['Exportado', new Date().toISOString()], ['Carpetas', S.folders.length], ['Notas', S.notes.length], ['Eventos de línea del tiempo', R['Línea del tiempo'].length], ['Checksum', await signature(R, 5)],
    ['Aviso', 'Para restaurar usa «Importar / Restaurar» en Fanfic Note. No cambies los nombres de las hojas ni el orden de las columnas.']], 1);
  for (const [k, cols] of Object.entries(sheetsFor(5))) sheet(k, cols, R[k], k === 'Textos' ? 3 : -1);
  return new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/* ===== SECCIÓN: importar (lee el .xlsx y devuelve el mismo formato que el respaldo JSON) ===== */
export async function readXlsx(file) {
  await lib('vendor/exceljs.min.js');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
  const info = {}; wb.getWorksheet('Info')?.eachRow(r => { info[N(r.getCell(1).value)] = N(r.getCell(2).value); });
  if (info['App'] !== 'FanficNote') throw new Error('No es un respaldo de Fanfic Note');
  const R = {}, ver = +info['Versión del esquema'] || 1;
  for (const [k, cols] of Object.entries(sheetsFor(ver))) {
    const ws = wb.getWorksheet(k); if (!ws) throw new Error('Falta la hoja ' + k);
    R[k] = []; ws.eachRow((row, i) => { if (i > 1) R[k].push(cols.map((_, c) => N(row.getCell(c + 1).value))); });
  }
  const ok = await signature(R, ver) === info['Checksum'];                  // detecta archivos dañados o editados a mano
  const txt = {}; R['Textos'].forEach(([id, campo, , t]) => (txt[id + '|' + campo] ||= []).push(t));   // trozos en orden → texto completo
  const arr = s => { try { return JSON.parse(s); } catch { return []; } };
  const stName = Object.fromEntries((R['Estados'] || []).map(r => [r[0], (r[1] || '').toLowerCase()]));          // esquemas antiguos: estado → progreso
  const stProg = sid => { const t = stName[sid] || ''; return { progress: /progres|curso|revis/.test(t) ? 'en_progreso' : 'sin_empezar', complete: /complet|termin/.test(t) }; };
  const data = {
    folders: R['Carpetas'].map(([id, p, name, c, u, tg, fan, ch, mat, comp, pair, prog, ord, tipo]) => ({ id, parentId: p || null, name, createdAt: c, updatedAt: u, description: (txt[id + '|descripcion'] || []).join(''), tags: arr(tg), fandom: fan || '', characters: arr(ch), pairings: arr(pair), progress: prog || 'sin_empezar', order: ord === '' ? undefined : +ord, kind: p || tipo === 'historia' ? 'story' : undefined, mature: mat === 'Sí', complete: comp === 'Sí', cover: (txt[id + '|portada'] || []).join('') })),
    statuses: [],
    notes: R['Notas'].map(([id, fid, , title, sid, , fandom, ch, tg, w, c, u, arch, del, ord, pr, wr, mt, cp, pb]) => ({ id, folderId: fid || null, title, progress: ver >= 4 ? sid || 'sin_empezar' : stProg(sid).progress, fandom, characters: arr(ch), tags: arr(tg), wordCount: +w || 0, createdAt: c, updatedAt: u, pubs: arr(pb), pairings: arr(pr), warnings: arr(wr), mature: mt === 'Sí', complete: cp === 'Sí' || (ver < 4 && stProg(sid).complete), archived: arch === 'Sí', deletedAt: del || null, order: ord === '' ? undefined : +ord, description: (txt[id + '|descripcion'] || []).join(''), content: (txt[id + '|contenido'] || []).join(''), timeline: [] })),
    settings: [],
  };
  const nm = new Map(data.notes.map(n => [n.id, n]));
  R['Línea del tiempo'].forEach(([nid, eid, , title, summary, done]) => { const n = nm.get(nid); if (n) n.timeline.push({ id: eid, title, summary, done: done === 'Sí', order: n.timeline.length }); });
  let st = {}; try { st = JSON.parse(R['Ajustes'].filter(r => r[0] === 'ajustes').map(r => r[1]).join('') || '{}'); } catch { /* ajustes dañados: se usan los actuales */ }
  data.settings = [{ ...st, id: 'main' }];
  return { meta: { app: 'FanficNote', schemaVersion: ver, exportedAt: info['Exportado'], counts: { folders: data.folders.length, notes: data.notes.length, statuses: data.statuses.length }, xlsx: true, checksumOk: ok }, data };
}
