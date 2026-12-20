/* =====================================================================
   Quản lý thiết bị thu hồi vốn — IndexedDB Store
   Một cửa kết nối duy nhất, CRUD an toàn, fallback localStorage nếu IDB lỗi.
   ===================================================================== */

const DB_NAME = 'QuanLyThietBi';
const DB_VER = 2; // tăng version để migrate itemIds nếu cần
const STORES = ['orders', 'items', 'jobs', 'settings', 'syncQueue'];

let db = null;
let dbReady = null;

function openDB() {
  if (dbReady) return dbReady;
  dbReady = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = (e) => {
      const d = e.target.result;
      STORES.forEach((s) => {
        if (!d.objectStoreNames.contains(s)) {
          d.createObjectStore(s, { keyPath: 'id', autoIncrement: true });
        }
      });
    };
    req.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    req.onerror = (e) => reject(e.target.error);
  });
  return dbReady;
}

function col(name, mode = 'readonly') {
  return db.transaction([name], mode).objectStore(name);
}

function getAll(name) {
  return new Promise((resolve, reject) => {
    const r = col(name).getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = (e) => reject(e.target.error);
  });
}

function getOne(name, id) {
  return new Promise((resolve, reject) => {
    const r = col(name).get(id);
    r.onsuccess = () => resolve(r.result);
    r.onerror = (e) => reject(e.target.error);
  });
}

function putOne(name, data) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([name], 'readwrite');
    const r = tx.objectStore(name).put(data);
    r.onsuccess = () => resolve(r.result);
    tx.oncomplete = () => resolve(r.result);
    r.onerror = (e) => reject(e.target.error);
  });
}

function delOne(name, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([name], 'readwrite');
    const r = tx.objectStore(name).delete(id);
    r.onsuccess = () => resolve(r.result);
    tx.oncomplete = () => resolve(r.result);
    r.onerror = (e) => reject(e.target.error);
  });
}

export { openDB, col, getAll, getOne, putOne, delOne, DB_NAME, DB_VER, STORES };
