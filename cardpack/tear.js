(function (global) {
  'use strict';

  /*
   * 撕包控制器 v2（AJ 2026-12-03）
   * - 顶部封条切成多段，撕到哪翘到哪：撕口前面的段贴在包上，撕口后面的段像纸一样一段接一段往上卷
   * - 卷过 90° 露出银色铝箔背面；每段受光不同，反光随卷曲变化
   * - 显示进度用弹簧追手指：有一点点阻力和柔软的跟随感，快拉时封条甩得更高
   * - 松手撕完：封条带着当前的弯曲被甩出去，翻转、受重力下落、淡出
   */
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

    // ---------- 封条切段 ----------
    const W = 174; // 卡包宽
    const H = 29; // 封条高
    const N = 18; // 段数
    const SW = W / N;

    // 全局锯齿底边：每 1/26 宽一个齿，带不规则抖动
    const teeth = 26;
    function edgeY(x) {
      const t = (x / W) * teeth;
      const i = Math.floor(t);
      const f = t - i;
      const yAt = k => {
        if (k <= 0 || k >= teeth) return 26;
        const j = ((k * 37) % 11) - 5;
        return k % 2 === 1 ? 22 + j * 0.32 : 28.4 - Math.abs(j) * 0.15;
      };
      return yAt(i) + (yAt(i + 1) - yAt(i)) * f;
    }

    ptopEl.style.clipPath = 'none';
    ptopEl.style.webkitClipPath = 'none';
    ptopEl.style.overflow = 'visible';
    ptopEl.style.background = 'none';
    ptopEl.style.boxShadow = 'none';
    ptopEl.style.borderRadius = '0';
    ptopEl.innerHTML = '';
    if (ptopCurlEl) ptopCurlEl.remove();

    const segs = [];
    for (let i = 0; i < N; i++) {
      const s = document.createElement('div');
      s.className = 'tseg' + (i === 0 ? ' first' : '') + (i === N - 1 ? ' last' : '');
      s.style.left = (i * SW).toFixed(3) + 'px';
      s.style.width = (SW + 1).toFixed(3) + 'px'; // 1px 重叠，防止段与段之间漏缝
      s.style.backgroundPosition = `0 0, ${(-i * SW).toFixed(3)}px 0`;
      // 本段的锯齿底边
      const pts = [];
      const steps = 4;
      for (let k = steps; k >= 0; k--) {
        const lx = (k / steps) * (SW + 1);
        pts.push(`${lx.toFixed(2)}px ${edgeY(Math.min(W, i * SW + lx)).toFixed(2)}px`);
      }
      const poly = `polygon(0 0, 100% 0, ${pts.join(', ')})`;
      s.style.clipPath = poly;
      s.style.webkitClipPath = poly;
      const shade = document.createElement('i');
      s.appendChild(shade);
      ptopEl.appendChild(s);
      segs.push({ el: s, shade, back: false });
    }

    // ---------- 状态 ----------
    let target = 0; // 手指给的进度
    let shown = 0; // 弹簧追出来的显示进度
    let vel = 0;
    let springFrame = 0;
    let lastSpringTs = 0;
    let tearing = false;
    let detached = false;
    let animFrame = 0;
    let lastEmitP = 0;
    let lastTickBucket = 0;
    let flick = 0; // 快拉带来的额外甩起量

    // ---------- 碎屑 ----------
    let crumbs = [];
    let crumbFrame = 0;
    let lastCrumbTs = 0;

    function frontPoint(p) {
      const stRect = stageEl.getBoundingClientRect();
      const pkRect = packEl.getBoundingClientRect();
      const x = pkRect.left - stRect.left + pkRect.width * Math.max(0.02, Math.min(0.98, p));
      const y = pkRect.top - stRect.top + 24;
      return { x, y, w: stRect.width, h: stRect.height };
    }

    function emitCrumbs(p, count, power) {
      const v = frontPoint(p);
      if (fxCanvas.width !== Math.round(v.w) || fxCanvas.height !== Math.round(v.h)) {
        fxCanvas.width = Math.round(v.w);
        fxCanvas.height = Math.round(v.h);
      }
      const pw = power || 1;
      const palette = ['#fff4c4', '#e8c45e', '#d6dde6', '#ffffff', '#b88928', '#c9d2dc'];
      for (let i = 0; i < count; i++) {
        const isSpark = i % 4 === 0;
        crumbs.push({
          x: v.x + (Math.random() - 0.5) * 6,
          y: v.y + (Math.random() - 0.5) * 4,
          vx: ((Math.random() - 0.3) * (isSpark ? 3.4 : 2.4) + 0.5) * pw,
          vy: -(1.0 + Math.random() * 2.6) * pw,
          size: isSpark ? 1.2 + Math.random() * 1.3 : 1.8 + Math.random() * 3.0,
          rot: Math.random() * Math.PI * 2,
          turn: (Math.random() - 0.5) * 0.42,
          color: palette[Math.floor(Math.random() * palette.length)],
          spark: isSpark,
          life: 1,
          decay: isSpark ? 0.03 + Math.random() * 0.02 : 0.016 + Math.random() * 0.014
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
        c.vy = c.vy * drag + 0.15 * dt;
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

    // ---------- 封条卷曲（链式） ----------
    // 撕口在 x = p*W。撕口右边的段原地不动；左边的段从撕口开始一段接一段往上弯
    const HY = 25; // 铰线高度（封条内坐标）
    function setSeg(sg, xr, px, py, a) {
      sg.el.style.transformOrigin = `${SW}px ${HY}px`;
      sg.el.style.transform = `translate3d(${(px - xr).toFixed(2)}px, ${(py - HY).toFixed(2)}px, 0) rotate(${a.toFixed(4)}rad)`;
      const lit = Math.sin(Math.min(Math.PI, a));
      sg.shade.style.opacity = (0.12 + lit * 0.55).toFixed(3);
      const isBack = a > Math.PI / 2;
      if (isBack !== sg.back) {
        sg.el.classList.toggle('back', isBack);
        sg.back = isBack;
      }
    }
    function flatSeg(sg) {
      if (sg.el.style.transform !== 'none') {
        sg.el.style.transform = 'none';
        sg.shade.style.opacity = '0';
      }
      if (sg.back) {
        sg.el.classList.remove('back');
        sg.back = false;
      }
    }
    function layoutStrip(p) {
      const xf = p * W;
      const k = (0.075 + 0.06 * Math.min(1, p * 1.4) + flick * 0.08) * (SW / 9.67);
      const maxA = 1.75 + flick * 0.55;
      let px = xf,
        py = HY,
        a = 0;
      for (let i = N - 1; i >= 0; i--) {
        const sg = segs[i];
        const xl = i * SW,
          xr = (i + 1) * SW;
        if (xl >= xf - 0.01) {
          flatSeg(sg);
          continue;
        }
        const part = xr > xf ? (xf - xl) / SW : 1;
        if (part < 1) px = xr; // 撕口所在那段：绕自己右边缘微微翘起
        a = Math.min(maxA, a + k * part);
        setSeg(sg, xr, px, py, a);
        px -= SW * Math.cos(a);
        py -= SW * Math.sin(a);
      }
    }

    function clearDy() {}

    function paint(p, emit) {
      const c = Math.max(0, Math.min(1, p));
      shown = c;
      clearDy();
      if (!detached) layoutStrip(c);

      // 包身被拽着轻轻偏一点
      if (c > 0.001) {
        packEl.style.transform = `translate3d(${(c * 1.6).toFixed(2)}px, ${(c * 0.8).toFixed(2)}px, 0) rotate(${(c * 1.1).toFixed(2)}deg)`;
        foilSheenEl.style.transform = `translate3d(${(-36 + c * 76).toFixed(1)}%, 0, 0)`;
      } else {
        packEl.style.transform = '';
        foilSheenEl.style.transform = '';
      }

      // 撕口内衬与光缝跟着撕口走
      seamLiningEl.style.opacity = c > 0.01 ? String(Math.min(0.96, c * 2.6)) : '0';
      seamLiningEl.style.transform = `scaleX(${c.toFixed(4)})`;
      seamEl.style.opacity = c > 0.01 ? String(Math.min(1, c * 2.2)) : '0';
      seamEl.style.transform = `scaleX(${c.toFixed(4)})`;

      if (emit && c > lastEmitP + 0.03) {
        emitCrumbs(c, 2 + (c > 0.6 ? 2 : 0), 0.8 + flick * 0.6);
        lastEmitP = c;
      }
      if (emit) {
        const bucket = Math.floor(c * 5);
        if (bucket > lastTickBucket && bucket <= 4) {
          lastTickBucket = bucket;
          vibrate && vibrate(7);
        }
      }
    }

    function paintKnob(p) {
      const c = Math.max(0, Math.min(1, p));
      const maxTravel = Math.max(1, slideEl.clientWidth - 54);
      knobEl.style.transform = `translate3d(${(c * maxTravel).toFixed(2)}px, 0, 0)`;
      sfillEl.style.width = `${(54 + c * maxTravel).toFixed(1)}px`;
      slideEl.setAttribute('aria-valuenow', String(Math.round(c * 100)));
    }

    // 弹簧：显示进度追手指，带一点阻力
    function springStep(now) {
      const dt = Math.min(0.034, Math.max(0.004, (now - lastSpringTs) / 1000));
      lastSpringTs = now;
      const stiff = 220;
      const damp = 24;
      const acc = (target - shown) * stiff - vel * damp;
      vel += acc * dt;
      let next = shown + vel * dt;
      if (next < 0) {
        next = 0;
        vel = 0;
      }
      // 快拉 → 甩起量；慢慢回落
      const speed = Math.abs(vel);
      flick += (Math.min(1, speed / 3.2) - flick) * Math.min(1, dt * 6);
      paint(next, dragState != null && next > lastEmitP);
      if (Math.abs(target - next) > 0.0008 || Math.abs(vel) > 0.002 || flick > 0.01) {
        springFrame = requestAnimationFrame(springStep);
      } else {
        springFrame = 0;
      }
    }

    function kickSpring() {
      if (!springFrame) {
        lastSpringTs = performance.now() - 16;
        springFrame = requestAnimationFrame(springStep);
      }
    }

    function animateTo(to, duration, emit, cb) {
      cancelAnimationFrame(animFrame);
      cancelAnimationFrame(springFrame);
      springFrame = 0;
      const from = shown;
      const t0 = performance.now();
      const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      function tick(now) {
        const t = Math.min(1, (now - t0) / duration);
        const v = from + (to - from) * ease(t);
        target = v;
        flick = emit ? Math.min(0.6, flick + 0.02) : flick * 0.9;
        paint(v, emit);
        paintKnob(v);
        if (t < 1) animFrame = requestAnimationFrame(tick);
        else {
          animFrame = 0;
          cb && cb();
        }
      }
      animFrame = requestAnimationFrame(tick);
    }

    // ---------- 撕下后封条飞走 ----------
    let flyFrame = 0;
    function flyAway() {
      // 把封条搬到舞台上，脱离卡包（卡包后面要抖、要炸，不能带着它）
      const stRect = stageEl.getBoundingClientRect();
      const r = ptopEl.getBoundingClientRect();
      const pr = packEl.getBoundingClientRect();
      const left = pr.left - stRect.left;
      const top = pr.top - stRect.top;
      stageEl.appendChild(ptopEl);
      ptopEl.classList.add('flying');
      ptopEl.style.left = left.toFixed(1) + 'px';
      ptopEl.style.top = top.toFixed(1) + 'px';
      ptopEl.style.width = W + 'px';
      ptopEl.style.marginLeft = '0';
      ptopEl.style.transformOrigin = `${(W * 0.25).toFixed(0)}px 10px`;
      void r;

      let x = 0,
        y = 0,
        rot = 0;
      let vx = 430 + Math.random() * 80; // px/s 往右
      let vy = -560 - flick * 160; // 往上甩
      let vr = 340 + Math.random() * 120; // deg/s
      let op = 1;
      const t0 = performance.now();
      let last = t0;
      function step(now) {
        const dt = Math.min(0.034, (now - last) / 1000);
        last = now;
        vy += 1250 * dt; // 重力
        vx *= Math.pow(0.6, dt); // 空气阻力
        vr *= Math.pow(0.55, dt);
        x += vx * dt;
        y += vy * dt;
        rot += vr * dt;
        const el = now - t0;
        if (el > 380) op = Math.max(0, 1 - (el - 380) / 420);
        ptopEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rot.toFixed(1)}deg)`;
        ptopEl.style.opacity = op.toFixed(3);
        // 飞的时候封条慢慢摊平一点，像纸在空中被风拉开
        if (el < 600) {
          flick *= 0.96;
          clearDy();
          layoutStripFrozen(Math.max(0.55, 1 - el / 1400));
        }
        if (op > 0 && el < 1400) flyFrame = requestAnimationFrame(step);
        else {
          flyFrame = 0;
          ptopEl.style.visibility = 'hidden';
        }
      }
      flyFrame = requestAnimationFrame(step);
    }

    // 脱离后的封条：整条都算撕开，弯曲程度按 s 缩放
    function layoutStripFrozen(sc) {
      let px = W,
        py = HY,
        a = 0;
      const k = 0.13 * sc * (SW / 9.67);
      for (let i = N - 1; i >= 0; i--) {
        a = Math.min(1.9 * sc + 0.2, a + k);
        setSeg(segs[i], (i + 1) * SW, px, py, a);
        px -= SW * Math.cos(a);
        py -= SW * Math.sin(a);
      }
    }

    function finishTear() {
      if (tearing || !canTear()) return;
      tearing = true;
      cancelAnimationFrame(springFrame);
      springFrame = 0;
      packEl.classList.remove('idle');
      vibrate && vibrate(18);
      emitCrumbs(0.97, 18, 1.3);
      detached = true;
      flyAway();

      // 包身被扯完后回弹一下
      packEl.style.transition = 'transform 0.42s cubic-bezier(0.3, 1.6, 0.5, 1)';
      packEl.style.transform = 'translate3d(0, 3px, 0) rotate(-1.2deg)';
      setTimeout(() => {
        packEl.style.transform = '';
      }, 140);

      seamEl.style.transition = 'opacity 0.6s ease';
      seamLiningEl.style.transition = 'opacity 0.6s ease';
      setTimeout(() => {
        seamEl.style.opacity = '0';
      }, 260);

      setTimeout(() => {
        packEl.style.transition = '';
        packEl.style.transform = '';
        tearing = false;
        onComplete && onComplete();
      }, 520);
    }

    function reset() {
      cancelAnimationFrame(animFrame);
      cancelAnimationFrame(springFrame);
      cancelAnimationFrame(flyFrame);
      animFrame = springFrame = flyFrame = 0;
      stopCrumbs();
      tearing = false;
      detached = false;
      target = shown = vel = flick = 0;
      lastEmitP = 0;
      lastTickBucket = 0;
      // 封条放回卡包
      if (ptopEl.parentNode !== packEl) packEl.insertBefore(ptopEl, packEl.firstChild);
      ptopEl.classList.remove('flying');
      ptopEl.style.cssText = 'clip-path:none;-webkit-clip-path:none;overflow:visible;background:none;box-shadow:none;border-radius:0;';
      segs.forEach(sg => {
        sg.el.style.transform = 'none';
        sg.shade.style.opacity = '0';
        sg.el.classList.remove('back');
        sg.back = false;
      });
      seamEl.style.transition = 'none';
      seamLiningEl.style.transition = 'none';
      paint(0, false);
      paintKnob(0);
      void ptopEl.offsetWidth;
      seamEl.style.transition = '';
      seamLiningEl.style.transition = '';
    }

    // ---------- 手势 ----------
    let dragState = null;

    function startDrag(el, ev, travel) {
      if (!canTear() || tearing) return;
      cancelAnimationFrame(animFrame);
      dragState = { el, id: ev.pointerId, x0: ev.clientX, p0: target, travel: Math.max(80, travel), moved: false };
      lastEmitP = shown;
      try {
        el.setPointerCapture(ev.pointerId);
      } catch (_) {}
      packEl.classList.remove('idle');
    }

    function moveDrag(ev) {
      if (!dragState || ev.pointerId !== dragState.id) return;
      const dx = ev.clientX - dragState.x0;
      if (Math.abs(dx) > 5) dragState.moved = true;
      let raw = dragState.p0 + dx / dragState.travel;
      raw = Math.max(0, Math.min(1, raw));
      // 一点阻力：开头最紧，越撕越顺
      target = raw < 0.12 ? raw * 0.75 : 0.09 + (raw - 0.12) * (0.91 / 0.88);
      paintKnob(raw);
      kickSpring();
    }

    function endDrag(ev) {
      if (!dragState || ev.pointerId !== dragState.id) return;
      const moved = dragState.moved;
      const el = dragState.el;
      const pid = dragState.id;
      dragState = null;
      if (el.hasPointerCapture && el.hasPointerCapture(pid)) el.releasePointerCapture(pid);

      if (!moved || target >= 0.78) {
        // 轻点：慢慢撕完给你看（900ms）；拖过 78%：顺势撕完
        animateTo(1, moved ? 260 : 900, true, finishTear);
      } else {
        // 不够：封条软软地贴回去
        lastEmitP = 0;
        lastTickBucket = 0;
        target = 0;
        cancelAnimationFrame(springFrame);
        springFrame = 0;
        animateTo(0, 380, false, () => {
          if (canTear()) packEl.classList.add('idle');
        });
      }
    }

    slideEl.addEventListener('pointerdown', ev => startDrag(slideEl, ev, slideEl.clientWidth - 54));
    slideEl.addEventListener('pointermove', moveDrag);
    slideEl.addEventListener('pointerup', endDrag);
    slideEl.addEventListener('pointercancel', endDrag);

    slideEl.addEventListener('keydown', ev => {
      if ((ev.key === 'Enter' || ev.key === ' ') && canTear() && !tearing) {
        ev.preventDefault();
        packEl.classList.remove('idle');
        animateTo(1, 900, true, finishTear);
      }
    });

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
      paintTear(p, emit) {
        target = p;
        paint(p, emit);
        paintKnob(p);
      },
      triggerAutoTear() {
        if (!canTear() || tearing) return;
        packEl.classList.remove('idle');
        animateTo(1, 900, true, finishTear);
      }
    };
  }

  global.PackTear = { createTearController };
})(window);
