/**
 * V0 + V1.1 内置调试与自检面板 (js/ui/debug.js)
 * 通过 ?debug=1 启用（右上角纯色底、可收起、支持一键「复制报告」与「导出10s JSON」）：
 * V1.1 新增指标：
 * - 每指状态 + E (伸直比) + 可信度，拇指 A (外展度) / P (捏合距) / pinch 状态，左右手锁定结果
 * - 实际消费 Hz、推理 p50 / p95、全链 e2e p95、当前升降档阶梯 (480@30..384@15)
 * - 掌尺度 scale、分区 rangeZone、贴边关键点数 edgeLandmarkCount、防串轴增益 rotGain/zoomGain
 * - 一键导出最近 10 秒 landmarks JSON
 */
import { CONFIG } from '../config.js';
import { FINGER_DEFS } from '../input/fingers.js';

const STATE_SHORT = {
  extended: '直',
  half: '半',
  curled: '弯',
  unknown: '缺',
};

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
    this.exportBtn = this.el.querySelector('[data-debug="export"]');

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

    this.exportBtn?.addEventListener('click', () => {
      const g = this._lastState?.gesture;
      if (!g?.exportRecentLandmarksJson) return;
      const jsonStr = g.exportRecentLandmarksJson();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `earth-landmarks-10s-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      if (this.exportBtn) {
        this.exportBtn.textContent = '已导出';
        setTimeout(() => {
          if (this.exportBtn) this.exportBtn.textContent = '导出10s';
        }, 1400);
      }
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
      case 'GRABBED': return `张掌抓住 (${g.rangeZone || 'NORMAL'})`;
      case 'FROZEN_HOLD': return '冻结保持 (600/180ms)';
      case 'FIST': return '握拳释放';
      case 'TOO_FAR': return '太远';
      case 'TOO_CLOSE': return '太近保护';
      default: return g.state;
    }
  }

  _formatFingersLine(g) {
    const fs = g?.fingerSnapshot;
    if (!fs?.fingers) return '-';
    const parts = [];
    for (const def of FINGER_DEFS) {
      const f = fs.fingers[def.key];
      if (!f) continue;
      const st = f.trusted ? (STATE_SHORT[f.state] || '缺') : '缺';
      const eVal = f.smoothE !== null ? f.smoothE.toFixed(2) : '--';
      parts.push(`${def.zh}${st}(E:${eVal}/c:${f.confidence.toFixed(1)})`);
    }
    return parts.join(' ');
  }

  _formatThumbLine(g) {
    const fs = g?.fingerSnapshot;
    if (!fs) return '-';
    const A = Number(fs.thumbAbduction || 0).toFixed(2);
    const P = Number(fs.pinchRatio || 0).toFixed(2);
    const hand = fs.handednessLabel || '待确认';
    const score = Number(fs.handednessScore || 0).toFixed(2);
    const edgeCnt = fs.edgeLandmarkCount ?? 0;
    return `${hand}(${score}) | A:${A} P:${P}${fs.isPinching ? ' [PINCH]' : ''} | 贴边点:${edgeCnt}`;
  }

  _buildReportText() {
    const s = this._lastState || {};
    const snap = this.loader?.getSnapshot() || { modeLabel: '-', items: [] };
    const g = s.gesture;
    const h = s.handStatus || {};

    const canvasPx = (s.canvasWidth || 0) * (s.canvasHeight || 0);
    const mpStr = (canvasPx / 1_000_000).toFixed(2);

    const lines = [
      `=== 「此时此刻」V2.0 运行诊断报告 (${new Date().toISOString()}) ===`,
      `Preset: ${CONFIG.presetName} | UA: ${navigator.userAgent}`,
      `视口: ${window.innerWidth}×${window.innerHeight} | DPR: ${(s.pixelRatio || 1).toFixed(2)} | 画布: ${s.canvasWidth || 0}×${s.canvasHeight || 0} (${mpStr} MP)`,
      `渲染: ${s.fps || 0} fps | 帧时间: ${(s.frameMs || 0).toFixed(2)} ms | 档位: ${s.tierName || '-'} | DrawCalls: ${s.drawCalls ?? '-'}`,
      `手部推理: ${h.running ? `${h.measuredHz || 0} Hz (阶梯 ${h.ladderStep || '-'})` : '未运行'} | p50/p95: ${h.inferP50Ms ?? 0}/${h.inferP95Ms ?? 0} ms (e2e p95: ${h.e2eP95Ms ?? 0} ms) | 线程: ${h.threadMode || '-'} (${h.delegate || '-'})`,
      `摄像头: ${this._formatCameraStatus(h.cameraStatus)} | 采集: ${h.cameraResolution || '-'} | 送模: ${h.inputSize || '-'}${h.errorReason ? ` | 备注: ${h.errorReason}` : ''}`,
      `手势: ${this._formatGestureState(g)} | 掌心: ${g?.landmarks ? `(${g.palmPos.x.toFixed(3)}, ${g.palmPos.y.toFixed(3)})` : '-'} | scale: ${g ? g.palmScale.toFixed(4) : '-'} | gain(R/Z): ${g ? `${g.rotGain.toFixed(2)}/${g.zoomGain.toFixed(2)}` : '-'}`,
      `左右/拇指: ${this._formatThumbLine(g)}`,
      `五指明细: ${this._formatFingersLine(g)}`,
      `录制缓冲: ${g?.recordBuffer?.length || 0} 帧 (最近10s)`,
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
        : `${this.cspViolations.length} 条`;

    this.metricsEl.textContent = [
      `FPS / 帧时 : ${s.fps || 0} fps / ${(s.frameMs || 0).toFixed(1)} ms (DrawCalls: ${s.drawCalls ?? '-'} | ${CONFIG.presetName})`,
      `档位 / 画布: ${s.tierName || '-'} | DPR ${(s.pixelRatio || 1).toFixed(2)} | ${s.canvasWidth || 0}×${s.canvasHeight || 0} (${(canvasPx / 1e6).toFixed(2)}MP)`,
      `消费Hz/阶梯: ${h.running ? `${h.measuredHz || 0} Hz (${h.ladderStep || '-'})` : '待机'} | ${h.threadMode === 'worker' ? 'Worker' : '主线程'} (${h.delegate || '-'})`,
      `推理p50/p95: ${h.inferP50Ms ?? 0} / ${h.inferP95Ms ?? 0} ms (全链p95: ${h.e2eP95Ms ?? 0} ms)`,
      `摄像头/送模: ${this._formatCameraStatus(h.cameraStatus)} | ${h.cameraResolution || '-'} -> ${h.inputSize || '-'}`,
      `手势 / 尺度: ${this._formatGestureState(g)} | scale ${g ? g.palmScale.toFixed(3) : '-'}`,
      `构建 / 抓取: ${g?.debug?.build || '-'} | state=${g?.state || '-'} ext=${g?.debug?.ext ?? '-'} open=${g?.debug?.isOpen ? 1 : 0} streak=${g?.openStreak ?? '-'} fist=${g?.fistStreak ?? '-'}`,
      `没抓原因   : ${g?.debug?.noGrabReason || '-'} | active=${g?.debug?.activeSource || '-'} | 帧异常=${g?.debug?.frameErrors ?? 0}${g?.debug?.lastFrameError ? ` (${g.debug.lastFrameError})` : ''}`,
      `V 字航线    : peace=${g?.debug?.peacePose ? 1 : 0} 摆幅=${g?.debug?.peaceRange ?? '-'} 原因=${g?.debug?.peaceReason || '-'} 航线=${g?.routesVisible ? '显' : '隐'}`,
      `捏合昼夜    : pinch=${g?.debug?.pinchPose ? 1 : 0} 指尖距=${g?.debug?.pinchRatio ?? '-'} 原因=${g?.debug?.pinchReason || '-'} 昼夜=${g?.dayNightOn ? '开' : '关'}`,
      `冷却余量  : 航线=${Math.max(0, Math.ceil((g?.peaceCooldownUntilMs ?? 0) - performance.now()))}ms 昼夜=${Math.max(0, Math.ceil((g?.pinchCooldownUntilMs ?? 0) - performance.now()))}ms`,
      `左右 / 贴边: ${this._formatThumbLine(g)}`,
      `五指 E / 信: ${this._formatFingersLine(g)}`,
      `加载 / CSP : ${snap.modeLabel} | CSP: ${cspSummary} | 缓冲:${g?.recordBuffer?.length || 0}帧`,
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
