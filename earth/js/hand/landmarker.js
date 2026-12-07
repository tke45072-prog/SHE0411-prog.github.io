/**
 * 手部摄像头采集、requestVideoFrameCallback 最新帧调度与双向升降档推理引擎 (js/hand/landmarker.js)
 * V1.1 落实 BRIEF 第 1.1 & 3.1 节全部要求：
 * - 摄像头请求 640×480 @ ideal 30 / max 30（4:3 保垂直 FOV），读回 getSettings() 与真实 mediaTime
 * - 送模长边默认 480，支持双向阶梯 480@30 ↔ 384@30 ↔ 384@24 ↔ 384@20 ↔ 384@15（3s 窗、2 窗降、15s 稳升、30s 冷却）
 * - requestVideoFrameCallback 最新帧优先派发（rAF 兜底），最多 1 帧在途，30Hz 档无硬门控
 * - 统一回传 landmarks、worldLandmarks、handedness(label+score)、送模尺寸、真实 mediaTimeSec
 * - 支持 ?hand=main (默认) | worker | auto（空闲探针达标才切 Worker，带看门狗自动切回）
 */
import { CONFIG } from '../config.js';

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.max(0, Math.floor(sortedArr.length * p)));
  return sortedArr[idx];
}

function extractMainHandResult(res) {
  const lm = res?.landmarks?.[0] || null;
  const wlm = res?.worldLandmarks?.[0] || null;
  const hArr = res?.handednesses?.[0] || res?.handedness?.[0] || null;
  const h0 = Array.isArray(hArr) ? hArr[0] : hArr;
  const idxFallback = h0?.index === 1 ? 'Left' : h0?.index === 0 ? 'Right' : '';
  return {
    landmarks: lm,
    worldLandmarks: wlm,
    handedness: h0
      ? {
          label: h0.categoryName?.trim() || h0.displayName?.trim() || idxFallback,
          score: typeof h0.score === 'number' && Number.isFinite(h0.score) ? h0.score : 0,
          index: typeof h0.index === 'number' ? h0.index : -1,
        }
      : null,
  };
}

export class HandTrackerManager {
  constructor({
    loader,
    handMode = 'main', // 'main' | 'worker' | 'auto'
    preferWorker = false,
    isMobile = false,
    onLandmarks,
    onStatusChange,
    isGrabbedGetter = null,
    renderFrameMsGetter = null,
  }) {
    this.loader = loader;
    this.requestedMode = handMode || (preferWorker ? 'worker' : 'main');
    this.isMobile = Boolean(isMobile);
    this.onLandmarks = onLandmarks;
    this.onStatusChange = onStatusChange;
    this.isGrabbedGetter = isGrabbedGetter;
    this.renderFrameMsGetter = renderFrameMsGetter;

    this.running = false;
    this.initializing = false;
    this.threadMode = this.requestedMode === 'worker' ? 'worker' : 'main';
    this.delegateUsed = '-';

    this.cameraStatus = 'unrequested';
    this.cameraResolution = '-';
    this.cameraTrackSettings = null;
    this.errorReason = '';

    this.video = null;
    this.stream = null;
    this.scaleCanvas = null;
    this.scaleCtx = null;

    this.mainLandmarker = null;
    this.worker = null;
    this.handAssets = null;

    this.busy = false;
    this.busySinceMs = 0;
    this.rafId = 0;
    this.rvfcId = 0;
    this.useRvfc = false;
    this.lastVideoTime = -1;
    this.lastMediaTimeSec = null;
    this.lastDetectDispatchMs = 0;
    this.lastTimestampArgMs = 0;

    // 双向升降档阶梯状态
    this.ladder = CONFIG.hand.ladder;
    this.ladderIdx = CONFIG.gesture.useV1LegacyMode && isMobile ? 3 : 0;
    this.currentTargetHz = this.ladder[this.ladderIdx].targetHz;
    this.maxLongSide = this.ladder[this.ladderIdx].longSide;

    // 实时性能统计与 p50 / p95
    this.measuredHz = 0;
    this.lastInferMs = 0;
    this.avgInferMs = 0;
    this.inferP50Ms = 0;
    this.inferP95Ms = 0;
    this.e2eP95Ms = 0;
    this.inputSizeLabel = '-';

    this._inferSamples = [];
    this._e2eSamples = [];
    this._hzCounter = 0;
    this._hzWindowStart = performance.now();

    // 3s 健康窗升降档治理器
    this._govWindowStart = performance.now();
    this._govCount = 0;
    this._govE2e = [];
    this._badWindowStreak = 0;
    this._goodHoldMs = 0;
    this._upgradeCooldownUntilMs = 0;
    this._justUpgraded = false;

    // ?hand=auto 探针状态
    this._autoProbeDone = false;
    this._autoProbing = false;

    this._onVisibilityChange = () => {
      if (document.hidden && (this.running || this.initializing)) {
        this.stop('已切后台，摄像头自动关闭（再点「用手控制」可重开）');
      }
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);
  }

