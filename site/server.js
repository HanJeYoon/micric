// 니타 예약 서버: 정적 파일 + 예약/결제 API (외부 패키지 없음, Node 18+)
// 실행: node server.js  →  http://localhost:3000
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
// 예약·가격 기록 폴더. 호스팅에서는 지워지지 않는 디스크 경로를 DATA_DIR로 지정합니다(예: /var/data).
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'bookings.json');
const PORT = Number(process.env.PORT || 3000);

// 토스페이먼츠 결제위젯 키. 실제 운영 키는 환경변수로만 넣으세요.
// 기본값은 토스페이먼츠 문서에 공개된 테스트 키라서 실제 돈이 오가지 않습니다.
const TOSS_CLIENT_KEY = process.env.TOSS_CLIENT_KEY || 'test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm';
const TOSS_SECRET_KEY = process.env.TOSS_SECRET_KEY || 'test_gsk_docs_OaPz8L5KdmQXkzRz3y47BMw6';
// PAYMENT_MODE=mock 이면 토스 서버를 부르지 않고 결제를 성공 처리합니다(로컬 테스트용).
// Windows의 `set X=mock && ...`는 값 끝에 공백이 붙으므로 trim 합니다.
const PAYMENT_MODE = String(process.env.PAYMENT_MODE || '').trim().toLowerCase() === 'mock' ? 'mock' : 'toss';
// 관리자 예약 목록(/api/admin/bookings?key=...)을 보려면 ADMIN_KEY를 정하세요.
const ADMIN_KEY = process.env.ADMIN_KEY || '';

const PRICING_FILE = path.join(DATA_DIR, 'pricing.json');

// 기본값은 config.json, 호스트가 관리자 화면(/admin)에서 바꾼 가격은 data/pricing.json에 저장되어 덮어씁니다.
function loadConfig() {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  cfg.specialRates = cfg.specialRates || [];
  cfg.extraGuestFee = cfg.extraGuestFee || 0;
  for (const r of Object.values(cfg.rooms)) r.baseGuests = r.baseGuests || r.maxGuests;
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(PRICING_FILE, 'utf8')); } catch { /* 아직 저장한 가격 없음 */ }
  if (saved) {
    for (const k of ['weekendNights', 'minNights', 'maxNights', 'extraGuestFee', 'specialRates']) {
      if (saved[k] !== undefined) cfg[k] = saved[k];
    }
    for (const [id, r] of Object.entries(saved.rooms || {})) {
      if (!cfg.rooms[id]) continue;
      for (const k of ['nightly', 'weekendNightly', 'cleaningFee', 'baseGuests']) {
        if (r[k] !== undefined) cfg.rooms[id][k] = r[k];
      }
    }
    cfg.pricingUpdatedAt = saved.updatedAt || null;
  }
  return cfg;
}

