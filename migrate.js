// =====================================================================
// migrate.js — Migration dữ liệu Quản lý thiết bị thu hồi vốn
// Chuyển tên thiết bị (items[], out[], back[]) sang ID duy nhất (itemIds)
// Luôn backup trước khi migrate, validate sau khi xong, có rollback nhanh.
//
// Usage:
//   node migrate.js [data.json]          # migrate file data.json
//   node migrate.js --rollback [file]    # khôi phục từ bản backup gần nhất
// =====================================================================

const fs = require('fs');
const path = require('path');

const DATA_PATH = process.argv[2] || path.join(__dirname, 'data.json');
const DO_ROLLBACK = process.argv.includes('--rollback');

function log(msg) {
  console.log(`[migrate] ${msg}`);
}

function error(msg) {
  console.error(`[migrate ERROR] ${msg}`);
  process.exit(1);
}

function load(jsonPath) {
  if (!fs.existsSync(jsonPath)) error(`Không tìm thấy file: ${jsonPath}`);
  try {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } catch (e) {
    error(`Đọc file JSON thất bại: ${e.message}`);
  }
}

function save(jsonPath, data) {
  try {
    fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2));
  } catch (e) {
    error(`Ghi file JSON thất bại: ${e.message}`);
  }
}

function backup(jsonPath, data) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const bak = jsonPath + '.bak.' + ts;
  fs.writeFileSync(bak, JSON.stringify(data, null, 2));
  log(`Đã backup: ${bak}`);
  return bak;
}

function findLatestBackup(jsonPath) {
  const dir = path.dirname(jsonPath);
  const base = path.basename(jsonPath);
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(base + '.bak.'));
  if (files.length === 0) return null;
  files.sort().reverse();
  return path.join(dir, files[0]);
}

function rollback(jsonPath) {
  const bak = findLatestBackup(jsonPath);
  if (!bak) {
    error('Không tìm thấy bản backup nào để rollback.');
  }
  const data = JSON.parse(fs.readFileSync(bak, 'utf8'));
  save(jsonPath, data);
  log(`Đã rollback từ: ${bak}`);
  console.log('Dữ liệu đã được khôi phục.');
}

function validate(data) {
  const errors = [];
  const warnings = [];

  // Kiểm tra cấu trúc cơ bản
  if (!Array.isArray(data.orders)) errors.push('Thiếu mảng orders');
  if (!Array.isArray(data.items)) errors.push('Thiếu mảng items');
  if (!Array.isArray(data.jobs)) errors.push('Thiếu mảng jobs');

  // Kiểm tra itemIds đã được gán cho tất cả orders
  const itemByName = new Map((data.items || []).map((i) => [i.name, i.id]));
  const itemById = new Map((data.items || []).map((i) => [i.id, i]));

  let ordersMigrated = 0;
  let ordersMissingIds = 0;
  for (const o of data.orders || []) {
    if (o.itemIds && o.itemIds.length > 0) {
      ordersMigrated++;
    } else {
      ordersMissingIds++;
      warnings.push(`Đơn ${o.id || '?'}: thiếu itemIds`);
    }
    // Kiểm tra itemIds có tồn tại không
    if (o.itemIds) {
      for (const id of o.itemIds) {
        if (!itemById.has(id)) {
          errors.push(`Đơn ${o.id}: itemId "${id}" không tồn tại trong items`);
        }
      }
    }
  }

  let jobsMigrated = 0;
  let jobsMissingIds = 0;
  for (const j of data.jobs || []) {
    if (j.itemIds && j.itemIds.length > 0) {
      jobsMigrated++;
    } else {
      jobsMissingIds++;
      warnings.push(`Job ${j.id || '?'}: thiếu itemIds`);
    }
    if (j.itemIds) {
      for (const id of j.itemIds) {
        if (!itemById.has(id)) {
          errors.push(`Job ${j.id}: itemId "${id}" không tồn tại trong items`);
        }
      }
    }
  }

  // Kiểm tra settings
  const settings = data.settings;
  if (settings && !settings.id) {
    warnings.push('settings thiếu id, sẽ gán mặc định "main"');
  }

  return { errors, warnings, ordersMigrated, ordersMissingIds, jobsMigrated, jobsMissingIds };
}

function runMigration(data) {
  const itemByName = new Map((data.items || []).map((i) => [i.name, i.id]));

  let migratedOrders = 0;
  let migratedJobs = 0;

  // 1. Migrate orders: gán itemIds từ items[] nếu chưa có
  for (const o of data.orders || []) {
    if (!o.itemIds && o.items) {
      o.itemIds = (o.items || [])
        .map((n) => itemByName.get(n))
        .filter(Boolean);
      migratedOrders++;
    }
    if (!o.itemIds) o.itemIds = [];
    if (!o.paid) o.paid = (o.pays || []).reduce((s, p) => s + (p.amt || 0), 0);
  }

  // 2. Migrate jobs: gán itemIds từ items[] nếu chưa có
  for (const j of data.jobs || []) {
    if (!j.itemIds && j.items) {
      j.itemIds = (j.items || [])
        .map((n) => itemByName.get(n))
        .filter(Boolean);
      migratedJobs++;
    }
    if (!j.itemIds) j.itemIds = [];
  }

  // 3. Ensure settings id
  if (data.settings && !data.settings.id) {
    data.settings.id = 'main';
  }

  // 4. Ensure schemaVersion
  if (!data.schemaVersion) data.schemaVersion = 1;

  return { migratedOrders, migratedJobs };
}

// =====================================================================
// MAIN
// =====================================================================

if (DO_ROLLBACK) {
  rollback(DATA_PATH);
  process.exit(0);
}

log(`Đang đọc: ${DATA_PATH}`);
const rawData = load(DATA_PATH);

// Backup trước khi migrate
const bakPath = backup(DATA_PATH, rawData);

// Chạy migration
const result = runMigration(rawData);

// Lưu kết quả
save(DATA_PATH, rawData);

// Validate sau migration
const validation = validate(rawData);

log('=== KẾT QUẢ MIGRATION ===');
log(`Đơn đã migrate: ${result.migratedOrders}`);
log(`Job đã migrate: ${result.migratedJobs}`);
log(`Đơn đã có itemIds: ${validation.ordersMigrated}`);
log(`Đơn thiếu itemIds: ${validation.ordersMissingIds}`);
log(`Job đã có itemIds: ${validation.jobsMigrated}`);
log(`Job thiếu itemIds: ${validation.jobsMissingIds}`);

if (validation.errors.length > 0) {
  error('Migration có lỗi:\n  - ' + validation.errors.join('\n  - '));
}

if (validation.warnings.length > 0) {
  log('Cảnh báo:\n  - ' + validation.warnings.join('\n  - '));
}

log(`\n✅ Migration hoàn thành.`);
log(`📄 Bản backup: ${bakPath}`);
log(`🔄 Để rollback: node migrate.js --rollback ${DATA_PATH}`);
