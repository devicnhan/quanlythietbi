/**
 * =====================================================================
 * Quản lý thiết bị thu hồi vốn — Google Apps Script Backend
 * Triển khai: Extensions → Apps Script → Deploy as Web App
 * ===================================================================== */

/** Cấu hình Schema Version */
const SCHEMA_VERSION = 1;

/** Các tab trong Google Sheets */
const SHEET_NAMES = {
  THIET_BI: 'ThietBi',
  DON_THUE: 'DonThue',
  JOB: 'Job',
  HOAN_VON: 'HoanVon',
  SETTINGS: 'Settings',
  SYNC_LOG: 'SyncLog',
};

/** Lấy hoặc tạo sheet theo tên */
function getOrCreateSheet(ss, name) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  return sheet;
}

/** Kiểm tra token bảo mật */
function checkToken(token, expectedToken) {
  if (!expectedToken || token !== expectedToken) {
    throw new Error('Unauthorized: invalid or missing token');
  }
}

/** Đọc toàn bộ dữ liệu từ Sheet (doGet) */
function doGet(e) {
  try {
    const token = e.parameter.token || '';
    const props = PropertiesService.getScriptProperties();
    const expectedToken = props.getProperty('SYNC_TOKEN') || '';
    checkToken(token, expectedToken);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const result = { schemaVersion: SCHEMA_VERSION, data: {} };

    // ThietBi
    const tbSheet = getOrCreateSheet(ss, SHEET_NAMES.THIET_BI);
    result.data.thietBi = readSheetRows(tbSheet);

    // DonThue
    const dtSheet = getOrCreateSheet(ss, SHEET_NAMES.DON_THUE);
    result.data.donThue = readSheetRows(dtSheet);

    // Job
    const jobSheet = getOrCreateSheet(ss, SHEET_NAMES.JOB);
    result.data.job = readSheetRows(jobSheet);

    // HoanVon
    const hvSheet = getOrCreateSheet(ss, SHEET_NAMES.HOAN_VON);
    result.data.hoanVon = readSheetRows(hvSheet);

    // Settings
    const stSheet = getOrCreateSheet(ss, SHEET_NAMES.SETTINGS);
    result.data.settings = readSheetRows(stSheet);

    // SyncLog
    const slSheet = getOrCreateSheet(ss, SHEET_NAMES.SYNC_LOG);
    result.data.syncLog = readSheetRows(slSheet);

    return ContentService.createTextOutput(
      JSON.stringify({ ok: true, data: result.data })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: err.message })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}

