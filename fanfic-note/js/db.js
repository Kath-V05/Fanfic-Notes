/* ===== db.js: capa simple sobre IndexedDB (nunca localStorage) ===== */

/* ===== SECCIÓN: apertura de la base y creación de almacenes (versión 2) ===== */
const STORES = ['folders', 'notes', 'statuses', 'settings'];         // almacenes que se reemplazan al restaurar un respaldo
let _db;
export function open() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open('fanficnote', 2);
    r.onupgradeneeded = () => {
      const d = r.result, has = s => d.objectStoreNames.contains(s);
      STORES.forEach(s => { if (!has(s)) d.createObjectStore(s, { keyPath: 'id' }); });
      if (!has('versions')) d.createObjectStore('versions', { keyPath: 'id' }).createIndex('noteId', 'noteId');   // historial de versiones por capítulo
      if (!has('bin')) d.createObjectStore('bin', { keyPath: 'id' });                                            // historias y colecciones eliminadas
    };
    r.onsuccess = () => { _db = r.result; ok(_db); };
    r.onerror = () => fail(r.error);
  });
}

/* ===== SECCIÓN: operaciones básicas ===== */
const wrap = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
const store = (s, m = 'readonly') => _db.transaction(s, m).objectStore(s);
export const all = s => wrap(store(s).getAll());
export const get = (s, id) => wrap(store(s).get(id));
export const allBy = (s, index, key) => wrap(store(s).index(index).getAll(key));
export const put = (s, v) => wrap(store(s, 'readwrite').put(v));
export const del = (s, id) => wrap(store(s, 'readwrite').delete(id));

/* ===== SECCIÓN: reemplazo total en UNA transacción (si falla, no se aplica nada) ===== */
export function replaceAll(data) {
  const t = _db.transaction(STORES, 'readwrite');
  STORES.forEach(s => { const o = t.objectStore(s); o.clear(); (data[s] || []).forEach(v => o.put(v)); });
  return new Promise((ok, fail) => { t.oncomplete = ok; t.onerror = t.onabort = () => fail(t.error); });
}
