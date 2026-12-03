/* ===== export.js: PDF por nota, PDF por carpeta principal y Excel por carpeta principal ===== */

import { sanitizeDom, footnotes } from './text.js';

/* ===== SECCIÓN: constantes y carga perezosa de librerías locales (/vendor) ===== */
const C = { opal: '#C94A41', blood: '#101B4D', fae: '#EC7368' };   // coral oscuro y marino (legibles al imprimir)
const loaded = {};
export const lib = src => loaded[src] ||= new Promise((ok, no) => {                    // carga un script una sola vez
  const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = () => no(new Error(src)); document.head.append(e);
});
const pdfLib = () => lib('vendor/pdfmake.min.js').then(() => lib('vendor/vfs_fonts.js'));
const stamp = () => new Date().toISOString().slice(0, 10);
const fd = d => new Date(d).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' });
const safe = s => s.replace(/[^\p{L}\p{N}\- ]/gu, '').trim().replace(/\s+/g, '_') || 'Sin_nombre';

/* ===== SECCIÓN: diálogo de opciones (casillas + tamaño de página y letra) ===== */
const ask = (title, checks) => new Promise(ok => {
  const d = document.createElement('dialog'); d.className = 'sheet'; let r = null;
  d.innerHTML = `<h3>${title}</h3>` + checks.map(([k, l]) => `<label class="chk"><input type="checkbox" name="${k}" checked> ${l}</label>`).join('') +
    '<label class="chk">Página <select name="size"><option>A4</option><option>LETTER</option></select></label><label class="chk">Letra <select name="font"><option>10</option><option selected>11</option><option>12</option><option>14</option></select></label><button data-y>Descargar</button><button data-n>Cancelar</button>';
  d.onclick = e => {
    const b = e.target.closest('button');
    if (b?.hasAttribute('data-y')) { r = {}; d.querySelectorAll('input').forEach(i => r[i.name] = i.checked); d.querySelectorAll('select').forEach(s => r[s.name] = s.value); d.close(); }
    else if (e.target === d || b) d.close();
  };
  d.onclose = () => { d.remove(); ok(r); }; document.body.append(d); d.showModal();
});

/* ===== SECCIÓN: HTML del editor → contenido de pdfmake (negrita, cursiva, listas, citas, separadores) ===== */
function inline(n, st = {}) {                                                  // devuelve fragmentos de texto con estilo
  if (n.nodeType === 3) return n.textContent ? [{ text: n.textContent, ...st }] : [];
  if (n.nodeType !== 1) return [];
  const t = n.tagName, s = { ...st };
  if (t === 'BR') return [{ text: '\n' }];
  if (t === 'B' || t === 'STRONG') s.bold = true;
  if (t === 'I' || t === 'EM') s.italics = true;
  if (t === 'U') s.decoration = 'underline';
  if (/^(S|STRIKE|DEL)$/.test(t)) s.decoration = 'lineThrough';
  if (t === 'A' && n.href) { s.link = n.href; s.color = C.opal; }
  return [...n.childNodes].flatMap(c => inline(c, s));
}
const BLOCK = /^(P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|HR|IMG)$/;
function blocks(root) {                                                        // recorre los bloques del texto
  const out = []; let run = [];
  const flush = () => { if (run.some(r => r.text.trim())) out.push({ text: run, margin: [0, 0, 0, 6] }); run = []; };
  [...root.childNodes].forEach(n => {
    if (n.nodeType === 1 && BLOCK.test(n.tagName)) {
      flush(); const t = n.tagName;
      if (t === 'HR') out.push({ text: '* * *', alignment: 'center', color: C.opal, margin: [0, 10, 0, 10] });
      else if (t === 'IMG') { if (n.src.startsWith('data:')) out.push({ image: n.src, fit: [440, 500], margin: [0, 6, 0, 6] }); }
      else if (/^H[1-6]$/.test(t)) out.push({ text: inline(n), bold: true, fontSize: 20 - 2 * +t[1], margin: [0, 10, 0, 6] });
      else if (t === 'UL' || t === 'OL') out.push({ [t.toLowerCase()]: [...n.children].map(li => ({ text: inline(li) })), margin: [0, 0, 0, 6] });
      else if (t === 'BLOCKQUOTE') out.push({ text: inline(n), italics: true, color: '#555', margin: [18, 2, 0, 8] });
      else if (t === 'DIV' && n.querySelector('p,div,h1,h2,h3,ul,ol,blockquote')) out.push(...blocks(n));
      else out.push({ text: inline(n), alignment: n.style.textAlign || 'left', margin: [0, 0, 0, 6] });
    } else run.push(...inline(n));
  });
  flush(); return out;
}

