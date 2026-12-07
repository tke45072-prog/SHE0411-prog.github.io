/**
 * 右下角 128×96 / 展开 288×216 固定画幅五指身份骨架取景框 (js/ui/skeleton.js)
 * 严格落实 BRIEF-V1.1-FINAL 第 1.3 & 2.2 节要求：
 * - 固定映射实际送模画幅（绝不按 bbox 自适应缩放，手偏边/贴边一眼如实看见）
 * - 点按在 128×96 与 288×216 之间展开/收起
 * - 五指固定色：拇 #F4C76B、食 #56B4E9、中 #42C7A5、无 #D991C5、小 #F28C58，掌部中性灰
 * - 抓住状态改边框金光 (.is-grabbed)，不再全手染金
 * - 指尖旁深色底单字标注「拇/食/中/无/小」，展开窗底部五字状态条「直/半/弯/缺」
 * - 状态编码：伸直亮实线+空心圆、半弯常亮+半填圆、弯曲稍暗+实心圆、失信/出画灰虚线+边缘箭头
 * - 左上显示左右手标签与操作提示与开局锚定距离条指示，只画骨架不画摄像头画面
 * - Canvas 2D 30Hz 节流重绘，DPR 封顶 <= 2
 */
import { CONFIG } from '../config.js';
import { FINGER_DEFS } from '../input/fingers.js';

const PALM_BONES = [
  [0, 5],
  [5, 9],
  [9, 13],
  [13, 17],
  [0, 17],
  [0, 1],
];

const FINGER_CHAINS = [
  { key: 'thumb', zh: '拇', tip: 4, bones: [[1, 2], [2, 3], [3, 4]], pts: [1, 2, 3, 4] },
  { key: 'index', zh: '食', tip: 8, bones: [[5, 6], [6, 7], [7, 8]], pts: [5, 6, 7, 8] },
  { key: 'middle', zh: '中', tip: 12, bones: [[9, 10], [10, 11], [11, 12]], pts: [9, 10, 11, 12] },
  { key: 'ring', zh: '无', tip: 16, bones: [[13, 14], [14, 15], [15, 16]], pts: [13, 14, 15, 16] },
  { key: 'pinky', zh: '小', tip: 20, bones: [[17, 18], [18, 19], [19, 20]], pts: [17, 18, 19, 20] },
];

const STATE_CHAR = {
  extended: '直',
  half: '半',
  curled: '弯',
  unknown: '缺',
};

