/* =====================================================================
   Quản lý thiết bị thu hồi vốn — Báo cáo hoàn vốn + xuất CSV
   - Lọc theo Tháng / Quý / Năm
   - Biểu đồ hoàn vốn theo thời gian (SVG thuần)
   - Ước tính còn bao nhiêu job nữa thì hoàn vốn từng máy
   - Xuất CSV UTF-8 BOM, ngày dd/mm/yyyy, ẩn cột nhạy cảm nếu không phải admin
   ===================================================================== */

import { openDB, getAll, getOne } from '../store.js';
import {
  toInt,
  calcJobProfit,
  allocateByRentPrice,
  calcOrderHoanVon,
  calcJobHoanVon,
} from '../calc.js';
import { isAdmin } from './auth.js';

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

function formatMoney(n) {
  return toInt(n).toLocaleString('vi-VN') + 'đ';
}

/** Lấy quý từ tháng (1-12) */
function getQuarter(month) {
  return Math.ceil(month / 3);
}

/** Chuẩn hóa dữ liệu hoàn vốn theo tháng */
async function getMonthlyHoanVon() {
  const [orders, jobs, items] = await Promise.all([
    getAll('orders'),
    getAll('jobs'),
    getAll('items'),
  ]);

  const itemMap = new Map(items.map((it) => [it.id, it]));

  const monthly = {};

  // Đơn cho thuê: 100% tổng tiền
  orders.forEach((o) => {
    const m = (o.start || '').slice(0, 7); // YYYY-MM
    if (!monthly[m]) monthly[m] = { revenue: 0, cost: 0, profit: 0, allocated: 0, buy: 0 };
    monthly[m].revenue += toInt(o.total);
    monthly[m].cost += toInt(o.cost);

    // Tính hoàn vốn cho đơn này
    const hv = calcOrderHoanVon(o, items);
    monthly[m].allocated += hv.totalAllocated;
    monthly[m].buy += hv.totalBuy;
  });

  // Job: 10% lợi nhuận
  jobs.forEach((j) => {
    const m = (j.date || '').slice(0, 7);
    if (!monthly[m]) monthly[m] = { revenue: 0, cost: 0, profit: 0, allocated: 0, buy: 0 };
    const profit = calcJobProfit(j.rev, j.cost);
    monthly[m].revenue += profit;
    monthly[m].cost += toInt(j.cost);

    const hv = calcJobHoanVon(j, items);
    monthly[m].allocated += hv.totalAllocated;
    monthly[m].buy += hv.totalBuy;
  });

  // Tính pct hoàn vốn
  Object.entries(monthly).forEach(([m, d]) => {
    d.pct = d.buy > 0 ? Math.round((d.allocated / d.buy) * 10000) / 100 : 0;
    d.net = d.revenue - d.cost;
  });

  return monthly;
}

/** Chuẩn hóa theo quý */
function groupByQuarter(monthly) {
  const quarterly = {};
  Object.entries(monthly).forEach(([ym, d]) => {
    const [y, m] = ym.split('-').map(Number);
    const q = getQuarter(m);
    const key = `${y}-Q${q}`;
    if (!quarterly[key]) quarterly[key] = { revenue: 0, cost: 0, profit: 0, allocated: 0, buy: 0 };
    quarterly[key].revenue += d.revenue;
    quarterly[key].cost += d.cost;
    quarterly[key].profit += d.profit;
    quarterly[key].allocated += d.allocated;
    quarterly[key].buy += d.buy;
  });
  Object.entries(quarterly).forEach(([k, d]) => {
    d.pct = d.buy > 0 ? Math.round((d.allocated / d.buy) * 10000) / 100 : 0;
    d.net = d.revenue - d.cost;
  });
  return quarterly;
}

/** Chuẩn hóa theo năm */
function groupByYear(monthly) {
  const yearly = {};
  Object.entries(monthly).forEach(([ym, d]) => {
    const y = ym.slice(0, 4);
    if (!yearly[y]) yearly[y] = { revenue: 0, cost: 0, profit: 0, allocated: 0, buy: 0 };
    yearly[y].revenue += d.revenue;
    yearly[y].cost += d.cost;
    yearly[y].profit += d.profit;
    yearly[y].allocated += d.allocated;
    yearly[y].buy += d.buy;
  });
  Object.entries(yearly).forEach(([k, d]) => {
    d.pct = d.buy > 0 ? Math.round((d.allocated / d.buy) * 10000) / 100 : 0;
    d.net = d.revenue - d.cost;
  });
  return yearly;
}

