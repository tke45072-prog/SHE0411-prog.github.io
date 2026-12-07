/**
 * 滤波器、临界阻尼弹簧与缓动数学工具 (js/input/filters.js)
 * 1. OneEuroFilter：严格按采样时间戳 tSec 运行，帧率波动或降频 (30/20/15/10 Hz) 时截止频率物理特性恒定。
 * 2. criticallyDampedSpring：二阶临界阻尼弹簧精确解析解，按物理半衰期 halfLifeMs 参数化，无超调、帧率无关。
 * 3. solveCubicBezier：用于复位镜头动画 cubic-bezier(0.65, 0, 0.35, 1)。
 */

function smoothingAlpha(te, cutoffHz) {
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
  constructor({ minCutoff = 1.0, beta = 0.012, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xFilter = new LowPassFilter();
    this.dxFilter = new LowPassFilter();
    this.lastTimeSec = null;
    this.lastDerivative = 0;
  }

  reset() {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTimeSec = null;
    this.lastDerivative = 0;
  }

  filter(value, timestampSec) {
    if (this.lastTimeSec === null || !this.xFilter.initialized) {
      this.lastTimeSec = timestampSec;
      this.dxFilter.filter(0, 1);
      return this.xFilter.filter(value, 1);
    }

    const te = Math.max(1 / 240, Math.min(0.25, timestampSec - this.lastTimeSec));
    this.lastTimeSec = timestampSec;

    const rawDx = (value - this.xFilter.s) / te;
    const edValue = this.dxFilter.filter(rawDx, smoothingAlpha(te, this.dCutoff));
    this.lastDerivative = edValue;

    const cutoff = this.minCutoff + this.beta * Math.abs(edValue);
    return this.xFilter.filter(value, smoothingAlpha(te, cutoff));
  }
}

/**
 * 精确二阶临界阻尼弹簧单步更新：
 * e^(-w*T) * (1 + w*T) = 0.5  =>  w = 1.67834699 / halfLifeSec
 */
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

/**
 * 软死区函数：|x| <= deadzone 输出 0，超过后平滑连续无折角起步
 */
export function applySoftDeadzone(x, deadzone) {
  const ax = Math.abs(x);
  if (ax <= deadzone) return 0;
  const sign = x >= 0 ? 1 : -1;
  const excess = ax - deadzone;
  // 起始段二次柔化过渡，随后完全线性
  const knee = deadzone * 0.65;
  if (excess < knee && knee > 1e-6) {
    return sign * ((excess * excess) / (2 * knee));
  }
  return sign * (excess - knee * 0.5);
}

/**
 * 求解 CSS cubic-bezier(x1, y1, x2, y2) 在归一化时间 t [0,1] 处的进度
 */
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
