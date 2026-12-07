/**
 * 手部摄像头采集与主线程 / Worker 双模推理调度器 (js/hand/landmarker.js)
 * - 严格懒加载：只有用户点击「用手控制」调用 start() 后，才动态 import vision_bundle.mjs、下载 wasm 与模型、请求摄像头
 * - 支持 ?hand=main (默认) 与 ?hand=worker 切换；Worker 初始化失败自动无感回退主线程
 * - 输入帧缩放到 <= 480px (桌面) / <= 384px (手机) 长边，控制推理频率 30Hz / 20Hz，跟不上自动降频到 15 / 10 Hz
 * - 只处理新视频帧，单飞锁 (busy) 忙时自动丢旧帧不堆积
 * - 切后台 / 锁屏 (visibilitychange -> hidden) 立即关闭摄像头释放绿灯，回来需用户重新点开
 */
import { CONFIG } from '../config.js';

export class HandTrackerManager {
  constructor({ loader, preferWorker = false, isMobile = false, onLandmarks, onStatusChange }) {
    this.loader = loader;
    this.preferWorker = Boolean(preferWorker);
    this.isMobile = Boolean(isMobile);
    this.onLandmarks = onLandmarks;
    this.onStatusChange = onStatusChange;

    this.running = false;
    this.initializing = false;
    this.threadMode = preferWorker ? 'worker' : 'main';
    this.delegateUsed = '-';

    this.cameraStatus = 'unrequested'; // 'unrequested' | 'requesting' | 'granted' | 'denied' | 'unavailable' | 'stopped'
    this.cameraResolution = '-';
    this.errorReason = '';

    this.video = null;
    this.stream = null;
    this.scaleCanvas = null;
    this.scaleCtx = null;

    this.mainLandmarker = null;
    this.worker = null;
    this.handAssets = null;

    this.busy = false;
    this.rafId = 0;
    this.lastVideoTime = -1;
    this.lastDetectDispatchMs = 0;
    this.lastTimestampArgMs = 0;

    const prof = isMobile ? CONFIG.hand.mobileVideo : CONFIG.hand.desktopVideo;
    this.baseTargetHz = prof.targetHz;
    this.currentTargetHz = prof.targetHz;
    this.maxLongSide = prof.maxLongSide;

    // 统计指标（供 ?debug=1 实时读取）
    this.measuredHz = 0;
    this.lastInferMs = 0;
    this.avgInferMs = 0;
    this._hzCounter = 0;
    this._hzWindowStart = performance.now();
    this._overBudgetStreak = 0;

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
      delegate: this.delegateUsed,
      cameraStatus: this.cameraStatus,
      cameraResolution: this.cameraResolution,
      errorReason: extraMessage || this.errorReason,
      measuredHz: this.measuredHz,
      inferMs: this.avgInferMs || this.lastInferMs,
      targetHz: this.currentTargetHz,
    });
  }

  /**
   * 仅测试/预热模型管线（当摄像头不可用或被拒前并行加载，保证错误归因清晰）
   */
  async _ensureEngineReady() {
    if (this.mainLandmarker || this.worker) return;

    if (this.preferWorker && typeof Worker !== 'undefined' && typeof createImageBitmap === 'function') {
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
    // 使用 Classic Worker（非 type:'module'），以便 Emscripten胶水代码通过原生非严格模式 importScripts(blob:) 执行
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
        this._recordPerf(d.inferMs);
        if (this.running) {
          this.onLandmarks?.(d.landmarks, d.timestampMs);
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
      // GPU WebGL2 受限时回退 CPU 推理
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

  async _openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.cameraStatus = 'unavailable';
      throw new Error('当前浏览器环境不支持摄像头访问，你仍可直接拖动地球');
    }

    this.cameraStatus = 'requesting';
    this._notify();

    const prof = this.isMobile ? CONFIG.hand.mobileVideo : CONFIG.hand.desktopVideo;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: prof.width },
          height: { ideal: prof.height },
          frameRate: { ideal: prof.fps, max: 30 },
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
    this.cameraResolution = `${video.videoWidth}×${video.videoHeight}`;

    // 准备长边封顶的离屏缩放画布（桌面 <=480px，手机 <=384px）
    const vw = Math.max(1, video.videoWidth);
    const vh = Math.max(1, video.videoHeight);
    const scale = Math.min(1, this.maxLongSide / Math.max(vw, vh));
    const sw = Math.max(64, Math.round(vw * scale));
    const sh = Math.max(48, Math.round(vh * scale));
    this.scaleCanvas = document.createElement('canvas');
    this.scaleCanvas.width = sw;
    this.scaleCanvas.height = sh;
    this.scaleCtx = this.scaleCanvas.getContext('2d', { willReadFrequently: false });
  }

  async start() {
    if (this.running || this.initializing) return true;
    this.initializing = true;
    this.errorReason = '';
    this._notify();

    try {
      // 并行初始化本地模型引擎与请求摄像头，若摄像头不可用也能完整验证 wasm+模型分片加载！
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
      this.currentTargetHz = this.baseTargetHz;
      this._hzCounter = 0;
      this._hzWindowStart = performance.now();
      this._notify();
      this._loop();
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

  _recordPerf(inferMs) {
    this.lastInferMs = inferMs;
    this.avgInferMs = this.avgInferMs > 0 ? this.avgInferMs * 0.8 + inferMs * 0.2 : inferMs;
    this._hzCounter++;

    const now = performance.now();
    const elapsed = now - this._hzWindowStart;
    if (elapsed >= 1000) {
      this.measuredHz = Math.round((this._hzCounter * 1000) / elapsed);
      this._hzCounter = 0;
      this._hzWindowStart = now;

      // 自适应降频：若单次推理耗时逼近帧预算，顺次降到 20 -> 15 -> 10 Hz
      const budgetMs = (1000 / this.currentTargetHz) * 0.78;
      if (this.avgInferMs > budgetMs && this.currentTargetHz > 10) {
        this._overBudgetStreak++;
        if (this._overBudgetStreak >= 2) {
          const next = CONFIG.hand.fallbackHzSteps.find((hz) => hz < this.currentTargetHz) || 10;
          this.currentTargetHz = next;
          this._overBudgetStreak = 0;
        }
      } else {
        this._overBudgetStreak = 0;
      }
      this._notify();
    }
  }

  _loop() {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(() => this._loop());

    if (this.busy || !this.video || this.video.readyState < 2) return;

    const now = performance.now();
    const minIntervalMs = 1000 / this.currentTargetHz;
    if (now - this.lastDetectDispatchMs < minIntervalMs * 0.92) return;

    const vTime = this.video.currentTime;
    if (vTime === this.lastVideoTime) return; // 只处理新帧
    this.lastVideoTime = vTime;
    this.lastDetectDispatchMs = now;

    // MediaPipe detectForVideo 要求严格单调递增整数/浮点毫秒时间戳
    const tsMs = Math.max(this.lastTimestampArgMs + 1, Math.floor(now));
    this.lastTimestampArgMs = tsMs;

    this.scaleCtx.drawImage(
      this.video,
      0,
      0,
      this.scaleCanvas.width,
      this.scaleCanvas.height
    );

    if (this.threadMode === 'worker' && this.worker) {
      this.busy = true;
      createImageBitmap(this.scaleCanvas)
        .then((bitmap) => {
          if (!this.running || !this.worker) {
            bitmap.close();
            this.busy = false;
            return;
          }
          this.worker.postMessage({ type: 'detect', bitmap, timestampMs: tsMs }, [bitmap]);
        })
        .catch(() => {
          this.busy = false;
        });
    } else if (this.mainLandmarker) {
      this.busy = true;
      const t0 = performance.now();
      try {
        const res = this.mainLandmarker.detectForVideo(this.scaleCanvas, tsMs);
        const inferMs = performance.now() - t0;
        this._recordPerf(inferMs);
        const lm = res?.landmarks?.[0] || null;
        this.onLandmarks?.(lm, tsMs);
      } catch (err) {
        console.warn('[HandTracker] detectForVideo 异常:', err);
      } finally {
        this.busy = false;
      }
    }
  }

  _stopStreamOnly() {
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
