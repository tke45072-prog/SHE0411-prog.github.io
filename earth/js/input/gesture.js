/**
 * 隔空手势状态机与防抖防串轴处理核心 (js/input/gesture.js)
 * 严格落实 BRIEF 第 5 节全部细节：
 * - 掌心 = 手腕 (0) + 四个非拇指指根 MCP (5, 9, 13, 17) 的均值（完全不取抖动的指尖）
 * - 掌尺度 = sqrt(指根宽 |5-17| * 掌长 |0-9|) 几何平均
 * - 伸直判定：4 根非拇指手指由关节链夹角 + 指尖距腕相对指根距腕比例双重几何判定（不依赖 handedness 分数）
 * - 状态滞回：张掌 (>=3 伸直) 连续 3 次进入抓住；握拳 (<=1 伸直) 连续 3 次退出松手；非张掌连续 4 次退出；半握 (2 伸直) 保持当前状态
 * - 接手重锚零跳变 + 250ms 增益线性渐入
 * - 按检测时间戳的 One Euro 滤波
 * - 跳点保护（掌心跳 >20% 画幅或尺度跳 >25% 自动丢弃/重锚）
 * - 距离保护（太远 < minPalmScale / 太近 > maxPalmScale 暂停驱动并给出光标旁文字提示）
 * - 旋转与推拉互相降权（被抑制轴降至 25%，~80ms 连续恢复）
 * - 150-300ms 丢手自动松手 + 惯性滑停
 */
import { CONFIG } from '../config.js';
import { OneEuroFilter, applySoftDeadzone } from './filters.js';

const FINGERS = [
  [5, 6, 7, 8],     // 食指
  [9, 10, 11, 12],  // 中指
  [13, 14, 15, 16], // 无名指
  [17, 18, 19, 20], // 小指
];

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function dist3D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
}

function cosAngle3D(a, b, c) {
  const ux = a.x - b.x, uy = a.y - b.y, uz = (a.z || 0) - (b.z || 0);
  const vx = c.x - b.x, vy = c.y - b.y, vz = (c.z || 0) - (b.z || 0);
  const nu = Math.hypot(ux, uy, uz);
  const nv = Math.hypot(vx, vy, vz);
  if (nu < 1e-6 || nv < 1e-6) return 1;
  return (ux * vx + uy * vy + uz * vz) / (nu * nv);
}

/**
 * 计算非拇指四指的伸直根数 (0..4)，纯靠三维/二维骨骼几何，不依赖左右手分类分数
 */
export function countExtendedFingers(landmarks) {
  const wrist = landmarks[0];
  let extended = 0;

  for (let f = 0; f < FINGERS.length; f++) {
    const [mcpIdx, pipIdx, dipIdx, tipIdx] = FINGERS[f];
    const mcp = landmarks[mcpIdx];
    const pip = landmarks[pipIdx];
    const dip = landmarks[dipIdx];
    const tip = landmarks[tipIdx];

    const dWristMcp = dist2D(wrist, mcp);
    const dWristPip = dist2D(wrist, pip);
    const dWristTip = dist2D(wrist, tip);

    // 伸直手指：PIP 处接近直线（向量 mcp->pip 与 dip->pip 夹角 > ~135° 即 cos < -0.68）且指尖明显远离手腕
    const cosPip = cosAngle3D(mcp, pip, dip);
    const cosDip = cosAngle3D(pip, dip, tip);
    const radialExtended = dWristTip > dWristMcp * 1.48 && dWristTip > dWristPip * 1.12;
    const straightJoints = cosPip < -0.62 && cosDip < -0.52;

    if (radialExtended && straightJoints) {
      extended++;
    }
  }
  return extended;
}

/**
 * 提取镜像掌心坐标 [0..1] 与几何平均掌尺度
 */
export function extractPalmMetrics(landmarks) {
  const p0 = landmarks[0];
  const p5 = landmarks[5];
  const p9 = landmarks[9];
  const p13 = landmarks[13];
  const p17 = landmarks[17];

  const rawX = (p0.x + p5.x + p9.x + p13.x + p17.x) * 0.2;
  const rawY = (p0.y + p5.y + p9.y + p13.y + p17.y) * 0.2;

  // 前置摄像头镜像方向：用户手往右 -> 屏幕光标往右 (1 - rawX)
  const mirrorX = 1.0 - rawX;
  const mirrorY = rawY;

  const knuckleWidth = dist2D(p5, p17);
  const palmLength = dist2D(p0, p9);
  const palmScale = Math.sqrt(Math.max(1e-6, knuckleWidth * palmLength));

  return { x: mirrorX, y: mirrorY, scale: palmScale };
}

/**
 * 将 [0, 1] 掌心位置映射到中间 70% 有效画幅 [-0.5, +0.5]
 */