  _notify(extraMessage = '') {
    this.onStatusChange?.({
      running: this.running,
      initializing: this.initializing,
      threadMode: this.threadMode,
      requestedMode: this.requestedMode,
      delegate: this.delegateUsed,
      cameraStatus: this.cameraStatus,
      cameraResolution: this.cameraResolution,
      cameraSettings: this.cameraTrackSettings,
      inputSize: this.inputSizeLabel,
      ladderStep: `${this.maxLongSide}@${this.currentTargetHz}`,
      errorReason: extraMessage || this.errorReason,
      measuredHz: this.measuredHz,
      inferMs: this.avgInferMs || this.lastInferMs,
      inferP50Ms: this.inferP50Ms,
      inferP95Ms: this.inferP95Ms,
      e2eP95Ms: this.e2eP95Ms,
      targetHz: this.currentTargetHz,
    });
  }

  async _ensureEngineReady() {
    if (this.mainLandmarker || this.worker) return;

    if (
      this.requestedMode === 'worker' &&
      typeof Worker !== 'undefined' &&
      typeof createImageBitmap === 'function'
    ) {
      try {
        await this._initWorkerEngine();
        this.threadMode = 'worker';
        return;
      } catch (err) {
        console.warn('[HandTracker] Worker 模式初始化失败，自动回退主线程:', err);
        this._cleanupWorker();
      }
    }

    await this._initMainThreadEngine();
    this.threadMode = 'main';
  }

