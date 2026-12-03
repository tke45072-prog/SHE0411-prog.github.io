(function () {
  'use strict';

  const { FACTIONS, RARITIES, getAlbums, buildScrawled8AM, extractCoverColor } = window.PackData;
  const { createTearController } = window.PackTear;

  const STORAGE_KEY = 'top10_album_pack_v1';
  const ALBUMS = getAlbums();

  const $ = sel => document.querySelector(sel);
  const stageEl = $('#stage');
  const bgA = $('#bgA');
  const bgB = $('#bgB');
  const progEl = $('#prog');
  const countEl = $('#count');
  const packEl = $('#pack');
  const ptopEl = $('#ptop');
  const ptopCurlEl = $('#ptopCurl');
  const foilSheenEl = $('#foilSheen');
  const seamEl = $('#seam');
  const seamLiningEl = $('#seamLining');
  const packSigEl = $('#packSig');
  const raysEl = $('#rays');
  const pglowEl = $('#pglow');
  const flashEl = $('#flash');
  const ring1El = $('#ring1');
  const ring2El = $('#ring2');
  const fxCanvas = $('#fx');
  const washEl = $('#wash');
  const cardsBox = $('#cards');
  const tierEl = $('#tier');
  const tipEl = $('#tip');
  const slideEl = $('#slide');
  const knobEl = $('#knob');
  const sfillEl = $('#sfill');
  const ctlEl = $('#ctl');
  const drawBtn = $('#draw');
  const gyroBtn = $('#gyroBtn');
  const savePosterBtn = $('#savePosterBtn');
  const resetBtn = $('#reset');
  const posterModal = $('#posterModal');
  const posterImg = $('#posterImg');
  const posterDownload = $('#posterDownload');
  const posterClose = $('#posterClose');

  // 注入卡包正面潦草 8AM
  packSigEl.innerHTML = buildScrawled8AM('pack');

  // 生成顶部 10 格进度条
  for (let i = 0; i < 10; i++) {
    progEl.appendChild(document.createElement('i'));
  }

  // ===== 震动工具 =====
  function vibrate(pattern) {
    if (navigator && typeof navigator.vibrate === 'function') {
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      try {
        navigator.vibrate(pattern);
      } catch (_) {}
    }
  }

  // ===== 背景丝滑双层切换（~1.55s） =====
  const bgs = [bgA, bgB];
  let bgi = 0;
  let bgNow = null;

  function shadeHex(hex) {
    const clean = (hex || '#202028').replace('#', '');
    const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
    if (Number.isNaN(n)) return 'rgb(14,14,18)';
    return `rgb(${((n >> 16) * 0.32) | 0}, ${(((n >> 8) & 255) * 0.32) | 0}, ${((n & 255) * 0.32) | 0})`;
  }

  function setBg(colorHex) {
    if (colorHex === bgNow) return;
    bgNow = colorHex;
    const next = bgs[1 - bgi];
    next.style.background = colorHex
      ? `radial-gradient(ellipse at 50% 38%, ${colorHex}, ${shadeHex(colorHex)} 85%)`
      : '#0d0d10';
    next.classList.add('on');
    bgs[bgi].classList.remove('on');
    bgi = 1 - bgi;
  }

  // 预提取封面主色（异步自动更新，失败则保留预设主色）
  const albumColors = ALBUMS.map(a => a.color || '#2a2228');
  ALBUMS.forEach((a, idx) => {
    const pre = new Image();
    pre.decoding = 'async';
    pre.src = a.art;
    extractCoverColor(a.thumb || a.art, a.color).then(col => {
      if (col) albumColors[idx] = col;
    });
  });

  // ===== 状态持久化（只进不退） =====
  let state = { round: 0, drawn: false, deck: [], step: 0 };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.drawn && Array.isArray(parsed.deck) && parsed.deck.length === 10) {
          state = {
            round: parsed.round | 0,
            drawn: true,
            deck: parsed.deck,
            step: Math.max(0, Math.min(20, parsed.step | 0))
          };
        }
      }
    } catch (_) {}
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  // ===== 稀有度抽取 + 保底 + 压轴排序 =====
  const TIER_ORDER = ['common', 'gold', 'plat', 'holo'];

  function rollDeck() {
    const deck = [];
    let anyRare = false;
    for (let i = 0; i < 10; i++) {
      const x = Math.random() * 100;
      const r = x < 3 ? 'holo' : x < 15 ? 'plat' : x < 40 ? 'gold' : 'common';
      if (r !== 'common') anyRare = true;
      deck.push({
        ai: i,
        r,
        s: 1 + Math.floor(Math.random() * 99)
      });
    }
    if (!anyRare) {
      deck[Math.floor(Math.random() * 10)].r = 'gold';
    }
    // 找到本包最高稀有度的卡，安排到最后一张（索引 9）压轴，把开包期待感拉满全程
    let bestIdx = 0;
    let bestRank = -1;
    for (let i = 0; i < deck.length; i++) {
      const rank = TIER_ORDER.indexOf(deck[i].r);
      if (rank >= bestRank) {
        bestRank = rank;
        bestIdx = i;
      }
    }
    if (bestIdx !== 9) {
      const tmp = deck[9];
      deck[9] = deck[bestIdx];
      deck[bestIdx] = tmp;
    }
    return deck;
  }

  function bestTier() {
    return state.deck.reduce(
      (max, d) => (TIER_ORDER.indexOf(d.r) > TIER_ORDER.indexOf(max) ? d.r : max),
      'common'
    );
  }

  const cur = () => Math.floor(state.step / 2);
  const isOpen = i => i < cur() || (i === cur() && state.step % 2 === 1);
  const isDone = () => state.step >= 20;

  // ===== 卡牌构建 =====
  let cardEls = [];
  let focusIdx = -1;
  let busy = false;

  function escapeHTML(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function formatVName(name) {
    const isCJK = /[\u4e00-\u9fff]/.test(name);
    const text = isCJK ? name.trim() : name.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const len = text.length;
    const sizeClass = len > 13 ? ' xs' : len > 9 ? ' sm' : '';
    return { text: escapeHTML(text), sizeClass };
  }

  function buildFaceHTML(album, cardInfo) {
    const fac = FACTIONS[album.genre] || FACTIONS.POP;
    const rar = RARITIES[cardInfo.r] || RARITIES.common;
    const vn = formatVName(album.name);
    const hasLyrics = Array.isArray(album.lyr) && album.lyr.length > 0;
    const lyricHTML = hasLyrics
      ? `<p>${album.lyr.slice(0, 2).map(l => `<span>${escapeHTML(l)}</span>`).join('')}</p>`
      : '';
    const songTitle = album.song ? `<h4>♪ ${escapeHTML(album.song)}</h4>` : '';
    const serialHTML =
      cardInfo.r === 'holo'
        ? `<div class="serial">${String(cardInfo.s).padStart(2, '0')}/99</div>`
        : '';

    return (
      `<div class="slab" style="--rim:${rar.rim};--rimtxt:${rar.txt};--fac:${fac.c}">` +
      `<div class="inner">` +
      `<img src="${album.art}" alt="${escapeHTML(album.name)}" draggable="false" decoding="async">` +
      `<div class="holo"></div>` +
      `<div class="glare"></div>` +
      `<div class="badge">${fac.n}<small>阵营</small></div>` +
      `<div class="vname${vn.sizeClass}">${vn.text}</div>` +
      serialHTML +
      `<div class="skill">` +
      songTitle +
      lyricHTML +
      `<div class="meta"><span>${escapeHTML(album.artist)}</span><span>发行 ${escapeHTML(
        (album.date || '').replace(/-/g, '.')
      )}</span></div>` +
      `</div></div></div>`
    );
  }

  function buildBackHTML() {
    return (
      `<div class="slab">` +
      `<div class="inner">` +
      `<div class="ba-sig">${buildScrawled8AM('back')}</div>` +
      `<div class="backglow"></div>` +
      `<div class="glare"></div>` +
      `</div></div>`
    );
  }

  function makeCard(cardInfo, idx) {
    const album = ALBUMS[cardInfo.ai ?? idx];
    const rar = RARITIES[cardInfo.r] || RARITIES.common;
    const el = document.createElement('div');
    el.className = 'c';
    el.dataset.rar = cardInfo.r;
    el.style.setProperty('--glow', rar.glow);
    el.innerHTML =
      `<div class="tiltbox"><div class="fl">` +
      `<div class="fa" style="visibility:hidden">${buildFaceHTML(album, cardInfo)}</div>` +
      `<div class="ba">${buildBackHTML()}</div>` +
      `</div></div><div class="dim"></div>`;

    return {
      idx,
      ai: cardInfo.ai ?? idx,
      c: el,
      tiltbox: el.querySelector('.tiltbox'),
      fl: el.querySelector('.fl'),
      fa: el.querySelector('.fa'),
      ba: el.querySelector('.ba'),
      holo: el.querySelector('.holo'),
      glares: el.querySelectorAll('.glare'),
      dim: el.querySelector('.dim'),
      ang: 0
    };
  }

  // ===== 翻面动画：JS 逐帧转，过 90° 手动切正反面；停在正面清掉 3D 变换保清晰 =====
  function paintFlip(entry, deg) {
    entry.ang = deg;
    if (deg >= 180) {
      entry.fl.style.transform = 'none';
      entry.fa.style.transform = 'none';
      entry.fa.style.visibility = 'visible';
      entry.ba.style.visibility = 'hidden';
      entry.c.classList.remove('flipping');
      return;
    }
    if (deg <= 0) {
      entry.fl.style.transform = 'none';
      entry.fa.style.visibility = 'hidden';
      entry.ba.style.visibility = 'visible';
      entry.c.classList.remove('flipping');
      return;
    }
    const showBack = deg < 90;
    entry.fl.style.transform = `perspective(960px) rotateY(${deg.toFixed(2)}deg)`;
    entry.fa.style.transform = 'rotateY(180deg)';
    entry.fa.style.visibility = showBack ? 'hidden' : 'visible';
    entry.ba.style.visibility = showBack ? 'visible' : 'hidden';
  }

  function spinFlip(entry, duration, cb) {
    entry.c.classList.add('flipping');
    const t0 = performance.now();
    const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    function step(now) {
      const t = Math.min(1, (now - t0) / duration);
      paintFlip(entry, t >= 1 ? 180 : 180 * ease(t));
      if (t < 1) {
        requestAnimationFrame(step);
      } else {
        cb && cb();
      }
    }
    requestAnimationFrame(step);
  }

  // ===== 响应式坐标计算（适配 iPhone SE / iPhone 15 / Pro Max） =====
  function getTrayPos(i) {
    const stW = stageEl.clientWidth || 370;
    const stH = stageEl.clientHeight || 640;
    const stepX = Math.min(34, (stW - 52) / 9.5);
    const trayY = Math.round(stH * 0.455);
    return `translate3d(${((i - 4.5) * stepX).toFixed(1)}px, ${trayY}px, 0) scale(0.185)`;
  }

  function getFanPos(i) {
    const stW = stageEl.clientWidth || 370;
    const stH = stageEl.clientHeight || 640;
    const row = i < 5 ? 0 : 1;
    const col = i % 5;
    const spreadX = Math.min(68, (stW - 96) / 4.2);
    const rowOffset = Math.min(92, stH * 0.145);
    const x = (col - 2) * spreadX;
    const y = (row ? rowOffset - 8 : -rowOffset) + Math.abs(col - 2) * 8;
    const rot = (col - 2) * 5;
    const sc = stW < 360 ? 0.32 : 0.355;
    return `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rot}deg) scale(${sc})`;
  }

  function getActiveTiltCard() {
    if (!state.drawn || busy) return null;
    if (isDone()) {
      return focusIdx >= 0 ? cardEls[focusIdx] : null;
    }
    const k0 = cur();
    return cardEls[k0] || null;
  }

  function resetAllTilt() {
    cardEls.forEach(e => {
      e.c.classList.remove('tilting');
      e.tiltbox.style.transform = 'none';
      if (e.holo) e.holo.style.transform = '';
      e.glares.forEach(gl => (gl.style.transform = 'none'));
    });
  }

  function layout() {
    const k0 = cur();
    resetAllTilt();
    cardEls.forEach((e, i) => {
      let tf;
      let z;
      let dim = 0;
      let op = 1;
      if (isDone()) {
        if (focusIdx === i) {
          tf = 'none';
          z = 90;
        } else {
          tf = getFanPos(i);
          z = i < 5 ? 20 + i : 30 + i;
          dim = focusIdx >= 0 ? 0.48 : 0;
        }
      } else if (i < k0) {
        tf = getTrayPos(i);
        z = 10 + i;
      } else {
        const k = i - k0;
        if (k === 0) {
          tf = 'none';
          z = 50;
        } else {
          const kk = Math.min(k, 4);
          tf = `translate3d(0, ${-kk * 13}px, 0) scale(${(1 - kk * 0.06).toFixed(3)})`;
          z = 50 - k;
          dim = Math.min(0.76, kk * 0.2);
          if (k > 4) op = 0;
        }
      }
      e.c.style.transform = tf;
      e.c.style.zIndex = String(z);
      e.c.style.opacity = String(op);
      e.dim.style.opacity = String(dim);
      e.c.classList.toggle('peek', !isDone() && i === k0 && !isOpen(i) && state.deck[i].r !== 'common');
    });

    const bars = progEl.children;
    for (let i = 0; i < bars.length; i++) {
      bars[i].classList.toggle('f', isOpen(i));
    }
    progEl.classList.toggle('on', state.drawn);
    countEl.textContent = state.drawn ? `${Math.min(10, cur() + (state.step % 2))} / 10` : '';

    const showTierIdx = !isDone() && isOpen(k0) ? k0 : isDone() && focusIdx >= 0 ? focusIdx : -1;
    if (showTierIdx >= 0) {
      const rInfo = RARITIES[state.deck[showTierIdx].r];
      tierEl.style.setProperty('--t', rInfo.txt);
      tierEl.textContent = rInfo.n;
      tierEl.classList.add('on');
    } else {
      tierEl.classList.remove('on');
    }

    if (!state.drawn) {
      tipEl.textContent = '向右滑动或轻点下方滑块撕开卡包';
      tipEl.classList.remove('fan-pos');
    } else if (isDone()) {
      tipEl.textContent = focusIdx >= 0 ? '轻拖看立体反光 · 点空白放回全家福' : '点任意一张看大图 · 可保存纪念全家福';
      tipEl.classList.toggle('fan-pos', focusIdx < 0);
    } else if (isOpen(k0)) {
      tipEl.textContent = k0 < 9 ? '轻拖看立体扫光 · 点一下看下一张' : '轻拖看立体扫光 · 点一下看全家福';
      tipEl.classList.remove('fan-pos');
    } else {
      tipEl.textContent = '点屏幕任意位置翻开';
      tipEl.classList.remove('fan-pos');
    }

    slideEl.hidden = state.drawn;
    ctlEl.hidden = !state.drawn;

    const showGyro = state.drawn && (!isDone() || focusIdx >= 0);
    gyroBtn.hidden = !showGyro;
    savePosterBtn.hidden = !isDone();

    if (!state.drawn) {
      drawBtn.textContent = '拆开卡包';
      drawBtn.disabled = false;
    } else if (!isDone()) {
      drawBtn.textContent = '跳过，全部翻开';
      drawBtn.disabled = false;
    } else {
      drawBtn.textContent = '这包已开完';
      drawBtn.disabled = true;
    }
  }

  function currentBgColor() {
    if (!state.drawn) return null;
    if (isDone()) {
      const idx = focusIdx >= 0 ? focusIdx : 9;
      return albumColors[state.deck[idx].ai ?? idx];
    }
    const k0 = cur();
    const openIdx = isOpen(k0) ? k0 : k0 - 1;
    if (openIdx < 0) return null;
    return albumColors[state.deck[openIdx].ai ?? openIdx];
  }

  function tapCard(idx) {
    if (busy || !state.drawn) return;
    if (isDone()) {
      focusIdx = focusIdx === idx ? -1 : idx;
      vibrate(8);
      layout();
      setBg(currentBgColor());
      return;
    }
    if (idx !== cur()) return;
    const entry = cardEls[idx];
    if (!isOpen(idx)) {
      busy = true;
      state.step++;
      saveState();
      entry.c.classList.remove('peek');
      const r = state.deck[idx].r;
      vibrate(r === 'common' ? 10 : [12, 24, 18]);
      spinFlip(entry, 960, () => {
        busy = false;
      });
      setBg(albumColors[entry.ai]);
      setTimeout(layout, 480);
    } else {
      state.step++;
      saveState();
      busy = true;
      vibrate(8);
      entry.c.classList.add('moving');
      layout();
      setTimeout(() => {
        entry.c.classList.remove('moving');
        busy = false;
      }, 460);
      if (isDone()) setBg(currentBgColor());
    }
  }

  // ===== 手机倾斜（陀螺仪） + 手指微拖立体感（与点击切卡防误触分离） =====
  let tiltFrame = 0;
  let tiltTargetX = 0;
  let tiltTargetY = 0;
  let tiltActive = false;
  let tiltAppliedX = 0;
  let tiltAppliedY = 0;
  let pointerState = null;

  function applyTiltFrame() {
    tiltFrame = 0;
    const active = getActiveTiltCard();
    if (!active) return;

    const x = tiltTargetX;
    const y = tiltTargetY;
    active.c.classList.toggle('tilting', tiltActive);

    if (x === tiltAppliedX && y === tiltAppliedY && (x !== 0 || y !== 0)) return;
    tiltAppliedX = x;
    tiltAppliedY = y;

    if (Math.abs(x) < 0.004 && Math.abs(y) < 0.004 && !tiltActive) {
      // 静止时清掉 3D 变换，确保 iOS 按原分辨率清晰绘制封面
      active.tiltbox.style.transform = 'none';
      if (active.holo) active.holo.style.transform = '';
      active.glares.forEach(gl => (gl.style.transform = 'none'));
      return;
    }

    active.tiltbox.style.transform = `perspective(960px) rotateY(${(x * 20).toFixed(2)}deg) rotateX(${(-y * 16).toFixed(2)}deg)`;
    const glareTf = `translate3d(${(x * 92).toFixed(1)}px, ${(y * 124).toFixed(1)}px, 0)`;
    active.glares.forEach(gl => (gl.style.transform = glareTf));
    if (active.holo) {
      active.holo.style.transform = `translate3d(${(-x * 76).toFixed(1)}px, ${(-y * 110).toFixed(1)}px, 0)`;
    }
  }

  function queueTilt(x, y, active) {
    tiltTargetX = Math.max(-1, Math.min(1, x));
    tiltTargetY = Math.max(-1, Math.min(1, y));
    tiltActive = active;
    if (!tiltFrame) tiltFrame = requestAnimationFrame(applyTiltFrame);
  }

  stageEl.addEventListener('pointerdown', ev => {
    if (!state.drawn || busy || !ev.isPrimary || ev.button !== 0) return;
    const hitCard = ev.target.closest('.c');
    const hitIdx = hitCard ? cardEls.findIndex(e => e.c === hitCard) : -1;
    pointerState = {
      id: ev.pointerId,
      x: ev.clientX,
      y: ev.clientY,
      hitIdx,
      dragged: false
    };
    try {
      stageEl.setPointerCapture(ev.pointerId);
    } catch (_) {}
  });

  stageEl.addEventListener('pointermove', ev => {
    if (!pointerState || ev.pointerId !== pointerState.id) return;
    const dx = ev.clientX - pointerState.x;
    const dy = ev.clientY - pointerState.y;
    if (Math.hypot(dx, dy) > 8) {
      pointerState.dragged = true;
    }
    if (pointerState.dragged && getActiveTiltCard()) {
      queueTilt(dx / 115, dy / 145, true);
    }
  });

  function finishStagePointer(ev, cancelled) {
    if (!pointerState || ev.pointerId !== pointerState.id) return;
    const ps = pointerState;
    pointerState = null;
    if (stageEl.hasPointerCapture(ps.id)) stageEl.releasePointerCapture(ps.id);

    if (ps.dragged) {
      queueTilt(0, 0, false);
      return;
    }
    if (cancelled) return;

    if (isDone()) {
      if (ps.hitIdx >= 0) {
        tapCard(ps.hitIdx);
      } else if (focusIdx >= 0) {
        focusIdx = -1;
        layout();
        setBg(currentBgColor());
      }
    } else if (state.drawn) {
      tapCard(cur());
    }
  }

  stageEl.addEventListener('pointerup', ev => finishStagePointer(ev, false));
  stageEl.addEventListener('pointercancel', ev => finishStagePointer(ev, true));

  // 陀螺仪监听
  let gyroOn = false;
  function onDeviceOrientation(ev) {
    if (pointerState || document.hidden || !getActiveTiltCard()) return;
    if (!Number.isFinite(ev.gamma) || !Number.isFinite(ev.beta)) return;
    queueTilt(ev.gamma / 28, (ev.beta - 46) / 28, true);
  }

  gyroBtn.addEventListener('click', async () => {
    if (gyroOn) {
      window.removeEventListener('deviceorientation', onDeviceOrientation);
      gyroOn = false;
      gyroBtn.classList.remove('on');
      gyroBtn.textContent = '开启倾斜';
      queueTilt(0, 0, false);
      return;
    }
    try {
      const DO = window.DeviceOrientationEvent;
      if (!DO || window.isSecureContext === false) throw new Error('unavailable');
      if (typeof DO.requestPermission === 'function') {
        const res = await DO.requestPermission();
        if (res !== 'granted') throw new Error('denied');
      }
      window.addEventListener('deviceorientation', onDeviceOrientation);
      gyroOn = true;
      gyroBtn.classList.add('on');
      gyroBtn.textContent = '倾斜已开';
    } catch (_) {
      gyroBtn.textContent = '手指拖卡即可';
      setTimeout(() => {
        if (!gyroOn) gyroBtn.textContent = '开启倾斜';
      }, 1800);
    }
  });

  // ===== 蓄力 & 炸裂特效（严格遵循性能红线） =====
  let chargeFrame = 0;
  let particleFrame = 0;
  let burstEndTimer = 0;

  const RAY_CACHE = {};
  function getRayImg(rgb) {
    if (RAY_CACHE[rgb]) return RAY_CACHE[rgb];
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(256, 256, 0, 256, 256, 256);
    gr.addColorStop(0, `rgba(${rgb}, 0.9)`);
    gr.addColorStop(0.25, `rgba(${rgb}, 0.45)`);
    gr.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = gr;
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + (i % 3) * 0.05;
      const w = 0.035 + (i % 4) * 0.018;
      g.beginPath();
      g.moveTo(256, 256);
      g.arc(256, 256, 256, a - w, a + w);
      g.closePath();
      g.fill();
    }
    return (RAY_CACHE[rgb] = c.toDataURL());
  }
  setTimeout(() => {
    Object.values(RARITIES).forEach(r => getRayImg(r.burst));
  }, 300);

  function clearBurst() {
    cancelAnimationFrame(chargeFrame);
    cancelAnimationFrame(particleFrame);
    clearTimeout(burstEndTimer);
    chargeFrame = 0;
    particleFrame = 0;
    fxCanvas.hidden = true;
    packEl.style.transform = '';
    pglowEl.className = 'pglow';
    pglowEl.style.opacity = '';
    pglowEl.style.transform = '';
    raysEl.className = 'rays';
    washEl.className = 'wash';
    flashEl.className = 'flash';
    ring1El.className = 'ring';
    ring2El.className = 'ring r2';
    cardsBox.classList.remove('quake');
  }

  function launchBurstParticles(rgb, isHolo, W, H) {
    fxCanvas.width = W;
    fxCanvas.height = H;
    const g = fxCanvas.getContext('2d');
    if (!g) return;
    fxCanvas.hidden = false;
    g.lineCap = 'round';
    const cy = H * 0.45;
    const pieces = [];
    const rainbow = ['255,95,176', '255,216,77', '93,255,192', '89,168,255', '210,123,255'];

    for (let i = 0; i < 104; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 4 + Math.random() * 15;
      const foil = i < 46;
      const wrapper = i < 8;
      const col = wrapper
        ? '255,209,108'
        : isHolo && Math.random() < 0.72
          ? rainbow[i % 5]
          : Math.random() < 0.35
            ? '255,255,255'
            : rgb;
      pieces.push({
        x: W / 2 + (Math.random() - 0.5) * 60,
        y: cy + (Math.random() - 0.5) * 76,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 3,
        size: wrapper ? 9 + Math.random() * 7 : foil ? 3 + Math.random() * 4.8 : 1.1 + Math.random() * 1.9,
        rotation: Math.random() * 6,
        turn: (Math.random() - 0.5) * 0.48,
        foil,
        wrapper,
        color: `rgb(${col})`,
        life: 1,
        decay: 0.009 + Math.random() * 0.014
      });
    }

    let last = performance.now() - 24;
    function step(now) {
      if (now - last < 24) {
        particleFrame = requestAnimationFrame(step);
        return;
      }
      const dt = Math.min(2.4, Math.max(0.5, (now - last) / 16.67));
      const drag = Math.pow(0.965, dt);
      last = now;
      g.clearRect(0, 0, W, H);
      let alive = false;
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        p.life -= p.decay * dt;
        if (p.life <= 0) continue;
        alive = true;
        p.vx *= drag;
        p.vy = p.vy * drag + 0.28 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rotation += p.turn * dt;
        g.globalAlpha = p.life;
        if (p.foil) {
          const r = p.size;
          const w = r * (0.2 + 0.8 * Math.abs(Math.cos(p.rotation * 2)));
          g.save();
          g.translate(p.x, p.y);
          g.rotate(p.rotation);
          g.fillStyle = p.color;
          if (p.wrapper) {
            g.beginPath();
            g.moveTo(-w, -r * 0.6);
            g.lineTo(w, -r * 0.8);
            g.lineTo(w * 0.75, r * 0.65);
            g.lineTo(-w * 0.5, r * 0.35);
            g.closePath();
            g.fill();
          } else {
            g.fillRect(-w, -r * 0.6, w * 2, r * 1.2);
          }
          g.restore();
        } else {
          const tail = 2.2 * p.life;
          g.strokeStyle = p.color;
          g.lineWidth = p.size;
          g.beginPath();
          g.moveTo(p.x - p.vx * tail, p.y - p.vy * tail);
          g.lineTo(p.x, p.y);
          g.stroke();
        }
      }
      g.globalAlpha = 1;
      if (alive) {
        particleFrame = requestAnimationFrame(step);
      } else {
        particleFrame = 0;
        fxCanvas.hidden = true;
      }
    }
    particleFrame = requestAnimationFrame(step);
  }

  function startChargeAndBurst() {
    if (state.drawn) {
      skipAll();
      return;
    }
    tearCtrl.stopCrumbs();
    const W = stageEl.clientWidth || 370;
    const H = stageEl.clientHeight || 640;

    state.deck = rollDeck();
    state.step = 0;
    state.drawn = true;
    saveState();

    drawBtn.disabled = true;
    drawBtn.textContent = '开包中…';
    tipEl.textContent = '';
    slideEl.hidden = true;
    ctlEl.hidden = false;
    busy = true;

    const bt = bestTier();
    const rgb = RARITIES[bt].burst;

    packEl.className = 'pack charging';
    pglowEl.className = 'pglow charging';
    pglowEl.style.background = `radial-gradient(closest-side, rgba(${rgb}, 0.88), rgba(${rgb}, 0.36) 55%, rgba(${rgb}, 0))`;
    ring2El.style.setProperty('--burst-color', rgb);
    raysEl.style.backgroundImage = `url(${getRayImg(rgb)})`;
    raysEl.className = 'rays charge';

    cardEls = [];
    cardsBox.replaceChildren();

    const CHARGE_MS = 1150;
    const t0 = performance.now();

    function chargeTick(now) {
      const t = Math.min(1, (now - t0) / CHARGE_MS);
      const amp = 1 + t * t * 9.5;
      const x = (Math.random() - 0.5) * amp;
      const y = (Math.random() - 0.5) * amp * 0.6;
      const r = (Math.random() - 0.5) * amp * 0.7;

      // 在蓄力阶段分帧预建 10 张卡，避免炸裂瞬间卡顿
      if (cardEls.length < state.deck.length) {
        const idx = cardEls.length;
        const entry = makeCard(state.deck[idx], idx);
        entry.c.classList.add('nt');
        entry.c.style.transform = 'translate3d(0, 0, 0) scale(0.2)';
        entry.c.style.opacity = '0';
        cardEls.push(entry);
        cardsBox.appendChild(entry.c);
      }

      packEl.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${r.toFixed(2)}deg) scale(${(1 + t * 0.13).toFixed(3)})`;
      pglowEl.style.opacity = String((t * t).toFixed(3));
      pglowEl.style.transform = `scale(${(0.7 + t * 0.52).toFixed(3)})`;

      if (t < 1 || cardEls.length < state.deck.length) {
        chargeFrame = requestAnimationFrame(chargeTick);
      } else {
        chargeFrame = 0;
        triggerExplosion();
      }
    }
    chargeFrame = requestAnimationFrame(chargeTick);

    function triggerExplosion() {
      vibrate([22, 30, 34]);
      packEl.style.transform = '';
      pglowEl.className = 'pglow fade';
      pglowEl.style.opacity = '0';
      pglowEl.style.transform = 'scale(2)';
      packEl.className = 'pack boom';
      washEl.className = 'wash go';
      flashEl.className = 'flash go';
      ring1El.className = 'ring go';
      ring2El.className = 'ring r2 go';
      raysEl.className = 'rays burst';
      cardsBox.classList.add('quake');

      launchBurstParticles(rgb, bt === 'holo', W, H);
      setTimeout(() => {
        packEl.className = 'pack gone';
      }, 370);
      burstEndTimer = setTimeout(clearBurst, 2250);

      // 10 张卡从爆点转着飞出，落成正中景深一摞
      cardEls
        .slice()
        .reverse()
        .forEach((entry, j) => {
          const i = 9 - j;
          const k = Math.min(i, 4);
          setTimeout(() => {
            const ang = (Math.random() - 0.5) * 2.6;
            const dist = 148 + Math.random() * 88;
            entry.c.classList.add('moving');
            entry.c.style.transition = 'transform 0.42s cubic-bezier(0.15, 0.8, 0.35, 1), opacity 0.2s ease';
            entry.c.classList.remove('nt');
            entry.c.style.opacity = i > 4 ? '0.9' : '1';
            entry.c.style.zIndex = String(50 - i);
            entry.c.style.transform = `translate3d(${(Math.sin(ang) * dist).toFixed(1)}px, ${(-Math.cos(ang) * dist * 0.6).toFixed(1)}px, 0) scale(0.42) rotate(${((Math.random() - 0.5) * 520).toFixed(1)}deg)`;

            setTimeout(() => {
              entry.c.style.transition = 'transform 0.76s cubic-bezier(0.2, 0.9, 0.25, 1.04), opacity 0.4s ease';
              entry.c.style.transform = i === 0 ? 'none' : `translate3d(0, ${-k * 13}px, 0) scale(${(1 - k * 0.06).toFixed(3)})`;
              entry.dim.style.opacity = String(Math.min(0.76, k * 0.2));
              if (i > 4) entry.c.style.opacity = '0';
            }, 430);
          }, 90 + j * 55);
        });

      setTimeout(() => {
        cardEls.forEach(entry => {
          entry.c.style.transition = '';
          entry.c.classList.remove('moving');
        });
        busy = false;
        layout();
      }, 90 + 10 * 55 + 430 + 840);
    }
  }

  function skipAll() {
    if (busy || !state.drawn || isDone()) return;
    busy = true;
    const stepNext = () => {
      if (isDone()) {
        layout();
        setBg(currentBgColor());
        busy = false;
        saveState();
        return;
      }
      const i = cur();
      if (!isOpen(i)) {
        state.step++;
        spinFlip(cardEls[i], 500);
        setBg(albumColors[cardEls[i].ai]);
      } else {
        state.step++;
      }
      layout();
      setTimeout(stepNext, isOpen(cur()) ? 380 : 240);
    };
    stepNext();
  }

  // ===== 本地合成高清全家福海报（纯前端 Canvas，不上传服务器） =====
  function loadCorsImage(url) {
    return new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => resolve(null), 3500);
      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = url;
    });
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  async function generateFanPoster() {
    savePosterBtn.disabled = true;
    savePosterBtn.textContent = '生成中…';
    try {
      const W = 1080;
      const H = 1920;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');

      const baseColor = currentBgColor() || '#1c2432';
      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.36, 60, W * 0.5, H * 0.5, H * 0.72);
      bgGrad.addColorStop(0, baseColor);
      bgGrad.addColorStop(1, '#09090d');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // 顶部标题
      ctx.fillStyle = 'rgba(255,255,255,0.48)';
      ctx.font = '700 24px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('8AM · ANNUAL TOP 10 ALBUM PACK', W / 2, 148);

      ctx.fillStyle = '#f5d472';
      ctx.font = '800 54px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText('我的年度十佳专辑卡包', W / 2, 224);

      // 预加载 10 张封面
      const imgs = await Promise.all(
        state.deck.map((d, i) => {
          const a = ALBUMS[d.ai ?? i];
          return loadCorsImage(a.thumb || a.art);
        })
      );

      // 两排 5+5 扇形排布
      const cardW = 196;
      const cardH = 294;
      for (let i = 0; i < 10; i++) {
        const d = state.deck[i];
        const a = ALBUMS[d.ai ?? i];
        const rar = RARITIES[d.r] || RARITIES.common;
        const fac = FACTIONS[a.genre] || FACTIONS.POP;
        const row = i < 5 ? 0 : 1;
        const col = i % 5;
        const cx = W / 2 + (col - 2) * 194;
        const cy = (row === 0 ? 730 : 1220) + Math.abs(col - 2) * 24;
        const rot = ((col - 2) * 5.2 * Math.PI) / 180;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);

        // 亚克力外壳阴影与半透边
        ctx.shadowColor = 'rgba(0,0,0,0.68)';
        ctx.shadowBlur = 32;
        ctx.shadowOffsetY = 18;
        roundRectPath(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 16);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = 2;
        ctx.strokeStyle = d.r === 'plat' ? 'rgba(205,235,255,0.75)' : 'rgba(255,255,255,0.48)';
        ctx.stroke();

        // 内框封面
        const pad = 10;
        const iw = cardW - pad * 2;
        const ih = cardH - pad * 2;
        ctx.save();
        roundRectPath(ctx, -iw / 2, -ih / 2, iw, ih, 9);
        ctx.clip();
        const img = imgs[i];
        if (img) {
          const s = Math.max(iw / img.width, ih / img.height);
          ctx.drawImage(img, (-img.width * s) / 2, (-img.height * s) / 2, img.width * s, img.height * s);
        } else {
          ctx.fillStyle = albumColors[d.ai ?? i] || '#22222c';
          ctx.fillRect(-iw / 2, -ih / 2, iw, ih);
        }
        // 渐变压暗
        const ov = ctx.createLinearGradient(0, -ih / 2, 0, ih / 2);
        ov.addColorStop(0, 'rgba(0,0,0,0.34)');
        ov.addColorStop(0.5, 'rgba(0,0,0,0)');
        ov.addColorStop(1, 'rgba(0,0,0,0.88)');
        ctx.fillStyle = ov;
        ctx.fillRect(-iw / 2, -ih / 2, iw, ih);

        // 镭射微光叠加
        if (d.r === 'holo') {
          const hg = ctx.createLinearGradient(-iw / 2, -ih / 2, iw / 2, ih / 2);
          hg.addColorStop(0.15, 'rgba(255,0,140,0.22)');
          hg.addColorStop(0.5, 'rgba(0,255,170,0.18)');
          hg.addColorStop(0.85, 'rgba(0,145,255,0.24)');
          ctx.fillStyle = hg;
          ctx.fillRect(-iw / 2, -ih / 2, iw, ih);
        }

        // 左上角流派圆徽
        ctx.beginPath();
        ctx.arc(-iw / 2 + 24, -ih / 2 + 24, 16, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,0.78)';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = fac.c;
        ctx.stroke();

        // 底部歌名与歌手
        ctx.fillStyle = 'rgba(12,10,9,0.8)';
        roundRectPath(ctx, -iw / 2 + 7, ih / 2 - 58, iw - 14, 50, 6);
        ctx.fill();
        ctx.strokeStyle = rar.rim;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.fillStyle = rar.txt;
        ctx.font = '700 13px -apple-system, "PingFang SC", sans-serif';
        ctx.fillText(a.name.slice(0, 14), -iw / 2 + 14, ih / 2 - 36);
        ctx.fillStyle = '#cfcfcf';
        ctx.font = '500 11px -apple-system, "PingFang SC", sans-serif';
        ctx.fillText(`${a.artist.slice(0, 12)} · ${rar.n}`, -iw / 2 + 14, ih / 2 - 18);

        // 限量编号
        if (d.r === 'holo') {
          ctx.textAlign = 'right';
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 11px ui-monospace, Menlo, monospace';
          ctx.fillText(`${String(d.s).padStart(2, '0')}/99`, iw / 2 - 10, -ih / 2 + 22);
        }
        ctx.restore();

        // 稀有度内框线
        roundRectPath(ctx, -iw / 2, -ih / 2, iw, ih, 9);
        ctx.lineWidth = 3;
        ctx.strokeStyle = rar.rim;
        ctx.stroke();
        ctx.restore();
      }

      // 底部稀有度统计 + 8AM 落款
      const stats = { holo: 0, plat: 0, gold: 0, common: 0 };
      state.deck.forEach(d => stats[d.r]++);
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.font = '600 24px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText(
        `限量镭射 ${stats.holo} · 白金 ${stats.plat} · 金卡 ${stats.gold} · 普通 ${stats.common}`,
        W / 2,
        1628
      );
      ctx.fillStyle = 'rgba(255,255,255,0.36)';
      ctx.font = '600 20px ui-monospace, Menlo, monospace';
      ctx.fillText('8AM · VOL.01 · PURE LOCAL COLLECTION', W / 2, 1686);

      const url = canvas.toDataURL('image/png');
      posterImg.src = url;
      posterDownload.href = url;
      posterModal.hidden = false;
    } finally {
      savePosterBtn.disabled = false;
      savePosterBtn.textContent = '保存全家福';
    }
  }

  savePosterBtn.addEventListener('click', generateFanPoster);
  posterClose.addEventListener('click', () => (posterModal.hidden = true));
  posterModal.addEventListener('click', ev => {
    if (ev.target === posterModal) posterModal.hidden = true;
  });

  // ===== 渲染全部与复位 =====
  const tearCtrl = createTearController({
    stageEl,
    packEl,
    ptopEl,
    ptopCurlEl,
    foilSheenEl,
    seamEl,
    seamLiningEl,
    slideEl,
    knobEl,
    sfillEl,
    fxCanvas,
    canTear: () => !busy && !state.drawn,
    onComplete: startChargeAndBurst,
    vibrate
  });

  function renderAll() {
    focusIdx = -1;
    clearBurst();
    tearCtrl.reset();
    if (!state.drawn) {
      cardsBox.innerHTML = '';
      cardEls = [];
      packEl.className = 'pack idle';
      setBg(null);
      layout();
      return;
    }
    packEl.className = 'pack gone';
    cardEls = state.deck.map(makeCard);
    cardsBox.replaceChildren(...cardEls.map(e => e.c));
    cardEls.forEach((e, i) => {
      e.c.classList.add('nt');
      paintFlip(e, isOpen(i) ? 180 : 0);
    });
    layout();
    void cardsBox.offsetWidth;
    cardEls.forEach(e => e.c.classList.remove('nt'));
    setBg(currentBgColor());
  }

  drawBtn.addEventListener('click', () => {
    if (!state.drawn) {
      tearCtrl.triggerAutoTear();
    } else {
      skipAll();
    }
  });

  resetBtn.addEventListener('click', ev => {
    ev.stopPropagation();
    if (busy) return;
    state = { round: state.round + 1, drawn: false, deck: [], step: 0 };
    saveState();
    renderAll();
  });

  window.addEventListener('resize', () => {
    if (state.drawn && !busy) layout();
  });

  // 暴露轻量调试钩子便于自动化测试
  window.__PACK_DEBUG__ = {
    getState: () => state,
    tearTo: p => tearCtrl.paintTear(p, true),
    triggerAutoTear: () => tearCtrl.triggerAutoTear(),
    skipAll,
    tapCard,
    generateFanPoster,
    reset: () => {
      state = { round: state.round + 1, drawn: false, deck: [], step: 0 };
      saveState();
      renderAll();
    }
  };

  loadState();
  renderAll();
})();