function mapActiveZone(u01) {
  const span = CONFIG.gesture.activeZoneRatio;
  const norm = (u01 - 0.5) / span;
  return Math.max(-0.62, Math.min(0.62, norm));
}

export class GestureProcessor {
  constructor(controller) {
    this.controller = controller;
    this.enabled = false;

    this.filterX = new OneEuroFilter({
      minCutoff: CONFIG.filters.palmMinCutoff,
      beta: CONFIG.filters.palmBeta,
      dCutoff: CONFIG.filters.palmDCutoff,
    });
    this.filterY = new OneEuroFilter({
      minCutoff: CONFIG.filters.palmMinCutoff,
      beta: CONFIG.filters.palmBeta,
      dCutoff: CONFIG.filters.palmDCutoff,
    });
    this.filterScale = new OneEuroFilter({
      minCutoff: CONFIG.filters.scaleMinCutoff,
      beta: CONFIG.filters.scaleBeta,
      dCutoff: CONFIG.filters.scaleDCutoff,
    });

    this.resetAll();
  }

  resetAll() {
    this.state = 'NO_HAND'; // 'NO_HAND' | 'IDLE_HAND' | 'GRABBED' | 'FIST' | 'TOO_FAR' | 'TOO_CLOSE'
    this.openStreak = 0;
    this.fistStreak = 0;
    this.notOpenStreak = 0;

    this.lastSeenMs = 0;
    this.lastTimestampSec = null;
    this.rawPrev = null;
    this.filteredPrev = null;

    this.anchor = null; // { palmX, palmY, scale, lon, lat, zoom, startMs, overrideToken }
    this.accumLon = 0;
    this.accumLat = 0;
    this.accumLogZoom = 0;

    // 防串轴动态增益 (0.25 .. 1.0)
    this.rotGain = 1.0;
    this.zoomGain = 1.0;

    this.hintText = '';
    this.palmPos = { x: 0.5, y: 0.5 };
    this.palmScale = 0;
    this.extendedCount = 0;
    this.landmarks = null;

    this.filterX.reset();
    this.filterY.reset();
    this.filterScale.reset();
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (!this.enabled) {
      if (this.state === 'GRABBED') {
        this.controller.endGestureHold({ withInertia: false });
      }
      this.resetAll();
    }
  }

