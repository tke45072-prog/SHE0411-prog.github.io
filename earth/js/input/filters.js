/**
 * 滤波器、二维共速 One Euro、临界阻尼弹簧与缓动数学工具 (js/input/filters.js)
 * V1.1 关键修复：
 * 1. 修复 One Euro 导数定义 bug：改存 prevRaw，rawDx = (value - prevRaw) / te（支持 ?preset=v1 对照旧行为）
 * 2. 新增 OneEuroFilter2D：掌心两轴共用速度模长定同一 cutoff + 导数噪声地板 + 最大截止频率封顶
 * 3. 单轴 OneEuroFilter 同步支持 noiseFloor 与 maxCutoff（供 ln(scale) 滤波使用）
 */

export function smoothingAlpha(te, cutoffHz) {
  const r = 2 * Math.PI * cutoffHz * te;
  return r / (r + 1);
}

export class LowPassFilter {
  constructor(initVal = 0) {
    this.y = initVal;
    this.s = initVal;
    this.initialized = false;
  }

  reset(val = 0) {
    this.y = val;
    this.s = val;
    this.initialized = false;
  }

  filter(val, alpha) {
    if (!this.initialized) {
      this.initialized = true;
      this.y = val;
      this.s = val;
      return val;
    }
    this.y = val;
    this.s = alpha * val + (1 - alpha) * this.s;
    return this.s;
  }
}

export class OneEuroFilter {
  constructor({
    minCutoff = 1.0,
    beta = 7.0,
    dCutoff = 2.5,
    maxCutoff = Infinity,
    noiseFloor = 0.0,
    legacyBug = false,
  } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.maxCutoff = maxCutoff;
    this.noiseFloor = noiseFloor;
    this.legacyBug = Boolean(legacyBug);
    this.xFilter = new LowPassFilter();
    this.dxFilter = new LowPassFilter();
    this.prevRaw = null;
    this.lastTimeSec = null;
    this.lastDerivative = 0;
  }

  configure(opts = {}) {
    if (opts.minCutoff !== undefined) this.minCutoff = opts.minCutoff;
    if (opts.beta !== undefined) this.beta = opts.beta;
    if (opts.dCutoff !== undefined) this.dCutoff = opts.dCutoff;
    if (opts.maxCutoff !== undefined) this.maxCutoff = opts.maxCutoff;
    if (opts.noiseFloor !== undefined) this.noiseFloor = opts.noiseFloor;
    if (opts.legacyBug !== undefined) this.legacyBug = Boolean(opts.legacyBug);
  }

  reset() {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.prevRaw = null;
    this.lastTimeSec = null;
    this.lastDerivative = 0;
  }

  filter(value, timestampSec) {
    if (this.lastTimeSec === null || !this.xFilter.initialized || this.prevRaw === null) {
      this.lastTimeSec = timestampSec;
      this.prevRaw = value;
      this.dxFilter.filter(0, 1);
      return this.xFilter.filter(value, 1);
    }

    const te = Math.max(1 / 240, Math.min(0.25, timestampSec - this.lastTimeSec));
    this.lastTimeSec = timestampSec;

    const ref = this.legacyBug ? this.xFilter.s : this.prevRaw;
    const rawDx = (value - ref) / te;
    this.prevRaw = value;

    const edValue = this.dxFilter.filter(rawDx, smoothingAlpha(te, this.dCutoff));
    this.lastDerivative = edValue;

    const effSpeed = Math.max(0, Math.abs(edValue) - this.noiseFloor);
    const cutoff = Math.min(this.maxCutoff, this.minCutoff + this.beta * effSpeed);
    return this.xFilter.filter(value, smoothingAlpha(te, cutoff));
  }
}

/**
 * 掌心专用二维共速 One Euro 滤波器：两轴共用速度模长定同一 cutoff，消除斜向移动相位畸变
 */
export class OneEuroFilter2D {
  constructor({
    minCutoff = 1.3,
    beta = 10.0,
    dCutoff = 3.0,
    maxCutoff = 12.0,
    noiseFloor = 0.025,
    legacyBug = false,
  } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.maxCutoff = maxCutoff;
    this.noiseFloor = noiseFloor;
    this.legacyBug = Boolean(legacyBug);

    this.xFilter = new LowPassFilter();
    this.yFilter = new LowPassFilter();
    this.dxFilter = new LowPassFilter();
    this.dyFilter = new LowPassFilter();
    this.prevRawX = null;
    this.prevRawY = null;
    this.lastTimeSec = null;
    this.lastSpeed = 0;
    this.lastDx = 0;
    this.lastDy = 0;
  }

