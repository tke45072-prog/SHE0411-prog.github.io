/**
 * 右下角 72px 21 点手骨架圆窗 (js/ui/skeleton.js)
 * - 严格只绘制 21 个关节点与解剖连线，绝不显示摄像头视频画面
 * - 镜像翻转 X 轴，使用户看到的骨骼动作与自身手部完全同向
 */
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export class HandSkeletonView {
  constructor(wrapEl) {
    this.wrapEl = wrapEl;
    this.canvas = wrapEl.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.shown = false;
  }

  update(gesture) {
    if (!gesture.enabled) {
      if (this.shown) {
        this.wrapEl.classList.remove('is-active');
        this.shown = false;
      }
      return;
    }

    if (!this.shown) {
      this.wrapEl.classList.add('is-active');
      this.shown = true;
    }

    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    const lm = gesture.landmarks;
    if (!lm || lm.length < 21) {
      // 无手时画一个极淡的中心待机小圆点
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, 3, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // 自适应居中归一化到 72px 圆窗内，不论手在画幅角落还是中央都清晰完整展示 21 点骨架
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (let i = 0; i < 21; i++) {
      const mx = 1 - lm[i].x;
      const my = lm[i].y;
      if (mx < minX) minX = mx;
      if (mx > maxX) maxX = mx;
      if (my < minY) minY = my;
      if (my > maxY) maxY = my;
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const span = Math.max(0.12, maxX - minX, maxY - minY);
    const scale = (w * 0.66) / span;

    const mapPt = (p) => ({
      x: w * 0.5 + (1 - p.x - cx) * scale,
      y: h * 0.5 + (p.y - cy) * scale,
    });

    const pts = lm.map(mapPt);
    const isGrabbed = gesture.state === 'GRABBED';

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = isGrabbed ? 'rgba(255, 214, 138, 0.86)' : 'rgba(220, 228, 240, 0.58)';

    ctx.beginPath();
    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const [a, b] = HAND_CONNECTIONS[i];
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
    }
    ctx.stroke();

    for (let i = 0; i < 21; i++) {
      const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
      ctx.fillStyle = isGrabbed
        ? isTip
          ? '#fff6dc'
          : '#f5c676'
        : isTip
        ? 'rgba(255, 255, 255, 0.92)'
        : 'rgba(200, 212, 228, 0.78)';
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, isTip ? 3.0 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
