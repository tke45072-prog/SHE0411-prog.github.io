/**
 * V0 内置调试与自检面板 (js/ui/debug.js)
 * 通过 ?debug=1 启用（右上角纯色底、可收起、支持一键「复制报告」）：
 * 完整覆盖第 9 节全部指标：
 * - 渲染 fps、帧时间（ms）、当前性能档位、像素比、画布像素数、draw calls
 * - 识别 Hz、单次推理耗时、跑在 Worker 还是主线程
 * - 资源加载方式（base64 分片 / raw）、每个资源的状态 + 字节数 + 耗时 + SHA-256 校验结果
 * - 摄像头状态、实际分辨率
 * - 手势状态、掌心坐标、掌尺度
 * - CSP securitypolicyviolation 拦截记录
 */
export class DebugPanel {
  constructor({ enabled = false, cspViolations = [], loader }) {
    this.enabled = Boolean(enabled);
    this.cspViolations = cspViolations;
    this.loader = loader;
    this.collapsed = false;
    this.lastRenderMs = -1000;
    this.latestReportText = '';

    this.el = document.getElementById('debug-panel');
    if (!this.el) return;

    if (!this.enabled) {
      this.el.hidden = true;
      return;
    }

    this.el.hidden = false;
    this.bodyEl = this.el.querySelector('[data-debug="body"]');
    this.metricsEl = this.el.querySelector('[data-debug="metrics"]');
    this.assetsEl = this.el.querySelector('[data-debug="assets"]');
    this.toggleBtn = this.el.querySelector('[data-debug="toggle"]');
    this.copyBtn = this.el.querySelector('[data-debug="copy"]');

    this.toggleBtn?.addEventListener('click', () => {
      this.collapsed = !this.collapsed;
      this.bodyEl.hidden = this.collapsed;
      this.toggleBtn.textContent = this.collapsed ? '展开' : '收起';
    });

    this.copyBtn?.addEventListener('click', async () => {
      const text = this.latestReportText || this._buildReportText();
      try {
        await navigator.clipboard.writeText(text);
        this.copyBtn.textContent = '已复制';
      } catch {
        // Fallback textarea copy
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        this.copyBtn.textContent = '已复制';
      }
      setTimeout(() => {
        if (this.copyBtn) this.copyBtn.textContent = '复制报告';
      }, 1500);
    });

    this._lastState = {};
    this.loader?.onChange(() => this._renderNow());
  }

  update(nowMs, state) {
    if (!this.enabled || !this.el) return;
    this._lastState = state;
    if (nowMs - this.lastRenderMs < 250) return;
    this.lastRenderMs = nowMs;
    this._renderNow();
  }

  _formatCameraStatus(s) {
    switch (s) {
      case 'unrequested': return '未请求';
      case 'requesting': return '请求中';
      case 'granted': return '已允许';
      case 'denied': return '被拒绝';
      case 'unavailable': return '不可用';
      case 'stopped': return '已停用';
      default: return s || '-';
    }
  }

  _formatGestureState(g) {
    if (!g?.enabled) return '未启用 (触控模式)';
    switch (g.state) {
      case 'NO_HAND': return '无手';
      case 'IDLE_HAND': return '有手待抓握';
      case 'GRABBED': return '张掌抓住';
      case 'FIST': return '握拳';
      case 'TOO_FAR': return '太远';
      case 'TOO_CLOSE': return '太近';
      default: return g.state;
    }
  }

