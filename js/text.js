/* ===== text.js: utilidades de texto compartidas (limpieza de HTML, palabras, notas al pie, Markdown, reemplazo) ===== */

/* ===== SECCIÓN: básicos ===== */
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const wordCount = html => ((html || '').replace(/<\/(p|div|h[1-6]|li|blockquote)>|<br\s*\/?>|<hr\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').match(/\S+/g) || []).length;   // sin tocar el DOM: rápido en capítulos largos
export const plainToHtml = txt => txt.replace(/\r\n?/g, '\n').split(/\n{2,}/).map(p => p.trim() ? '<p>' + esc(p.trim()).replace(/\n/g, '<br>') + '</p>' : '').join('');

/* ===== SECCIÓN: limpieza de HTML pegado (Word, Google Docs, web): solo se conserva el formato básico ===== */
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'META', 'LINK', 'HEAD', 'TITLE', 'NOSCRIPT', 'SVG', 'CANVAS', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA']);
const TAGS = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's', P: 'p', DIV: 'p', UL: 'ul', OL: 'ol', LI: 'li', BLOCKQUOTE: 'blockquote' };
const flags = el => { const s = (el.getAttribute('style') || '').toLowerCase(); return { b: /font-weight:\s*(bold|[6-9]00)/.test(s), i: /font-style:\s*italic/.test(s), u: /text-decoration[^;]*underline/.test(s), s: /text-decoration[^;]*line-through/.test(s) }; };
function copy(src, dst) {
  for (const n of [...src.childNodes]) {
    if (n.nodeType === 3) { dst.append(n.nodeValue); continue; }
    if (n.nodeType !== 1 || DROP.has(n.tagName)) continue;
    const t = n.tagName, st = n.getAttribute('style') || '';
    if (t === 'BR' || t === 'HR') { dst.append(document.createElement(t.toLowerCase())); continue; }
    if (t === 'IMG') { const s = n.getAttribute('src') || ''; if (/^data:image\//i.test(s)) { const im = document.createElement('img'); im.setAttribute('src', s); im.setAttribute('alt', ''); dst.append(im); } continue; }
    if (t === 'SUP' && n.classList.contains('fn')) { const e = document.createElement('sup'); e.className = 'fn'; e.setAttribute('data-note', n.getAttribute('data-note') || ''); e.setAttribute('contenteditable', 'false'); dst.append(e); continue; }
    if (t === 'A') { const h = n.getAttribute('href') || ''; if (/^(https?:|mailto:)/i.test(h)) { const a = document.createElement('a'); a.setAttribute('href', h); a.setAttribute('rel', 'noopener'); dst.append(a); copy(n, a); continue; } }
    let tag = TAGS[t] || (/^H[1-6]$/.test(t) ? (+t[1] === 1 ? 'h1' : +t[1] === 2 ? 'h2' : 'h3') : null);
    if (tag === 'b' && /font-weight:\s*(normal|[1-4]00)/i.test(st)) tag = null;          // Google Docs envuelve todo en <b style="font-weight:normal">
    const chain = tag ? [tag] : [], block = /^(p|h\d|ul|ol|li|blockquote)$/.test(tag || ''), f = flags(n);
    if (!block) for (const k of ['b', 'i', 'u', 's']) if (f[k] && !chain.includes(k)) chain.push(k);   // estilos en línea de Word/Docs → negrita, cursiva…
    let el = dst; for (const c of chain) { const e = document.createElement(c); if (c === 'blockquote' && n.classList.contains('an')) e.className = 'an'; el.append(e); el = e; }
    copy(n, el);
  }
}
export function sanitizeDom(html) {                                   // devuelve un <div> con HTML limpio, con el texto suelto envuelto en <p>
  const tmp = document.createElement('div'); copy(new DOMParser().parseFromString(html || '', 'text/html').body, tmp);
  const res = document.createElement('div'); let run = null;
  for (const n of [...tmp.childNodes]) {
    if (n.nodeType === 1 && /^(P|H1|H2|H3|UL|OL|BLOCKQUOTE|HR)$/.test(n.tagName)) { run = null; res.append(n); }
    else { if (!run) { run = document.createElement('p'); res.append(run); } run.append(n); }
  }
  res.querySelectorAll('p').forEach(p => { if (!p.textContent.trim() && !p.querySelector('img,br')) p.remove(); });
  return res;
}
export const sanitize = html => sanitizeDom(html).innerHTML;

/* ===== SECCIÓN: notas al pie, notas del autor y serialización ===== */
export function footnotes(root) {                                     // numera las notas al pie, las devuelve y deja [n] en el texto
  const notes = [];
  root.querySelectorAll('sup.fn').forEach(s => { notes.push(s.getAttribute('data-note') || ''); const e = document.createElement('sup'); e.textContent = `[${notes.length}]`; s.replaceWith(e); });
  root.querySelectorAll('blockquote.an').forEach(b => b.prepend('Nota del autor: '));
  return notes;
}
export const toXhtml = el => [...el.childNodes].map(n => new XMLSerializer().serializeToString(n)).join('').replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
export function toPlain(root) {                                       // texto plano con párrafos separados por línea en blanco
  return [...root.children].map(el => {
    if (el.tagName === 'HR') return '* * *';
    if (/^(UL|OL)$/.test(el.tagName)) return [...el.children].map((li, i) => (el.tagName === 'UL' ? '• ' : `${i + 1}. `) + li.textContent).join('\n');
    const c = el.cloneNode(true); c.querySelectorAll('br').forEach(b => b.replaceWith('\n')); return c.textContent;
  }).join('\n\n');
}

/* ===== SECCIÓN: Markdown sencillo → HTML (para importar .md) ===== */
export function mdToHtml(md) {
  const inl = s => esc(s).replace(/\*\*(.+?)\*\*|__(.+?)__/g, (m, a, b) => `<b>${a || b}</b>`).replace(/~~(.+?)~~/g, '<s>$1</s>').replace(/\*(?!\s)([^*]+?)\*/g, '<i>$1</i>').replace(/(^|\W)_([^_]+?)_(?=\W|$)/g, '$1<i>$2</i>');
  const out = []; let para = [], list = null;
  const flush = () => { if (para.length) { out.push('<p>' + para.map(inl).join('<br>') + '</p>'); para = []; } }, end = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    const l = raw.trimEnd(); let m;
    if (!l.trim()) { flush(); end(); }
    else if ((m = l.match(/^(#{1,3})\s+(.*)$/))) { flush(); end(); out.push(`<h${m[1].length}>${inl(m[2])}</h${m[1].length}>`); }
    else if (/^\s*([-*_]\s*){3,}$/.test(l)) { flush(); end(); out.push('<hr>'); }
    else if ((m = l.match(/^\s*[-*+]\s+(.*)$/))) { flush(); if (list !== 'ul') { end(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inl(m[1])}</li>`); }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) { flush(); if (list !== 'ol') { end(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inl(m[1])}</li>`); }
    else if ((m = l.match(/^>\s?(.*)$/))) { flush(); end(); out.push(`<blockquote>${inl(m[1])}</blockquote>`); }
    else { end(); para.push(l); }
  }
  flush(); end(); return out.join('');
}

/* ===== SECCIÓN: buscar y reemplazar sobre los nodos de texto (no rompe las etiquetas) ===== */
export function replaceInHtml(html, find, repl, { cs = false, word = false } = {}) {
  const pat = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), re = new RegExp((word ? '(?<![\\p{L}\\p{N}_])' : '') + pat + (word ? '(?![\\p{L}\\p{N}_])' : ''), 'gu' + (cs ? '' : 'i'));
  const t = document.createElement('template'); t.innerHTML = html; let count = 0;
  const w = document.createTreeWalker(t.content, 4), nodes = []; while (w.nextNode()) nodes.push(w.currentNode);
  for (const n of nodes) { const v = n.nodeValue, r = v.replace(re, () => { count++; return repl; }); if (r !== v) n.nodeValue = r; }
  return { html: t.innerHTML, count };
}