/* ===== SECCIÓN: colecciones e historias (ruta y recopilación) ===== */
const PL = { sin_empezar: 'Sin empezar', en_progreso: 'En progreso' };
const stat = (o, fem) => o.complete ? (fem ? 'Completa' : 'Completo') : (fem ? 'Incompleta' : 'Incompleto') + ' · ' + PL[o.progress || 'sin_empezar'];
const sty = (S, id) => S.folders.find(f => f.id === id);
const pathOf = (S, id) => { const p = []; for (let f = sty(S, id); f; f = sty(S, f.parentId)) p.unshift(f.name); return p.join(' / '); };
function collect(S, rootId) {                                                  // rootId: una colección (con sus historias) o una sola historia
  const root = sty(S, rootId), ids = new Set([rootId]); S.folders.forEach(f => { if (f.parentId === rootId) ids.add(f.id); });
  const stories = S.folders.filter(f => ids.has(f.id) && (f.parentId || f.kind === 'story')).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const notes = S.notes.filter(n => ids.has(n.folderId) && !n.deletedAt).map(n => ({ n, path: pathOf(S, n.folderId) })).sort((a, b) => a.path.localeCompare(b.path, 'es') || (a.n.order ?? 0) - (b.n.order ?? 0));
  return { name: root.name || 'Sin título', stories, notes };
}

