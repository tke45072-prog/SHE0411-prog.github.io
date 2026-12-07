/**
 * 统一视角与镜头弹簧控制器 (js/input/controller.js)
 * 鼠标、触摸、键盘、摄像头隔空手势全部汇聚到此控制器：
 * - 共用同一套临界阻尼弹簧（旋转半衰期 60ms，缩放半衰期 90ms）与松手惯性
 * - 抓住期间零飘移；松手后才有带上限的惯性滑停
 * - 触屏/鼠标一碰立即接管手势
 * - 复位走四元数球面插值 (slerp) + cubic-bezier(0.65,0,0.35,1)，转角 > 90° 中途先拉远 10% 再推回
 * - 静止 4s 后 2.4°/s 极慢自转（prefers-reduced-motion 自动关闭自转与惯性）
 */
import * as THREE from '../../vendor/three.module.js';
import { CONFIG } from '../config.js';
import { latLonToVec3, vec3ToLatLon, wrapLonDeg } from '../astro.js';
import { stepCriticallyDamped, evalCubicBezier } from './filters.js';

export class GlobeViewController {
  constructor(camera) {
    this.camera = camera;
    this.reducedMotion =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.addEventListener?.('change', (e) => {
      this.reducedMotion = e.matches;
    });

    // 当前渲染姿态（连续经度以支持无限顺滑跨日界线旋转）
    this.lonUnwrapped = CONFIG.camera.defaultLonDeg;
    this.latDeg = CONFIG.camera.defaultLatDeg;
    this.zoom = 1.0;

    // 弹簧目标值与内部速度
    this.targetLon = this.lonUnwrapped;
    this.targetLat = this.latDeg;
    this.targetZoom = 1.0;

    this.springVelLon = 0;
    this.springVelLat = 0;
    this.springVelZoom = 0;

    // 松手惯性角速度（度/秒），仅在非按住状态下积分
    this.inertiaVelLon = 0;
    this.inertiaVelLat = 0;
    this.trackedVelLon = 0;
    this.trackedVelLat = 0;

    // 控制权状态：'none' | 'pointer' | 'gesture'
    this.activeSource = 'none';
    this.pointerOverrideCounter = 0; // 每次触控按下自增，通知手势模块重锚
    this.lastInteractionMs = performance.now();

    // 程序化复位动画状态
    this.resetAnim = null;

    // 首屏入场动画地球缩放因子 (0.92 -> 1.0)
    this.introScale = CONFIG.animation.introEarthStartScale;

    this.overviewDistance = 5.0;
    this.isMobileLayout = false;
    this._tmpPos = new THREE.Vector3();
    this._tmpTarget = new THREE.Vector3();
    this._qStart = new THREE.Quaternion();
    this._qEnd = new THREE.Quaternion();
    this._qCur = new THREE.Quaternion();
    this._uVec = new THREE.Vector3();

    this.recomputeOverviewDistance(window.innerWidth, window.innerHeight, false);
  }

  /**
   * 按「总览时地球直径占屏高约 45%」反算默认镜头距离
   */
  recomputeOverviewDistance(viewportW, viewportH, isMobile) {
    this.isMobileLayout = Boolean(isMobile);
    const fovRad = (CONFIG.camera.fovDeg * Math.PI) / 180;
    const tanHalfFov = Math.tan(fovRad * 0.5);
    const R = CONFIG.camera.earthRadius;

    // 精确投射公式：屏幕投影半高比例 hRatio = R / sqrt(d^2 - R^2) / tan(fov/2)
    // 在 390x844 手机上 320px / 844px ≈ 0.38~0.45，取移动端与窄屏适配保护防止地球溢出左右边缘
    let diamRatio = CONFIG.camera.overviewScreenHeightRatio;
    const aspect = viewportW / Math.max(1, viewportH);
    const maxWidthDiamRatio = aspect * 0.84;
    if (diamRatio > maxWidthDiamRatio) {
      diamRatio = maxWidthDiamRatio;
    }

    const halfSpan = (diamRatio * 0.5) * tanHalfFov;
    const sinAlpha = halfSpan / Math.sqrt(1 + halfSpan * halfSpan);
    this.overviewDistance = R / Math.max(0.05, sinAlpha);
  }

  markActivity() {
    this.lastInteractionMs = performance.now();
  }

  cancelResetAnim() {
    if (this.resetAnim) {
      this.resetAnim = null;
    }
  }