// 관리자 화면에서 받은 가격을 검사합니다. 문제가 있으면 { error }를 돌려줍니다.
function validatePricing(cfg, b) {
  const won = (v) => Number.isInteger(v) && v >= 0 && v <= 100000000;
  const out = { rooms: {}, specialRates: [] };
  for (const id of Object.keys(cfg.rooms)) {
    const r = (b.rooms || {})[id] || {};
    const nightly = Number(r.nightly), weekendNightly = Number(r.weekendNightly), cleaningFee = Number(r.cleaningFee);
    const baseGuests = Number(r.baseGuests);
    if (!won(nightly) || nightly < 1000) return { error: `${id} 주중 요금을 확인해 주세요.` };
    if (!won(weekendNightly) || weekendNightly < 1000) return { error: `${id} 주말 요금을 확인해 주세요.` };
    if (!won(cleaningFee)) return { error: `${id} 청소비를 확인해 주세요.` };
    if (!Number.isInteger(baseGuests) || baseGuests < 1 || baseGuests > cfg.rooms[id].maxGuests) {
      return { error: `${id} 기본 인원은 1~${cfg.rooms[id].maxGuests}명이어야 해요.` };
    }
    out.rooms[id] = { nightly, weekendNightly, cleaningFee, baseGuests };
  }
  const wk = Array.isArray(b.weekendNights) ? [...new Set(b.weekendNights.map(Number))] : [];
  if (wk.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return { error: '주말 요일을 확인해 주세요.' };
  out.weekendNights = wk.sort();
  out.minNights = Number(b.minNights); out.maxNights = Number(b.maxNights);
  if (!Number.isInteger(out.minNights) || out.minNights < 1 || out.minNights > 30) return { error: '최소 숙박일을 확인해 주세요.' };
  if (!Number.isInteger(out.maxNights) || out.maxNights < out.minNights || out.maxNights > 60) return { error: '최대 숙박일을 확인해 주세요.' };
  out.extraGuestFee = Number(b.extraGuestFee || 0);
  if (!won(out.extraGuestFee)) return { error: '추가 인원 요금을 확인해 주세요.' };
  for (const [i, sr] of (b.specialRates || []).entries()) {
    const n = i + 1;
    const name = String(sr.name || '').trim().slice(0, 40) || `특별 요금 ${n}`;
    const start = String(sr.start || ''), end = String(sr.end || '');
    if (!parseDate(start) || !parseDate(end) || end < start) return { error: `특별 요금 ${n}: 날짜를 확인해 주세요.` };
    const rooms = (Array.isArray(sr.rooms) ? sr.rooms : []).filter((id) => cfg.rooms[id]);
    if (!rooms.length) return { error: `특별 요금 ${n}: 객실을 하나 이상 골라 주세요.` };
    const nightly = Number(sr.nightly);
    if (!won(nightly) || nightly < 1000) return { error: `특별 요금 ${n}: 1박 요금을 확인해 주세요.` };
    const minNights = sr.minNights === '' || sr.minNights == null ? null : Number(sr.minNights);
    if (minNights !== null && (!Number.isInteger(minNights) || minNights < 1 || minNights > 30)) return { error: `특별 요금 ${n}: 최소 숙박일을 확인해 주세요.` };
    out.specialRates.push({ name, start, end, rooms, nightly, minNights });
  }
  if (out.specialRates.length > 100) return { error: '특별 요금은 100개까지 등록할 수 있어요.' };
  return { pricing: out };
}

function savePricing(pricing) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = PRICING_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ ...pricing, updatedAt: new Date().toISOString() }, null, 2));
  fs.renameSync(tmp, PRICING_FILE);
}

function adminOk(req) {
  const given = Buffer.from(String(req.headers['x-admin-key'] || ''));
  const want = Buffer.from(ADMIN_KEY);
  return ADMIN_KEY.length > 0 && given.length === want.length && crypto.timingSafeEqual(given, want);
}

// ---------- 저장소 ----------
function readDb() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { return { orders: [] }; }
}
function writeDb(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

// ---------- 날짜 ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function parseDate(s) {
  if (!DATE_RE.test(s)) return null;
  const d = new Date(s + 'T00:00:00Z');
  return isNaN(d) || d.toISOString().slice(0, 10) !== s ? null : d;
}
function fmt(d) { return d.toISOString().slice(0, 10); }
function addDays(d, n) { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; }
function todayKST() { return fmt(new Date(Date.now() + 9 * 3600 * 1000)); }
function nightsBetween(ci, co) {
  const out = [];
  for (let d = parseDate(ci); fmt(d) < co; d = addDays(d, 1)) out.push(fmt(d));
  return out;
}

