/* =====================================================================
   Quản lý thiết bị thu hồi vốn — Google Sheets Sync (Gas)
   Offline-first: lưu IndexedDB trước, đẩy vào sync queue, sync nền khi có mạng.
   Token bảo mật lưu trong localStorage (tab Cài đặt), không hard-code.
   ===================================================================== */

import { openDB, getAll, getOne, putOne, delOne } from '../store.js';

const SYNC_QUEUE_STORE = 'syncQueue';
const APP_DATA_STORE = 'appData';

let gasUrl = '';
let syncToken = '';
let isSyncing = false;

/** Lấy cấu hình sync từ IndexedDB (hoặc localStorage fallback) */
async function loadSyncConfig() {
  try {
    await openDB();
    const cfg = await getOne(APP_DATA_STORE, 'syncConfig');
    if (cfg) {
      gasUrl = cfg.gasUrl || '';
      syncToken = cfg.syncToken || '';
    }
  } catch (e) {
    // IndexedDB không available, dùng localStorage
    try {
      const raw = localStorage.getItem('qlv_sync_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        gasUrl = parsed.gasUrl || '';
        syncToken = parsed.syncToken || '';
      }
    } catch (_) {}
  }
}

/** Lưu cấu hình sync */
async function saveSyncConfig({ url, token }) {
  gasUrl = url || '';
  syncToken = token || '';
  try {
    await openDB();
    await putOne(APP_DATA_STORE, { id: 'syncConfig', gasUrl, syncToken, updatedAt: Date.now() });
  } catch (e) {
    try {
      localStorage.setItem('qlv_sync_config', JSON.stringify({ gasUrl, syncToken }));
    } catch (_) {}
  }
}

/** Tạo sync queue item */
function makeQueueItem(opType, table, payload) {
  return {
    id: 'sq_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    opType, // 'push' | 'pull' | 'reset'
    table,
    opId: payload.opId || ('op_' + Date.now().toString(36)),
    schemaVersion: 1,
    payload,
    createdAt: Date.now(),
    attempts: 0,
    nextRetryAt: 0,
    lastError: '',
  };
}

/** Thêm vào sync queue */
async function enqueueSync(opType, table, payload) {
  await loadSyncConfig();
  const item = makeQueueItem(opType, table, payload);
  try {
    await openDB();
    await putOne(SYNC_QUEUE_STORE, item);
  } catch (e) {
    // Fallback localStorage
    try {
      const raw = localStorage.getItem('qlv_sync_queue') || '[]';
      const q = JSON.parse(raw);
      q.push(item);
      localStorage.setItem('qlv_sync_queue', JSON.stringify(q.slice(-100)));
    } catch (_) {}
  }
  return item.opId;
}

/** Lấy tất cả sync queue items */
async function getSyncQueue() {
  try {
    await openDB();
    return await getAll(SYNC_QUEUE_STORE);
  } catch (e) {
    try {
      return JSON.parse(localStorage.getItem('qlv_sync_queue') || '[]');
    } catch (_) {
      return [];
    }
  }
}

/** Xóa sync queue item */
async function deleteSyncItem(id) {
  try {
    await openDB();
    await delOne(SYNC_QUEUE_STORE, id);
  } catch (e) {
    try {
      const raw = localStorage.getItem('qlv_sync_queue') || '[]';
      const q = JSON.parse(raw);
      const idx = q.findIndex((i) => i.id === id);
      if (idx >= 0) {
        q.splice(idx, 1);
        localStorage.setItem('qlv_sync_queue', JSON.stringify(q));
      }
    } catch (_) {}
  }
}

/** Gọi Google Apps Script Web App */
async function callGas(opType, table, rows) {
  if (!gasUrl) throw new Error('Chưa cấu hình URL Google Apps Script');
  if (!syncToken) throw new Error('Chưa nhập SYNC_TOKEN');

  const payload = {
    opType,
    table,
    opId: 'op_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    schemaVersion: 1,
    rows,
  };

  const resp = await fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, token: syncToken }),
  });

  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

  const result = await resp.json();
  if (!result.ok) throw new Error(result.error || 'Lỗi không xác định');

  return result;
}

