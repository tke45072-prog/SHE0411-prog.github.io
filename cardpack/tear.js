(function (global) {
  'use strict';

  function createTearController(opts) {
    const {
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
      canTear,
      onComplete,
      vibrate
    } = opts;

    // 生成自然不规则的铝箔撕裂锯齿边
    const toothCount = 26;
    const topPts = [];
    const liningPts = [];
    for (let i = 0; i <= toothCount; i++) {
      const x = (i / toothCount) * 100;
      const jitter = i === 0 || i === toothCount ? 0 : ((i * 37) % 11) - 5;
      const yTop = i % 2 === 1 ? 76 + jitter * 1.1 : 98 - Math.abs(jitter) * 0.5;
      topPts.push(`${x.toFixed(1)}% ${Math.max(66, Math.min(100, yTop)).toFixed(1)}%`);
      const yLin = i % 2 === 1 ? 18 + Math.abs(jitter) : 64 + jitter;
      liningPts.push(`${x.toFixed(1)}% ${Math.max(10, Math.min(92, yLin)).toFixed(1)}%`);
    }
    const ptopPoly = `polygon(0 0, 100% 0, ${topPts.slice().reverse().join(', ')})`;
    ptopEl.style.clipPath = ptopPoly;
    ptopEl.style.webkitClipPath = ptopPoly;

    const liningPoly = `polygon(0 100%, 100% 100%, ${liningPts.slice().reverse().join(', ')})`;
    seamLiningEl.style.clipPath = liningPoly;
    seamLiningEl.style.webkitClipPath = liningPoly;

    let tearP = 0;
    let tearing = false;
    let animFrame = 0;
    let lastEmitP = 0;
    let lastTickBucket = 0;

    // 撕包碴屑粒子池（在 fxCanvas 上轻量化运行，绝不与炸裂粒子冲突）
    let crumbs = [];
    let crumbFrame = 0;
    let lastCrumbTs = 0;

    function getTearVertex(p) {
      const stRect = stageEl.getBoundingClientRect();
      const pkRect = packEl.getBoundingClientRect();
      const x = pkRect.left - stRect.left + pkRect.width * Math.max(0.02, Math.min(0.98, p));
      const y = pkRect.top - stRect.top + 24;
      return { x, y, w: stRect.width, h: stRect.height };
    }

    function emitCrumbs(p, count) {
      const v = getTearVertex(p);
      if (fxCanvas.width !== Math.round(v.w) || fxCanvas.height !== Math.round(v.h)) {
        fxCanvas.width = Math.round(v.w);
        fxCanvas.height = Math.round(v.h);
      }
      const palette = ['#fff4c4', '#e8c45e', '#d6dde6', '#ffffff', '#b88928'];
      for (let i = 0; i < count; i++) {
        const isSpark = i % 4 === 0;
        crumbs.push({
          x: v.x + (Math.random() - 0.5) * 6,
          y: v.y + (Math.random() - 0.5) * 4,
          vx: (Math.random() - 0.32) * (isSpark ? 3.4 : 2.6) + 0.6,
          vy: -(1.2 + Math.random() * 2.8),
          size: isSpark ? 1.4 + Math.random() * 1.4 : 2.2 + Math.random() * 3.4,
          rot: Math.random() * Math.PI * 2,
          turn: (Math.random() - 0.5) * 0.42,
          color: palette[Math.floor(Math.random() * palette.length)],
          spark: isSpark,
          life: 1,
          decay: isSpark ? 0.028 + Math.random() * 0.02 : 0.018 + Math.random() * 0.015
        });
      }
      if (!crumbFrame) {
        fxCanvas.hidden = false;
        lastCrumbTs = performance.now() - 24;
        crumbFrame = requestAnimationFrame(stepCrumbs);
      }
    }

    function stepCrumbs(now) {
      if (now - lastCrumbTs < 24) {
        crumbFrame = requestAnimationFrame(stepCrumbs);
        return;
      }
      const dt = Math.min(2.4, Math.max(0.5, (now - lastCrumbTs) / 16.67));
      lastCrumbTs = now;
      const g = fxCanvas.getContext('2d');
      if (!g) {
        crumbFrame = 0;
        return;
      }
      g.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
      const next = [];
      const drag = Math.pow(0.97, dt);
      for (let i = 0; i < crumbs.length; i++) {
        const c = crumbs[i];
        c.life -= c.decay * dt;
        if (c.life <= 0) continue;
        c.vx *= drag;
        c.vy = c.vy * drag + 0.16 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.rot += c.turn * dt;

        g.globalAlpha = Math.max(0, Math.min(1, c.life));
        g.fillStyle = c.color;
        if (c.spark) {
          g.beginPath();
          g.arc(c.x, c.y, c.size * c.life, 0, Math.PI * 2);
          g.fill();
        } else {
          const flutter = 0.25 + 0.75 * Math.abs(Math.cos(c.rot * 1.8));
          g.save();
          g.translate(c.x, c.y);
          g.rotate(c.rot);
          g.beginPath();
          g.moveTo(-c.size * flutter, -c.size * 0.5);
          g.lineTo(c.size * flutter, -c.size * 0.75);
          g.lineTo(c.size * 0.8 * flutter, c.size * 0.65);
          g.lineTo(-c.size * 0.65 * flutter, c.size * 0.4);
          g.closePath();
          g.fill();
          g.restore();
        }
        next.push(c);
      }
      g.globalAlpha = 1;
      crumbs = next;
      if (crumbs.length > 0) {
        crumbFrame = requestAnimationFrame(stepCrumbs);
      } else {
        crumbFrame = 0;
        fxCanvas.hidden = true;
      }
    }

    function stopCrumbs() {
      cancelAnimationFrame(crumbFrame);
      crumbFrame = 0;
      crumbs = [];
    }

    function paintTear(p, emit) {
      const clamped = Math.max(0, Math.min(1, p));
      tearP = clamped;

      // 1. 顶部铝箔撕条随进度掀起、微倾、拉出卷曲反光带
      if (clamped > 0.001) {
        const liftY = -clamped * 15;
        const shiftX = clamped * 8;
        const rot = -clamped * 18;
        const skew = clamped * 5;
        ptopEl.style.transform = `translate3d(${shiftX.toFixed(2)}px, ${liftY.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg) skewX(${skew.toFixed(2)}deg)`;
        const curlX = clamped * 174;
        ptopCurlEl.style.opacity = String(Math.min(0.95, clamped * 2.2));
        ptopCurlEl.style.transform = `translate3d(${curlX.toFixed(1)}px, 0, 0)`;
        foilSheenEl.style.transform = `translate3d(${(-36 + clamped * 76).toFixed(1)}%, 0, 0)`;
        packEl.style.transform = `translate3d(${(clamped * 2.4).toFixed(2)}px, ${(clamped * 1.2).toFixed(2)}px, 0) rotate(${(clamped * 1.9).toFixed(2)}deg)`;
      } else {
        ptopEl.style.transform = 'none';
        ptopCurlEl.style.opacity = '0';
        ptopCurlEl.style.transform = 'none';
        foilSheenEl.style.transform = '';
        packEl.style.transform = '';
      }

      // 2. 银色铝箔内衬 + 金色光缝严格跟随手指进度展开
      seamLiningEl.style.opacity = clamped > 0.01 ? String(Math.min(0.96, clamped * 2.6)) : '0';
      seamLiningEl.style.transform = `scaleX(${clamped.toFixed(4)})`;

      seamEl.style.opacity = clamped > 0.01 ? String(Math.min(1, clamped * 2.2)) : '0';
      seamEl.style.transform = `scaleX(${clamped.toFixed(4)})`;

      // 3. 底部滑块同步
      const maxTravel = Math.max(1, slideEl.clientWidth - 54);
      knobEl.style.transform = `translate3d(${(clamped * maxTravel).toFixed(2)}px, 0, 0)`;
      sfillEl.style.width = `${(54 + clamped * maxTravel).toFixed(1)}px`;
      slideEl.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));

      // 4. 撕裂碴屑与分段微震动（前进时触发）
      if (emit && clamped > lastEmitP + 0.032) {
        emitCrumbs(clamped, 3 + (clamped > 0.65 ? 2 : 0));
        lastEmitP = clamped;
      }
      if (emit) {
        const bucket = Math.floor(clamped * 5);
        if (bucket > lastTickBucket && bucket <= 4) {
          lastTickBucket = bucket;
          vibrate && vibrate(7);
        }
      }
    }

    function animateTear(from, to, duration, emit, cb) {
      cancelAnimationFrame(animFrame);
      const t0 = performance.now();
      const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
      function tick(now) {
        const t = Math.min(1, (now - t0) / duration);
        paintTear(from + (to - from) * easeOutCubic(t), emit);
        if (t < 1) {
          animFrame = requestAnimationFrame(tick);
        } else {
          animFrame = 0;
          cb && cb();
        }
      }
      animFrame = requestAnimationFrame(tick);
    }

    function finishTear() {
      if (tearing || !canTear()) return;
      tearing = true;
      packEl.classList.remove('idle');
      vibrate && vibrate(18);
      emitCrumbs(0.96, 16);

      ptopEl.style.transition = 'transform 0.56s cubic-bezier(0.28, 0.64, 0.36, 1), opacity 0.52s ease';
      ptopEl.style.transform = 'translate3d(148px, -172px, 0) rotate(46deg) skewX(8deg)';
      ptopEl.style.opacity = '0';

      seamEl.style.transition = 'opacity 0.58s ease';
      seamLiningEl.style.transition = 'opacity 0.58s ease';
      setTimeout(() => {
        seamEl.style.opacity = '0';
        seamLiningEl.style.opacity = '0';
      }, 240);

      setTimeout(() => {
        packEl.style.transform = '';
        tearing = false;
        onComplete && onComplete();
      }, 320);
    }

    function reset() {
      cancelAnimationFrame(animFrame);
      animFrame = 0;
      stopCrumbs();
      tearing = false;
      lastEmitP = 0;
      lastTickBucket = 0;
      ptopEl.style.transition = 'none';
      ptopEl.style.opacity = '1';
      seamEl.style.transition = 'none';
      seamLiningEl.style.transition = 'none';
      paintTear(0, false);
      void ptopEl.offsetWidth;
      ptopEl.style.transition = '';
      seamEl.style.transition = '';
      seamLiningEl.style.transition = '';
    }

    // 绑定底部滑块手势 + 卡包顶部直接拖拽撕开
    let dragState = null;

    function startDrag(targetEl, ev, travelWidth) {
      if (!canTear() || tearing) return;
      cancelAnimationFrame(animFrame);
      dragState = {
        el: targetEl,
        id: ev.pointerId,
        x0: ev.clientX,
        p0: tearP,
        travel: Math.max(80, travelWidth),
        moved: false
      };
      lastEmitP = tearP;
      try {
        targetEl.setPointerCapture(ev.pointerId);
      } catch (_) {}
      packEl.classList.remove('idle');
    }

    function moveDrag(ev) {
      if (!dragState || ev.pointerId !== dragState.id) return;
      const dx = ev.clientX - dragState.x0;
      if (Math.abs(dx) > 5) dragState.moved = true;
      const nextP = dragState.p0 + dx / dragState.travel;
      paintTear(nextP, true);
    }

    function endDrag(ev) {
      if (!dragState || ev.pointerId !== dragState.id) return;
      const moved = dragState.moved;
      const el = dragState.el;
      const pid = dragState.id;
      dragState = null;
      if (el.hasPointerCapture(pid)) el.releasePointerCapture(pid);

      if (!moved || tearP >= 0.8) {
        // 单击滑块或拖过 80%：丝滑补完撕口（单击给足 680ms 欣赏锯齿撕裂与碴屑）
        animateTear(tearP, 1, moved ? 210 : 680, true, finishTear);
      } else {
        // 不足 80%：弹性回弹原位
        lastEmitP = 0;
        lastTickBucket = 0;
        animateTear(tearP, 0, 320, false, () => {
          if (canTear()) packEl.classList.add('idle');
        });
      }
    }

    slideEl.addEventListener('pointerdown', ev => startDrag(slideEl, ev, slideEl.clientWidth - 54));
    slideEl.addEventListener('pointermove', moveDrag);
    slideEl.addEventListener('pointerup', endDrag);
    slideEl.addEventListener('pointercancel', endDrag);

    // 键盘可访问性
    slideEl.addEventListener('keydown', ev => {
      if ((ev.key === 'Enter' || ev.key === ' ') && canTear() && !tearing) {
        ev.preventDefault();
        packEl.classList.remove('idle');
        animateTear(tearP, 1, 680, true, finishTear);
      }
    });

    // 也支持直接在卡包上向右划撕开
    packEl.addEventListener('pointerdown', ev => {
      if (!canTear() || tearing) return;
      ev.stopPropagation();
      startDrag(packEl, ev, packEl.clientWidth * 0.92);
    });
    packEl.addEventListener('pointermove', moveDrag);
    packEl.addEventListener('pointerup', endDrag);
    packEl.addEventListener('pointercancel', endDrag);

    return {
      reset,
      stopCrumbs,
      paintTear,
      triggerAutoTear() {
        if (!canTear() || tearing) return;
        packEl.classList.remove('idle');
        animateTear(tearP, 1, 680, true, finishTear);
      }
    };
  }

  global.PackTear = { createTearController };
})(window);