// ---------- 예약 규칙 ----------
function isActive(order, now = Date.now()) {
  if (order.status === 'paid') return true;
  if (order.status === 'pending') return now < order.holdUntil;
  return false;
}
function takenNights(db, roomId, exceptOrderId) {
  const set = new Set();
  for (const o of db.orders) {
    if (o.roomId !== roomId || o.orderId === exceptOrderId || !isActive(o)) continue;
    for (const n of nightsBetween(o.checkIn, o.checkOut)) set.add(n);
  }
  return set;
}
function quote(cfg, roomId, checkIn, checkOut, guests) {
  const room = cfg.rooms[roomId];
  if (!room) return { error: '객실을 선택해 주세요.' };
  const ci = parseDate(checkIn), co = parseDate(checkOut);
  if (!ci || !co) return { error: '날짜를 선택해 주세요.' };
  if (co <= ci) return { error: '체크아웃은 체크인 다음 날 이후여야 합니다.' };
  const today = todayKST();
  if (checkIn < today) return { error: '지난 날짜는 예약할 수 없습니다.' };
  if (checkIn > fmt(addDays(parseDate(today), cfg.bookingWindowDays))) {
    return { error: `예약은 오늘부터 ${cfg.bookingWindowDays}일 이내만 가능합니다.` };
  }
  const nights = nightsBetween(checkIn, checkOut);
  if (nights.length < cfg.minNights) return { error: `최소 ${cfg.minNights}박부터 예약할 수 있습니다.` };
  if (nights.length > cfg.maxNights) return { error: `최대 ${cfg.maxNights}박까지 예약할 수 있습니다.` };
  const g = Number(guests);
  if (!Number.isInteger(g) || g < 1 || g > room.maxGuests) {
    return { error: `인원은 1~${room.maxGuests}명으로 선택해 주세요.` };
  }
  // 1박씩 요금을 정합니다: 특별 요금 기간 → 주말 → 주중 순서.
  let weekday = 0, weekend = 0, lodging = 0, specialMin = 0;
  const groups = new Map(); // 같은 요금끼리 묶어서 영수증 줄로 보여 줍니다.
  for (const n of nights) {
    const sr = cfg.specialRates.find((x) => x.rooms.includes(roomId) && x.start <= n && n <= x.end);
    let label, price;
    if (sr) { label = sr.name; price = sr.nightly; if (sr.minNights) specialMin = Math.max(specialMin, sr.minNights); }
    else if (cfg.weekendNights.includes(parseDate(n).getUTCDay())) { weekend++; label = '주말'; price = room.weekendNightly; }
    else { weekday++; label = '주중'; price = room.nightly; }
    lodging += price;
    const key = label + '|' + price;
    const g0 = groups.get(key) || { label, price, count: 0 };
    g0.count++; groups.set(key, g0);
  }
  if (specialMin && nights.length < specialMin) return { error: `선택하신 기간은 최소 ${specialMin}박부터 예약할 수 있습니다.` };
  const extraGuests = Math.max(0, g - room.baseGuests);
  const extraFee = extraGuests * cfg.extraGuestFee * nights.length;
  const lines = [...groups.values()].map((x) => [`${x.label} ₩${x.price.toLocaleString('ko-KR')} × ${x.count}박`, x.price * x.count]);
  if (extraFee) lines.push([`추가 인원 ${extraGuests}명 × ${nights.length}박`, extraFee]);
  lines.push(['청소비', room.cleaningFee]);
  return {
    roomId, roomName: room.name, checkIn, checkOut, guests: g,
    nights: nights.length, weekdayNights: weekday, weekendNights: weekend,
    nightly: room.nightly, weekendNightly: room.weekendNightly,
    lodging, extraGuestFee: extraFee, cleaningFee: room.cleaningFee, total: lodging + extraFee + room.cleaningFee, lines,
  };
}

// ---------- HTTP 유틸 ----------
function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e5) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.pdf': 'application/pdf',
};
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // 확장자 없는 주소는 .html로 한 번 더 찾아봅니다 (/booking → booking.html)
      if (!path.extname(file)) return serveStatic(req, res, pathname + '.html');
      return send(res, 404, 'Not found');
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- 결제 승인 ----------
async function confirmWithToss({ paymentKey, orderId, amount }) {
  if (PAYMENT_MODE === 'mock') {
    return { ok: true, data: { paymentKey, orderId, totalAmount: amount, method: 'MOCK', status: 'DONE' } };
  }
  const auth = Buffer.from(TOSS_SECRET_KEY + ':').toString('base64');
  const r = await fetch('https://api.tosspayments.com/v1/payments/confirm', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentKey, orderId, amount }),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, data };
}