  /**
   * 消费一次手部关键点推理结果
   * @param {Array|null} landmarks 21 个归一化关键点（或 null 表示当前帧未检出手）
   * @param {number} timestampMs 检测帧时间戳 (performance.now())
   */
  onDetectionResult(landmarks, timestampMs) {
    if (!this.enabled) return;

    if (!landmarks || landmarks.length < 21) {
      this.landmarks = null;
      if (
        this.state !== 'NO_HAND' &&
        timestampMs - this.lastSeenMs >= CONFIG.gesture.lostHandTimeoutMs
      ) {
        if (this.state === 'GRABBED') {
          this.controller.endGestureHold({ withInertia: true });
        }
        this.resetAll();
      }
      return;
    }

    const tSec = timestampMs * 0.001;
    const dtDetSec =
      this.lastTimestampSec !== null
        ? Math.max(0.005, Math.min(0.25, tSec - this.lastTimestampSec))
        : 1 / 30;
    this.lastTimestampSec = tSec;
    this.lastSeenMs = timestampMs;
    this.landmarks = landmarks;

    const raw = extractPalmMetrics(landmarks);

    // 1. 跳点保护：单次掌心跳变 > 20% 画幅 或 尺度相对跳变 > 25% -> 重置滤波器并在已抓握时重锚，不把瞬跳传给地球
    if (this.rawPrev) {
      const jumpPos = Math.hypot(raw.x - this.rawPrev.x, raw.y - this.rawPrev.y);
      const jumpScale = Math.abs(raw.scale - this.rawPrev.scale) / Math.max(0.02, this.rawPrev.scale);
      if (jumpPos > CONFIG.gesture.outlierPalmJump || jumpScale > CONFIG.gesture.outlierScaleJump) {
        this.rawPrev = raw;
        this.filterX.reset();
        this.filterY.reset();
        this.filterScale.reset();
        const fx = this.filterX.filter(raw.x, tSec);
        const fy = this.filterY.filter(raw.y, tSec);
        const fs = this.filterScale.filter(raw.scale, tSec);
        this.filteredPrev = { x: fx, y: fy, scale: fs };
        if (this.state === 'GRABBED') {
          this._reanchorAtCurrentView(fx, fy, fs, timestampMs, false);
        }
        return;
      }
    }
    this.rawPrev = raw;

    // 2. 按检测时间戳执行 One Euro 平滑
    const fx = this.filterX.filter(raw.x, tSec);
    const fy = this.filterY.filter(raw.y, tSec);
    const fs = this.filterScale.filter(raw.scale, tSec);

    this.palmPos = { x: fx, y: fy };
    this.palmScale = fs;

    // 3. 手距摄像头过远 / 过近保护
    if (fs < CONFIG.gesture.minPalmScale) {
      if (this.state === 'GRABBED') {
        this.controller.endGestureHold({ withInertia: false });
      }
      this.state = 'TOO_FAR';
      this.hintText = '靠近一点';
      this.openStreak = 0;
      this.filteredPrev = { x: fx, y: fy, scale: fs };
      return;
    }
    if (fs > CONFIG.gesture.maxPalmScale) {
      if (this.state === 'GRABBED') {
        this.controller.endGestureHold({ withInertia: false });
      }
      this.state = 'TOO_CLOSE';
      this.hintText = '远一点';
      this.openStreak = 0;
      this.filteredPrev = { x: fx, y: fy, scale: fs };
      return;
    }
    this.hintText = '';

    // 4. 若触控刚刚接管过屏幕，当前手势立刻退回等待重锚状态
    if (
      this.state === 'GRABBED' &&
      this.anchor &&
      this.controller.pointerOverrideCounter !== this.anchor.overrideToken
    ) {
      this.state = 'IDLE_HAND';
      this.openStreak = 0;
      this.anchor = null;
    }

    // 5. 手指伸直数与滞回状态机
    const ext = countExtendedFingers(landmarks);
    this.extendedCount = ext;

    if (ext >= 3) {
      this.openStreak++;
      this.fistStreak = 0;
      this.notOpenStreak = 0;
    } else if (ext <= 1) {
      this.fistStreak++;
      this.notOpenStreak++;
      this.openStreak = 0;
    } else {
      // ext === 2 半握：保持上一个状态（不计入进入，也不立即打断已抓握，仅缓慢累积非张掌帧）
      this.openStreak = 0;
      this.fistStreak = 0;
    }

    if (this.state !== 'GRABBED') {
      if (this.openStreak >= CONFIG.gesture.enterOpenCount && this.controller.activeSource !== 'pointer') {
        const ok = this._reanchorAtCurrentView(fx, fy, fs, timestampMs, true);
        if (ok) {
          this.state = 'GRABBED';
        }
      } else if (ext <= 1 && this.fistStreak >= 2) {
        this.state = 'FIST';
      } else if (this.state === 'NO_HAND' || this.state === 'TOO_FAR' || this.state === 'TOO_CLOSE') {
        this.state = ext <= 1 ? 'FIST' : 'IDLE_HAND';
      }
      this.filteredPrev = { x: fx, y: fy, scale: fs };
      return;
    }

    // 当前处于 GRABBED 状态：检查是否握拳松手或滞回退出
    if (
      this.fistStreak >= CONFIG.gesture.exitFistCount ||
      this.notOpenStreak >= CONFIG.gesture.exitGeneralCount
    ) {
      this.controller.endGestureHold({ withInertia: true });
      this.state = ext <= 1 ? 'FIST' : 'IDLE_HAND';
      this.anchor = null;
      this.openStreak = 0;
      this.filteredPrev = { x: fx, y: fy, scale: fs };
      return;
    }

    // 6. 已抓握驱动：计算防串轴互相降权 + 250ms 接管渐入 + 软死区增量
    this._driveGrabbed(fx, fy, fs, timestampMs, dtDetSec);
    this.filteredPrev = { x: fx, y: fy, scale: fs };
  }

  _reanchorAtCurrentView(fx, fy, fs, timestampMs, resetRamp) {
    const snap = this.controller.beginGestureHold();
    if (!snap) return false;
    this.anchor = {
      zoneX: mapActiveZone(fx),
      zoneY: mapActiveZone(fy),
      scale: fs,
      lon: snap.lon,
      lat: snap.lat,
      zoom: snap.zoom,
      startMs: resetRamp ? timestampMs : timestampMs - CONFIG.gesture.rampInMs,
      overrideToken: snap.overrideToken,
    };
    this.accumLon = snap.lon;
    this.accumLat = snap.lat;
    this.accumLogZoom = Math.log(snap.zoom);
    this.rotGain = 1.0;
    this.zoomGain = 1.0;
    this.prevZoneX = this.anchor.zoneX;
    this.prevZoneY = this.anchor.zoneY;
    this.prevLogScale = 0;
    return true;
  }

