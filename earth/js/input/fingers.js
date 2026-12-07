/**
 * 五指固定身份识别、单指可信度门控、独立滞回状态机与左右手锁定 (js/input/fingers.js)
 * 落实 BRIEF-V1.1-FINAL 第 1.2 节全部要求：
 * - 五指固定身份：拇(1-4) / 食(5-8) / 中(9-12) / 无(13-16) / 小(17-20)
 * - 长指伸直比 E = |MCP->TIP| / 三段骨长和（优先 worldLandmarks，图像坐标按宽高比校正 (x*W, y*H, z*W)）
 * - 进伸直 E>=0.84 / 出 <0.80；进弯曲 E<=0.65 / 出 >0.74；>=2 可信帧且证据 >=60ms 确认
 * - 拇指不进抓/放投票，单独算外展度 A=|4-17|/掌宽、捏合距 P=|4-8|/掌宽；pinch 进 P<0.28 / 出 P>0.42
 * - 单指可信度门控：贴边(<0.02/>0.98)、出界、骨长比偏离基线(<0.60/>1.55)、不可能关节角、指尖跳变 >0.35 掌宽 -> 单指冻结(<=150ms 虚线)，不掉整手
 * - 具名姿态：张掌(>=3 长指可信伸直且 0 可信弯曲)、握拳(>=3 长指可信真弯曲，废除伸直<=1松手)、半握保持
 * - 左右手：score>=0.505 且 5 帧中 3 帧同标签锁定，丢手 >=600ms 重投票
 */
import { CONFIG } from '../config.js';

export const FINGER_DEFS = [
  { key: 'thumb', zh: '拇', indices: [1, 2, 3, 4], isLong: false },
  { key: 'index', zh: '食', indices: [5, 6, 7, 8], isLong: true },
  { key: 'middle', zh: '中', indices: [9, 10, 11, 12], isLong: true },
  { key: 'ring', zh: '无', indices: [13, 14, 15, 16], isLong: true },
  { key: 'pinky', zh: '小', indices: [17, 18, 19, 20], isLong: true },
];

