// 메인 페이지: 헤더, 등장 효과, 비포/애프터, 갤러리 라이트박스, 오시는 길 넘기기, 요금 표시
(function () {
  'use strict';

  // 헤더: 히어로를 지나면 배경을 채웁니다
  var header = document.querySelector('.site-header');
  var hero = document.querySelector('.hero');
  function onScroll() {
    var limit = hero ? hero.offsetHeight - 80 : 10;
    header.classList.toggle('solid', window.scrollY > limit);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // 스크롤 등장 효과
  var items = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    items.forEach(function (el) { io.observe(el); });
  } else {
    items.forEach(function (el) { el.classList.add('in'); });
  }

  // 비포/애프터 슬라이더
  var ba = document.getElementById('ba');
  if (ba) {
    var range = ba.querySelector('input[type=range]');
    var set = function () { ba.style.setProperty('--pos', range.value + '%'); };
    range.addEventListener('input', set);
    set();
  }

  // 갤러리 → 라이트박스
  var lb = document.getElementById('lightbox');
  var lbImg = lb.querySelector('img');
  var lastFocus = null;
  function openLb(img) {
    lastFocus = document.activeElement;
    lbImg.src = img.currentSrc || img.src;
    lbImg.alt = img.alt;
    lb.classList.add('open');
    lb.querySelector('button').focus();
  }
  function closeLb() { lb.classList.remove('open'); lbImg.removeAttribute('src'); if (lastFocus) lastFocus.focus(); }
  document.querySelectorAll('.gallery img').forEach(function (img) {
    img.tabIndex = 0;
    img.addEventListener('click', function () { openLb(img); });
    img.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLb(img); } });
  });
  lb.addEventListener('click', function (e) { if (e.target !== lbImg) closeLb(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && lb.classList.contains('open')) closeLb(); });

  // 오시는 길 사진 넘기기
  var steps = document.getElementById('steps');
  document.querySelectorAll('.steps-nav button').forEach(function (b) {
    b.addEventListener('click', function () {
      var card = steps.querySelector('.step');
      var w = card ? card.getBoundingClientRect().width + 14 : 340;
      steps.scrollBy({ left: Number(b.dataset.dir) * w, behavior: 'smooth' });
    });
  });

  // 지도 iframe이 뜨면 안내 문구를 숨깁니다
  var mapFrame = document.querySelector('.map iframe');
  if (mapFrame) mapFrame.addEventListener('load', function () {
    var fb = document.querySelector('.map-fallback'); if (fb) fb.style.display = 'none';
  });

  // 서버 설정에서 요금·인원을 가져와 표시합니다 (config.json 한 곳만 고치면 됩니다)
  var won = function (n) { return '₩' + Number(n).toLocaleString('ko-KR'); };
  fetch('/api/config').then(function (r) { return r.ok ? r.json() : null; }).then(function (cfg) {
    if (!cfg) return;
    document.querySelectorAll('.room[data-room]').forEach(function (el) {
      var room = cfg.rooms[el.dataset.room];
      if (!room) return;
      el.querySelector('[data-field=price]').textContent = won(Math.min(room.nightly, room.weekendNightly));
      el.querySelector('[data-field=maxGuests]').textContent = room.maxGuests;
      if (room.summary) el.querySelector('[data-field=summary]').textContent = room.summary;
    });
    document.querySelectorAll('[data-cfg]').forEach(function (el) { if (cfg[el.dataset.cfg]) el.textContent = cfg[el.dataset.cfg]; });
  }).catch(function () { /* 서버 없이 열어도 페이지는 그대로 보입니다 */ });
})();
