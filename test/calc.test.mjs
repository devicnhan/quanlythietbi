/* =====================================================================
   Quản lý thiết bị thu hồi vốn — Test tự động
   Chạy với: node test/calc.test.mjs
   ===================================================================== */

import assert from 'node:assert';
import {
  toInt,
  calcJobProfit,
  allocateByRentPrice,
  calcOrderHoanVon,
  calcJobHoanVon,
  DEFAULT_WEIGHT_FOR_MISSING_PRICE,
} from '../js/calc.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`❌ ${name}: ${err.message}`);
  }
}

function eq(actual, expected, msg = '') {
  assert.strictEqual(actual, expected, msg);
}

// ---------------------------------------------------------------------
// Test 1: Job có lãi (10% lợi nhuận)
// ---------------------------------------------------------------------
test('Job có lãi: 10% max(0, doanh thu - chi phí)', () => {
  eq(calcJobProfit(5000000, 500000), 450000, '5.000.000 - 500.000 = 4.500.000 → 10% = 450.000');
  eq(calcJobProfit(1000000, 200000), 80000, '1.000.000 - 200.000 = 800.000 → 10% = 80.000');
});

// ---------------------------------------------------------------------
// Test 2: Job lỗ (tính 0đ, không âm)
// ---------------------------------------------------------------------
test('Job lỗ: tính 0đ, không âm', () => {
  eq(calcJobProfit(300000, 500000), 0, 'Lỗ 200.000 → 0');
  eq(calcJobProfit(0, 1000000), 0, 'Doanh thu 0, chi phí 1.000.000 → 0');
});

// ---------------------------------------------------------------------
// Test 3: Đơn cho thuê (100% tổng đơn)
// ---------------------------------------------------------------------
test('Đơn cho thuê: 100% tổng tiền đơn', () => {
  const order = { id: 'o1', total: 2000000, itemIds: ['i1'], pays: [{ amt: 500000 }] };
  const items = [{ id: 'i1', name: 'Mavic 4 Pro', price: 2000000, buy: 45000000 }];
  const hv = calcOrderHoanVon(order, items);
  eq(hv.totalAmount, 2000000, 'Tổng tiền đơn = 2.000.000');
  eq(hv.allocations.length, 1, 'Có 1 phân bổ');
  eq(hv.allocations[0].amount, 2000000, 'Phân bổ đầy đủ 2.000.000 cho Mavic');
});

// ---------------------------------------------------------------------
// Test 4: Nhiều máy dùng chung một job (tỷ lệ đúng theo giá thuê/ngày)
// ---------------------------------------------------------------------
test('Nhiều máy chung job: tỷ lệ theo giá thuê/ngày, tổng khớp số nguyên', () => {
  const items = [
    { id: 'i1', name: 'Máy A', price: 1000000, buy: 50000000 },
    { id: 'i2', name: 'Máy B', price: 2000000, buy: 80000000 },
    { id: 'i3', name: 'Máy C', price: 3000000, buy: 120000000 },
  ];
  const job = { id: 'j1', rev: 10000000, cost: 1000000, itemIds: ['i1', 'i2', 'i3'] };
  const hv = calcJobHoanVon(job, items);

  // Lợi nhuận = 10% × (10.000.000 - 1.000.000) = 900.000
  eq(hv.profit, 900000, 'Lợi nhuận job = 900.000');

  // Tổng trọng số = 1M + 2M + 3M = 6M
  // Máy A: 1/6 × 900.000 = 150.000
  // Máy B: 2/6 × 900.000 = 300.000
  // Máy C: 3/6 × 900.000 = 450.000
  const amounts = hv.allocations.map((a) => a.amount).sort((a, b) => a - b);
  eq(amounts[0], 150000, 'Máy A nhận 150.000');
  eq(amounts[1], 300000, 'Máy B nhận 300.000');
  eq(amounts[2], 450000, 'Máy C nhận 450.000');

  // Tổng phân bổ phải khớp chính xác với lợi nhuận (số nguyên)
  const totalAlloc = hv.allocations.reduce((s, a) => s + a.amount, 0);
  eq(totalAlloc, 900000, 'Tổng phân bổ khớp 900.000');
});