/* ===== SECCIÓN: bloques de PDF (ficha, recuadro, cabecera de historia, capítulo) ===== */
const ficha = rows => { const r = rows.filter(x => x[1] || x[1] === 0); return r.length ? { table: { widths: [95, '*'], body: r.map(([k, v]) => [{ text: k, bold: true, color: C.blood }, { text: String(v) }]) }, layout: 'noBorders', margin: [0, 0, 0, 10] } : { text: '' }; };
const box = (title, text) => ({ table: { widths: ['*'], body: [[{ stack: [{ text: title, bold: true, color: C.opal, margin: [0, 0, 0, 3] }, { text }], fillColor: '#FAF4DF', margin: [8, 6, 8, 6] }]] }, layout: 'noBorders', margin: [0, 0, 0, 12] });
const storyRows = f => [['Historia', f.name || 'Historia sin título'], ['Personajes', (f.characters || []).join(', ')], ['Parejas', (f.pairings || []).join(', ')], ['Etiquetas', (f.tags || []).join(', ')], ['Clasificación', f.mature ? 'Madura' : ''], ['Progreso de la historia', stat(f, 1)]];
function storyHead(S, f) {                                                      // página de presentación de cada historia
  const chs = S.notes.filter(n => n.folderId === f.id && !n.deletedAt);
  return [{ text: f.name || 'Historia sin título', style: 'h1', tocItem: true, pageBreak: 'before' }, { text: 'Colección: ' + (sty(S, f.parentId)?.name || 'Sin colección'), color: '#666', fontSize: 9, margin: [0, 0, 0, 8] },
    ...(f.cover ? [{ image: f.cover, width: 130, margin: [0, 4, 0, 10] }] : []),
    ficha([['Fandom', sty(S, f.parentId)?.fandom], ...storyRows(f).slice(1), ['Capítulos', chs.length], ['Palabras', chs.reduce((a, n) => a + (n.wordCount || 0), 0)]]), ...(f.description ? [box('Descripción de la historia', f.description)] : [])];
}
function noteBody(S, n, o) {                                                    // un capítulo: título, ficha, resumen, texto completo, línea del tiempo
  const f = sty(S, n.folderId);
  const out = [{ text: n.title || 'Sin título', style: o.first ? 'h1' : 'h2', tocItem: true, pageBreak: o.first ? undefined : 'before' },
    { text: o.path + (n.archived ? '  ·  Archivado' : ''), color: '#666', fontSize: 9, margin: [0, 0, 0, 8] }];
  if (o.meta) {
    out.push(ficha([...(o.story && f ? [['Historia', f.name || 'Historia sin título']] : []), ['Progreso', stat(n)], ['Personajes', (n.characters || []).join(', ')], ['Parejas', (n.pairings || []).join(', ')], ['Etiquetas', (n.tags || []).join(', ')], ['Advertencias', (n.warnings || []).join(', ')], ['Clasificación', n.mature ? 'Madura' : ''], ['Capítulo completo', n.complete ? 'Sí' : ''], ['Creación', fd(n.createdAt)], ['Actualización', fd(n.updatedAt)], ['Palabras', n.wordCount]]));
    if (n.description) out.push(box('Resumen del capítulo', n.description));
  }
  const root = sanitizeDom(n.content || ''), notes = footnotes(root);    // HTML limpio y notas al pie numeradas
  out.push(...blocks(root));
  if (notes.length) out.push({ text: 'Notas', bold: true, margin: [0, 10, 0, 4] }, { ol: notes.map(t => ({ text: t })), fontSize: 10 });
  if (o.tl && n.timeline?.length) {
    out.push({ text: 'Línea del tiempo', bold: true, fontSize: 14, color: C.blood, margin: [0, 16, 0, 6] },
      { table: { headerRows: 1, widths: [28, 110, '*', 40], body: [['N.º', 'Evento', 'Resumen', 'Hecho'].map(h => ({ text: h, bold: true, color: '#fff', fillColor: C.opal })), ...n.timeline.map((e, i) => [i + 1, e.title, e.summary, e.done ? 'Sí' : 'No'])] }, fontSize: 9 });
  }
  return out;
}
const doc = (content, title, o) => ({
  pageSize: o.size, pageMargins: [50, 60, 50, 50], content,
  header: p => p === 1 && o.cover ? null : { text: title, fontSize: 9, color: '#888', margin: [50, 25, 50, 0] },
  footer: (p, t) => ({ text: `${p} / ${t}`, alignment: 'center', fontSize: 9, color: '#888' }),
  defaultStyle: { font: 'Roboto', fontSize: +o.font, lineHeight: 1.3 },
  styles: { h1: { fontSize: 22, bold: true, color: C.blood, margin: [0, 0, 0, 4] }, h2: { fontSize: 17, bold: true, color: C.blood, margin: [0, 0, 0, 4] } },
});

