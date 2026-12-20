/* =====================================================================
   Quản lý thiết bị thu hồi vốn — Service Worker
   PWA offline-first: cache app shell + stale-while-revalidate cho API
   ===================================================================== */

const CACHE_NAME = 'quanlythietbi-v1';
const APP_SHELL = [
  '/',
  '/index.html',
  '/css/style.css',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable.png',
  '/apple-touch-icon.png',
];

// Dữ liệu API không cache cứng, dùng stale-while-revalidate
const API_CACHE = 'quanlythietbi-api-v1';
const MAX_API_CACHE_AGE = 5 * 60 * 1000; // 5 phút

// Cài đặt SW
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(APP_SHELL);
    })
  );
  self.skipWaiting();
});

// Kích hoạt SW mới, xóa cache cũ
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME && key !== API_CACHE)
          .map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

// Phản hồi từ cache hoặc mạng
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Chỉ xử lý cùng origin
  if (url.origin !== self.location.origin) return;

  // App shell: cache-first
  if (APP_SHELL.includes(url.pathname) || url.pathname === '/') {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((resp) => {
          return caches.open(CACHE_NAME).then((cache) => {
            cache.put(request, resp.clone());
            return resp;
          });
        });
      })
    );
    return;
  }

  // Data JSON / API: stale-while-revalidate
  if (url.pathname.startsWith('/data.json') || url.pathname.startsWith('/api/')) {
    event.respondWith(
      caches.open(API_CACHE).then((cache) => {
        return cache.match(request).then((cached) => {
          const fetchPromise = fetch(request).then((resp) => {
            if (resp.ok) {
              cache.put(request, resp.clone());
            }
            return resp;
          });
          return cached || fetchPromise;
        });
      })
    );
    return;
  }

  // Mọi thứ khác: network-first
  event.respondWith(
    fetch(request).catch(() => caches.match(request))
  );
});

// Thông báo có bản SW mới
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') {
    self.skipWaiting();
  }
});

// Sự kiện sync nền (khi có mạng)
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-gas-queue') {
    event.waitUntil(syncGASQueue());
  }
});

async function syncGASQueue() {
  // Đẩy các项 trong sync queue lên Google Sheets khi có mạng
  // Được gọi bởi front-end qua navigator.serviceWorker.ready
  try {
    const dbName = 'QuanLyThietBi';
    const dbVer = 2;
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, dbVer);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    const tx = db.transaction(['syncQueue'], 'readonly');
    const store = tx.objectStore('syncQueue');
    const items = await new Promise((resolve, reject) => {
      const r = store.getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });

    for (const item of items) {
      try {
        await fetch(item.url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(item.payload),
        });
        // Xóa item thành công
        const delTx = db.transaction(['syncQueue'], 'readwrite');
        delTx.objectStore('syncQueue').delete(item.id);
        await new Promise((res) => delTx.oncomplete = res);
      } catch (err) {
        console.warn('Sync item failed:', item.id, err.message);
      }
    }
    db.close();
  } catch (err) {
    console.warn('Background sync failed:', err.message);
  }
}
