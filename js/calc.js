/* =====================================================================
   Quản lý thiết bị thu hồi vốn — Tính toán hoàn vốn
   Quy tắc nghiệp vụ (không được đổi):
   - Job: 10% LỢI NHUẬN = max(0, doanh thu − chi phí)
   - Đơn cho thuê: 100% tổng tiền đơn
   - Phân bổ cho từng thiết bị theo tỷ lệ giá thuê/ngày
   - Hoàn vốn (%) = Tổng tiền được chia / Giá mua
   - "Tính cả đơn cho thuê" mặc định BẬT
   - Máy thiếu giá thuê/gía mua: trọng số ≈ 1% giá mua (phương án A)
   - Tiền tính bằng số nguyên đồng (không sai số thực)
   ===================================================================== */

// Trọng số mặc định cho thiết bị không có giá thuê (pin, thẻ nhớ, phụ kiện)
const DEFAULT_WEIGHT_FOR_MISSING_PRICE = 0.01; // 1% giá mua

function toInt(n) {
  return Math.max(0, Math.round(Number(n) || 0));
}

/**
 * Tính lợi nhuận job theo quy tắc: 10% max(0, doanh thu − chi phí)
 * @param {number} rev - doanh thu
 * @param {number} cost - chi phí
 * @returns {number} số nguyên đồng
 */
function calcJobProfit(rev, cost) {
  const r = toInt(rev);
  const c = toInt(cost);
  const gross = Math.max(0, r - c);
  return Math.round(gross * 0.1);
}

/**
 * Phân bổ tiền hoàn vốn cho từng thiết bị trong một đơn/job theo tỷ lệ giá thuê/ngày.
 * Trả về mảng { itemId, itemName, price, buy, weight, amount, pct }
 * @param {Array} items - danh sách thiết bị (có id, name, price, buy)
 * @param {number} totalAmount - tổng tiền cần phân bổ (100% đơn hoặc 10% lợi nhuận job)
 * @param {boolean} includeRentals - có tính cả đơn cho thuê (mặc định true)
 * @returns {Array}
 */
function allocateByRentPrice(items, totalAmount, includeRentals = true) {
  const totalAmountInt = toInt(totalAmount);

  // Nếu không có thiết bị nào, trả về mảng rỗng
  if (!items || items.length === 0) return [];

  // Tính tổng trọng số (giá thuê/ngày, nếu thiếu thì 1% giá mua)
  let totalWeight = 0;
  const weightedItems = items.map((it) => {
    const price = toInt(it.price);
    const buy = toInt(it.buy);
    let weight = price > 0 ? price : buy * DEFAULT_WEIGHT_FOR_MISSING_PRICE;
    weight = Math.max(0, weight);
    totalWeight += weight;
    return { ...it, weight };
  });

  // Nếu tổng trọng số = 0 (mọi thiết bị đều không có giá), chia đều
  let results;
  if (totalWeight <= 0) {
    const perItem = Math.floor(totalAmountInt / weightedItems.length);
    results = weightedItems.map((it) => ({
      itemId: it.id,
      itemName: it.name,
      price: toInt(it.price),
      buy: toInt(it.buy),
      weight: 0,
      amount: perItem,
      pct: toInt(it.buy) > 0 ? Math.round((perItem / toInt(it.buy)) * 10000) / 100 : 0,
    }));
    // Điều chỉnh phần dư cho item đầu tiên để tổng khớp
    const sum = results.reduce((s, x) => s + x.amount, 0);
    const diff = totalAmountInt - sum;
    if (diff !== 0 && results.length > 0) {
      results[0].amount += diff;
    }
    return results;
  }

  // Phân bổ theo tỷ trọng, làm tròn xuống, phần dư cho item đầu tiên
  results = weightedItems.map((it) => {
    const amount = Math.floor((it.weight / totalWeight) * totalAmountInt);
    const buy = toInt(it.buy);
    return {
      itemId: it.id,
      itemName: it.name,
      price: toInt(it.price),
      buy: buy,
      weight: it.weight,
      amount,
      pct: buy > 0 ? Math.round((amount / buy) * 10000) / 100 : 0,
    };
  });

  const sum = results.reduce((s, x) => s + x.amount, 0);
  const diff = totalAmountInt - sum;
  if (diff !== 0 && results.length > 0) {
    results[0].amount += diff;
    results[0].pct = results[0].buy > 0 ? Math.round((results[0].amount / results[0].buy) * 10000) / 100 : 0;
  }

  return results;
}

/**
 * Tính toán hoàn vốn cho một đơn thuê.
 * @param {Object} order - đối tượng đơn
 * @param {Array} allItems - danh sách tất cả thiết bị để tra cứu giá mua
 * @returns {Object} { totalAmount, allocations, pctOverall }
 */
function calcOrderHoanVon(order, allItems = []) {
  const itemMap = new Map(allItems.map((it) => [it.id, it]));
  const itemIds = order.itemIds || order.items || [];
  const items = itemIds
    .map((id) => itemMap.get(id))
    .filter(Boolean)
    .map((it) => ({ id: it.id, name: it.name, price: it.price, buy: it.buy }));

  const totalAmount = toInt(order.total); // 100% tổng tiền đơn
  const allocations = allocateByRentPrice(items, totalAmount, true);

  const totalBuy = items.reduce((s, it) => s + toInt(it.buy), 0);
  const totalAllocated = allocations.reduce((s, x) => s + x.amount, 0);
  const pctOverall = totalBuy > 0 ? Math.round((totalAllocated / totalBuy) * 10000) / 100 : 0;

  return {
    totalAmount,
    allocations,
    totalBuy,
    totalAllocated,
    pctOverall,
  };
}

/**
 * Tính toán hoàn vốn cho một job.
 * @param {Object} job - đối tượng job
 * @param {Array} allItems - danh sách tất cả thiết bị
 * @returns {Object} { profit, allocations, pctOverall }
 */
function calcJobHoanVon(job, allItems = []) {
  const itemMap = new Map(allItems.map((it) => [it.id, it]));
  const itemIds = job.itemIds || job.items || [];
  const items = itemIds
    .map((id) => itemMap.get(id))
    .filter(Boolean)
    .map((it) => ({ id: it.id, name: it.name, price: it.price, buy: it.buy }));

  const profit = calcJobProfit(job.rev, job.cost);
  const allocations = allocateByRentPrice(items, profit, true);

  const totalBuy = items.reduce((s, it) => s + toInt(it.buy), 0);
  const totalAllocated = allocations.reduce((s, x) => s + x.amount, 0);
  const pctOverall = totalBuy > 0 ? Math.round((totalAllocated / totalBuy) * 10000) / 100 : 0;

  return {
    profit,
    allocations,
    totalBuy,
    totalAllocated,
    pctOverall,
  };
}

export { toInt, calcJobProfit, allocateByRentPrice, calcOrderHoanVon, calcJobHoanVon, DEFAULT_WEIGHT_FOR_MISSING_PRICE };
