// migrate.js — Chạy migration dữ liệu trên data.json (hoặc IndexedDB)
// Usage: node migrate.js [data.json]
// Luôn backup trước khi migrate.

const fs = require('fs');
const path = require('path');

const DATA_PATH = process.argv[2] || path.join(__dirname, 'data.json');

function load() {
  if (!fs.existsSync(DATA_PATH)) return null;
  return JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
}

function backup(data) {
  const bak = DATA_PATH + '.bak.' + new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(bak, JSON.stringify(data, null, 2));
  console.log('Backup:', bak);
  return bak;
}

function save(data) {
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

function run() {
  const data = load();
  if (!data) { console.error('Không tìm thấy', DATA_PATH); process.exit(1); }

  // backup trước
  backup(data);

  // Migration: gán itemIds cho orders & jobs dựa trên tên thiết bị
  const byName = new Map((data.items || []).map(i => [i.name, i.id]));

  let migratedOrders = 0, migratedJobs = 0;

  for (const o of (data.orders || [])) {
    if (!o.itemIds && o.items) {
      o.itemIds = (o.items || []).map(n => byName.get(n)).filter(Boolean);
      migratedOrders++;
    }
    if (!o.itemIds) o.itemIds = [];
    if (!o.paid) o.paid = (o.pays || []).reduce((s, p) => s + (p.amt || 0), 0);
  }

  for (const j of (data.jobs || [])) {
    if (!j.itemIds && j.items) {
      j.itemIds = (j.items || []).map(n => byName.get(n)).filter(Boolean);
      migratedJobs++;
    }
    if (!j.itemIds) j.itemIds = [];
  }

  // ensure settings id
  if (data.settings && !data.settings.id) data.settings.id = 'main';

  save(data);
  console.log('Migration xong. Đơn migrate:', migratedOrders, '| Job migrate:', migratedJobs);
}

run();