  _buildReportText() {
    const s = this._lastState || {};
    const snap = this.loader?.getSnapshot() || { modeLabel: '-', items: [] };
    const g = s.gesture;
    const h = s.handStatus || {};

    const canvasPx = (s.canvasWidth || 0) * (s.canvasHeight || 0);
    const mpStr = (canvasPx / 1_000_000).toFixed(2);

    const lines = [
      `=== 「此时此刻」V0+V1 运行报告 (${new Date().toISOString()}) ===`,
      `UA: ${navigator.userAgent}`,
      `视口: ${window.innerWidth}×${window.innerHeight} | DPR: ${(s.pixelRatio || 1).toFixed(2)} | 画布: ${s.canvasWidth || 0}×${s.canvasHeight || 0} (${mpStr} MP)`,
      `渲染: ${s.fps || 0} fps | 帧时间: ${(s.frameMs || 0).toFixed(2)} ms | 档位: ${s.tierName || '-'} | DrawCalls: ${s.drawCalls ?? '-'}`,
      `手部推理: ${h.running ? `${h.measuredHz || 0} Hz (目标 ${h.targetHz || '-'} Hz)` : '未运行'} | 单次耗时: ${(h.inferMs || 0).toFixed(1)} ms | 线程: ${h.threadMode || '-'} (${h.delegate || '-'})`,
      `摄像头: ${this._formatCameraStatus(h.cameraStatus)} | 分辨率: ${h.cameraResolution || '-'}${h.errorReason ? ` | 备注: ${h.errorReason}` : ''}`,
      `手势: ${this._formatGestureState(g)} | 掌心: ${g?.landmarks ? `(${g.palmPos.x.toFixed(3)}, ${g.palmPos.y.toFixed(3)})` : '-'} | 掌尺度: ${g?.landmarks ? g.palmScale.toFixed(4) : '-'}`,
      `加载模式: ${snap.modeLabel}`,
      `--- 资源明细 ---`,
    ];

    for (const it of snap.items) {
      const kb = (it.bytes / 1024).toFixed(1);
      lines.push(
        `  [${it.status}] ${it.id} (${it.path}) | ${kb} KB | ${it.durationMs} ms | SHA-256: ${it.sha256Status}${it.error ? ' | ERR: ' + it.error : ''}`
      );
    }

    if (this.cspViolations.length === 0) {
      lines.push(`CSP 拦截: 无 (0 条)`);
    } else {
      lines.push(`CSP 拦截 (${this.cspViolations.length} 条):`);
      for (const v of this.cspViolations) {
        lines.push(`  - [${v.directive}] ${v.blockedURI || '(inline/eval)'}`);
      }
    }

    return lines.join('\n');
  }

  _renderNow() {
    if (!this.metricsEl || !this.assetsEl) return;
    const s = this._lastState || {};
    const snap = this.loader?.getSnapshot() || { modeLabel: '-', items: [] };
    const g = s.gesture;
    const h = s.handStatus || {};

    const canvasPx = (s.canvasWidth || 0) * (s.canvasHeight || 0);
    const cspSummary =
      this.cspViolations.length === 0
        ? '0 (零拦截)'
        : `${this.cspViolations.length} 条: ${this.cspViolations.map((v) => v.blockedURI || v.directive).join(', ')}`;

    this.metricsEl.textContent = [
      `FPS / 帧时 : ${s.fps || 0} fps / ${(s.frameMs || 0).toFixed(1)} ms (DrawCalls: ${s.drawCalls ?? '-'})`,
      `档位 / 画布: ${s.tierName || '-'} | DPR ${(s.pixelRatio || 1).toFixed(2)} | ${s.canvasWidth || 0}×${s.canvasHeight || 0} (${(canvasPx / 1e6).toFixed(2)}MP)`,
      `识别推理   : ${h.running ? `${h.measuredHz || 0} Hz` : '待机'} | ${(h.inferMs || 0).toFixed(1)} ms | ${h.threadMode === 'worker' ? 'Worker线程' : '主线程'} (${h.delegate || '-'})`,
      `摄像头     : ${this._formatCameraStatus(h.cameraStatus)} | 分辨率 ${h.cameraResolution || '-'}`,
      `手势状态   : ${this._formatGestureState(g)}`,
      `掌心 / 尺度: ${g?.landmarks ? `${g.palmPos.x.toFixed(3)}, ${g.palmPos.y.toFixed(3)} | scale ${g.palmScale.toFixed(3)}` : '-'}`,
      `加载模式   : ${snap.modeLabel}`,
      `CSP 拦截   : ${cspSummary}`,
    ].join('\n');

    const statusMap = {
      waiting: '等待',
      loading: '加载中',
      done: '完成',
      error: '失败',
    };
    this.assetsEl.textContent = snap.items
      .map((it) => {
        const st = statusMap[it.status] || it.status;
        const sizeStr = it.bytes >= 1048576
          ? `${(it.bytes / 1048576).toFixed(2)}MB`
          : `${(it.bytes / 1024).toFixed(0)}KB`;
        if (it.status === 'waiting') {
          return `[${st}] ${it.id} (${sizeStr})`;
        }
        if (it.status === 'error') {
          return `[${st}] ${it.id}: ${it.error}`;
        }
        return `[${st}] ${it.id} · ${sizeStr} · ${it.durationMs}ms · sha:${it.sha256Status}`;
      })
      .join('\n');

    this.latestReportText = this._buildReportText();
  }
}