  _driveGrabbed(fx, fy, fs, timestampMs, dtDetSec) {
    if (!this.anchor) return;

    const zoneX = mapActiveZone(fx);
    const zoneY = mapActiveZone(fy);
    const relLogScale = Math.log(Math.max(1e-4, fs / this.anchor.scale));

    // 接管前 250ms 增益从 0 线性升到 1
    const ramp = Math.min(1.0, Math.max(0.0, (timestampMs - this.anchor.startMs) / CONFIG.gesture.rampInMs));

    // 计算瞬时掌心速度与对数尺度速度，实现旋转与推拉互相降权防串轴
    const prevZX = this.prevZoneX ?? zoneX;
    const prevZY = this.prevZoneY ?? zoneY;
    const prevLS = this.prevLogScale ?? relLogScale;

    const dZX = zoneX - prevZX;
    const dZY = zoneY - prevZY;
    const dLS = relLogScale - prevLS;

    this.prevZoneX = zoneX;
    this.prevZoneY = zoneY;
    this.prevLogScale = relLogScale;

    const palmSpeed = Math.hypot(dZX, dZY) / dtDetSec;
    const scaleSpeed = Math.abs(dLS) / dtDetSec;

    const ca = CONFIG.gesture.crossAxis;
    let targetRotGain = 1.0;
    let targetZoomGain = 1.0;

    if (scaleSpeed > ca.scaleVelSuppressThresh && palmSpeed < ca.palmVelQuietThresh) {
      // 用户正在专心前推/后收：旋转增益临时压到 25%
      targetRotGain = ca.minGain;
    } else if (palmSpeed > ca.palmVelSuppressThresh && scaleSpeed < ca.scaleVelQuietThresh) {
      // 用户正在明显横移转球：缩放增益临时压到 25%
      targetZoomGain = ca.minGain;
    }

    const alphaRecover = 1 - Math.exp(-(dtDetSec * 1000) / ca.recoverTauMs);
    this.rotGain += (targetRotGain - this.rotGain) * (targetRotGain < this.rotGain ? 0.65 : alphaRecover);
    this.zoomGain += (targetZoomGain - this.zoomGain) * (targetZoomGain < this.zoomGain ? 0.65 : alphaRecover);

    // 增量式软死区积分（使得防串轴降权与 250ms 渐入平滑无回跳，且手停在死区内绝对零飘移）
    const frameDeadzonePos = CONFIG.gesture.palmDeadzoneNorm * 0.45;
    const effDx = Math.abs(dZX) < frameDeadzonePos ? 0 : dZX;
    const effDy = Math.abs(dZY) < frameDeadzonePos ? 0 : dZY;

    const zoomSensitivity = 1 / Math.pow(Math.max(1.0, Math.exp(this.accumLogZoom)), 0.78);
    const dLon = -effDx * CONFIG.gesture.yawSpanDegAt1x * zoomSensitivity * ramp * this.rotGain;
    const dLat = effDy * CONFIG.gesture.pitchSpanDegAt1x * zoomSensitivity * ramp * this.rotGain;

    this.accumLon += dLon;
    this.accumLat = Math.max(
      -CONFIG.camera.maxLatDeg,
      Math.min(CONFIG.camera.maxLatDeg, this.accumLat + dLat)
    );

    // 缩放：对总相对 ln(scale/anchorScale) 施加 0.045 软死区，再乘防串轴平滑权重推进
    const deadzonedLog = applySoftDeadzone(relLogScale, CONFIG.gesture.scaleLogDeadzone);
    const desiredLogZoom =
      Math.log(this.anchor.zoom) + deadzonedLog * CONFIG.gesture.scaleZoomGain * ramp;
    const dLogZoom = (desiredLogZoom - this.accumLogZoom) * this.zoomGain;
    this.accumLogZoom = Math.max(
      0,
      Math.min(Math.log(CONFIG.camera.maxZoom), this.accumLogZoom + dLogZoom)
    );

    this.controller.setGestureTarget({
      lon: this.accumLon,
      lat: this.accumLat,
      zoom: Math.exp(this.accumLogZoom),
      dtSec: dtDetSec,
    });
  }

  /**
   * 渲染帧轮询超时丢手检查（防止无新检测帧回调时卡在 GRABBED）
   */
  tickTimeoutCheck(nowMs) {
    if (!this.enabled || this.state === 'NO_HAND') return;
    if (nowMs - this.lastSeenMs >= CONFIG.gesture.lostHandTimeoutMs + 40) {
      if (this.state === 'GRABBED') {
        this.controller.endGestureHold({ withInertia: true });
      }
      this.resetAll();
    }
  }

  getStatusLabelZh() {
    if (!this.enabled) return '触控 / 鼠标';
    switch (this.state) {
      case 'GRABBED':
        return '张掌抓住';
      case 'FIST':
        return '握拳松开';
      case 'TOO_FAR':
        return '手偏远 · 请靠近一点';
      case 'TOO_CLOSE':
        return '手偏近 · 请远一点';
      case 'IDLE_HAND':
        return '已识别手 · 张掌抓取';
      default:
        return '等待手入画';
    }
  }
}