export const PALM_INDICES = [0, 5, 9, 13, 17];
export const SCALE_PAIRS = [
  [5, 17],
  [5, 13],
  [0, 9],
  [0, 5],
  [0, 17],
];

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function dist2(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function bendCos(pPrev, pMid, pNext) {
  // 返回段向量 (pMid - pPrev) 与 (pNext - pMid) 的夹角余弦：完全伸直 -> +1，直角 -> 0，对折 -> -1
  const ux = pMid.x - pPrev.x;
  const uy = pMid.y - pPrev.y;
  const uz = pMid.z - pPrev.z;
  const vx = pNext.x - pMid.x;
  const vy = pNext.y - pMid.y;
  const vz = pNext.z - pMid.z;
  const nu = Math.hypot(ux, uy, uz);
  const nv = Math.hypot(vx, vy, vz);
  if (nu < 1e-6 || nv < 1e-6) return 1;
  return (ux * vx + uy * vy + uz * vz) / (nu * nv);
}

function toAspectMetricPoints(landmarks, inputWidth = 640, inputHeight = 480) {
  const shortSide = Math.max(1, Math.min(inputWidth, inputHeight));
  const sx = inputWidth / shortSide;
  const sy = inputHeight / shortSide;
  const pts = new Array(21);
  for (let i = 0; i < 21; i++) {
    const p = landmarks[i];
    pts[i] = {
      x: p.x * sx,
      y: p.y * sy,
      z: (p.z || 0) * sx,
    };
  }
  return { pts, sx, sy, aspect: inputWidth / Math.max(1, inputHeight) };
}

function isPointNearEdge(pt, margin) {
  return (
    !Number.isFinite(pt.x) ||
    !Number.isFinite(pt.y) ||
    pt.x < margin ||
    pt.x > 1 - margin ||
    pt.y < margin ||
    pt.y > 1 - margin
  );
}

function isPointOutOfBounds(pt) {
  return (
    !Number.isFinite(pt.x) ||
    !Number.isFinite(pt.y) ||
    pt.x < -0.01 ||
    pt.x > 1.01 ||
    pt.y < -0.01 ||
    pt.y > 1.01
  );
}

export class FingerStateTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this.fingers = {};
    for (const def of FINGER_DEFS) {
      this.fingers[def.key] = {
        key: def.key,
        zh: def.zh,
        isLong: def.isLong,
        state: 'unknown', // 'extended' | 'half' | 'curled' | 'unknown'
        rawMetric: 0,
        smoothE: null,
        confidence: 0,
        trusted: false,
        nearEdge: false,
        outOfBounds: false,
        edgeDir: null, // { dx, dy }
        frozenUntilMs: 0,
        lastTrustedMs: -1e9,
        lastGoodState: 'unknown',
        lastTipImg: null,
        baselineBoneSum: null,
        badBoneStreak: 0,
        recoverStreak: 0,
        displayResetPending: true,
        candState: null,
        candStartMs: 0,
        candFrames: 0,
      };
    }

    this.thumbAbduction = 0;
    this.pinchRatio = 1.0;
    this.smoothA = null;
    this.smoothP = null;
    this.isPinching = false;
    this.pinchCand = null;
    this.pinchCandStartMs = 0;
    this.pinchCandFrames = 0;

    this.handednessHistory = [];
    this.lockedHandedness = null;
    this.frameHandedness = null;
    this.rawHandednessScore = 0;
    this.fullPalmOffsets = null;
    this.lastAnyHandMs = -Infinity;

    this.lastUpdateMs = null;
  }

  notifyNoHand(timestampMs) {
    const lostDur = timestampMs - this.lastAnyHandMs;
    this.frameHandedness = null;
    this.rawHandednessScore = 0;
    if (lostDur >= CONFIG.fingers.handednessResetLostMs) {
      this.handednessHistory.length = 0;
      this.lockedHandedness = null;
      this.fullPalmOffsets = null;
    }
    const resetBoneBaseline = lostDur >= 240;
    for (const def of FINGER_DEFS) {
      const f = this.fingers[def.key];
      f.trusted = false;
      f.wholeHandLost = true;
      f.confidence = 0;
      if (timestampMs > f.frozenUntilMs) {
        f.state = 'unknown';
      }
      if (resetBoneBaseline) {
        f.baselineBoneSum = null;
        f.badBoneStreak = 0;
        f.smoothE = null;
      }
      f.recoverStreak = 0;
      f.lastTipImg = null;
    }
    this.lastUpdateMs = timestampMs;
  }

  _updateHandedness(handednessInfo, timestampMs) {
    const cfg = CONFIG.fingers;
    if (timestampMs - this.lastAnyHandMs >= cfg.handednessResetLostMs) {
      this.handednessHistory.length = 0;
      this.fullPalmOffsets = null;
    }
    this.lastAnyHandMs = timestampMs;

    const label = handednessInfo?.label;
    const rawLabel = typeof label === 'string' ? label.trim().toLowerCase() : '';
    const score = handednessInfo?.score;
    this.rawHandednessScore = Number.isFinite(score) ? score : 0;
    this.frameHandedness = null;
    if ((rawLabel === 'left' || rawLabel === 'right') &&
        this.rawHandednessScore >= cfg.handednessMinScore && this.rawHandednessScore <= 1) {
      // 标签在未镜像的推理链路只校正一次，与骨架绘制的镜像坐标相互独立。
      const isRight = (rawLabel === 'right') !== CONFIG.hand.flipHandednessLabel;
      this.frameHandedness = isRight ? '右手' : '左手';
    }

    this.handednessHistory.push(this.frameHandedness);
    if (this.handednessHistory.length > cfg.handednessWindow) {
      this.handednessHistory.shift();
    }

    const rightVotes = this.handednessHistory.filter((label) => label === '右手').length;
    const leftVotes = this.handednessHistory.filter((label) => label === '左手').length;
    this.lockedHandedness = rightVotes >= cfg.handednessLockCount ? '右手'
      : leftVotes >= cfg.handednessLockCount ? '左手' : null;
  }

  /**
   * 单帧更新五指状态、掌部可信度与尺度五距离
   */
  update({
    landmarks,
    worldLandmarks = null,
    handedness = null,
    inputWidth = 640,
    inputHeight = 480,
    timestampMs,
  }) {
    if (!landmarks || landmarks.length < 21) {
      this.notifyNoHand(timestampMs);
      return this.getSnapshot(timestampMs);
    }

    const cfg = CONFIG.fingers;
    const dtMs =
      this.lastUpdateMs !== null ? Math.max(4, Math.min(250, timestampMs - this.lastUpdateMs)) : 33.3;
    this.lastUpdateMs = timestampMs;

    this._updateHandedness(handedness, timestampMs);

    const { pts: metricImgPts } = toAspectMetricPoints(landmarks, inputWidth, inputHeight);
    const hasWorld = Array.isArray(worldLandmarks) && worldLandmarks.length >= 21;
    const geomPts = hasWorld ? worldLandmarks : metricImgPts;

    // 掌部四点也可锚定。掌心和距离引导只使用可信点。
    const edgeFlags = landmarks.map((p) => isPointNearEdge(p, cfg.edgeMargin));
    const palmTrusted = PALM_INDICES.filter((idx) => !edgeFlags[idx]);
    const palmTrustedCount = palmTrusted.length;
    const palmAllTrusted = palmTrustedCount === PALM_INDICES.length;
    const palmRootNearEdge = edgeFlags[0];
    const edgeLandmarkCount = edgeFlags.filter(Boolean).length;

    // 沿用长边归一化。缩放基准只记录真正观测到的距离。
    const normDiv = Math.max(inputWidth, inputHeight) / Math.max(1, Math.min(inputWidth, inputHeight));
    const palmDistance = (a, b) => {
      if (edgeFlags[a] || edgeFlags[b]) return null;
      const distance = dist2(metricImgPts[a], metricImgPts[b]) / normDiv;
      return distance > 1e-4 ? distance : null;
    };
    const scaleDistances = SCALE_PAIRS.map(([a, b]) => palmDistance(a, b));
    const allScalePairsValid = scaleDistances.every((distance) => distance !== null);
    const [knuckleWidth, indexToRing, wristToMiddle] = scaleDistances;
    // 两个指根间隔约占三个间隔的 2/3。手腕失信时用掌宽近似掌长，只供距离引导和新抓入口。
    const partialWidth = indexToRing ?? palmDistance(9, 17);
    const palmWidthImg = Math.max(0.025, knuckleWidth ?? (partialWidth ?? 0) * 1.5);
    const palmLenImg = Math.max(0.025, wristToMiddle ?? palmDistance(0, 13) ?? palmWidthImg);
    const legacyCompatibleScale = Math.sqrt(palmWidthImg * palmLenImg);

    // 局部出画时沿用完整右掌的点位偏移，避免少算一个点使掌心突然偏移。
    if (this.frameHandedness === '左手') this.fullPalmOffsets = null;
    let cx = 0;
    let cy = 0;
    for (const idx of palmTrusted) {
      const offset = palmAllTrusted ? null : this.fullPalmOffsets?.[idx];
      cx += landmarks[idx].x - (offset?.x ?? 0);
      cy += landmarks[idx].y - (offset?.y ?? 0);
    }
    cx /= Math.max(1, palmTrustedCount);
    cy /= Math.max(1, palmTrustedCount);
    if (palmAllTrusted && this.frameHandedness === '右手') {
      this.fullPalmOffsets = Object.fromEntries(PALM_INDICES.map((idx) => [
        idx, { x: landmarks[idx].x - cx, y: landmarks[idx].y - cy },
      ]));
    }
    const palmMirrorX = 1 - cx;
    const palmMirrorY = cy;

    // 掌宽（3D 几何空间，供拇指 A/P 计算）
    const geomPalmWidth = Math.max(1e-4, dist3(geomPts[5], geomPts[17]));
    const alphaMetric = 1 - Math.exp(-dtMs / cfg.metricTauMs);

    // 逐指评估可信度与状态机
    for (const def of FINGER_DEFS) {
      const f = this.fingers[def.key];
      const [i0, i1, i2, i3] = def.indices;
      const p0 = landmarks[i0];
      const p1 = landmarks[i1];
      const p2 = landmarks[i2];
      const p3 = landmarks[i3];

      const nearEdge =
        isPointNearEdge(p0, cfg.edgeMargin) ||
        isPointNearEdge(p1, cfg.edgeMargin) ||
        isPointNearEdge(p2, cfg.edgeMargin) ||
        isPointNearEdge(p3, cfg.edgeMargin);
      const oob =
        isPointOutOfBounds(p0) ||
        isPointOutOfBounds(p1) ||
        isPointOutOfBounds(p2) ||
        isPointOutOfBounds(p3);

      f.nearEdge = nearEdge;
      f.outOfBounds = oob;
      f.edgeDir = nearEdge || oob ? this._computeEdgeDir(p3) : null;

      // 3 段骨长（图像宽高比空间检查骨段长比异常，3D 空间算伸直比）
      const b1Img = dist3(metricImgPts[i0], metricImgPts[i1]) / normDiv;
      const b2Img = dist3(metricImgPts[i1], metricImgPts[i2]) / normDiv;
      const b3Img = dist3(metricImgPts[i2], metricImgPts[i3]) / normDiv;
      const boneSumNorm = (b1Img + b2Img + b3Img) / Math.max(0.03, palmWidthImg);

      let boneAnomaly = false;
      if (knuckleWidth !== null && f.baselineBoneSum !== null && !nearEdge && !oob) {
        const ratio = boneSumNorm / Math.max(1e-4, f.baselineBoneSum);
        if (ratio < cfg.boneRatioMin || ratio > cfg.boneRatioMax) {
          boneAnomaly = true;
        }
      }

      // 关节角不可能检查：正常人手指弯曲同向，若 PIP 与 DIP 同时剧烈反向折角或单关节极端折返
      const g0 = geomPts[0];
      const gMcp = geomPts[i0];
      const gPip = geomPts[i1];
      const gDip = geomPts[i2];
      const gTip = geomPts[i3];
      const cosMcp = bendCos(g0, gMcp, gPip);
      const cosPip = bendCos(gMcp, gPip, gDip);
      const cosDip = bendCos(gPip, gDip, gTip);
      // 极不自然的锐角折回（相邻段夹角 > 155° 即 bendCos < -0.90）
      const impossibleJoint = cosPip < -0.90 || cosDip < -0.90;

      // 指尖单帧跳变检查 (> 0.35 掌宽)
      const tipMetric = { x: metricImgPts[i3].x / normDiv, y: metricImgPts[i3].y / normDiv };
      let tipJumpAnomaly = false;
      if (f.lastTipImg && dtMs < 90) {
        const jump = dist2(tipMetric, f.lastTipImg) / Math.max(0.03, palmWidthImg);
        if (jump > cfg.tipJumpPalmRatio * Math.max(1, dtMs / 33.3)) {
          tipJumpAnomaly = true;
        }
      }
      f.lastTipImg = tipMetric;

      const rawValid = !nearEdge && !oob && !boneAnomaly && !impossibleJoint && !tipJumpAnomaly;

      if (!rawValid) {
        f.trusted = false;
        f.confidence = nearEdge ? 0.25 : 0.0;
        f.recoverStreak = 0;
        f.candState = null;
        f.candFrames = 0;
        if (f.state !== 'unknown' && f.lastTrustedMs > 0 && timestampMs - f.lastTrustedMs <= cfg.freezeHoldMs) {
          f.frozenUntilMs = f.lastTrustedMs + cfg.freezeHoldMs;
          // 冻结期间保留视觉状态，但不作为可信票投入新抓/新握
        } else if (timestampMs > f.frozenUntilMs) {
          f.state = 'unknown';
        }
        continue;
      }

      // 单指局部失信恢复需连续 2 张可信帧；整手重入画首帧直接上报可信几何态由上层 3 帧恢复门控接管
      f.recoverStreak++;
      if (!f.wholeHandLost && f.recoverStreak < cfg.recoverFrames && f.lastTrustedMs > 0 && !f.trusted) {
        f.confidence = 0.5;
        continue;
      }
      f.wholeHandLost = false;

      if (!f.trusted) {
        f.displayResetPending = true;
      }
      f.trusted = true;
      f.confidence = 1.0;
      f.lastTrustedMs = timestampMs;

      // 更新该指稳定骨长基线
      if (knuckleWidth !== null) {
        f.baselineBoneSum = f.baselineBoneSum === null
          ? boneSumNorm
          : f.baselineBoneSum * 0.96 + boneSumNorm * 0.04;
      }

      // 计算伸直比 E = |MCP->TIP| / (|MCP->PIP| + |PIP->DIP| + |DIP->TIP|)
      const segSum = dist3(gMcp, gPip) + dist3(gPip, gDip) + dist3(gDip, gTip);
      const chord = dist3(gMcp, gTip);
      const rawE = segSum > 1e-6 ? Math.min(1.0, chord / segSum) : 0;
      f.rawMetric = rawE;
      f.smoothE = f.smoothE === null ? rawE : f.smoothE + alphaMetric * (rawE - f.smoothE);
      const E = f.smoothE;

      // MCP 折入掌心门槛（cosMcp < mcpFoldBlockCos 说明指根折向手腕/掌心，阻止判为伸直）
      const mcpFoldedIntoPalm = def.isLong && !palmRootNearEdge && cosMcp < cfg.mcpFoldBlockCos;

      const targetState = this._classifyFingerWithHysteresis(f.state, E, mcpFoldedIntoPalm, def.isLong);
      this._stepFingerStateConfirm(f, targetState, timestampMs);
    }

    // 拇指单独计算外展度 A = |4-17|/掌宽 与捏合距 P = |4-8|/掌宽
    const thumbF = this.fingers.thumb;
    const indexF = this.fingers.index;
    if (thumbF.trusted && knuckleWidth !== null) {
      const rawA = dist3(geomPts[4], geomPts[17]) / geomPalmWidth;
      this.smoothA = this.smoothA === null ? rawA : this.smoothA + alphaMetric * (rawA - this.smoothA);
      this.thumbAbduction = this.smoothA;
    }
    if (thumbF.trusted && indexF.trusted && knuckleWidth !== null) {
      const rawP = dist3(geomPts[4], geomPts[8]) / geomPalmWidth;
      this.smoothP = this.smoothP === null ? rawP : this.smoothP + alphaMetric * (rawP - this.smoothP);
      this.pinchRatio = this.smoothP;

      // 其余三长指中至少有 1 根伸直/半弯且非握拳，防握拳误触发 pinch
      const otherExtended =
        this.fingers.middle.state === 'extended' ||
        this.fingers.ring.state === 'extended' ||
        this.fingers.pinky.state === 'extended';
      const wantPinch = this.isPinching
        ? this.pinchRatio <= cfg.pinchExit
        : this.pinchRatio < cfg.pinchEnter && otherExtended;

      if (wantPinch !== this.isPinching) {
        if (this.pinchCand !== wantPinch) {
          this.pinchCand = wantPinch;
          this.pinchCandStartMs = timestampMs;
          this.pinchCandFrames = 1;
        } else {
          this.pinchCandFrames++;
          if (
            this.pinchCandFrames >= cfg.confirmMinFrames &&
            timestampMs - this.pinchCandStartMs >= cfg.confirmMs
          ) {
            this.isPinching = wantPinch;
            this.pinchCand = null;
          }
        }
      } else {
        this.pinchCand = null;
        this.pinchCandFrames = 0;
      }
    } else if (this.isPinching && this.pinchRatio > cfg.pinchExit) {
      this.isPinching = false;
    }

    // 统计四根长指的可信状态票数（绝不把 unknown 当成 curled！）
    let longTrustedCount = 0;
    let longExtendedCount = 0;
    let longCurledCount = 0;
    let longHalfCount = 0;
    let tipNearEdgeCount = 0;

    for (const def of FINGER_DEFS) {
      const f = this.fingers[def.key];
      if (f.nearEdge) tipNearEdgeCount++;
      if (!def.isLong) continue;
      if (f.trusted) {
        longTrustedCount++;
        if (f.state === 'extended') longExtendedCount++;
        else if (f.state === 'curled') longCurledCount++;
        else if (f.state === 'half') longHalfCount++;
      }
    }

    // 具名姿态组合（1.2 & 2.1 部分出画保活）
    let namedPose = 'UNKNOWN';
    if (longExtendedCount >= 3 && longCurledCount === 0) {
      namedPose = 'OPEN_PALM';
    } else if (longCurledCount >= 3) {
      namedPose = 'FIST';
    } else if (palmAllTrusted && longTrustedCount >= 3 && longExtendedCount >= 2 && longCurledCount === 0) {
      // 2.1 部分出画保活：掌部五点可信 + >=3 长指可信且 >=2 伸直 -> 仅用于延续已有张掌，不新抓
      namedPose = 'PARTIAL_OPEN_KEEPALIVE';
    } else if (this.isPinching) {
      namedPose = 'PINCH';
    } else if (longTrustedCount >= 3) {
      namedPose = 'HALF_GRIP';
    }

    return {
      timestampMs,
      palmMirrorX,
      palmMirrorY,
      legacyCompatibleScale,
      scaleDistances,
      allScalePairsValid,
      palmTrustedCount,
      palmAllTrusted,
      palmRootNearEdge,
      edgeLandmarkCount,
      tipNearEdgeCount,
      longTrustedCount,
      longExtendedCount,
      longCurledCount,
      longHalfCount,
      namedPose,
      isPinching: this.isPinching,
      thumbAbduction: this.thumbAbduction,
      pinchRatio: this.pinchRatio,
      handednessLabel: this.lockedHandedness,
      handednessScore: this.rawHandednessScore,
      frameHandedness: this.frameHandedness,
      fingers: this.fingers,
    };
  }

  _classifyFingerWithHysteresis(curState, E, mcpFoldedIntoPalm, isLong) {
    const cfg = CONFIG.fingers;
    const extEnter = isLong ? cfg.extendEnter : 0.92;
    const extExit = isLong ? cfg.extendExit : 0.88;
    const curlEnter = isLong ? cfg.curlEnter : 0.78;
    const curlExit = isLong ? cfg.curlExit : 0.83;

    if (curState === 'extended') {
      if (mcpFoldedIntoPalm || E < extExit) {
        return E <= curlEnter ? 'curled' : 'half';
      }
      return 'extended';
    }
    if (curState === 'curled') {
      if (E > curlExit) {
        return !mcpFoldedIntoPalm && E >= extEnter ? 'extended' : 'half';
      }
      return 'curled';
    }
    // 当前为 half 或 unknown：必须越过进入阈值
    if (!mcpFoldedIntoPalm && E >= extEnter) return 'extended';
    if (E <= curlEnter) return 'curled';
    return 'half';
  }

  _stepFingerStateConfirm(f, targetState, timestampMs) {
    if (f.state === 'unknown') {
      // 首次从 unknown 获得可信观测，2 帧内直接落入当前状态避免起步空窗
      f.state = targetState;
      f.lastGoodState = targetState;
      f.candState = null;
      f.candFrames = 0;
      return;
    }
    if (targetState === f.state) {
      f.candState = null;
      f.candFrames = 0;
      return;
    }
    if (f.candState !== targetState) {
      f.candState = targetState;
      f.candStartMs = timestampMs;
      f.candFrames = 1;
      return;
    }
    f.candFrames++;
    if (
      f.candFrames >= CONFIG.fingers.confirmMinFrames &&
      timestampMs - f.candStartMs >= CONFIG.fingers.confirmMs
    ) {
      f.state = targetState;
      f.lastGoodState = targetState;
      f.candState = null;
      f.candFrames = 0;
    }
  }

  _computeEdgeDir(tipPt) {
    // 镜像后的屏幕方向 (mx = 1 - tipPt.x, my = tipPt.y)
    const mx = 1 - tipPt.x;
    const my = tipPt.y;
    let dx = 0;
    let dy = 0;
    if (mx < 0.04) dx = -1;
    else if (mx > 0.96) dx = 1;
    if (my < 0.04) dy = -1;
    else if (my > 0.96) dy = 1;
    return dx || dy ? { dx, dy } : null;
  }

  getSnapshot(timestampMs = 0) {
    return {
      timestampMs,
      handednessLabel: this.lockedHandedness,
      handednessScore: this.rawHandednessScore,
      frameHandedness: this.frameHandedness,
      isPinching: this.isPinching,
      thumbAbduction: this.thumbAbduction,
      pinchRatio: this.pinchRatio,
      fingers: this.fingers,
    };
  }
}

/**
 * 计算相对于锚定五距离基准的中位数尺度比值
 */
export function computeMedianScaleRatio(curDistances, anchorDistances) {
  if (!curDistances || !anchorDistances) return null;
  const ratios = [];
  for (let i = 0; i < curDistances.length; i++) {
    const c = curDistances[i];
    const a = anchorDistances[i];
    if (c !== null && a !== null && c > 1e-4 && a > 1e-4) {
      ratios.push(c / a);
    }
  }
  if (ratios.length < 3) return null;
  ratios.sort((x, y) => x - y);
  const mid = ratios.length >> 1;
  return ratios.length % 2 === 1 ? ratios[mid] : 0.5 * (ratios[mid - 1] + ratios[mid]);
}
