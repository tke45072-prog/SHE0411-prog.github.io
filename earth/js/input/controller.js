/**
 * 统一视角与镜头弹簧控制器 (js/input/controller.js)
 * V1.1 升级：
 * - 触控/鼠标/键盘弹簧保持 60ms / 90ms 不动
 * - 手势控制时使用依识别帧率分档的快弹簧
 * - 支持 freezeGestureAtCurrentPose() 首帧立即冻结到当前渲染姿态并清零弹簧与惯性速度（近距保护和丢手恢复共用）
 */
import * as THREE from '../../vendor/three.module.js';
import { CONFIG } from '../config.js';
import { latLonToVec3, vec3ToLatLon, wrapLonDeg } from '../astro.js';
import { stepCriticallyDamped, evalCubicBezier } from './filters.js';

export class GlobeViewController {
  constructor(camera) {
    this.camera = camera;
    this.reducedMotion =
      typeof window !== 'undefined'
        ? (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
        : false;
    if (typeof window !== 'undefined') {
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.addEventListener?.('change', (e) => {
        this.reducedMotion = e.matches;
      });
    }

    this.lonUnwrapped = CONFIG.camera.defaultLonDeg;
    this.latDeg = CONFIG.camera.defaultLatDeg;
    this.zoom = 1.0;

    this.targetLon = this.lonUnwrapped;
    this.targetLat = this.latDeg;
    this.targetZoom = 1.0;

    this.springVelLon = 0;
    this.springVelLat = 0;
    this.springVelZoom = 0;

    this.inertiaVelLon = 0;
    this.inertiaVelLat = 0;
    this.trackedVelLon = 0;
    this.trackedVelLat = 0;
    this.lastGestureTargetMs = -Infinity;
    this.inertiaDecayPerSec = CONFIG.spring.inertiaDecayPerSec;
    this.gestureZoom = false;

    this.activeSource = 'none'; // 'none' | 'pointer' | 'gesture'
    this.gestureFrozen = false;
    this.gestureRateHz = 30;
    this.pointerOverrideCounter = 0;
    this.lastInteractionMs = typeof performance !== 'undefined' ? performance.now() : 0;

    this.resetAnim = null;
    this.introScale = CONFIG.animation.introEarthStartScale;

    this.overviewDistance = 5.0;
    this.isMobileLayout = false;
    this._tmpPos = new THREE.Vector3();
    this._tmpTarget = new THREE.Vector3();
    this._qStart = new THREE.Quaternion();
    this._qEnd = new THREE.Quaternion();
    this._qCur = new THREE.Quaternion();
    this._uVec = new THREE.Vector3();

    const initW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const initH = typeof window !== 'undefined' ? window.innerHeight : 800;
    this.recomputeOverviewDistance(initW, initH, false);
  }

  recomputeOverviewDistance(viewportW, viewportH, isMobile) {
    this.isMobileLayout = Boolean(isMobile);
    const fovRad = (CONFIG.camera.fovDeg * Math.PI) / 180;
    const tanHalfFov = Math.tan(fovRad * 0.5);
    const R = CONFIG.camera.earthRadius;

    let diamRatio = CONFIG.camera.overviewScreenHeightRatio;
    const aspect = viewportW / Math.max(1, viewportH);
    const maxWidthDiamRatio = aspect * 0.84;
    if (diamRatio > maxWidthDiamRatio) {
      diamRatio = maxWidthDiamRatio;
    }

    const halfSpan = diamRatio * 0.5 * tanHalfFov;
    const sinAlpha = halfSpan / Math.sqrt(1 + halfSpan * halfSpan);
    this.overviewDistance = R / Math.max(0.05, sinAlpha);
  }

  markActivity(nowMs) {
    const t = typeof performance !== 'undefined' ? performance.now() : 0;
    this.lastInteractionMs = nowMs !== undefined ? nowMs : Math.max(this.lastInteractionMs, t);
  }

  setGestureRateHz(hz) {
    if (hz >= 27) this.gestureRateHz = 30;
    else if (hz >= 22) this.gestureRateHz = 24;
    else if (hz >= 17) this.gestureRateHz = 20;
    else this.gestureRateHz = 15;
  }

  _getActiveSpringHalfLives() {
    if (this.activeSource === 'gesture' && !CONFIG.gesture.useV1LegacyMode) {
      const map = CONFIG.spring.gestureByHz;
      const tier = map[this.gestureRateHz] || map[30];
      return tier;
    }
    return {
      rotHalfLifeMs: CONFIG.spring.rotHalfLifeMs,
      zoomHalfLifeMs: CONFIG.spring.zoomHalfLifeMs,
    };
  }

  cancelResetAnim() {
    if (this.resetAnim) {
      this.resetAnim = null;
    }
  }

  beginPointerHold() {
    this.cancelResetAnim();
    this.activeSource = 'pointer';
    this.gestureZoom = false;
    this.gestureFrozen = false;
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
    if (this.targetZoom < 1.0) this.targetZoom = 1.0;
    this.markActivity();
  }

  zoomByFactor(factor) {
    this.cancelResetAnim();
    this.gestureZoom = false;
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
      this.gestureZoom = false;
      this.targetZoom = Math.max(1.0, Math.min(CONFIG.camera.maxZoom, this.targetZoom + dZoom));
    }
    this.markActivity();
  }