export class HandSkeletonView {
  constructor(wrapEl) {
    this.wrapEl = wrapEl;
    this.canvas = wrapEl?.querySelector('canvas');
    this.ctx = this.canvas?.getContext('2d');
    this.shown = false;
    this.expanded = false;
    this.isGrabbedClass = false;
    this.lastDrawMs = -1000;

    this.cssW = 128;
    this.cssH = 96;
    this.dpr = 1;

    // 21 点显示轻平滑缓冲
    this.smoothPts = null;
    this.lastValidFingerPts = {};

    if (this.wrapEl) {
      this._syncCanvasSize();
      this.wrapEl.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleExpanded();
      });
    }
  }

  toggleExpanded(force) {
    this.expanded = typeof force === 'boolean' ? force : !this.expanded;
    if (this.wrapEl) {
      this.wrapEl.classList.toggle('is-expanded', this.expanded);
    }
    this._syncCanvasSize();
    this.lastDrawMs = -1000;
  }

  _syncCanvasSize() {
    if (!this.canvas) return;
    this.cssW = this.expanded ? 288 : 128;
    this.cssH = this.expanded ? 216 : 96;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(this.cssW * this.dpr);
    const ph = Math.round(this.cssH * this.dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
  }

  update(gesture, nowMs = performance.now()) {
    if (!this.wrapEl || !this.ctx) return;

    if (!gesture.enabled) {
      if (this.shown) {
        this.wrapEl.classList.remove('is-active', 'is-grabbed');
        this.shown = false;
        this.isGrabbedClass = false;
        this.smoothPts = null;
      }
      return;
    }

    if (!this.shown) {
      this.wrapEl.classList.add('is-active');
      this.shown = true;
      this._syncCanvasSize();
    }

    const grabbed = gesture.state === 'GRABBED' || gesture.state === 'FROZEN_HOLD';
    if (grabbed !== this.isGrabbedClass) {
      this.isGrabbedClass = grabbed;
      this.wrapEl.classList.toggle('is-grabbed', grabbed);
    }

    // 30Hz 节流重绘
    if (nowMs - this.lastDrawMs < 32) return;
    const dtMs = this.lastDrawMs > 0 ? Math.min(100, nowMs - this.lastDrawMs) : 33.3;
    this.lastDrawMs = nowMs;

    const ctx = this.ctx;
    const W = this.cssW;
    const H = this.cssH;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, W, H);

    // 绘制极淡的内取景框参考线（体现固定画幅边界）
    const padX = this.expanded ? 12 : 6;
    const padY = this.expanded ? 18 : 8;
    const bottomReserve = this.expanded ? 24 : 6;
    const frameW = W - padX * 2;
    const frameH = H - padY - bottomReserve;

    // 按实际送模宽高比在取景框内等比居中映射（绝不按手部 bbox 缩放）
    const inAspect = (gesture.inputWidth || 640) / Math.max(1, gesture.inputHeight || 480);
    let viewW = frameW;
    let viewH = viewW / inAspect;
    if (viewH > frameH) {
      viewH = frameH;
      viewW = viewH * inAspect;
    }
    const viewX = padX + (frameW - viewW) * 0.5;
    const viewY = padY + (frameH - viewH) * 0.5;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(viewX) + 0.5, Math.round(viewY) + 0.5, Math.round(viewW) - 1, Math.round(viewH) - 1);

    const fSnap = gesture.fingerSnapshot;
    const handLabel = fSnap?.handednessLabel || '';

    // 左上角：左右手标签 (+ pinch 提示)
    ctx.font = `${this.expanded ? 11 : 9.5}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(240, 244, 250, 0.92)';
    const topLeftText = gesture.handednessHint ||
      (handLabel && fSnap?.isPinching ? `${handLabel} · 捏合` : handLabel);
    ctx.fillText(topLeftText, 6, 4);

    // 右上角：距离引导条（未抓握有手时提示理想锚定区 0.16-0.19）
    if (gesture.landmarks && !gesture.handednessHint && gesture.palmScale > 0) {
      this._drawDistanceBar(ctx, W, gesture.palmScale, gesture.state === 'GRABBED');
    }

    const lm = gesture.landmarks;
    if (!lm || lm.length < 21) {
      this.smoothPts = null;
      ctx.fillStyle = 'rgba(200, 210, 226, 0.35)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${this.expanded ? 11.5 : 9.5}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
      ctx.fillText(
        gesture.state === 'FROZEN_HOLD' ? '保持中…' : '未入画',
        W * 0.5,
        viewY + viewH * 0.5
      );
      if (this.expanded) {
        this._drawExpandedStatusBar(ctx, W, H, fSnap);
      }
      ctx.restore();
      return;
    }

    // 逐点显示轻平滑（恢复的手指立即重置滤波零拖影）
    const alphaPt = 1 - Math.exp(-dtMs / (CONFIG.filters.skeletonPointTauMs || 36));
    if (!this.smoothPts) {
      this.smoothPts = lm.map((p) => ({ mx: 1 - p.x, my: p.y }));
    } else {
      const resetIndices = new Set();
      if (fSnap?.fingers) {
        for (const chain of FINGER_CHAINS) {
          const st = fSnap.fingers[chain.key];
          if (st?.displayResetPending) {
            st.displayResetPending = false;
            for (const idx of chain.pts) resetIndices.add(idx);
          }
        }
      }
      for (let i = 0; i < 21; i++) {
        const targetMx = 1 - lm[i].x;
        const targetMy = lm[i].y;
        if (resetIndices.has(i)) {
          this.smoothPts[i].mx = targetMx;
          this.smoothPts[i].my = targetMy;
        } else {
          this.smoothPts[i].mx += alphaPt * (targetMx - this.smoothPts[i].mx);
          this.smoothPts[i].my += alphaPt * (targetMy - this.smoothPts[i].my);
        }
      }
    }

    const mapToCanvas = (pt) => ({
      x: viewX + Math.max(-0.04, Math.min(1.04, pt.mx)) * viewW,
      y: viewY + Math.max(-0.04, Math.min(1.04, pt.my)) * viewH,
    });

    const pts = this.smoothPts.map(mapToCanvas);
    const colors = CONFIG.fingers.colors;

    // 1. 绘制掌部中性灰骨架
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = this.expanded ? 2.0 : 1.5;
    ctx.strokeStyle = 'rgba(142, 153, 168, 0.68)';
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const [a, b] of PALM_BONES) {
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
    }
    ctx.stroke();

    // 手腕基准点
    ctx.fillStyle = colors.palm;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, this.expanded ? 2.8 : 2.0, 0, Math.PI * 2);
    ctx.fill();

    // 2. 逐指绘制固定颜色、状态线型/节点编码、失信虚线与边缘箭头、指尖单字标牌
    for (const chain of FINGER_CHAINS) {
      const fStateObj = fSnap?.fingers?.[chain.key];
      const fState = fStateObj?.state || 'extended';
      const trusted = fStateObj ? fStateObj.trusted : true;
      const baseColor = colors[chain.key];

      let drawPts = chain.pts.map((idx) => pts[idx]);
      if (trusted) {
        this.lastValidFingerPts[chain.key] = drawPts.map((p) => ({ x: p.x, y: p.y }));
      } else if (
        this.lastValidFingerPts[chain.key] &&
        fStateObj &&
        nowMs <= fStateObj.frozenUntilMs
      ) {
        // <=150ms 冻结期保留最后可信位置画灰虚线，防贴边乱飞闪烁
        drawPts = this.lastValidFingerPts[chain.key];
      }

      ctx.save();
      if (!trusted || fState === 'unknown') {
        ctx.strokeStyle = 'rgba(160, 170, 184, 0.55)';
        ctx.lineWidth = this.expanded ? 1.6 : 1.2;
        ctx.setLineDash([3, 3]);
      } else if (fState === 'curled') {
        ctx.strokeStyle = baseColor;
        ctx.globalAlpha = 0.62;
        ctx.lineWidth = this.expanded ? 2.1 : 1.5;
        ctx.setLineDash([]);
      } else if (fState === 'half') {
        ctx.strokeStyle = baseColor;
        ctx.globalAlpha = 0.86;
        ctx.lineWidth = this.expanded ? 2.2 : 1.6;
        ctx.setLineDash([]);
      } else {
        // extended
        ctx.strokeStyle = baseColor;
        ctx.globalAlpha = 1.0;
        ctx.lineWidth = this.expanded ? 2.5 : 1.8;
        ctx.setLineDash([]);
      }

      const rootPt = pts[chain.bones[0][0]];
      ctx.beginPath();
      ctx.moveTo(rootPt.x, rootPt.y);
      for (let k = 1; k < drawPts.length; k++) {
        ctx.lineTo(drawPts[k].x, drawPts[k].y);
      }
      ctx.stroke();

      // 关节圆点状态编码：伸直空心圆、半弯半填圆、弯曲实心圆、失信小灰点
      const rTip = this.expanded ? 3.6 : 2.5;
      const rJoint = this.expanded ? 2.6 : 1.8;
      for (let k = 0; k < drawPts.length; k++) {
        const p = drawPts[k];
        const r = k === drawPts.length - 1 ? rTip : rJoint;
        if (!trusted || fState === 'unknown') {
          ctx.fillStyle = 'rgba(160, 170, 184, 0.6)';
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * 0.75, 0, Math.PI * 2);
          ctx.fill();
        } else if (fState === 'extended') {
          ctx.fillStyle = '#0c0f14';
          ctx.strokeStyle = baseColor;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (fState === 'half') {
          ctx.fillStyle = '#0c0f14';
          ctx.strokeStyle = baseColor;
          ctx.lineWidth = 1.4;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = baseColor;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI);
          ctx.fill();
        } else {
          // curled 实心圆
          ctx.fillStyle = baseColor;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // 边缘出画箭头指示
      if ((!trusted || fStateObj?.nearEdge) && fStateObj?.edgeDir) {
        const tipP = drawPts[drawPts.length - 1];
        this._drawEdgeArrow(ctx, tipP, fStateObj.edgeDir, viewX, viewY, viewW, viewH, baseColor);
      }

      // 指尖旁深色底单字标注「拇/食/中/无/小」
      const tipP = drawPts[drawPts.length - 1];
      this._drawTipBadge(ctx, tipP.x, tipP.y - (this.expanded ? 10 : 7), chain.zh, baseColor, trusted, W, H);
    }

    // 3. 展开窗底部五字状态条「直/半/弯/缺」
    if (this.expanded) {
      this._drawExpandedStatusBar(ctx, W, H, fSnap);
    }

    ctx.restore();
  }

  _drawTipBadge(ctx, x, y, charZh, color, trusted, W, H) {
    const fontSize = this.expanded ? 10 : 8.5;
    const box = this.expanded ? 13 : 11;
    const cx = Math.max(box * 0.6, Math.min(W - box * 0.6, x));
    const cy = Math.max(14, Math.min(H - (this.expanded ? 28 : 8), y));

    ctx.save();
    ctx.fillStyle = 'rgba(8, 10, 15, 0.86)';
    ctx.fillRect(Math.round(cx - box * 0.5), Math.round(cy - box * 0.5), box, box);
    ctx.fillStyle = trusted ? color : 'rgba(170, 178, 190, 0.72)';
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(charZh, cx, cy + 0.5);
    ctx.restore();
  }

  _drawEdgeArrow(ctx, tipP, edgeDir, vx, vy, vw, vh, color) {
    const ax = edgeDir.dx < 0 ? vx + 4 : edgeDir.dx > 0 ? vx + vw - 4 : Math.max(vx + 4, Math.min(vx + vw - 4, tipP.x));
    const ay = edgeDir.dy < 0 ? vy + 5 : edgeDir.dy > 0 ? vy + vh - 5 : Math.max(vy + 5, Math.min(vy + vh - 5, tipP.y));
    let arrow = '•';
    if (edgeDir.dy < 0) arrow = '▲';
    else if (edgeDir.dy > 0) arrow = '▼';
    else if (edgeDir.dx < 0) arrow = '◀';
    else if (edgeDir.dx > 0) arrow = '▶';

    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.85;
    ctx.font = `${this.expanded ? 9 : 7.5}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(arrow, ax, ay);
    ctx.restore();
  }

  _drawDistanceBar(ctx, W, scale, isGrabbed) {
    // 右上角紧凑距离条：映射 scale 0.08..0.32，绿色理想锚定带 0.16..0.19，橙红警戒 >=0.29
    const barW = this.expanded ? 74 : 44;
    const barH = 4;
    const bx = W - barW - 6;
    const by = 7;

    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(bx, by, barW, barH);

    // 理想锚定区间高亮 (0.16..0.19)
    const norm = (s) => Math.max(0, Math.min(1, (s - 0.08) / 0.24));
    const xReady0 = bx + norm(CONFIG.gesture.anchorReadyMin) * barW;
    const xReady1 = bx + norm(CONFIG.gesture.anchorReadyMax) * barW;
    ctx.fillStyle = 'rgba(66, 199, 165, 0.45)';
    ctx.fillRect(xReady0, by, Math.max(3, xReady1 - xReady0), barH);

    const curU = norm(scale);
    const dotX = bx + curU * barW;
    let dotColor = '#dce4f0';
    if (scale >= CONFIG.gesture.zoneWarnMax) dotColor = '#f2785c';
    else if (scale > CONFIG.gesture.zoneNormalMax) dotColor = '#f4c76b';
    else if (!isGrabbed && scale >= CONFIG.gesture.anchorAllowMin && scale <= CONFIG.gesture.anchorAllowMax) {
      dotColor = '#42c7a5';
    }

    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(dotX, by + barH * 0.5, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawExpandedStatusBar(ctx, W, H, fSnap) {
    const colors = CONFIG.fingers.colors;
    const y = H - 13;
    ctx.save();
    ctx.fillStyle = 'rgba(6, 8, 12, 0.88)';
    ctx.fillRect(0, H - 22, W, 22);

    ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const step = W / FINGER_DEFS.length;
    for (let i = 0; i < FINGER_DEFS.length; i++) {
      const def = FINGER_DEFS[i];
      const f = fSnap?.fingers?.[def.key];
      const stKey = f && f.trusted ? f.state : 'unknown';
      const stChar = STATE_CHAR[stKey] || '缺';
      const cx = step * (i + 0.5);
      ctx.fillStyle = stKey === 'unknown' ? 'rgba(165, 175, 190, 0.68)' : colors[def.key];
      ctx.fillText(`${def.zh}:${stChar}`, cx, y);
    }
    ctx.restore();
  }
}