// ---------- API ----------
async function api(req, res, url) {
  const cfg = loadConfig();
  const p = url.pathname;

  if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true });

  if (req.method === 'GET' && p === '/api/config') {
    const rooms = Object.fromEntries(Object.entries(cfg.rooms).map(([id, r]) => [id, {
      name: r.name, summary: r.summary, nightly: r.nightly, weekendNightly: r.weekendNightly,
      cleaningFee: r.cleaningFee, maxGuests: r.maxGuests, baseGuests: r.baseGuests,
    }]));
    return send(res, 200, {
      stayName: cfg.stayName, rooms, weekendNights: cfg.weekendNights,
      minNights: cfg.minNights, maxNights: cfg.maxNights, bookingWindowDays: cfg.bookingWindowDays,
      checkIn: cfg.checkIn, checkOut: cfg.checkOut, today: todayKST(), extraGuestFee: cfg.extraGuestFee,
      tossClientKey: TOSS_CLIENT_KEY, paymentMode: PAYMENT_MODE, testMode: TOSS_CLIENT_KEY.startsWith('test_') || PAYMENT_MODE === 'mock',
    });
  }

  if (req.method === 'GET' && p === '/api/availability') {
    const roomId = url.searchParams.get('room');
    if (!cfg.rooms[roomId]) return send(res, 400, { error: '알 수 없는 객실입니다.' });
    return send(res, 200, { room: roomId, taken: [...takenNights(readDb(), roomId)].sort() });
  }

  if (req.method === 'POST' && p === '/api/quote') {
    const b = await readBody(req);
    const q = quote(cfg, b.roomId, b.checkIn, b.checkOut, b.guests);
    return send(res, q.error ? 400 : 200, q);
  }

  if (req.method === 'POST' && p === '/api/orders') {
    const b = await readBody(req);
    const q = quote(cfg, b.roomId, b.checkIn, b.checkOut, b.guests);
    if (q.error) return send(res, 400, q);
    const name = String(b.name || '').trim().slice(0, 50);
    const email = String(b.email || '').trim().slice(0, 100);
    const phone = String(b.phone || '').replace(/[^\d+]/g, '').slice(0, 20);
    if (!name) return send(res, 400, { error: '예약자 이름을 입력해 주세요.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: '이메일 주소를 확인해 주세요.' });
    if (phone.length < 9) return send(res, 400, { error: '연락처를 확인해 주세요.' });

    const db = readDb();
    const taken = takenNights(db, q.roomId);
    if (nightsBetween(q.checkIn, q.checkOut).some((n) => taken.has(n))) {
      return send(res, 409, { error: '선택하신 날짜 중 이미 예약된 날이 있습니다. 다른 날짜를 골라 주세요.' });
    }
    const orderId = 'NYT' + q.checkIn.replace(/-/g, '') + q.roomId + '-' + crypto.randomBytes(5).toString('hex');
    const order = {
      orderId, ...q, name, email, phone,
      request: String(b.request || '').slice(0, 500),
      status: 'pending', createdAt: Date.now(),
      holdUntil: Date.now() + cfg.pendingHoldMinutes * 60 * 1000,
    };
    db.orders.push(order);
    writeDb(db);
    return send(res, 201, {
      orderId, amount: q.total, orderName: `${q.roomName} ${q.nights}박 (${q.checkIn}~${q.checkOut})`,
      customerKey: 'C_' + crypto.createHash('sha256').update(email).digest('hex').slice(0, 40),
      quote: q, holdMinutes: cfg.pendingHoldMinutes,
    });
  }

  if (req.method === 'POST' && p === '/api/payments/confirm') {
    const b = await readBody(req);
    const { paymentKey, orderId } = b;
    const amount = Number(b.amount);
    const db = readDb();
    const order = db.orders.find((o) => o.orderId === orderId);
    if (!order) return send(res, 404, { error: '예약 정보를 찾을 수 없습니다.' });
    if (order.status === 'paid') return send(res, 200, { ok: true, order: publicOrder(order) });
    // 결제창에서 넘어온 금액이 서버가 계산한 금액과 다르면 승인하지 않습니다.
    if (amount !== order.total) return send(res, 400, { error: '결제 금액이 예약 금액과 다릅니다.' });
    if (!paymentKey) return send(res, 400, { error: '결제 정보가 없습니다.' });
    // 대기 시간이 지났는데 그 사이 다른 예약이 날짜를 잡았다면 승인하지 않습니다.
    const taken = takenNights(db, order.roomId, order.orderId);
    if (nightsBetween(order.checkIn, order.checkOut).some((n) => taken.has(n))) {
      order.status = 'conflict'; writeDb(db);
      return send(res, 409, { error: '결제 대기 시간이 지나 다른 예약이 먼저 확정되었습니다. 결제는 승인되지 않았습니다.' });
    }
    let result;
    try { result = await confirmWithToss({ paymentKey, orderId, amount }); }
    catch (e) { return send(res, 502, { error: '결제사 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' }); }
    if (!result.ok) {
      order.status = 'failed'; order.failure = result.data; writeDb(db);
      return send(res, 400, { error: result.data.message || '결제 승인에 실패했습니다.', code: result.data.code });
    }
    order.status = 'paid';
    order.paidAt = Date.now();
    order.payment = { paymentKey, method: result.data.method, approvedAt: result.data.approvedAt || null, receipt: result.data.receipt?.url || null };
    writeDb(db);
    return send(res, 200, { ok: true, order: publicOrder(order) });
  }

  if (req.method === 'POST' && p === '/api/payments/fail') {
    const b = await readBody(req);
    const db = readDb();
    const order = db.orders.find((o) => o.orderId === b.orderId);
    if (order && order.status === 'pending') { order.status = 'cancelled'; order.failure = { code: b.code, message: b.message }; writeDb(db); }
    return send(res, 200, { ok: true });
  }

  if (p.startsWith('/api/admin/') && !ADMIN_KEY) {
    return send(res, 503, { error: '관리자 비밀번호(ADMIN_KEY)가 설정되지 않아 관리자 기능이 꺼져 있어요.' });
  }

  if (req.method === 'GET' && p === '/api/admin/pricing') {
    if (!adminOk(req)) return send(res, 403, { error: '비밀번호가 맞지 않아요.' });
    const rooms = Object.fromEntries(Object.entries(cfg.rooms).map(([id, r]) => [id, {
      name: r.name, nightly: r.nightly, weekendNightly: r.weekendNightly, cleaningFee: r.cleaningFee,
      baseGuests: r.baseGuests, maxGuests: r.maxGuests,
    }]));
    return send(res, 200, {
      rooms, weekendNights: cfg.weekendNights, minNights: cfg.minNights, maxNights: cfg.maxNights,
      extraGuestFee: cfg.extraGuestFee, specialRates: cfg.specialRates, updatedAt: cfg.pricingUpdatedAt || null,
    });
  }

  if (req.method === 'PUT' && p === '/api/admin/pricing') {
    if (!adminOk(req)) return send(res, 403, { error: '비밀번호가 맞지 않아요.' });
    const v = validatePricing(cfg, await readBody(req));
    if (v.error) return send(res, 400, v);
    savePricing(v.pricing);
    return send(res, 200, { ok: true });
  }

  if (req.method === 'POST' && p === '/api/admin/preview') {
    if (!adminOk(req)) return send(res, 403, { error: '비밀번호가 맞지 않아요.' });
    const b = await readBody(req);
    const q = quote(cfg, b.roomId, b.checkIn, b.checkOut, b.guests);
    return send(res, q.error ? 400 : 200, q);
  }

  if (req.method === 'GET' && p === '/api/admin/bookings') {
    if (!adminOk(req) && url.searchParams.get('key') !== ADMIN_KEY) return send(res, 403, { error: 'forbidden' });
    const list = readDb().orders.filter((o) => o.status === 'paid').sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    return send(res, 200, { bookings: list });
  }

  return send(res, 404, { error: 'not found' });
}

function publicOrder(o) {
  return {
    orderId: o.orderId, roomName: o.roomName, checkIn: o.checkIn, checkOut: o.checkOut,
    nights: o.nights, guests: o.guests, total: o.total, name: o.name, status: o.status,
    receipt: o.payment?.receipt || null,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    if (url.pathname === '/admin') return serveStatic(req, res, '/admin.html');
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    console.error(e);
    return send(res, 400, { error: '요청을 처리하지 못했습니다.' });
  }
});

if (require.main === module) {
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`\n[오류] ${PORT}번 포트를 이미 다른 프로그램이 쓰고 있어요.`);
      console.error('이미 켜 둔 니타 서버 창이 있으면 닫거나, 다른 포트로 실행하세요. 예) set PORT=3001&& node server.js\n');
    } else console.error(e);
    process.exit(1);
  });
  server.listen(PORT, () => {
    console.log(`니타 사이트: http://localhost:${PORT}`);
    console.log('이 창을 닫으면 사이트도 꺼집니다. 크롬에서 위 주소를 여세요.');
    console.log(`결제 모드: ${PAYMENT_MODE}${TOSS_CLIENT_KEY.startsWith('test_') ? ' (테스트 키)' : ''}`);
  });
}

module.exports = { server, quote, nightsBetween };