/** Đẩy toàn bộ dữ liệu cục bộ lên Sheet (push) */
async function pushToSheet() {
  await loadSyncConfig();
  if (!gasUrl || !syncToken) throw new Error('Chưa cấu hình sync');

  isSyncing = true;
  dispatchSyncStatus('syncing');

  try {
    const [items, orders, jobs, settings] = await Promise.all([
      getAll('items'),
      getAll('orders'),
      getAll('jobs'),
      getOne('settings', 'main'),
    ]);

    const batches = [
      { table: 'ThietBi', rows: items },
      { table: 'DonThue', rows: orders },
      { table: 'Job', rows: jobs },
      { table: 'Settings', rows: settings ? [settings] : [] },
      { table: 'HoanVon', rows: [] }, // sẽ tính toán sau
    ];

    for (const batch of batches) {
      await callGas('push', batch.table, batch.rows);
      // Thêm vào sync queue để theo dõi
      await enqueueSync('push', batch.table, { rows: batch.rows, count: batch.rows.length });
    }

    dispatchSyncStatus('synced');
    return { ok: true, processed: batches.reduce((s, b) => s + b.rows.length, 0) };
  } catch (err) {
    dispatchSyncStatus('error', err.message);
    throw err;
  } finally {
    isSyncing = false;
  }
}

/** Kéo dữ liệu từ Sheet về (pull) */
async function pullFromSheet() {
  await loadSyncConfig();
  if (!gasUrl || !syncToken) throw new Error('Chưa cấu hình sync');

  isSyncing = true;
  dispatchSyncStatus('syncing');

  try {
    const resp = await fetch(`${gasUrl}?token=${encodeURIComponent(syncToken)}`, {
      method: 'GET',
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

    const result = await resp.json();
    if (!result.ok) throw new Error(result.error || 'Lỗi không xác định');

    const data = result.data || {};

    // Lưu vào IndexedDB
    if (data.thietBi) {
      for (const it of data.thietBi) await putOne('items', it);
    }
    if (data.donThue) {
      for (const o of data.donThue) await putOne('orders', o);
    }
    if (data.job) {
      for (const j of data.job) await putOne('jobs', j);
    }
    if (data.settings && data.settings[0]) {
      await putOne('settings', data.settings[0]);
    }

    dispatchSyncStatus('synced');
    return { ok: true, counts: { items: data.thietBi?.length || 0, orders: data.donThue?.length || 0, jobs: data.job?.length || 0 } };
  } catch (err) {
    dispatchSyncStatus('error', err.message);
    throw err;
  } finally {
    isSyncing = false;
  }
}

/** Xử lý sync queue (retry các item thất bại) */
async function processSyncQueue() {
  await loadSyncConfig();
  if (!gasUrl || !syncToken) return;
  if (isSyncing) return;

  const queue = await getSyncQueue();
  const now = Date.now();
  const pending = queue.filter((i) => !i.nextRetryAt || i.nextRetryAt <= now);

  for (const item of pending) {
    try {
      await callGas(item.opType, item.table, [item.payload]);
      await deleteSyncItem(item.id);
    } catch (err) {
      item.attempts++;
      item.lastError = err.message;
      // Exponential backoff: 2s, 5s, 15s, 30s, 60s
      const backoffs = [2000, 5000, 15000, 30000, 60000];
      item.nextRetryAt = now + (backoffs[Math.min(item.attempts - 1, 4)] || 60000);
      await putOne(SYNC_QUEUE_STORE, item);
    }
  }
}

/** Kích hoạt sync khi có mạng */
function initSyncListeners() {
  window.addEventListener('online', () => {
    processSyncQueue();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      processSyncQueue();
    }
  });
}

/** Dispatch sự kiện trạng thái sync cho UI lắng nghe */
function dispatchSyncStatus(status, message = '') {
  window.dispatchEvent(
    new CustomEvent('sync-status', { detail: { status, message, timestamp: Date.now() } })
  );
}

/** Lấy trạng thái sync hiện tại */
function getSyncStatus() {
  return { gasUrl: !!gasUrl, hasToken: !!syncToken, isSyncing };
}

export {
  loadSyncConfig,
  saveSyncConfig,
  enqueueSync,
  getSyncQueue,
  deleteSyncItem,
  pushToSheet,
  pullFromSheet,
  processSyncQueue,
  initSyncListeners,
  dispatchSyncStatus,
  getSyncStatus,
};