  /**
   * 触屏或鼠标按下：立即接管（若当时手势正在控制，强制手势让出控制权）
   */
  beginPointerHold() {
    this.cancelResetAnim();
    this.activeSource = 'pointer';
    this.pointerOverrideCounter++;
    this.inertiaVelLon = 0;
    this.inertiaVelLat = 0;
    this.trackedVelLon = 0;
    this.trackedVelLat = 0;
    this.targetLon = this.lonUnwrapped;
    this.targetLat = this.latDeg;
    this.markActivity();
  }

  movePointerDelta(dLonDeg, dLatDeg, dtSec) {
    if (this.activeSource !== 'pointer') this.beginPointerHold();
    this.targetLon += dLonDeg;
    this.targetLat = Math.max(
      -CONFIG.camera.maxLatDeg,
      Math.min(CONFIG.camera.maxLatDeg, this.targetLat + dLatDeg)
    );

    if (dtSec > 0.001 && dtSec < 0.15) {
      const instLon = dLonDeg / dtSec;
      const instLat = dLatDeg / dtSec;
      this.trackedVelLon = this.trackedVelLon * 0.55 + instLon * 0.45;
      this.trackedVelLat = this.trackedVelLat * 0.55 + instLat * 0.45;
    }
    this.markActivity();
  }

  endPointerHold() {
    if (this.activeSource !== 'pointer') return;
    this.activeSource = 'none';
    this._commitReleaseInertia(this.trackedVelLon, this.trackedVelLat);
    // 松手若低于 1.0x 则轻柔回弹到 1.0x
    if (this.targetZoom < 1.0) this.targetZoom = 1.0;
    this.markActivity();
  }

  zoomByFactor(factor) {
    this.cancelResetAnim();
    const next = this.targetZoom * factor;
    this.targetZoom = Math.max(
      this.activeSource === 'none' ? 1.0 : CONFIG.camera.minZoom,
      Math.min(CONFIG.camera.maxZoom, next)
    );
    this.markActivity();
  }

  nudgeByKeys(dLonDeg, dLatDeg, dZoom) {
    this.cancelResetAnim();
    this.inertiaVelLon = 0;
    this.inertiaVelLat = 0;
    if (dLonDeg || dLatDeg) {
      this.targetLon += dLonDeg;
      this.targetLat = Math.max(
        -CONFIG.camera.maxLatDeg,
        Math.min(CONFIG.camera.maxLatDeg, this.targetLat + dLatDeg)
      );
    }
    if (dZoom) {
      this.targetZoom = Math.max(1.0, Math.min(CONFIG.camera.maxZoom, this.targetZoom + dZoom));
    }
    this.markActivity();
  }

  /**
   * 手势接管锚定：返回当前精确姿态作为手势锚点，地球零跳动
   */
  beginGestureHold() {
    if (this.activeSource === 'pointer') return null; // 触控优先
    this.cancelResetAnim();
    this.activeSource = 'gesture';
    this.inertiaVelLon = 0;
    this.inertiaVelLat = 0;
    this.trackedVelLon = 0;
    this.trackedVelLat = 0;
    // 以当前实际渲染位置锚定，确保接手瞬间零跳变
    this.targetLon = this.lonUnwrapped;
    this.targetLat = this.latDeg;
    this.targetZoom = Math.max(1.0, Math.min(CONFIG.camera.maxZoom, this.zoom));
    this.markActivity();
    return {
      lon: this.lonUnwrapped,
      lat: this.latDeg,
      zoom: this.targetZoom,
      overrideToken: this.pointerOverrideCounter,
    };
  }

  setGestureTarget({ lon, lat, zoom, dtSec }) {
    if (this.activeSource !== 'gesture') return;
    const clampedLat = Math.max(-CONFIG.camera.maxLatDeg, Math.min(CONFIG.camera.maxLatDeg, lat));
    const clampedZoom = Math.max(1.0, Math.min(CONFIG.camera.maxZoom, zoom));

    if (dtSec > 0.002 && dtSec < 0.2) {
      const vLon = (lon - this.targetLon) / dtSec;
      const vLat = (clampedLat - this.targetLat) / dtSec;
      this.trackedVelLon = this.trackedVelLon * 0.62 + vLon * 0.38;
      this.trackedVelLat = this.trackedVelLat * 0.62 + vLat * 0.38;
    }

    this.targetLon = lon;
    this.targetLat = clampedLat;
    this.targetZoom = clampedZoom;
    this.markActivity();
  }