  configure(opts = {}) {
    if (opts.minCutoff !== undefined) this.minCutoff = opts.minCutoff;
    if (opts.beta !== undefined) this.beta = opts.beta;
    if (opts.dCutoff !== undefined) this.dCutoff = opts.dCutoff;
    if (opts.maxCutoff !== undefined) this.maxCutoff = opts.maxCutoff;
    if (opts.noiseFloor !== undefined) this.noiseFloor = opts.noiseFloor;
    if (opts.legacyBug !== undefined) this.legacyBug = Boolean(opts.legacyBug);
  }

  reset() {
    this.xFilter.reset();
    this.yFilter.reset();
    this.dxFilter.reset();
    this.dyFilter.reset();
    this.prevRawX = null;
    this.prevRawY = null;
    this.lastTimeSec = null;
    this.lastSpeed = 0;
    this.lastDx = 0;
    this.lastDy = 0;
  }

  filter(x, y, timestampSec) {
    if (this.lastTimeSec === null || !this.xFilter.initialized || this.prevRawX === null) {
      this.lastTimeSec = timestampSec;
      this.prevRawX = x;
      this.prevRawY = y;
      this.dxFilter.filter(0, 1);
      this.dyFilter.filter(0, 1);
      return {
        x: this.xFilter.filter(x, 1),
        y: this.yFilter.filter(y, 1),
      };
    }

    const te = Math.max(1 / 240, Math.min(0.25, timestampSec - this.lastTimeSec));
    this.lastTimeSec = timestampSec;

    const refX = this.legacyBug ? this.xFilter.s : this.prevRawX;
    const refY = this.legacyBug ? this.yFilter.s : this.prevRawY;
    const rawDx = (x - refX) / te;
    const rawDy = (y - refY) / te;
    this.prevRawX = x;
    this.prevRawY = y;

    const alphaD = smoothingAlpha(te, this.dCutoff);
    const edx = this.dxFilter.filter(rawDx, alphaD);
    const edy = this.dyFilter.filter(rawDy, alphaD);
    this.lastDx = edx;
    this.lastDy = edy;

    const speed = Math.hypot(edx, edy);
    this.lastSpeed = speed;
    const effSpeed = Math.max(0, speed - this.noiseFloor);
    const cutoff = Math.min(this.maxCutoff, this.minCutoff + this.beta * effSpeed);
    const alpha = smoothingAlpha(te, cutoff);

    return {
      x: this.xFilter.filter(x, alpha),
      y: this.yFilter.filter(y, alpha),
    };
  }
}

const HALF_LIFE_OMEGA_CONST = 1.6783469900166605;

export function stepCriticallyDamped(current, velocity, target, halfLifeMs, dtSec) {
  if (halfLifeMs <= 0.5 || dtSec <= 0) {
    return { value: target, velocity: 0 };
  }
  const omega = HALF_LIFE_OMEGA_CONST / (halfLifeMs * 0.001);
  const x = current - target;
  const expTerm = Math.exp(-omega * dtSec);
  const temp = (velocity + omega * x) * dtSec;
  const nextVal = target + (x + temp) * expTerm;
  const nextVel = (velocity - omega * temp) * expTerm;
  return { value: nextVal, velocity: nextVel };
}

export function applySoftDeadzone(x, deadzone) {
  const ax = Math.abs(x);
  if (ax <= deadzone) return 0;
  const sign = x >= 0 ? 1 : -1;
  const excess = ax - deadzone;
  const knee = deadzone * 0.65;
  if (excess < knee && knee > 1e-6) {
    return sign * ((excess * excess) / (2 * knee));
  }
  return sign * (excess - knee * 0.5);
}

export function evalCubicBezier(x1, y1, x2, y2, t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;

  const sampleX = (u) => {
    const inv = 1 - u;
    return 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u;
  };
  const sampleDX = (u) => {
    const inv = 1 - u;
    return 3 * inv * inv * x1 + 6 * inv * u * (x2 - x1) + 3 * u * u * (1 - x2);
  };
  const sampleY = (u) => {
    const inv = 1 - u;
    return 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u;
  };

  let u = t;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(u) - t;
    if (Math.abs(err) < 1e-6) break;
    const dx = sampleDX(u);
    if (Math.abs(dx) < 1e-6) break;
    u = Math.max(0, Math.min(1, u - err / dx));
  }
  return sampleY(u);
}
