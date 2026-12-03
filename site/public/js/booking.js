// 예약 페이지: 객실·달력·인원 선택 → 서버에서 금액 계산 → 토스페이먼츠 결제위젯
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var won = function (n) { return '₩' + Number(n).toLocaleString('ko-KR'); };
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];
  var THUMB = { '2F': 'img/rooms/2f-dining-day.jpg', '3F': 'img/rooms/3f-dining.jpg' };

  var cfg = null;
  var state = { room: null, checkIn: null, checkOut: null, guests: 2, taken: new Set(), quote: null, monthOffset: 0 };
  var order = null;     // 서버에 만든 결제 대기 주문
  var widgets = null;   // 토스 결제위젯

  // ---------- 날짜 도우미 (모두 UTC 기준 'YYYY-MM-DD') ----------
  function d(s) { return new Date(s + 'T00:00:00Z'); }
  function f(x) { return x.toISOString().slice(0, 10); }
  function add(s, n) { var x = d(s); x.setUTCDate(x.getUTCDate() + n); return f(x); }
  function pretty(s) { var x = d(s); return (x.getUTCMonth() + 1) + '월 ' + x.getUTCDate() + '일 (' + DOW[x.getUTCDay()] + ')'; }
  function nights(a, b) { var out = []; for (var s = a; s < b; s = add(s, 1)) out.push(s); return out; }

  function msg(text, kind) {
    var el = $('msg');
    if (!text) { el.hidden = true; return; }
    el.hidden = false; el.textContent = text;
    el.className = 'notice' + (kind ? ' ' + kind : '');
  }

  // ---------- 시작 ----------
  fetch('/api/config').then(function (r) {
    if (!r.ok) throw new Error();
    return r.json();
  }).then(function (c) {
    cfg = c;
    $('test-badge').hidden = !c.testMode;
    document.querySelectorAll('[data-cfg]').forEach(function (el) { if (c[el.dataset.cfg]) el.textContent = c[el.dataset.cfg]; });
    Object.keys(c.rooms).forEach(function (id) {
      var el = document.querySelector('[data-room-sum="' + id + '"]');
      if (el) el.textContent = won(Math.min(c.rooms[id].nightly, c.rooms[id].weekendNightly)) + '부터 · 최대 ' + c.rooms[id].maxGuests + '명';
    });
    var q = new URLSearchParams(location.search).get('room');
    selectRoom(c.rooms[q] ? q : Object.keys(c.rooms)[0]);
  }).catch(function () {
    msg('예약 서버에 연결하지 못했어요. 사이트를 node server.js 로 실행했는지 확인해 주세요.', 'err');
  });

  // ---------- 객실 ----------
  document.querySelectorAll('input[name=room]').forEach(function (r) {
    r.addEventListener('change', function () { if (r.checked) selectRoom(r.value); });
  });
  function selectRoom(id) {
    resetPayment();
    state.room = id;
    var radio = document.querySelector('input[name=room][value="' + id + '"]');
    if (radio) radio.checked = true;
    var room = cfg.rooms[id];
    state.guests = Math.min(state.guests, room.maxGuests);
    $('sum-img').src = THUMB[id] || THUMB['2F'];
    $('sum-title').textContent = room.name;
    history.replaceState(null, '', '?room=' + id);
    fetch('/api/availability?room=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (a) {
      state.taken = new Set(a.taken || []);
      // 이미 고른 날짜가 막혔다면 다시 고르게 합니다
      if (state.checkIn && state.checkOut && nights(state.checkIn, state.checkOut).some(function (n) { return state.taken.has(n); })) {
        state.checkIn = state.checkOut = null;
        msg('그 객실은 고르신 날짜에 이미 예약이 있어요. 날짜를 다시 골라 주세요.');
      }
      renderAll();
    });
    renderAll();
  }

  // ---------- 달력 ----------
  $('cal-prev').addEventListener('click', function () { if (state.monthOffset > 0) { state.monthOffset--; renderCal(); } });
  $('cal-next').addEventListener('click', function () { state.monthOffset++; renderCal(); });

  function renderCal() {
    if (!cfg) return;
    var box = $('cal');
    box.innerHTML = '';
    var today = cfg.today;
    var last = add(today, cfg.bookingWindowDays);
    var base = d(today); base.setUTCDate(1); base.setUTCMonth(base.getUTCMonth() + state.monthOffset);
    var maxOffset = (d(last).getUTCFullYear() - d(today).getUTCFullYear()) * 12 + d(last).getUTCMonth() - d(today).getUTCMonth();
    $('cal-prev').disabled = state.monthOffset === 0;
    $('cal-next').disabled = state.monthOffset >= maxOffset - 1;

    for (var m = 0; m < 2; m++) {
      var first = new Date(base); first.setUTCMonth(base.getUTCMonth() + m);
      var y = first.getUTCFullYear(), mo = first.getUTCMonth();
      var wrap = document.createElement('div'); wrap.className = 'cal-month';
      wrap.innerHTML = '<h3>' + y + '년 ' + (mo + 1) + '월</h3>';
      var grid = document.createElement('div'); grid.className = 'cal-grid';
      DOW.forEach(function (n, i) { var h = document.createElement('div'); h.className = 'dow' + (i === 0 ? ' sun' : ''); h.textContent = n; grid.appendChild(h); });
      for (var i = 0; i < first.getUTCDay(); i++) grid.appendChild(document.createElement('span'));
      var days = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      for (var day = 1; day <= days; day++) grid.appendChild(dayButton(f(new Date(Date.UTC(y, mo, day))), today, last));
      wrap.appendChild(grid); box.appendChild(wrap);
    }
  }

  function dayButton(s, today, last) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'day'; b.textContent = d(s).getUTCDate();
    var taken = state.taken.has(s);
    var choosingOut = state.checkIn && !state.checkOut;
    var disabled = s < today || s > last;
    if (!disabled && choosingOut) {
      // 체크아웃을 고를 때: 체크인 이후, 사이에 막힌 밤이 없고, 최대 박수 이내
      if (s <= state.checkIn) disabled = taken;
      else {
        var ns = nights(state.checkIn, s);
        disabled = ns.some(function (n) { return state.taken.has(n); }) || ns.length > cfg.maxNights;
      }
    } else if (!disabled) {
      disabled = taken;
    }
    if (taken) b.classList.add('taken');
    if (s === today) b.classList.add('today');
    if (s === state.checkIn) b.classList.add('start');
    if (s === state.checkOut) b.classList.add('end');
    if (state.checkIn && state.checkOut && s > state.checkIn && s < state.checkOut) b.classList.add('in-range');
    b.disabled = disabled;
    b.setAttribute('aria-label', pretty(s) + (taken ? ', 예약 마감' : '') + (s === state.checkIn ? ', 체크인' : '') + (s === state.checkOut ? ', 체크아웃' : ''));
    b.addEventListener('click', function () { pick(s); });
    return b;
  }

  function pick(s) {
    resetPayment();
    if (!state.checkIn || state.checkOut || s <= state.checkIn) {
      state.checkIn = s; state.checkOut = null;
    } else {
      state.checkOut = s;
    }
    renderAll();
  }

  // ---------- 인원 ----------
  $('g-minus').addEventListener('click', function () { if (state.guests > 1) { state.guests--; resetPayment(); renderAll(); } });
  $('g-plus').addEventListener('click', function () { if (cfg && state.guests < cfg.rooms[state.room].maxGuests) { state.guests++; resetPayment(); renderAll(); } });
  ['name', 'email', 'phone'].forEach(function (id) { $(id).addEventListener('input', function () { resetPayment(); updateButton(); }); });

  // ---------- 화면 갱신 ----------
  var quoteSeq = 0;
  function renderAll() {
    if (!cfg) return;
    renderCal();
    var room = cfg.rooms[state.room];
    $('guests').textContent = state.guests + '명';
    $('guest-hint').textContent = '최대 ' + room.maxGuests + '명';
    $('g-minus').disabled = state.guests <= 1;
    $('g-plus').disabled = state.guests >= room.maxGuests;
    $('s-in').textContent = state.checkIn ? pretty(state.checkIn) : '—';
    $('s-out').textContent = state.checkOut ? pretty(state.checkOut) : '—';
    $('s-guests').textContent = state.guests + '명';
    $('date-help').textContent = !state.checkIn ? '체크인 날짜를 누르세요.' : !state.checkOut ? '체크아웃 날짜를 누르세요.' : '날짜를 바꾸려면 새 체크인 날짜를 누르세요.';
    $('date-picked').textContent = state.checkIn && state.checkOut ? nights(state.checkIn, state.checkOut).length + '박' : '';

    state.quote = null;
    $('sum-price').innerHTML = '';
    if (state.checkIn && state.checkOut) {
      var seq = ++quoteSeq;
      post('/api/quote', { roomId: state.room, checkIn: state.checkIn, checkOut: state.checkOut, guests: state.guests }).then(function (q) {
        if (seq !== quoteSeq) return;
        state.quote = q; renderPrice(q); updateButton();
      }).catch(function (e) { if (seq === quoteSeq) msg(e.message, 'err'); updateButton(); });
    }
    updateButton();
  }

  function renderPrice(q) {
    var rows = [];
    if (q.weekdayNights) rows.push(['주중 ' + won(q.nightly) + ' × ' + q.weekdayNights + '박', won(q.weekdayNights * q.nightly)]);
    if (q.weekendNights) rows.push(['주말 ' + won(q.weekendNightly) + ' × ' + q.weekendNights + '박', won(q.weekendNights * q.weekendNightly)]);
    rows.push(['청소비', won(q.cleaningFee)]);
    $('sum-price').innerHTML = rows.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') +
      '<div class="total"><dt>합계</dt><dd>' + won(q.total) + '</dd></div>';
  }

  function formOk() {
    var name = $('name').value.trim(), email = $('email').value.trim(), phone = $('phone').value.replace(/[^\d]/g, '');
    return name && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && phone.length >= 9;
  }
  function updateButton() {
    var ready = !!(state.quote && formOk());
    $('go-pay').disabled = !ready;
    if (!state.checkIn || !state.checkOut) $('go-pay').textContent = '날짜를 먼저 골라 주세요';
    else if (!formOk()) $('go-pay').textContent = '예약자 정보를 입력해 주세요';
    else $('go-pay').textContent = state.quote ? won(state.quote.total) + ' 결제 수단 선택하기' : '금액 계산 중…';
  }

  // ---------- 결제 ----------
  function resetPayment() {
    if (!order) return;
    order = null; widgets = null;
    $('pay-area').hidden = true; $('pay-intro').hidden = false;
    $('payment-method').innerHTML = ''; $('agreement').innerHTML = '';
    msg('');
  }

  $('go-pay').addEventListener('click', function () {
    if (!$('guest-form').reportValidity()) return;
    msg('');
    var btn = $('go-pay'); btn.disabled = true; btn.textContent = '날짜를 잡아 두는 중…';
    post('/api/orders', {
      roomId: state.room, checkIn: state.checkIn, checkOut: state.checkOut, guests: state.guests,
      name: $('name').value, email: $('email').value, phone: $('phone').value, request: $('request').value,
    }).then(function (o) {
      order = o;
      $('hold-min').textContent = o.holdMinutes;
      if (cfg.paymentMode === 'mock') return mockPay(o);
      return openWidget(o);
    }).catch(function (e) {
      msg(e.message, 'err');
      // 이미 예약된 날짜였다면 달력을 새로 받아 옵니다
      if (state.room) selectRoom(state.room);
      updateButton();
    });
  });

  function openWidget(o) {
    if (typeof window.TossPayments !== 'function') {
      throw new Error('결제 모듈을 불러오지 못했어요. 광고 차단을 끄거나 잠시 후 다시 시도해 주세요.');
    }
    var toss = window.TossPayments(cfg.tossClientKey);
    widgets = toss.widgets({ customerKey: o.customerKey });
    return widgets.setAmount({ currency: 'KRW', value: o.amount }).then(function () {
      $('pay-intro').hidden = true; $('pay-area').hidden = false;
      return Promise.all([
        widgets.renderPaymentMethods({ selector: '#payment-method', variantKey: 'DEFAULT' }),
        widgets.renderAgreement({ selector: '#agreement', variantKey: 'AGREEMENT' }),
      ]);
    }).then(function () {
      $('pay-now').textContent = won(o.amount) + ' 결제하기';
      msg(o.holdMinutes + '분 안에 결제를 마쳐 주세요. 그동안 이 날짜는 다른 분이 예약할 수 없어요.');
      $('pay-area').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  $('pay-now').addEventListener('click', function () {
    if (!order || !widgets) return;
    var base = location.origin + location.pathname.replace(/booking(\.html)?$/, '');
    widgets.requestPayment({
      orderId: order.orderId,
      orderName: order.orderName,
      successUrl: base + 'success.html',
      failUrl: base + 'fail.html',
      customerEmail: $('email').value.trim(),
      customerName: $('name').value.trim(),
      customerMobilePhone: $('phone').value.replace(/[^\d]/g, ''),
    }).catch(function (e) {
      // 사용자가 결제창을 닫은 경우 등
      if (e && e.code === 'USER_CANCEL') msg('결제를 취소했어요. 다시 결제하기를 누르면 이어서 진행할 수 있어요.');
      else msg((e && e.message) || '결제를 시작하지 못했어요.', 'err');
    });
  });
  $('pay-back').addEventListener('click', function () { resetPayment(); updateButton(); });

  // 로컬 테스트 모드(PAYMENT_MODE=mock): 토스 결제창 없이 성공 페이지로 이동
  function mockPay(o) {
    var base = location.pathname.replace(/booking(\.html)?$/, '');
    location.href = base + 'success.html?paymentKey=mock_' + Date.now() + '&orderId=' + encodeURIComponent(o.orderId) + '&amount=' + o.amount;
  }

  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || '요청을 처리하지 못했어요.'); return j; }); });
  }
})();