/** Vẽ biểu đồ hoàn vốn bằng SVG thuần */
function drawHoanVonChart(data, containerId) {
  const container = $(containerId);
  if (!container) return;

  const entries = Object.entries(data).sort((a, b) => a[0].localeCompare(b[0]));
  if (entries.length === 0) {
    container.innerHTML = '<div style="color:#666;text-align:center;padding:20px">Chưa có dữ liệu biểu đồ</div>';
    return;
  }

  const width = 370;
  const height = 200;
  const padding = 40;
  const chartWidth = width - padding * 2;
  const chartHeight = height - padding * 2;

  const maxVal = Math.max(...entries.map(([, d]) => Math.max(d.allocated, d.buy)), 1);
  const maxRev = Math.max(...entries.map(([, d]) => d.revenue), 1);

  let svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="gradRev" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" style="stop-color:#007aff;stop-opacity:0.8" />
        <stop offset="100%" style="stop-color:#007aff;stop-opacity:0.2" />
      </linearGradient>
      <linearGradient id="gradAlloc" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" style="stop-color:#34c759;stop-opacity:0.8" />
        <stop offset="100%" style="stop-color:#34c759;stop-opacity:0.2" />
      </linearGradient>
    </defs>
    <!-- Trục Y -->
    <line x1="${padding}" y1="${padding}" x2="${padding}" y2="${padding + chartHeight}" stroke="#e5e5ea" stroke-width="1" />
    <!-- Trục X -->
    <line x1="${padding}" y1="${padding + chartHeight}" x2="${padding + chartWidth}" y2="${padding + chartHeight}" stroke="#e5e5ea" stroke-width="1" />
  `;

  entries.forEach(([label, d], i) => {
    const x = padding + (i / (entries.length - 1 || 1)) * chartWidth;
    const allocY = padding + chartHeight - (d.allocated / maxVal) * chartHeight;
    const revY = padding + chartHeight - (d.revenue / maxRev) * chartHeight;

    // Điểm hoàn vốn
    svg += `<circle cx="${x}" cy="${allocY}" r="4" fill="#34c759" />`;
    // Điểm doanh thu
    svg += `<circle cx="${x}" cy="${revY}" r="4" fill="#007aff" />`;

    // Nhãn trục X
    svg += `<text x="${x}" y="${padding + chartHeight + 18}" text-anchor="middle" font-size="10" fill="#666">${label}</text>`;
  });

  // Đường nối hoàn vốn
  for (let i = 1; i < entries.length; i++) {
    const [labelA, dA] = entries[i - 1];
    const [labelB, dB] = entries[i];
    const xA = padding + ((i - 1) / (entries.length - 1)) * chartWidth;
    const xB = padding + (i / (entries.length - 1)) * chartWidth;
    const yA = padding + chartHeight - (dA.allocated / maxVal) * chartHeight;
    const yB = padding + chartHeight - (dB.allocated / maxVal) * chartHeight;
    svg += `<line x1="${xA}" y1="${yA}" x2="${xB}" y2="${yB}" stroke="#34c759" stroke-width="2" stroke-linecap="round" />`;
  }

  svg += `</svg>`;

  // Legend
  svg += `
    <div style="margin-top:8px;display:flex;gap:16px;font-size:11px">
      <div style="display:flex;align-items:center;gap:4px"><div style="width:10px;height:10px;background:#34c759;border-radius:2px"></div> Hoàn vốn</div>
      <div style="display:flex;align-items:center;gap:4px"><div style="width:10px;height:10px;background:#007aff;border-radius:2px"></div> Doanh thu</div>
    </div>
  `;

  container.innerHTML = svg;
}

/** Ước tính còn bao nhiêu job nữa thì hoàn vốn từng máy */
async function estimateJobsToHoanVon() {
  const [items, jobs, orders] = await Promise.all([
    getAll('items'),
    getAll('jobs'),
    getAll('orders'),
  ]);

  const result = items.map((it) => {
    const buy = toInt(it.buy);
    if (buy === 0) return { ...it, remainingJobs: '—', note: 'Không có giá mua' };

    // Tổng đã分配 cho thiết bị này từ các đơn/job
    let allocated = 0;

    orders.forEach((o) => {
      const hv = calcOrderHoanVon(o, [it]);
      const match = hv.allocations.find((a) => a.itemId === it.id);
      if (match) allocated += match.amount;
    });

    jobs.forEach((j) => {
      const hv = calcJobHoanVon(j, [it]);
      const match = hv.allocations.find((a) => a.itemId === it.id);
      if (match) allocated += match.amount;
    });

    const remaining = Math.max(0, buy - allocated);
    // Ước tính số job còn lại (dùng giá thuê TB của thiết bị)
    const avgRent = toInt(it.price) || 1;
    const remainingJobs = Math.ceil(remaining / (avgRent * 0.1)); // 10% lợi nhuận/job

    return {
      ...it,
      allocated,
      remaining,
      remainingJobs,
      pct: buy > 0 ? Math.round((allocated / buy) * 10000) / 100 : 0,
    };
  });

  return result.sort((a, b) => b.pct - a.pct);
}

/** Xuất CSV UTF-8 BOM */
function exportCSV(rows, filename, isAdmin = false) {
  if (rows.length === 0) {
    alert('Không có dữ liệu để xuất');
    return;
  }

  const headers = Object.keys(rows[0]);
  // Nếu không phải admin, ẩn các cột nhạy cảm
  const sensitiveCols = ['buy', 'cost', 'rev', 'acc', 'bin', 'bankName', 'accName'];
  const visibleHeaders = isAdmin ? headers : headers.filter((h) => !sensitiveCols.includes(h));

  const BOM = '\uFEFF';
  const escapeCsv = (v) => {
    const s = String(v == null ? '' : v);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  };

  const lines = [];
  lines.push(visibleHeaders.map(escapeCsv).join(','));

  rows.forEach((row) => {
    const values = visibleHeaders.map((h) => {
      let v = row[h];
      // Chuyển ngày ISO sang dd/mm/yyyy
      if (h === 'start' || h === 'end' || h === 'date' || h.includes('date')) {
        v = isoToDisplay(String(v || ''));
      }
      return escapeCsv(v);
    });
    lines.push(values.join(','));
  });

  const csvContent = BOM + lines.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'bao-cao-hoan-von.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Render báo cáo hoàn vốn vào trang */
async function renderReportPage() {
  const container = $('#listReport');
  if (!container) return;

  const monthly = await getMonthlyHoanVon();
  const quarterly = groupByQuarter(monthly);
  const yearly = groupByYear(monthly);

  const entries = Object.entries(monthly).sort((a, b) => a[0].localeCompare(b[0]));

  let totalRevenue = 0;
  let totalAllocated = 0;
  let totalBuy = 0;
  entries.forEach(([, d]) => {
    totalRevenue += d.revenue;
    totalAllocated += d.allocated;
    totalBuy += d.buy;
  });

  const overallPct = totalBuy > 0 ? Math.round((totalAllocated / totalBuy) * 10000) / 100 : 0;

  // Bảng báo cáo
  let tableHtml = `
    <div style="margin-bottom:12px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <div class="badge badge-blue">${formatMoney(totalRevenue)}</div>
        <div class="badge badge-green">${formatMoney(totalAllocated)}</div>
        <div class="badge badge-${overallPct >= 100 ? 'green' : 'orange'}">${overallPct}% hoàn vốn</div>
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-sm btn-ghost" onclick="exportReportCSV('month')">Xuất CSV tháng</button>
        <button class="btn btn-sm btn-ghost" onclick="exportReportCSV('quarter')">Xuất CSV quý</button>
        <button class="btn btn-sm btn-ghost" onclick="exportReportCSV('year')">Xuất CSV năm</button>
        ${isAdmin() ? '<button class="btn btn-sm btn-primary" onclick="exportDetailedCSV()">Xuất chi tiết</button>' : ''}
      </div>
    </div>
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="border-bottom:2px solid #e5e5ea">
            <th style="text-align:left;padding:8px">Kỳ</th>
            <th style="text-align:right;padding:8px">Doanh thu</th>
            <th style="text-align:right;padding:8px">Chi phí</th>
            <th style="text-align:right;padding:8px">Lợi nhuận</th>
            <th style="text-align:right;padding:8px">Đã phân bổ</th>
            <th style="text-align:right;padding:8px">Giá mua</th>
            <th style="text-align:right;padding:8px">Hoàn vốn %</th>
          </tr>
        </thead>
        <tbody>
          ${entries.map(([ym, d]) => {
            const [y, m] = ym.split('-');
            return `
              <tr>
                <td style="padding:8px;border-bottom:1px solid #f2f2f7">${m}/${y}</td>
                <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${formatMoney(d.revenue)}</td>
                <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${formatMoney(d.cost)}</td>
                <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${formatMoney(d.profit)}</td>
                <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${formatMoney(d.allocated)}</td>
                <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${formatMoney(d.buy)}</td>
                <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right;font-weight:600">${d.pct}%</td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;

  // Biểu đồ
  tableHtml += `<div id="hoanvon-chart" style="margin-top:16px"></div>`;

  // Ước tính job còn lại
  tableHtml += `<div id="job-estimate" style="margin-top:16px"></div>`;

  container.innerHTML = tableHtml;

  // Vẽ biểu đồ
  drawHoanVonChart(monthly, '#hoanvon-chart');

  // Ước tính job
  const estimates = await estimateJobsToHoanVon();
  const estHtml = `
    <h3 style="font-size:15px;margin-bottom:8px">Ước tính job còn lại để hoàn vốn từng máy</h3>
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="border-bottom:2px solid #e5e5ea">
            <th style="text-align:left;padding:8px">Thiết bị</th>
            <th style="text-align:right;padding:8px">Giá mua</th>
            <th style="text-align:right;padding:8px">Đã phân bổ</th>
            <th style="text-align:right;padding:8px">Còn thiếu</th>
            <th style="text-align:right;padding:8px">Hoàn vốn %</th>
            <th style="text-align:right;padding:8px">Job còn lại (ước)</th>
          </tr>
        </thead>
        <tbody>
          ${estimates.slice(0, 10).map((it) => `
            <tr>
              <td style="padding:8px;border-bottom:1px solid #f2f2f7">${it.name}</td>
              <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${formatMoney(it.buy)}</td>
              <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${formatMoney(it.allocated)}</td>
              <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${formatMoney(it.remaining)}</td>
              <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${it.pct}%</td>
              <td style="padding:8px;border-bottom:1px solid #f2f2f7;text-align:right">${it.remainingJobs}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
  $('#job-estimate').innerHTML = estHtml;
}

/** Xuất CSV báo cáo */
async function exportReportCSV(type) {
  const monthly = await getMonthlyHoanVon();
  const data = type === 'quarter' ? groupByQuarter(monthly) : type === 'year' ? groupByYear(monthly) : monthly;
  const entries = Object.entries(data).sort((a, b) => a[0].localeCompare(b[0]));

  const rows = entries.map(([ky, d]) => {
    const isAdmin = window.isAdmin ? window.isAdmin() : false;
    return {
      ky,
      doanh_thu: d.revenue,
      chi_phi: d.cost,
      loi_nhuan: d.profit,
      da_phan_bo: d.allocated,
      gia_mua: d.buy,
      hoan_von_pct: d.pct,
      ...(!isAdmin ? {} : {}), // staff không thấy giá mua
    };
  });

  // Nếu không staff, xóa giá mua khỏi rows
  const filteredRows = rows.map((r) => {
    const { gia_mua, ...rest } = r;
    return rest;
  });

  exportCSV(filteredRows, `bao-cao-${type}-${new Date().toISOString().slice(0, 10)}.csv`, window.isAdmin ? window.isAdmin() : false);
}

/** Xuất CSV chi tiết (chỉ admin) */
async function exportDetailedCSV() {
  if (!isAdmin()) {
    alert('Chỉ admin được xuất chi tiết');
    return;
  }
  const [orders, jobs, items] = await Promise.all([
    getAll('orders'),
    getAll('jobs'),
    getAll('items'),
  ]);

  const rows = [];
  orders.forEach((o) => {
    const hv = calcOrderHoanVon(o, items);
    rows.push({
      loai: 'Đơn cho thuê',
      ma: o.id,
      khach: o.customer,
      ngay: isoToDisplay(o.start),
      tong_tien: o.total,
      da_phan_bo: hv.totalAllocated,
      gia_mua: hv.totalBuy,
      hoan_von_pct: hv.pctOverall,
    });
  });
  jobs.forEach((j) => {
    const hv = calcJobHoanVon(j, items);
    rows.push({
      loai: 'Job',
      ma: j.id,
      khach: j.client,
      ngay: isoToDisplay(j.date),
      tong_tien: calcJobProfit(j.rev, j.cost),
      da_phan_bo: hv.totalAllocated,
      gia_mua: hv.totalBuy,
      hoan_von_pct: hv.pctOverall,
    });
  });

  exportCSV(rows, `bao-cao-chi-tiet-${new Date().toISOString().slice(0, 10)}.csv`, true);
}

// Exports cho global
window.renderReportPage = renderReportPage;
window.exportReportCSV = exportReportCSV;
window.exportDetailedCSV = exportDetailedCSV;
window.drawHoanVonChart = drawHoanVonChart;
window.estimateJobsToHoanVon = estimateJobsToHoanVon;

export {
  getMonthlyHoanVon,
  groupByQuarter,
  groupByYear,
  drawHoanVonChart,
  estimateJobsToHoanVon,
  exportCSV,
  exportReportCSV,
  exportDetailedCSV,
  renderReportPage,
};