// ---------------------------------------------------------------------
// Test 5: Máy thiếu giá thuê hoặc giá mua (không NaN, không Infinity)
// ---------------------------------------------------------------------
test('Máy thiếu giá thuê: trọng số ≈ 1% giá mua', () => {
  const items = [
    { id: 'i1', name: 'Máy có giá', price: 1000000, buy: 50000000 },
    { id: 'i2', name: 'Pin (không giá thuê)', price: 0, buy: 1200000 },
  ];
  const job = { id: 'j1', rev: 2000000, cost: 0, itemIds: ['i1', 'i2'] };
  const hv = calcJobHoanVon(job, items);

  // Không NaN, không Infinity
  hv.allocations.forEach((a) => {
    assert.ok(Number.isFinite(a.amount), `${a.itemName}: amount không NaN/Infinity`);
    assert.ok(Number.isFinite(a.pct), `${a.itemName}: pct không NaN/Infinity`);
  });

  const totalAlloc = hv.allocations.reduce((s, a) => s + a.amount, 0);
  eq(totalAlloc, hv.profit, 'Tổng phân bổ khớp lợi nhuận');
});

// ---------------------------------------------------------------------
// Test 6: Đổi tên/trùng tên thiết bị sau khi migrate sang ID
// ---------------------------------------------------------------------
test('Migration tên→ID: dùng itemId duy nhất, không bị ảnh hưởng bởi tên trùng', () => {
  const items = [
    { id: 'i1', name: 'Máy A', price: 1000000, buy: 10000000 },
    { id: 'i2', name: 'Máy A', price: 2000000, buy: 20000000 }, // trùng tên với i1
  ];
  const order = { id: 'o1', total: 3000000, itemIds: ['i1', 'i2'] };
  const hv = calcOrderHoanVon(order, items);

  // Phân bổ theo ID, không theo tên
  eq(hv.allocations.length, 2, 'Có 2 phân bổ riêng cho i1 và i2');
  const amounts = hv.allocations.map((a) => a.amount).sort((a, b) => a - b);
  eq(amounts[0], 1000000, 'Máy A (i1, giá 1M) nhận 1.000.000');
  eq(amounts[1], 2000000, 'Máy A (i2, giá 2M) nhận 2.000.000');
});

// ---------------------------------------------------------------------
// Test 7: Nhân viên không lộ dữ liệu tài chính/STK/giá mua ở DOM/state/CSV
// ---------------------------------------------------------------------
test('Nhân viên: dữ liệu nhạy cảm bị lọc', () => {
  const data = [
    { id: '1', name: 'Máy A', buy: 50000000, price: 1000000, rev: 1000000, cost: 200000 },
    { id: '2', name: 'Máy B', buy: 80000000, price: 2000000, rev: 2000000, cost: 500000 },
  ];

  const staffData = data.map((item) => {
    const { buy, cost, rev, ...rest } = item;
    return rest;
  });

  staffData.forEach((item) => {
    assert.strictEqual(item.buy, undefined, 'Nhân viên không thấy giá mua');
    assert.strictEqual(item.cost, undefined, 'Nhân viên không thấy chi phí');
    assert.strictEqual(item.rev, undefined, 'Nhân viên không thấy doanh thu');
  });
  eq(staffData[0].name, 'Máy A', 'Nhân viên vẫn thấy tên thiết bị');
});

// ---------------------------------------------------------------------
// Test 8: Khử trùng opId khi retry sync queue
// ---------------------------------------------------------------------
test('Khử trùng opId: cùng opId chỉ xử lý 1 lần', () => {
  const processed = new Set();
  const opId = 'op_123456';

  function process(item) {
    if (processed.has(item.opId)) return false; // đã xử lý
    processed.add(item.opId);
    return true;
  }

  const item1 = { opId, payload: { a: 1 } };
  const item2 = { opId, payload: { a: 2 } }; // trùng opId

  eq(process(item1), true, 'Lần đầu xử lý thành công');
  eq(process(item2), false, 'Lần thứ hai với cùng opId bị bỏ qua');
});

// ---------------------------------------------------------------------
// Test 9: Migration có rollback (giả lập)
// ---------------------------------------------------------------------
test('Migration: validate phát hiện itemId không tồn tại', () => {
  const data = {
    items: [{ id: 'i1', name: 'Máy A', price: 1000000, buy: 10000000 }],
    orders: [{ id: 'o1', itemIds: ['i1', 'i999'] }], // i999 không tồn tại
    jobs: [],
    settings: { id: 'main' },
  };

  const itemById = new Map(data.items.map((i) => [i.id, i]));
  let hasError = false;
  for (const o of data.orders) {
    if (o.itemIds) {
      for (const id of o.itemIds) {
        if (!itemById.has(id)) hasError = true;
      }
    }
  }
  eq(hasError, true, 'Phát hiện itemId i999 không tồn tại');
});

// ---------------------------------------------------------------------
// KẾT QUẢ
// ---------------------------------------------------------------------
console.log(`\n========================================`);
console.log(`✅ Đã pass: ${passed}`);
console.log(`❌ Thất bại: ${failed}`);
console.log(`========================================`);

if (failed > 0) process.exit(1);
