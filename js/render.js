/* =====================================================================
   Quản lý thiết bị thu hồi vốn — Render module
   Tách logic render từng tab ra khỏi index.html.
   Chỉ render lại tab đang mở, không làm mất focus input.
   ===================================================================== */

import { openDB, getAll, getOne, putOne, delOne } from './store.js';
import {
  toInt,
  calcJobProfit,
  allocateByRentPrice,
  calcOrderHoanVon,
  calcJobHoanVon,
} from './calc.js';

let admin = true;
let itemMapById = new Map();
let itemMapByName = new Map();

function $(s) {
  return document.querySelector(s);
}
function $$(s) {
  return Array.from(document.querySelectorAll(s));
}

function isoToDisplay(iso) {
  if (!iso) return '';
  const p = iso.split('-');
  if (p.length !== 3) return iso;
  return `${p[2]}/${p[1]}/${p[0]}`;
}

function displayToIso(v) {
  if (!v) return '';
  const p = v.split('/');
  if (p.length === 3) {
    return `${p[2]}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
  }
  return v;
}

function formatMoney(n) {
  return toInt(n).toLocaleString('vi-VN') + 'đ';
}

function buildItemMaps(items) {
  itemMapById = new Map(items.map((i) => [i.id, i]));
  itemMapByName = new Map();
  items.forEach((i) => {
    const s = itemMapByName.get(i.name) || [];
    s.push(i);
    itemMapByName.set(i.name, s);
  });
}

function itemName(itemId) {
  if (!itemId) return '';
  const it = itemMapById.get(itemId);
  return it ? it.name : '(mã ' + itemId + ')';
}

// ---------- Tab: Hôm nay ----------
async function renderToday() {
  const orders = await getAll('orders');
  const today = new Date().toISOString().slice(0, 10);
  const todayOrders = orders.filter(
    (o) => (o.start || '') <= today && (o.end || '') >= today
  );

  const el = $('#listToday');
  if (!el) return;

  let totalPaid = 0;
  const html = todayOrders
    .map((o) => {
      totalPaid += toInt(o.paid);
      return `
        <div class="list-item">
          <div class="main">${o.customer}</div>
          <div class="sub">${o.phone || ''} • ${isoToDisplay(o.start)} → ${isoToDisplay(
        o.end
      )}</div>
          <div style="display:flex;gap:8px;font-size:13px">
            <span class="badge badge-${o.status === 'out' ? 'blue' : o.status === 'in' ? 'green' : 'gray'}">${o.status}</span>
            <span>${formatMoney(o.total)}</span>
          </div>
        </div>
      `;
    })
    .join('') || '<div style="color:#666;font-size:14px">Không có đơn nào hôm nay.</div>';

  el.innerHTML = html;
  $('#statTodayOrders').textContent = todayOrders.length;
  $('#statTodayPaid').textContent = formatMoney(totalPaid);
}

// ---------- Tab: Đơn ----------
async function renderDon(filter = '') {
  const orders = await getAll('orders');
  const filtered = orders.filter(
    (o) =>
      o.customer.toLowerCase().includes(filter.toLowerCase()) ||
      (o.phone || '').includes(filter)
  );

  const el = $('#listDon');
  if (!el) return;

  el.innerHTML =
    '<div style="color:#666;font-size:14px">Đang tải đơn...</div>';

  const html = filtered
    .map((o) => {
      const statusColor =
        o.status === 'out'
          ? 'blue'
          : o.status === 'in'
            ? 'green'
            : o.status === 'cancel'
              ? 'red'
              : 'gray';
      return `
        <div class="list-item" onclick="openOrder('${o.id}')">
          <div class="main">${o.customer}</div>
          <div class="sub">${o.phone || ''} • ${isoToDisplay(o.start)} → ${isoToDisplay(
        o.end
      )}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px">
            <div>
              <span class="badge badge-${statusColor}">${o.status}</span>
              <span style="margin-left:6px">${formatMoney(o.total)}</span>
            </div>
            <span class="text-xs text-muted">Paid: ${formatMoney(toInt(o.paid))}</span>
          </div>
        </div>
      `;
    })
    .join('') || '<div style="color:#666;font-size:14px">Không tìm thấy đơn nào.</div>';

  el.innerHTML = html;
  $('#donCount').textContent = `${filtered.length} đơn`;
}

// ---------- Tab: Kho ----------
async function renderKho() {
  const items = await getAll('items');
  const el = $('#listKho');
  if (!el) return;

  buildItemMaps(items);

  const html = items
    .map(
      (it) => `
        <div class="list-item" onclick="openItem('${it.id}')">
          <div class="main">${it.name}</div>
          <div class="sub">${it.code || ''} • ${it.cat || ''}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px">
            <div>
              <span class="badge badge-blue">${formatMoney(it.price)}/ngày</span>
              <span style="margin-left:6px">Mua: ${formatMoney(it.buy)}</span>
            </div>
            <span class="badge badge-${it.maint ? 'red' : 'gray'}">
              ${it.maint ? 'Bảo trì' : 'Sẵn sàng'}
            </span>
          </div>
        </div>
      `
    )
    .join('') || '<div style="color:#666;font-size:14px">Không có thiết bị nào.</div>';

  el.innerHTML = html;
}

// ---------- Tab: Job ----------
async function renderJob() {
  const jobs = await getAll('jobs');
  const items = await getAll('items');
  const el = $('#listJob');
  if (!el) return;

  buildItemMaps(items);

  const html = jobs
    .map((j) => {
      const profit = calcJobProfit(j.rev, j.cost);
      return `
        <div class="list-item" onclick="openJob('${j.id}')">
          <div class="main">${j.name}</div>
          <div class="sub">${j.client || ''} • ${isoToDisplay(j.date)} • ${j.days} ngày</div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px">
            <div>
              <span class="badge badge-blue">${formatMoney(j.rev)}</span>
              <span style="margin-left:6px">Chi phí: ${formatMoney(j.cost)}</span>
            </div>
            <div>
              <span class="badge badge-green">Lợi nhuận: ${formatMoney(profit)}</span>
            </div>
          </div>
        </div>
      `;
    })
    .join('') || '<div style="color:#666;font-size:14px">Không có job nào.</div>';

  el.innerHTML = html;
}

// ---------- Tab: Báo cáo ----------
async function renderReport() {
  const orders = await getAll('orders');
  const items = await getAll('items');
  const jobs = await getAll('jobs');
  const el = $('#listReport');
  if (!el) return;

  buildItemMaps(items);

  // Tổng hợp hoàn vốn theo tháng
  const monthly = {};
  orders.forEach((o) => {
    const m = (o.start || '').slice(0, 7); // YYYY-MM
    if (!monthly[m]) monthly[m] = { total: 0, buy: 0 };
    monthly[m].total += toInt(o.total);
  });
  jobs.forEach((j) => {
    const m = (j.date || '').slice(0, 7);
    if (!monthly[m]) monthly[m] = { total: 0, buy: 0 };
    monthly[m].total += calcJobProfit(j.rev, j.cost);
  });

  const rows = Object.entries(monthly)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([m, data]) => {
      const pct = data.buy > 0 ? Math.round((data.total / data.buy) * 100) / 100 : 0;
      return `
        <tr>
          <td>${m}</td>
          <td class="text-right">${formatMoney(data.total)}</td>
          <td class="text-right">${formatMoney(data.buy)}</td>
          <td class="text-right">${pct}%</td>
        </tr>
      `;
    })
    .join('');

  el.innerHTML = `
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead>
          <tr style="border-bottom:2px solid #e5e5ea">
            <th style="text-align:left;padding:8px">Tháng</th>
            <th style="text-align:right;padding:8px">Doanh thu</td>
            <th style="text-align:right;padding:8px">Giá mua</td>
            <th style="text-align:right;padding:8px">Hoàn vốn %</td>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="4" style="color:#666;text-align:center;padding:12px">Chưa có dữ liệu</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

// ---------- Tab: Cài đặt ----------
async function renderSettings() {
  const settings = await getOne('settings', 'main') || {};
  const el = $('#listSettings');
  if (!el) return;

  el.innerHTML = `
    <div class="list-item">
      <div class="main">Tên cửa hàng</div>
      <div class="sub">${settings.shop || '—'}</div>
    </div>
    <div class="list-item">
      <div class="main">SĐT</div>
      <div class="sub">${settings.phone || '—'}</div>
    </div>
    <div class="list-item">
      <div class="main">Ngân hàng</div>
      <div class="sub">${settings.bankName || '—'}</div>
    </div>
    <div class="list-item">
      <div class="main">Số tài khoản</div>
      <div class="sub text-muted">${settings.acc || '—'}</div>
      <div class="money-hint">Chỉ admin thấy. Không chia sẻ công khai.</div>
    </div>
    <div class="list-item">
      <div class="main">Chủ tài khoản</div>
      <div class="sub">${settings.accName || '—'}</div>
    </div>
    <div style="margin-top:12px">
      <button class="btn btn-primary btn-block" onclick="openSettingsSheet()">Cập nhật cài đặt</button>
    </div>
  `;
}

// ---------- Tab: Lịch ----------
async function renderLich() {
  const jobs = await getAll('jobs');
  const orders = await getAll('orders');
  const el = $('#calendar');
  if (!el) return;

  // Clear existing days (keep header)
  const days = el.querySelectorAll('.day');
  days.forEach((d) => d.remove());

  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  // Add empty cells
  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement('div');
    empty.className = 'day empty';
    el.appendChild(empty);
  }

  // Add days
  for (let d = 1; d <= daysInMonth; d++) {
    const dayEl = document.createElement('div');
    dayEl.className = 'day';
    dayEl.textContent = d;

    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

    // Check jobs
    const jobToday = jobs.filter((j) => {
      const start = new Date(j.date);
      const end = new Date(j.date);
      end.setDate(end.getDate() + (j.days || 1));
      return new Date(iso) >= start && new Date(iso) <= end;
    });

    // Check orders
    const orderToday = orders.filter(
      (o) => (o.start || '') <= iso && (o.end || '') >= iso
    );

    if (jobToday.length > 0 || orderToday.length > 0) {
      dayEl.classList.add('has-event');
      dayEl.style.background = jobToday.length > 0 ? '#e3f2fd' : '#e8f5e9';
      dayEl.style.color = jobToday.length > 0 ? '#007aff' : '#34c759';
      dayEl.title =
        (jobToday.length > 0 ? jobToday.length + ' job(s) ' : '') +
        (orderToday.length > 0 ? orderToday.length + ' đơn' : '');
    }

    if (
      d === today.getDate() &&
      month === today.getMonth() &&
      year === today.getFullYear()
    ) {
      dayEl.classList.add('today');
    }

    el.appendChild(dayEl);
  }
}

// ---------- Exports ----------
window.renderAll = async function () {
  renderCount++;
  await Promise.all([
    renderToday(),
    renderDon(),
    renderKho(),
    renderJob(),
    renderReport(),
    renderSettings(),
    renderLich(),
  ]);
};

window.renderDon = renderDon;
window.renderJob = renderJob;
window.renderKho = renderKho;
window.renderReport = renderReport;
window.renderSettings = renderSettings;
window.renderToday = renderToday;
window.renderLich = renderLich;

window.setAdmin = function (isAdmin) {
  admin = isAdmin;
  const tabs = $$('.bottom-nav .tab');
  tabs.forEach((t) => {
    if (['job', 'report', 'settings'].includes(t.dataset.tab)) {
      t.style.display = admin ? 'flex' : 'none';
    }
  });
  if (!admin) {
    // Switch to today if currently on hidden tab
    const active = document.querySelector('.bottom-nav .tab.active');
    if (active && ['job', 'report', 'settings'].includes(active.dataset.tab)) {
      document.querySelector('.bottom-nav .tab[data-tab="today"]').click();
    }
  }
};

export {
  $,
  $$,
  isoToDisplay,
  displayToIso,
  formatMoney,
  parseMoney,
  itemName,
  buildItemMaps,
  renderToday,
  renderDon,
  renderKho,
  renderJob,
  renderReport,
  renderSettings,
  renderLich,
  setAdmin,
};
