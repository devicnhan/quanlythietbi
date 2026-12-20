/* =====================================================================
   Quản lý thiết bị thu hồi vốn — Phân quyền admin/nhân viên
   - Admin: thấy tất cả (doanh thu, chi phí, giá mua, STK, báo cáo, job)
   - Nhân viên: KHÔNG thấy doanh thu, chi phí, giá mua, STK
   - Mã PIN để khóa/mở máy, tự khóa khi rời máy
   ===================================================================== */

const AUTH_KEY = 'qlv_auth';
const LOCK_KEY = 'qlv_lock';
const ADMIN_PIN_KEY = 'qlv_admin_pin';

let currentRole = 'staff'; // 'admin' | 'staff'
let isLocked = false;
let lockTimer = null;
const AUTO_LOCK_MS = 5 * 60 * 1000; // khóa sau 5 phút không thao tác

function $(s) {
  return document.querySelector(s);
}
function $$(s) {
  return Array.from(document.querySelectorAll(s));
}

/** Lưu cấu hình phân quyền vào IndexedDB + localStorage fallback */
async function saveAuthConfig({ role, pin }) {
  currentRole = role || 'staff';
  try {
    const { openDB, putOne } = await import('../store.js');
    await openDB();
    await putOne('appData', {
      id: 'authConfig',
      role: currentRole,
      pin: pin || '',
      updatedAt: Date.now(),
    });
  } catch (e) {
    try {
      localStorage.setItem(AUTH_KEY, JSON.stringify({ role: currentRole, pin: pin || '' }));
    } catch (_) {}
  }
}

/** Đọc cấu hình phân quyền */
async function loadAuthConfig() {
  try {
    const { openDB, getOne } = await import('../store.js');
    await openDB();
    const cfg = await getOne('appData', 'authConfig');
    if (cfg) {
      currentRole = cfg.role || 'staff';
      return { role: currentRole, pin: cfg.pin || '' };
    }
  } catch (e) {
    // fallback localStorage
  }
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      currentRole = parsed.role || 'staff';
      return { role: currentRole, pin: parsed.pin || '' };
    }
  } catch (_) {}
  return { role: 'staff', pin: '' };
}

/** Kiểm tra có phải admin không */
function isAdmin() {
  return currentRole === 'admin';
}

/** Khóa máy (yêu cầu PIN admin để mở) */
function lockScreen() {
  isLocked = true;
  const overlay = document.getElementById('lockScreen');
  if (overlay) overlay.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

/** Mở máy (nhập PIN admin) */
async function unlockScreen(pin) {
  const { pin: savedPin } = await loadAuthConfig();
  if (pin === savedPin || savedPin === '') {
    isLocked = false;
    const overlay = document.getElementById('lockScreen');
    if (overlay) overlay.style.display = 'none';
    document.body.style.overflow = '';
    resetLockTimer();
    return true;
  }
  return false;
}

/** Reset timer khóa tự động */
function resetLockTimer() {
  if (lockTimer) clearTimeout(lockTimer);
  lockTimer = setTimeout(() => {
    lockScreen();
  }, AUTO_LOCK_MS);
}

/** Bắt đầu theo dõi hoạt động người dùng để khóa tự động */
function initLockTimer() {
  const events = ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart'];
  events.forEach((ev) => {
    document.addEventListener(ev, resetLockTimer, true);
  });
  resetLockTimer();
}

/** Ẩn/hiện dữ liệu nhạy cảm theo vai trò */
function applyRoleVisibility() {
  const isAdmin = currentRole === 'admin';

  // Tab job, report, settings chỉ admin thấy
  $$('.bottom-nav .tab').forEach((t) => {
    if (['job', 'report', 'settings'].includes(t.dataset.tab)) {
      t.style.display = isAdmin ? 'flex' : 'none';
    }
  });

  // Nếu đang staff mà đang mở tab bị ẩn, chuyển về today
  if (!isAdmin) {
    const active = document.querySelector('.bottom-nav .tab.active');
    if (active && ['job', 'report', 'settings'].includes(active.dataset.tab)) {
      const todayTab = document.querySelector('.bottom-nav .tab[data-tab="today"]');
      if (todayTab) todayTab.click();
    }
  }

  // Đánh dấu các phần tử nhạy cảm
  $$('[data-sensitive="revenue"]').forEach((el) => {
    el.style.display = isAdmin ? '' : 'none';
  });
  $$('[data-sensitive="cost"]').forEach((el) => {
    el.style.display = isAdmin ? '' : 'none';
  });
  $$('[data-sensitive="buy-price"]').forEach((el) => {
    el.style.display = isAdmin ? '' : 'none';
  });
  $$('[data-sensitive="bank"]').forEach((el) => {
    el.style.display = isAdmin ? '' : 'none';
  });
}

/** Lọc dữ liệu nhạy cảm trước khi render DOM (không để staff thấy) */
function filterSensitiveData(data, role) {
  if (role === 'admin') return data;

  // Nhân viên: xóa các trường nhạy cảm
  if (Array.isArray(data)) {
    return data.map((item) => {
      const { buy, cost, rev, ...rest } = item;
      return rest;
    });
  }

  if (data && typeof data === 'object') {
    const { buy, cost, rev, ...rest } = data;
    return rest;
  }

  return data;
}

export {
  saveAuthConfig,
  loadAuthConfig,
  isAdmin,
  lockScreen,
  unlockScreen,
  resetLockTimer,
  initLockTimer,
  applyRoleVisibility,
  filterSensitiveData,
  currentRole,
  setCurrentRole: (role) => { currentRole = role; },
};