/** Ghi dữ liệu từ front-end lên Sheet (doPost) */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000); // chờ tối đa 30s nếu có request khác đang ghi

  try {
    const token = e.parameter.token || '';
    const props = PropertiesService.getScriptProperties();
    const expectedToken = props.getProperty('SYNC_TOKEN') || '';
    checkToken(token, expectedToken);

    // Gửi dưới dạng text/plain để tránh preflight OPTIONS (CORS)
    const raw = e.postData.getDataAsString();
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (parseErr) {
      return ContentService.createTextOutput(
        JSON.stringify({ ok: false, error: 'Invalid JSON payload' })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    const opId = payload.opId || '';
    const opType = payload.opType || ''; // 'push' | 'pull' | 'reset'
    const schemaVersion = payload.schemaVersion || 0;
    const table = payload.table || ''; // 'ThietBi' | 'DonThue' | ...
    const rows = payload.rows || [];

    if (!opId) {
      return ContentService.createTextOutput(
        JSON.stringify({ ok: false, error: 'Missing opId (idempotency key)' })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    // Khử trùng opId (idempotency)
    const logSheet = getOrCreateSheet(ss, SHEET_NAMES.SYNC_LOG);
    const existingLog = readSheetRows(logSheet);
    if (existingLog.some((r) => r.opId === opId)) {
      return ContentService.createTextOutput(
        JSON.stringify({ ok: true, message: 'Duplicate opId, skipped' })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    // Ghi log sync
    appendSheetRow(logSheet, [
      opId,
      new Date().toISOString(),
      opType,
      table,
      rows.length,
      schemaVersion,
      '',
    ]);

    // Xử lý theo bảng
    if (table === SHEET_NAMES.THIET_BI) {
      writeTable(ss, SHEET_NAMES.THIET_BI, rows);
    } else if (table === SHEET_NAMES.DON_THUE) {
      writeTable(ss, SHEET_NAMES.DON_THUE, rows);
    } else if (table === SHEET_NAMES.JOB) {
      writeTable(ss, SHEET_NAMES.JOB, rows);
    } else if (table === SHEET_NAMES.HOAN_VON) {
      writeTable(ss, SHEET_NAMES.HOAN_VON, rows);
    } else if (table === SHEET_NAMES.SETTINGS) {
      writeTable(ss, SHEET_NAMES.SETTINGS, rows);
    } else {
      return ContentService.createTextOutput(
        JSON.stringify({ ok: false, error: 'Unknown table: ' + table })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(
      JSON.stringify({ ok: true, opId, processed: rows.length })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: err.message })
    ).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

/** Đọc tất cả dòng từ sheet thành mảng object */
function readSheetRows(sheet) {
  const data = sheet.getDataRange().getValues();
  if (data.length === 0) return [];
  const headers = data[0];
  const rows = [];
  for (let i = 1; i < data.length; i++) {
    const row = {};
    for (let j = 0; j < headers.length; j++) {
      let val = data[i][j];
      // Giữ ngày dưới dạng text ISO, không chuyển thành Date object
      if (headers[j] && (headers[j].includes('date') || headers[j] === 'start' || headers[j] === 'end')) {
        val = String(val || '');
      }
      row[headers[j]] = val;
    }
    rows.push(row);
  }
  return rows;
}

/** Thêm một dòng vào sheet */
function appendSheetRow(sheet, values) {
  sheet.appendRow(values);
}

/** Ghi đè toàn bộ bảng (dùng cho pull/reset) */
function writeTable(ss, sheetName, rows) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  if (rows.length === 0) {
    sheet.clear();
    return;
  }

  // Lấy headers từ dòng đầu tiên
  const headers = Object.keys(rows[0]);
  const values = [headers];

  rows.forEach((row) => {
    const r = [];
    headers.forEach((h) => {
      let v = row[h] || '';
      // Ép ngày thành text ISO để tránh Google Sheets tự định dạng lại
      if (h === 'start' || h === 'end' || h === 'date' || h.includes('date')) {
        v = String(v || '');
        sheet.getRange(sheet.getLastRow() + 1, headers.indexOf(h) + 1).setNumberFormat('@');
      }
      r.push(v);
    });
    values.push(r);
  });

  sheet.clear();
  sheet.getRange(1, 1, values.length, values[0].length).setValues(values);
}

/** Tự động tạo headers ban đầu nếu sheet trống (chạy 1 lần) */
function initSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const headers = {
    ThietBi: ['id', 'name', 'code', 'cat', 'price', 'buy', 'maint', 'note', 'updatedAt'],
    DonThue: ['id', 'customer', 'phone', 'start', 'end', 'itemIds', 'out', 'back', 'disc', 'fee', 'total', 'deposit', 'depositBack', 'pays', 'cost', 'status', 'note', 'bnote', 'outAt', 'inAt', 'paid', 'updatedAt'],
    Job: ['id', 'name', 'client', 'date', 'days', 'rev', 'cost', 'items', 'itemIds', 'note', 'updatedAt'],
    HoanVon: ['id', 'refType', 'refId', 'itemId', 'itemName', 'amount', 'pct', 'totalBuy', 'totalAllocated', 'pctOverall', 'updatedAt'],
    Settings: ['id', 'shop', 'phone', 'bankName', 'bin', 'acc', 'accName', 'note', 'updatedAt'],
    SyncLog: ['opId', 'timestamp', 'opType', 'table', 'rowCount', 'schemaVersion', 'error'],
  };

  Object.entries(headers).forEach(([name, cols]) => {
    const sheet = getOrCreateSheet(ss, name);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, cols.length).setValues([cols]);
    }
  });
}