  beginGestureHold() {
    if (this.activeSource === 'pointer') return null;
    this.cancelResetAnim();
    this.activeSource = 'gesture';
    this.gestureZoom = true;
    this.lastGestureTargetMs = -Infinity;
    this.gestureFrozen = false;
    this.inertiaVelLon = 0;
    this.inertiaVelLat = 0;
    this.trackedVelLon = 0;
    this.trackedVelLat = 0;
    this.springVelLon = 0;
    this.springVelLat = 0;
    this.springVelZoom = 0;
    this.targetLon = this.lonUnwrapped;
    this.targetLat = this.latDeg;
    this.targetZoom = Math.max(CONFIG.camera.gestureMinZoom, Math.min(CONFIG.camera.maxZoom, this.zoom));
    this.markActivity();
    return {
      lon: this.lonUnwrapped,
      lat: this.latDeg,
      zoom: this.targetZoom,
      overrideToken: this.pointerOverrideCounter,
    };
  }

  /**
   * 首帧冻结保持：立刻对齐当前显示姿态，普通丢手可保留待释放速度
   */
  freezeGestureAtCurrentPose({ preserveReleaseVelocity = false } = {}) {
    if (this.activeSource !== 'gesture') return null;
    this.gestureFrozen = true;
    this.targetLon = this.lonUnwrapped;
    this.targetLat = this.latDeg;
    this.targetZoom = Math.max(CONFIG.camera.gestureMinZoom, Math.min(CONFIG.camera.maxZoom, this.zoom));
    this.springVelLon = 0;
    this.springVelLat = 0;
    this.springVelZoom = 0;
    if (!preserveReleaseVelocity) {
      this.trackedVelLon = 0;
      this.trackedVelLat = 0;
    }
    this.inertiaVelLon = 0;
    this.inertiaVelLat = 0;
    this.markActivity();
    return {
      lon: this.lonUnwrapped,
      lat: this.latDeg,
      zoom: this.targetZoom,
    };
  }

  setGestureTarget({ lon, lat, zoom, dtSec, nowMs = performance.now() }) {
    if (this.activeSource !== 'gesture') return;
    this.gestureFrozen = false;
    const clampedLat = Math.max(-CONFIG.camera.maxLatDeg, Math.min(CONFIG.camera.maxLatDeg, lat));
    const clampedZoom = Math.max(CONFIG.camera.gestureMinZoom, Math.min(CONFIG.camera.maxZoom, zoom));

    if (dtSec > 0.002 && dtSec < 0.2) {
      const vLon = (lon - this.targetLon) / dtSec;
      const vLat = (clampedLat - this.targetLat) / dtSec;
      this.trackedVelLon = this.trackedVelLon * 0.62 + vLon * 0.38;
      this.trackedVelLat = this.trackedVelLat * 0.62 + vLat * 0.38;
      this.lastGestureTargetMs = nowMs;
    }

    this.targetLon = lon;
    this.targetLat = clampedLat;
    this.targetZoom = clampedZoom;
    this.markActivity();
  }

  endGestureHold({ withInertia = true, nowMs = performance.now(), lostAtMs = null } = {}) {
    if (this.activeSource !== 'gesture') return;
    this.activeSource = 'none';
    this.gestureFrozen = false;
    if (withInertia) {
      const ageSec = Math.max(0, (lostAtMs ?? nowMs) - this.lastGestureTargetMs) * 0.001;
      this._commitReleaseInertia(this.trackedVelLon, this.trackedVelLat, {
        maxSpeed: CONFIG.spring.gestureMaxInertiaDegPerSec,
        decayPerSec: CONFIG.spring.gestureInertiaDecayPerSec,
        ageSec,
        gain: lostAtMs === null ? 1 : CONFIG.spring.gestureLostInertiaScale,
      });
    } else {
      this.targetLon = this.lonUnwrapped;
      this.targetLat = this.latDeg;
      this.targetZoom = Math.max(CONFIG.camera.gestureMinZoom, Math.min(CONFIG.camera.maxZoom, this.zoom));
      this.springVelLon = 0;
      this.springVelLat = 0;
      this.springVelZoom = 0;
      this.inertiaVelLon = 0;
      this.inertiaVelLat = 0;
    }
    this.trackedVelLon = 0;
    this.trackedVelLat = 0;
    this.markActivity();
  }

