const DB_NAME = 'duzhu-reader-v4';
const DB_VERSION = 1;

const STORES = ['books', 'positions', 'annotations', 'preferences', 'artifacts', 'analysisCache'];
export const APP_DATA_KEYS = ['duzhu-reader-v3', 'duzhu-provider'];

export function clearLegacyReaderData() {
  APP_DATA_KEYS.forEach(key => localStorage.removeItem(key));
}

export async function clearReaderData(repository) {
  if (repository) await repository.clear();
  APP_DATA_KEYS.forEach(key => localStorage.removeItem(key));
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

export function openReaderDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('positions')) db.createObjectStore('positions', { keyPath: 'bookId' });
      if (!db.objectStoreNames.contains('annotations')) {
        const store = db.createObjectStore('annotations', { keyPath: 'id' });
        store.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('preferences')) db.createObjectStore('preferences', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('artifacts')) {
        const store = db.createObjectStore('artifacts', { keyPath: 'id' });
        store.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('analysisCache')) db.createObjectStore('analysisCache', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
  });
}

export async function createRepository() {
  const db = await openReaderDB();
  const withStore = (name, mode, fn) => {
    const tx = db.transaction(name, mode);
    const result = fn(tx.objectStore(name));
    return Promise.resolve(result).then(value => new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    }));
  };
  const all = name => request(db.transaction(name, 'readonly').objectStore(name).getAll());
  return {
    db,
    async listBooks() { return all('books'); },
    async getBook(id) { return request(db.transaction('books', 'readonly').objectStore('books').get(id)); },
    async putBook(book) { return withStore('books', 'readwrite', store => store.put(book)); },
    async deleteBook(id) {
      const [annotations, artifacts, caches] = await Promise.all([all('annotations'), all('artifacts'), all('analysisCache')]);
      const tx = db.transaction(STORES, 'readwrite');
      tx.objectStore('books').delete(id); tx.objectStore('positions').delete(id);
      annotations.filter(item => item.bookId === id).forEach(item => tx.objectStore('annotations').delete(item.id));
      artifacts.filter(item => item.bookId === id).forEach(item => tx.objectStore('artifacts').delete(item.id));
      caches.filter(item => item.bookId === id).forEach(item => tx.objectStore('analysisCache').delete(item.key));
      return new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    },
    async getPosition(id) { return request(db.transaction('positions', 'readonly').objectStore('positions').get(id)); },
    async putPosition(position) { return withStore('positions', 'readwrite', store => store.put(position)); },
    async listAnnotations(bookId) { const allItems = await all('annotations'); return allItems.filter(x => x.bookId === bookId); },
    async putAnnotation(item) { return withStore('annotations', 'readwrite', store => store.put(item)); },
    async deleteAnnotation(id) { return withStore('annotations', 'readwrite', store => store.delete(id)); },
    async listPreferences() { return all('preferences'); },
    async getPreference(key) { return request(db.transaction('preferences', 'readonly').objectStore('preferences').get(key)); },
    async putPreference(key, value) { return withStore('preferences', 'readwrite', store => store.put({ key, value })); },
    async listArtifacts(bookId) { const items = await all('artifacts'); return items.filter(x => x.bookId === bookId); },
    async putArtifact(item) { return withStore('artifacts', 'readwrite', store => store.put(item)); },
    async deleteArtifact(id) { return withStore('artifacts', 'readwrite', store => store.delete(id)); },
    async getCache(key) { return request(db.transaction('analysisCache', 'readonly').objectStore('analysisCache').get(key)); },
    async putCache(item) { return withStore('analysisCache', 'readwrite', store => store.put(item)); },
    async deleteCache(key) { return withStore('analysisCache', 'readwrite', store => store.delete(key)); },
    async clear() { return new Promise((resolve, reject) => { const tx = db.transaction(STORES, 'readwrite'); STORES.forEach(s => tx.objectStore(s).clear()); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error('无法清空读助本地数据库。')); tx.onabort = () => reject(tx.error || new Error('读助本地数据清理已中止。')); }); }
  };
}

export async function sha256(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}