  endGestureHold({ withInertia = true } = {}) {
    if (this.activeSource !== 'gesture') return;
    this.activeSource = 'none';
    if (withInertia) {
      this._commitReleaseInertia(this.trackedVelLon, this.trackedVelLat);
    } else {
      this.inertiaVelLon = 0;
      this.inertiaVelLat = 0;
    }
    this.trackedVelLon = 0;
    this.trackedVelLat = 0;
    this.markActivity();
  }

  _commitReleaseInertia(vLon, vLat) {
    if (this.reducedMotion) {
      this.inertiaVelLon = 0;
      this.inertiaVelLat = 0;
      return;
    }
    const maxV = CONFIG.spring.maxInertiaDegPerSec;
    const speed = Math.hypot(vLon, vLat);
    if (speed < 4.0) {
      this.inertiaVelLon = 0;
      this.inertiaVelLat = 0;
      return;
    }
    const scale = speed > maxV ? maxV / speed : 1.0;
    this.inertiaVelLon = vLon * scale;
    this.inertiaVelLat = vLat * scale * 0.75;
  }

  /**
   * 触发程序化复位动画：
   * 900ms + 按转角加时（最长 1400ms），cubic-bezier(0.65,0,0.35,1)，四元数插值，
   * 转角 > 90° 时中途先拉远 10% 再推回。
   */
  resetToDefault() {
    this.activeSource = 'none';
    this.pointerOverrideCounter++;
    this.inertiaVelLon = 0;
    this.inertiaVelLat = 0;
    this.springVelLon = 0;
    this.springVelLat = 0;
    this.springVelZoom = 0;

    const curWrappedLon = wrapLonDeg(this.lonUnwrapped);
    const dstLon = CONFIG.camera.defaultLonDeg;
    const dstLat = CONFIG.camera.defaultLatDeg;

    const p0 = latLonToVec3(this.latDeg, curWrappedLon, 1.0);
    const p1 = latLonToVec3(dstLat, dstLon, 1.0);
    const v0 = new THREE.Vector3(p0.x, p0.y, p0.z).normalize();
    const v1 = new THREE.Vector3(p1.x, p1.y, p1.z).normalize();

    const dot = Math.max(-1, Math.min(1, v0.dot(v1)));
    const angleDeg = (Math.acos(dot) * 180) / Math.PI;

    const durationMs = Math.min(
      CONFIG.animation.resetMaxMs,
      CONFIG.animation.resetBaseMs + (angleDeg / 180) * 500
    );

    this._qStart.setFromUnitVectors(new THREE.Vector3(1, 0, 0), v0);
    this._qEnd.setFromUnitVectors(new THREE.Vector3(1, 0, 0), v1);

    this.resetAnim = {
      startMs: performance.now(),
      durationMs,
      qStart: this._qStart.clone(),
      qEnd: this._qEnd.clone(),
      startZoom: this.zoom,
      endZoom: 1.0,
      needsPullback: angleDeg > CONFIG.animation.resetPullbackThresholdDeg,
    };
    this.markActivity();
  }