  _commitReleaseInertia(vLon, vLat, {
    maxSpeed = CONFIG.spring.maxInertiaDegPerSec,
    decayPerSec = CONFIG.spring.inertiaDecayPerSec,
    ageSec = 0,
    gain = 1,
  } = {}) {
    if (this.reducedMotion) {
      this.inertiaVelLon = 0;
      this.inertiaVelLat = 0;
      return;
    }
    const speed = Math.hypot(vLon, vLat);
    const releaseSpeed = Math.min(speed, maxSpeed) * Math.exp(-decayPerSec * ageSec) * gain;
    if (releaseSpeed < 4.0) {
      this.inertiaVelLon = 0;
      this.inertiaVelLat = 0;
      return;
    }
    this.inertiaDecayPerSec = decayPerSec;
    const scale = releaseSpeed / speed;
    this.inertiaVelLon = vLon * scale;
    this.inertiaVelLat = vLat * scale * 0.75;
  }

  resetToDefault() {
    this.gestureZoom = false;
    this.activeSource = 'none';
    this.gestureFrozen = false;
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
      startMs: typeof performance !== 'undefined' ? performance.now() : 0,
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
      if (this.activeSource === 'none') {
        const speed = Math.hypot(this.inertiaVelLon, this.inertiaVelLat);
        if (speed > CONFIG.spring.minStopVelDegPerSec) {
          this.targetLon += this.inertiaVelLon * dt;
          this.targetLat = Math.max(
            -CONFIG.camera.maxLatDeg,
            Math.min(CONFIG.camera.maxLatDeg, this.targetLat + this.inertiaVelLat * dt)
          );
          const decay = Math.exp(-this.inertiaDecayPerSec * dt);
          this.inertiaVelLon *= decay;
          this.inertiaVelLat *= decay;
          this.lastInteractionMs = nowMs;
        } else {
          this.inertiaVelLon = 0;
          this.inertiaVelLat = 0;
          if (!this.reducedMotion && nowMs - this.lastInteractionMs >= CONFIG.animation.idleDelayMs) {
            this.targetLon -= CONFIG.animation.idleRotateDegPerSec * dt;
          }
        }
      } else {
        this.lastInteractionMs = nowMs;
      }

      const { rotHalfLifeMs, zoomHalfLifeMs } = this._getActiveSpringHalfLives();

      const sLon = stepCriticallyDamped(
        this.lonUnwrapped,
        this.springVelLon,
        this.targetLon,
        rotHalfLifeMs,
        dt
      );
      this.lonUnwrapped = sLon.value;
      this.springVelLon = sLon.velocity;

      const sLat = stepCriticallyDamped(
        this.latDeg,
        this.springVelLat,
        this.targetLat,
        rotHalfLifeMs,
        dt
      );
      this.latDeg = Math.max(-CONFIG.camera.maxLatDeg, Math.min(CONFIG.camera.maxLatDeg, sLat.value));
      this.springVelLat = sLat.velocity;

      const sZoom = stepCriticallyDamped(
        this.zoom,
        this.springVelZoom,
        this.targetZoom,
        zoomHalfLifeMs,
        dt
      );
      this.zoom = sZoom.value;
      this.springVelZoom = sZoom.velocity;
      if (this.gestureZoom) {
        const boundedZoom = Math.max(CONFIG.camera.gestureMinZoom, Math.min(CONFIG.camera.maxZoom, this.zoom));
        if (boundedZoom !== this.zoom) this.springVelZoom = 0;
        this.zoom = boundedZoom;
      }
    }

    if (this.camera) {
      const effectiveZoom = Math.max(0.75, this.zoom * this.introScale);
      const camDist = this.overviewDistance / effectiveZoom;
      const wrappedLon = wrapLonDeg(this.lonUnwrapped);

      latLonToVec3(this.latDeg, wrappedLon, camDist, this._tmpPos);
      this.camera.position?.copy?.(this._tmpPos);
      this.camera.up?.set?.(0, 1, 0);

      if (this.isMobileLayout) {
        const fovRad = (CONFIG.camera.fovDeg * Math.PI) / 180;
        const worldHeightAtOrigin = 2 * camDist * Math.tan(fovRad * 0.5);
        const yShift = worldHeightAtOrigin * CONFIG.camera.mobileCenterYOffsetRatio;
        this._tmpTarget.set(0, yShift, 0);
      } else {
        this._tmpTarget.set(0, 0, 0);
      }
      this.camera.lookAt?.(this._tmpTarget);
    }

    const zoomProgress = Math.max(
      0,
      Math.min(1, (this.zoom - 1.0) / (CONFIG.camera.maxZoom - 1.0))
    );

    return {
      latDeg: this.latDeg,
      lonDeg: wrapLonDeg(this.lonUnwrapped),
      zoomFactor: this.zoom,
      zoomProgress,
      camDist: this.overviewDistance / Math.max(0.75, this.zoom * this.introScale),
    };
  }
}
