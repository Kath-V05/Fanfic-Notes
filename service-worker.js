/* ===== service-worker.js: estrategia CACHE-FIRST con caché versionada ===== */

/* ===== SECCIÓN: configuración (sube la versión al cambiar cualquier archivo) ===== */
const CACHE = 'fanficnote-v13';
const SHELL = ['./', 'index.html', 'manifest.json', 'css/styles.css',
  'js/app.js', 'js/db.js', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/export.js', 'js/backup.js', 'js/text.js', 'js/zip.js', 'js/publish.js', 'vendor/pdfmake.min.js', 'vendor/vfs_fonts.js', 'vendor/exceljs.min.js'];

/* ===== SECCIÓN: install — guarda el app shell en caché ===== */
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))));

/* ===== SECCIÓN: activate — borra cachés de versiones anteriores ===== */
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))));

/* ===== SECCIÓN: fetch — primero caché; si falta, red (y se guarda copia) ===== */
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok && new URL(e.request.url).origin === location.origin) {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return res;
  })));
});

/* ===== SECCIÓN: mensaje — activa la nueva versión cuando el usuario pulsa "Recargar" ===== */
self.addEventListener('message', e => { if (e.data === 'SKIP') self.skipWaiting(); });