  async _initWorkerEngine() {
    const [wasmLoaderText, wasmRes, modelRes] = await Promise.all([
      this.loader.loadText('mediapipe_wasm_js', 'vendor/mediapipe/wasm/vision_wasm_internal.js', 'hand-lazy'),
      this.loader.loadBytes('mediapipe_wasm'),
      this.loader.loadBytes('hand_landmarker_model'),
    ]);

    const workerUrl = new URL('./landmarker-worker.js', import.meta.url);
    const visionBundleUrl = new URL('../../vendor/mediapipe/vision_bundle.mjs', import.meta.url).href;
    const worker = new Worker(workerUrl);

    const wasmCopy = new Uint8Array(wasmRes.uint8);
    const modelCopy = new Uint8Array(modelRes.uint8);

    const delegate = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Worker 初始化超时')), 18000);
      worker.onmessage = (ev) => {
        if (ev.data?.type === 'inited') {
          clearTimeout(timer);
          resolve(ev.data.delegate || 'GPU');
        } else if (ev.data?.type === 'init-error') {
          clearTimeout(timer);
          reject(new Error(ev.data.error || 'Worker 初始化失败'));
        }
      };
      worker.onerror = (e) => {
        clearTimeout(timer);
        reject(new Error(e.message || 'Worker 脚本加载异常'));
      };
      worker.postMessage(
        {
          type: 'init',
          visionBundleUrl,
          wasmLoaderText,
          wasmBytes: wasmCopy,
          modelBytes: modelCopy,
          minHandDetectionConfidence: CONFIG.hand.minHandDetectionConfidence,
          minHandPresenceConfidence: CONFIG.hand.minHandPresenceConfidence,
          minTrackingConfidence: CONFIG.hand.minTrackingConfidence,
        },
        [wasmCopy.buffer, modelCopy.buffer]
      );
    });

    worker.onmessage = (ev) => {
      const d = ev.data;
      if (d?.type === 'result') {
        this.busy = false;
        const now = performance.now();
        const e2eMs = Number.isFinite(d.dispatchWallMs) ? now - d.dispatchWallMs : d.inferMs;
        this._recordPerf(d.inferMs, e2eMs);
        if (this.running) {
          const lm = this._unpadLandmarks(d.landmarks);
          this.onLandmarks?.(
            {
              landmarks: lm,
              worldLandmarks: d.worldLandmarks || null,
              handedness: d.handedness || null,
              inputWidth: d.inputWidth || this.scaleCanvas?.width || 480,
              inputHeight: d.inputHeight || this.scaleCanvas?.height || 360,
              mediaTimeSec: d.mediaTimeSec ?? null,
              timestampMs: d.timestampMs,
            },
            d.timestampMs
          );
        }
      } else if (d?.type === 'detect-error') {
        this.busy = false;
      }
    };

    this.worker = worker;
    this.delegateUsed = delegate;
  }

  async _initMainThreadEngine() {
    const visionMod = await import('../../vendor/mediapipe/vision_bundle.mjs');
    const { HandLandmarker } = visionMod;
    this.handAssets = await this.loader.loadHandAssets();

    const wasmFileset = {
      wasmLoaderPath: this.handAssets.wasmLoaderPath,
      wasmBinaryPath: this.handAssets.wasmBinaryPath,
    };

    const createOpts = (delegate) => ({
      baseOptions: {
        modelAssetBuffer: new Uint8Array(this.handAssets.modelAssetBuffer),
        delegate,
      },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: CONFIG.hand.minHandDetectionConfidence,
      minHandPresenceConfidence: CONFIG.hand.minHandPresenceConfidence,
      minTrackingConfidence: CONFIG.hand.minTrackingConfidence,
    });

    try {
      this.mainLandmarker = await HandLandmarker.createFromOptions(wasmFileset, createOpts('GPU'));
      this.delegateUsed = 'GPU';
    } catch {
      this.handAssets.revoke?.();
      this.handAssets = await this.loader.loadHandAssets();
      this.mainLandmarker = await HandLandmarker.createFromOptions(
        {
          wasmLoaderPath: this.handAssets.wasmLoaderPath,
          wasmBinaryPath: this.handAssets.wasmBinaryPath,
        },
        createOpts('CPU')
      );
      this.delegateUsed = 'CPU';
    }
  }

  _resizeScaleCanvas() {
    if (!this.video) return;
    const vw = Math.max(1, this.video.videoWidth || 640);
    const vh = Math.max(1, this.video.videoHeight || 480);
    const scale = Math.min(1, this.maxLongSide / Math.max(vw, vh));
    const sw = Math.max(64, Math.round(vw * scale));
    const sh = Math.max(48, Math.round(vh * scale));
    if (!this.scaleCanvas) {
      this.scaleCanvas = document.createElement('canvas');
      this.scaleCtx = this.scaleCanvas.getContext('2d', { willReadFrequently: false });
    }
    if (this.scaleCanvas.width !== sw || this.scaleCanvas.height !== sh) {
      this.scaleCanvas.width = sw;
      this.scaleCanvas.height = sh;
    }
    this.inputSizeLabel = `${sw}×${sh}`;
  }

  async _openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.cameraStatus = 'unavailable';
      throw new Error('当前浏览器环境不支持摄像头访问，你仍可直接拖动地球');
    }

    this.cameraStatus = 'requesting';
    this._notify();

    const req =
      CONFIG.gesture.useV1LegacyMode && this.isMobile
        ? { width: 480, height: 360, idealFps: 30, maxFps: 30 }
        : CONFIG.hand.videoRequest;

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: req.width },
          height: { ideal: req.height },
          frameRate: { ideal: req.idealFps, max: req.maxFps },
        },
      });
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.cameraStatus = 'denied';
        throw new Error('摄像头权限未开启，可随时用手指或鼠标拖动地球');
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.cameraStatus = 'unavailable';
        throw new Error('未检测到可用摄像头，已保持触控 / 鼠标控制');
      }
      if (name === 'NotReadableError' || name === 'TrackStartError') {
        this.cameraStatus = 'unavailable';
        throw new Error('摄像头正被其他应用占用，已保持触控 / 鼠标控制');
      }
      this.cameraStatus = 'unavailable';
      throw new Error('无法开启摄像头，已保持触控 / 鼠标控制');
    }

    const track = stream.getVideoTracks?.()[0];
    if (track?.getSettings) {
      const st = track.getSettings();
      this.cameraTrackSettings = {
        width: st.width || null,
        height: st.height || null,
        frameRate: st.frameRate ? +Number(st.frameRate).toFixed(1) : null,
        facingMode: st.facingMode || 'user',
      };
    }

    const video = document.createElement('video');
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.setAttribute('autoplay', '');
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;

    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('摄像头画面等待超时')), 8000);
      video.onloadedmetadata = async () => {
        clearTimeout(t);
        try {
          await video.play();
          resolve();
        } catch (e) {
          reject(e);
        }
      };
      video.onerror = () => {
        clearTimeout(t);
        reject(new Error('摄像头视频流异常'));
      };
    });

    this.stream = stream;
    this.video = video;
    this.cameraStatus = 'granted';
    const fpsTag = this.cameraTrackSettings?.frameRate
      ? `@${this.cameraTrackSettings.frameRate}fps`
      : '';
    this.cameraResolution = `${video.videoWidth}×${video.videoHeight}${fpsTag}`;

    this._applyLadderStep(this.ladderIdx);
  }

  _applyLadderStep(idx) {
    const clamped = Math.max(0, Math.min(this.ladder.length - 1, idx));
    this.ladderIdx = clamped;
    const step = this.ladder[clamped];
    this.maxLongSide = step.longSide;
    this.currentTargetHz = step.targetHz;
    this._resizeScaleCanvas();
  }

  async start() {
    if (this.running || this.initializing) return true;
    this.initializing = true;
    this.errorReason = '';
    this._notify();

    try {
      const [engineRes, camRes] = await Promise.allSettled([
        this._ensureEngineReady(),
        this._openCamera(),
      ]);

      if (engineRes.status === 'rejected') {
        this._stopStreamOnly();
        const reason = engineRes.reason?.message || '手势模型加载失败，已回到触控模式';
        this.errorReason = reason;
        this.initializing = false;
        this._notify(reason);
        return false;
      }

      if (camRes.status === 'rejected') {
        const reason = camRes.reason?.message || '摄像头不可用，已回到触控模式';
        this.errorReason = reason;
        this.initializing = false;
        this._notify(reason);
        return false;
      }

      this.initializing = false;
      this.running = true;
      this.busy = false;
      this.lastVideoTime = -1;
      this.lastMediaTimeSec = null;
      const now = performance.now();
      this._hzCounter = 0;
      this._hzWindowStart = now;
      this._govWindowStart = now;
      this._govCount = 0;
      this._govE2e = [];
      this._notify();

      this._startFramePump();
      return true;
    } catch (err) {
      this.initializing = false;
      this.running = false;
      this._stopStreamOnly();
      this.errorReason = err?.message || '开启手势控制失败';
      this._notify(this.errorReason);
      return false;
    }
  }

  _startFramePump() {
    this.useRvfc = typeof this.video?.requestVideoFrameCallback === 'function';
    if (this.useRvfc) {
      const onVideoFrame = (nowMs, metadata) => {
        if (!this.running || !this.video) return;
        this.rvfcId = this.video.requestVideoFrameCallback(onVideoFrame);
        this._onFrameCandidate(nowMs, metadata?.mediaTime ?? this.video.currentTime);
      };
      this.rvfcId = this.video.requestVideoFrameCallback(onVideoFrame);
    }
    // 同时保留轻量 rAF 看门狗（既为不支持 rVFC 的环境兜底，也监控 Worker 卡死自动切回主线程）
    const tickRaf = () => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(tickRaf);
      const now = performance.now();

      // Worker 看门狗：单帧在途超过 650ms 视为卡死，切回主线程
      if (this.busy && this.threadMode === 'worker' && now - this.busySinceMs > 650) {
        console.warn('[HandTracker] Worker 响应超时，看门狗自动切回主线程');
        this.busy = false;
        this._fallbackWorkerToMain();
      }

      if (!this.useRvfc && this.video && this.video.readyState >= 2) {
        const vTime = this.video.currentTime;
        if (vTime !== this.lastVideoTime) {
          this.lastVideoTime = vTime;
          this._onFrameCandidate(now, vTime);
        }
      }
    };
    this.rafId = requestAnimationFrame(tickRaf);
  }

  async _fallbackWorkerToMain() {
    this._cleanupWorker();
    if (!this.mainLandmarker) {
      try {
        await this._initMainThreadEngine();
      } catch (e) {
        console.warn('[HandTracker] 回退主线程初始化失败:', e);
      }
    }
    this.threadMode = 'main';
    this._notify();
  }

  _drawInputCanvas() {
    const sw = this.scaleCanvas.width;
    const sh = this.scaleCanvas.height;
    const pad = CONFIG.hand.padScaleFlag;
    if (pad < 0.999) {
      // ?pad=0.85 实验开关：四周留黑边将画面缩进中心，测试贴边手指补全效果
      this.scaleCtx.fillStyle = '#000000';
      this.scaleCtx.fillRect(0, 0, sw, sh);
      const dw = Math.round(sw * pad);
      const dh = Math.round(sh * pad);
      const ox = Math.round((sw - dw) * 0.5);
      const oy = Math.round((sh - dh) * 0.5);
      this.scaleCtx.drawImage(this.video, ox, oy, dw, dh);
    } else {
      this.scaleCtx.drawImage(this.video, 0, 0, sw, sh);
    }
  }

  _unpadLandmarks(lm) {
    if (!lm || CONFIG.hand.padScaleFlag >= 0.999) return lm;
    const pad = CONFIG.hand.padScaleFlag;
    const margin = (1 - pad) * 0.5;
    return lm.map((p) => ({
      x: (p.x - margin) / pad,
      y: (p.y - margin) / pad,
      z: (p.z || 0) / pad,
    }));
  }

  _onFrameCandidate(nowMs, mediaTimeSec) {
    if (!this.running || this.busy || !this.video || this.video.readyState < 2) return;

    // 30Hz 档最新帧直发无硬门控；仅当降档至 24/20/15Hz 时按目标间隔节流
    if (this.currentTargetHz < 29) {
      const minIntervalMs = (1000 / this.currentTargetHz) * 0.90;
      if (nowMs - this.lastDetectDispatchMs < minIntervalMs) return;
    }

    if (mediaTimeSec !== undefined && mediaTimeSec === this.lastMediaTimeSec && this.useRvfc) {
      return;
    }
    this.lastMediaTimeSec = mediaTimeSec;
    this.lastDetectDispatchMs = nowMs;

    const tsMs = Math.max(this.lastTimestampArgMs + 1, Math.floor(nowMs));
    this.lastTimestampArgMs = tsMs;

    this._drawInputCanvas();
    const sw = this.scaleCanvas.width;
    const sh = this.scaleCanvas.height;

    if (this.threadMode === 'worker' && this.worker) {
      this.busy = true;
      this.busySinceMs = nowMs;
      createImageBitmap(this.scaleCanvas)
        .then((bitmap) => {
          if (!this.running || !this.worker) {
            bitmap.close();
            this.busy = false;
            return;
          }
          this.worker.postMessage(
            {
              type: 'detect',
              bitmap,
              timestampMs: tsMs,
              mediaTimeSec,
              dispatchWallMs: nowMs,
            },
            [bitmap]
          );
        })
        .catch(() => {
          this.busy = false;
        });
    } else if (this.mainLandmarker) {
      this.busy = true;
      this.busySinceMs = nowMs;
      const t0 = performance.now();
      try {
        const res = this.mainLandmarker.detectForVideo(this.scaleCanvas, tsMs);
        const t1 = performance.now();
        const inferMs = t1 - t0;
        this._recordPerf(inferMs, t1 - nowMs);
        const extracted = extractMainHandResult(res);
        const lm = this._unpadLandmarks(extracted.landmarks);
        this.onLandmarks?.(
          {
            landmarks: lm,
            worldLandmarks: extracted.worldLandmarks,
            handedness: extracted.handedness,
            inputWidth: sw,
            inputHeight: sh,
            mediaTimeSec,
            timestampMs: tsMs,
          },
          tsMs
        );
      } catch (err) {
        console.warn('[HandTracker] detectForVideo 异常:', err);
      } finally {
        this.busy = false;
      }

      // ?hand=auto 空闲探针（仅在未抓手且尚未探针时测一次 Worker 开销）
      if (
        this.requestedMode === 'auto' &&
        !this._autoProbeDone &&
        !this._autoProbing &&
        this._inferSamples.length >= 25 &&
        !(this.isGrabbedGetter?.())
      ) {
        this._runAutoWorkerProbe();
      }
    }
  }

  _recordPerf(inferMs, e2eMs) {
    this.lastInferMs = inferMs;
    this.avgInferMs = this.avgInferMs > 0 ? this.avgInferMs * 0.82 + inferMs * 0.18 : inferMs;
    this._inferSamples.push(inferMs);
    if (this._inferSamples.length > 90) this._inferSamples.shift();
    this._e2eSamples.push(e2eMs);
    if (this._e2eSamples.length > 90) this._e2eSamples.shift();

    this._hzCounter++;
    this._govCount++;
    this._govE2e.push(e2eMs);

    const now = performance.now();
    const elapsed1s = now - this._hzWindowStart;
    if (elapsed1s >= 1000) {
      this.measuredHz = Math.round((this._hzCounter * 1000) / elapsed1s);
      this._hzCounter = 0;
      this._hzWindowStart = now;

      const sortedInfer = [...this._inferSamples].sort((a, b) => a - b);
      const sortedE2e = [...this._e2eSamples].sort((a, b) => a - b);
      this.inferP50Ms = +percentile(sortedInfer, 0.5).toFixed(1);
      this.inferP95Ms = +percentile(sortedInfer, 0.95).toFixed(1);
      this.e2eP95Ms = +percentile(sortedE2e, 0.95).toFixed(1);
      this._notify();
    }

    // 3s 健康窗双向升降档评估
    const govCfg = CONFIG.hand.governor;
    const govElapsed = now - this._govWindowStart;
    if (govElapsed >= govCfg.windowMs) {
      const actualHz = (this._govCount * 1000) / govElapsed;
      const sortedWinE2e = [...this._govE2e].sort((a, b) => a - b);
      const winP95 = percentile(sortedWinE2e, 0.95);
      const step = this.ladder[this.ladderIdx];
      const camFps = this.cameraTrackSettings?.frameRate || 30;
      const expectedHz = Math.min(step.targetHz, camFps);

      this._govWindowStart = now;
      this._govCount = 0;
      this._govE2e = [];

      const overloaded =
        winP95 > step.maxE2eP95Ms || (expectedHz >= 15 && actualHz < expectedHz * step.minRatioHz);

      if (overloaded) {
        this._goodHoldMs = 0;
        this._badWindowStreak++;
        if (this._justUpgraded) {
          // 试升档失败：立即退回并冷却 30s
          this._justUpgraded = false;
          this._upgradeCooldownUntilMs = now + govCfg.cooldownMs;
          if (this.ladderIdx < this.ladder.length - 1) {
            this._applyLadderStep(this.ladderIdx + 1);
            this._badWindowStreak = 0;
            this._notify();
          }
        } else if (
          this._badWindowStreak >= govCfg.downgradeWindows &&
          this.ladderIdx < this.ladder.length - 1
        ) {
          this._applyLadderStep(this.ladderIdx + 1);
          this._badWindowStreak = 0;
          this._notify();
        }
      } else {
        this._badWindowStreak = 0;
        this._justUpgraded = false;
        if (this.ladderIdx > 0 && now >= this._upgradeCooldownUntilMs) {
          this._goodHoldMs += govElapsed;
          if (this._goodHoldMs >= govCfg.upgradeHoldMs) {
            this._goodHoldMs = 0;
            this._justUpgraded = true;
            this._applyLadderStep(this.ladderIdx - 1);
            this._notify();
          }
        }
      }
    }
  }

  async _runAutoWorkerProbe() {
    this._autoProbing = true;
    try {
      if (typeof Worker === 'undefined' || typeof createImageBitmap !== 'function' || !this.scaleCanvas) {
        this._autoProbeDone = true;
        return;
      }
      const mainRenderMs = this.renderFrameMsGetter ? this.renderFrameMsGetter() : 16.7;
      // 测量 createImageBitmap 开销 p95
      const bmpTimes = [];
      for (let i = 0; i < 6; i++) {
        const t0 = performance.now();
        const bmp = await createImageBitmap(this.scaleCanvas);
        bmpTimes.push(performance.now() - t0);
        bmp.close();
      }
      bmpTimes.sort((a, b) => a - b);
      const bmpP95 = percentile(bmpTimes, 0.95);
      const probeCfg = CONFIG.hand.workerProbe;

      // 只有当主线程渲染帧耗时确实受到推理挤压 (> 20ms) 且 bitmap 开销 <= 6ms、当前松手空闲时才切 Worker
      if (
        bmpP95 <= probeCfg.maxTransferP95Ms &&
        mainRenderMs > probeCfg.maxRenderP95Ms &&
        !(this.isGrabbedGetter?.())
      ) {
        await this._initWorkerEngine();
        if (this.running && !(this.isGrabbedGetter?.())) {
          this.threadMode = 'worker';
          this._notify();
        } else {
          this._cleanupWorker();
        }
      }
    } catch {
      this._cleanupWorker();
    } finally {
      this._autoProbing = false;
      this._autoProbeDone = true;
    }
  }

  _stopStreamOnly() {
    if (this.video && this.rvfcId && typeof this.video.cancelVideoFrameCallback === 'function') {
      try {
        this.video.cancelVideoFrameCallback(this.rvfcId);
      } catch {
        // ignore
      }
      this.rvfcId = 0;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
  }

  _cleanupWorker() {
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'close' });
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }

  stop(reasonMsg = '') {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.running = false;
    this.initializing = false;
    this.busy = false;
    this.measuredHz = 0;
    this._stopStreamOnly();
    if (this.cameraStatus === 'granted' || this.cameraStatus === 'requesting') {
      this.cameraStatus = 'stopped';
    }
    if (reasonMsg) {
      this.errorReason = reasonMsg;
    }
    this._notify(reasonMsg);
  }

  dispose() {
    this.stop();
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this._cleanupWorker();
    try {
      this.mainLandmarker?.close?.();
    } catch {
      // ignore
    }
    this.mainLandmarker = null;
    this.handAssets?.revoke?.();
    this.handAssets = null;
  }
}