  update(nowMs, dtSec) {
    const dt = Math.min(0.06, Math.max(0.001, dtSec));

    if (this.resetAnim) {
      const elapsed = nowMs - this.resetAnim.startMs;
      const rawT = Math.min(1, elapsed / this.resetAnim.durationMs);
      const eased = evalCubicBezier(0.65, 0.0, 0.35, 1.0, rawT);

      this._qCur.slerpQuaternions(this.resetAnim.qStart, this.resetAnim.qEnd, eased);
      this._uVec.set(1, 0, 0).applyQuaternion(this._qCur);
      const { latDeg, lonDeg } = vec3ToLatLon(this._uVec);

      this.lonUnwrapped = lonDeg;
      this.latDeg = Math.max(-CONFIG.camera.maxLatDeg, Math.min(CONFIG.camera.maxLatDeg, latDeg));
      this.targetLon = this.lonUnwrapped;
      this.targetLat = this.latDeg;

      let z = this.resetAnim.startZoom + (this.resetAnim.endZoom - this.resetAnim.startZoom) * eased;
      if (this.resetAnim.needsPullback) {
        // 中途拉远 10%（即缩放倍数临时减小约 9.1%）
        const arcDip = Math.sin(Math.PI * eased) * CONFIG.animation.resetPullbackRatio;
        z = z / (1 + arcDip);
      }
      this.zoom = z;
      this.targetZoom = z;

      if (rawT >= 1) {
        this.lonUnwrapped = CONFIG.camera.defaultLonDeg;
        this.latDeg = CONFIG.camera.defaultLatDeg;
        this.zoom = 1.0;
        this.targetLon = this.lonUnwrapped;
        this.targetLat = this.latDeg;
        this.targetZoom = 1.0;
        this.resetAnim = null;
        this.lastInteractionMs = nowMs;
      }
    } else {
      // 1. 仅在松手状态积分惯性或静止 4s 后极慢自转
      if (this.activeSource === 'none') {
        const speed = Math.hypot(this.inertiaVelLon, this.inertiaVelLat);
        if (speed > CONFIG.spring.minStopVelDegPerSec) {
          this.targetLon += this.inertiaVelLon * dt;
          this.targetLat = Math.max(
            -CONFIG.camera.maxLatDeg,
            Math.min(CONFIG.camera.maxLatDeg, this.targetLat + this.inertiaVelLat * dt)
          );
          const decay = Math.exp(-CONFIG.spring.inertiaDecayPerSec * dt);
          this.inertiaVelLon *= decay;
          this.inertiaVelLat *= decay;
          this.lastInteractionMs = nowMs; // 惯性滑停完再开始计 4s 静止自转
        } else {
          this.inertiaVelLon = 0;
          this.inertiaVelLat = 0;
          if (!this.reducedMotion && nowMs - this.lastInteractionMs >= CONFIG.animation.idleDelayMs) {
            // 地球自西向东自转 => 视角中心经度缓慢向西移 (-2.4°/s)
            this.targetLon -= CONFIG.animation.idleRotateDegPerSec * dt;
          }
        }
      }

      // 2. 临界阻尼弹簧平滑推进到目标姿态
      const sLon = stepCriticallyDamped(
        this.lonUnwrapped,
        this.springVelLon,
        this.targetLon,
        CONFIG.spring.rotHalfLifeMs,
        dt
      );
      this.lonUnwrapped = sLon.value;
      this.springVelLon = sLon.velocity;

      const sLat = stepCriticallyDamped(
        this.latDeg,
        this.springVelLat,
        this.targetLat,
        CONFIG.spring.rotHalfLifeMs,
        dt
      );
      this.latDeg = Math.max(-CONFIG.camera.maxLatDeg, Math.min(CONFIG.camera.maxLatDeg, sLat.value));
      this.springVelLat = sLat.velocity;

      const sZoom = stepCriticallyDamped(
        this.zoom,
        this.springVelZoom,
        this.targetZoom,
        CONFIG.spring.zoomHalfLifeMs,
        dt
      );
      this.zoom = sZoom.value;
      this.springVelZoom = sZoom.velocity;
    }

    // 3. 应用相机位置与朝向（含首屏入场缩放与手机端 48% 视觉中心微偏置）
    const effectiveZoom = Math.max(0.75, this.zoom * this.introScale);
    const camDist = this.overviewDistance / effectiveZoom;
    const wrappedLon = wrapLonDeg(this.lonUnwrapped);

    latLonToVec3(this.latDeg, wrappedLon, camDist, this._tmpPos);
    this.camera.position.copy(this._tmpPos);
    this.camera.up.set(0, 1, 0);

    if (this.isMobileLayout) {
      // 手机 390x844 让地球中心落在可用高度约 48%（即向屏幕上方微移 2% 视高）
      const fovRad = (CONFIG.camera.fovDeg * Math.PI) / 180;
      const worldHeightAtOrigin = 2 * camDist * Math.tan(fovRad * 0.5);
      const yShift = worldHeightAtOrigin * CONFIG.camera.mobileCenterYOffsetRatio;
      this._tmpTarget.set(0, yShift, 0);
    } else {
      this._tmpTarget.set(0, 0, 0);
    }
    this.camera.lookAt(this._tmpTarget);

    const zoomProgress = Math.max(
      0,
      Math.min(1, (this.zoom - 1.0) / (CONFIG.camera.maxZoom - 1.0))
    );

    return {
      latDeg: this.latDeg,
      lonDeg: wrappedLon,
      zoomFactor: this.zoom,
      zoomProgress,
      camDist,
    };
  }
}