/* ===== SECCIÓN: descargas públicas ===== */
export async function noteDownload(S, n) {                                      // PDF de un capítulo (con datos de su historia)
  const o = await ask('Descargar capítulo en PDF', [['meta', 'Incluir datos de la historia y resumen'], ['tl', 'Incluir línea del tiempo']]); if (!o) return;
  await pdfLib();
  pdfMake.createPdf(doc(noteBody(S, n, { ...o, first: true, story: true, path: pathOf(S, n.folderId) }), n.title, o)).download(`FanficNote_${safe(n.title)}_${stamp()}.pdf`);
}
export async function folderPdf(S, rootId) {                                    // PDF de una colección o de una historia, con texto completo
  const o = await ask('Descargar en PDF', [['tl', 'Incluir la línea del tiempo de cada capítulo']]); if (!o) return;
  await pdfLib(); const { name, stories, notes } = collect(S, rootId), total = notes.reduce((a, x) => a + (x.n.wordCount || 0), 0);
  const head = t => ({ text: t, bold: true, color: '#fff', fillColor: C.opal, fontSize: 9 });
  const content = [
    { text: name, fontSize: 32, bold: true, color: C.blood, alignment: 'center', margin: [0, 200, 0, 12] },
    { text: `${stories.length} historias · ${notes.length} capítulos · ${total} palabras`, alignment: 'center', color: '#666' },
    { text: 'Generado el ' + fd(new Date()), alignment: 'center', color: '#666', pageBreak: 'after' },
    { toc: { title: { text: 'Índice', style: 'h1' } } },
    { text: 'Resumen de capítulos', style: 'h1', pageBreak: 'before' },
    { table: { headerRows: 1, widths: ['*', '*', 65, 40, 55], body: [['Historia', 'Capítulo', 'Progreso', 'Palabras', 'Actualizado'].map(head), ...notes.map(({ n }) => [sty(S, n.folderId)?.name || '', n.title, stat(n), n.wordCount || 0, fd(n.updatedAt)])] }, fontSize: 9 },
    ...stories.flatMap(f => [...storyHead(S, f), ...notes.filter(x => x.n.folderId === f.id).flatMap(({ n, path }) => noteBody(S, n, { meta: true, tl: o.tl, path }))])];
  pdfMake.createPdf(doc(content, name, { ...o, cover: true })).download(`FanficNote_${safe(name)}_${stamp()}.pdf`);
}
export async function folderExcel(S, rootId) {                                  // Excel de reporte: Historias, Capítulos (resumen y estado) y Línea del tiempo
  await lib('vendor/exceljs.min.js'); const { name, stories, notes } = collect(S, rootId), wb = new ExcelJS.Workbook();
  const sheet = (title, cols, rows) => {
    const ws = wb.addWorksheet(title); ws.columns = cols.map(c => ({ header: c, key: c })); ws.addRows(rows);
    ws.getRow(1).eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC94A41' } }; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }; ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.columns.forEach((c, i) => { let w = cols[i].length; c.eachCell(x => w = Math.max(w, String(x.value ?? '').length)); c.width = Math.min(60, w + 2); });
    ws.eachRow(r => r.alignment = { vertical: 'top', wrapText: true });
  };
  const sn = n => stat(n);
  sheet('Historias', ['Colección', 'Historia', 'Descripción', 'Etiquetas', 'Fandom', 'Personajes', 'Parejas', 'Madura', 'Completa', 'Progreso', 'Capítulos', 'Palabras'],
    stories.map(f => { const ch = notes.filter(x => x.n.folderId === f.id).map(x => x.n); return [sty(S, f.parentId)?.name || 'Sin colección', f.name || 'Historia sin título', (f.description || '').slice(0, 32000), (f.tags || []).join(', '), sty(S, f.parentId)?.fandom || '', (f.characters || []).join(', '), (f.pairings || []).join(', '), f.mature ? 'Sí' : 'No', f.complete ? 'Sí' : 'No', stat(f, 1), ch.length, ch.reduce((a, n) => a + (n.wordCount || 0), 0)]; }));
  sheet('Capítulos', ['Historia', 'Capítulo', 'Progreso', 'Resumen', 'Etiquetas', 'Personajes', 'Parejas', 'Madura', 'Completo', 'Publicado en', 'Creación', 'Actualización', 'Palabras'], notes.map(({ n, path }) => [path, n.title || 'Capítulo sin título', sn(n), (n.description || '').slice(0, 32000), (n.tags || []).join(', '), (n.characters || []).join(', '), (n.pairings || []).join(', '), n.mature ? 'Sí' : 'No', n.complete ? 'Sí' : 'No', (n.pubs || []).map(p => [p.site, p.date, p.url].filter(Boolean).join(' ')).join('; '), fd(n.createdAt), fd(n.updatedAt), n.wordCount || 0]));
  sheet('Línea del tiempo', ['Historia', 'Capítulo', 'N.º', 'Título', 'Resumen', 'Completado'], notes.flatMap(({ n, path }) => (n.timeline || []).map((e, i) => [path, n.title, i + 1, e.title, e.summary, e.done ? 'Sí' : 'No'])));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = `FanficNote_${safe(name)}_${stamp()}.xlsx`; a.click(); URL.revokeObjectURL(a.href);
}
