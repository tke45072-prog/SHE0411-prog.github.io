/**
 * MediaPipe Hand Landmarker Web Worker 线程实现 (js/hand/landmarker-worker.js)
 * 通过 ?hand=worker 启用：
 * - 采用 Classic Worker，使 Emscripten 生成的非严格模式 vision_wasm_internal.js 可由 MediaPipe 原生 importScripts(blob:) 加载
 * - 动态 import(visionBundleUrl) 引入 HandLandmarker，零外部请求
 * - 接收主线程零拷贝 transfer 过来的缩放后 ImageBitmap 帧执行 detectForVideo
 * - 优先使用 GPU delegate（OffscreenCanvas WebGL2），若受限则自动回退 CPU delegate
 */
let HandLandmarker = null;
let landmarker = null;
let workCanvas = null;
let workCtx = null;

async function createWithDelegate(wasmFileset, modelUint8, minDet, minPres, minTrack, delegate) {
  return HandLandmarker.createFromOptions(wasmFileset, {
    baseOptions: {
      modelAssetBuffer: new Uint8Array(modelUint8),
      delegate,
    },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: minDet,
    minHandPresenceConfidence: minPres,
    minTrackingConfidence: minTrack,
  });
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg || !msg.type) return;

  if (msg.type === 'init') {
    let modUrl = '';
    let wasmUrl = '';
    try {
      const {
        visionBundleUrl,
        wasmLoaderText,
        wasmBytes,
        modelBytes,
        minHandDetectionConfidence,
        minHandPresenceConfidence,
        minTrackingConfidence,
      } = msg;

      if (!HandLandmarker) {
        const visionMod = await import(visionBundleUrl);
        HandLandmarker = visionMod.HandLandmarker;
      }

      const modBlob = new Blob([wasmLoaderText], { type: 'text/javascript' });
      modUrl = URL.createObjectURL(modBlob);

      const wasmBlob = new Blob([wasmBytes], { type: 'application/wasm' });
      wasmUrl = URL.createObjectURL(wasmBlob);

      const wasmFileset = {
        wasmLoaderPath: modUrl,
        wasmBinaryPath: wasmUrl,
      };

      let usedDelegate = 'GPU';
      try {
        landmarker = await createWithDelegate(
          wasmFileset,
          modelBytes,
          minHandDetectionConfidence,
          minHandPresenceConfidence,
          minTrackingConfidence,
          'GPU'
        );
      } catch {
        usedDelegate = 'CPU';
        landmarker = await createWithDelegate(
          wasmFileset,
          modelBytes,
          minHandDetectionConfidence,
          minHandPresenceConfidence,
          minTrackingConfidence,
          'CPU'
        );
      }

      self.postMessage({ type: 'inited', delegate: usedDelegate });
    } catch (err) {
      self.postMessage({ type: 'init-error', error: err?.message || String(err) });
    } finally {
      if (modUrl) setTimeout(() => URL.revokeObjectURL(modUrl), 5000);
      if (wasmUrl) setTimeout(() => URL.revokeObjectURL(wasmUrl), 5000);
    }
    return;
  }

  if (msg.type === 'detect') {
    const { bitmap, timestampMs } = msg;
    if (!landmarker || !bitmap) {
      bitmap?.close?.();
      self.postMessage({ type: 'result', landmarks: null, inferMs: 0, timestampMs });
      return;
    }

    const t0 = performance.now();
    try {
      let inputSource = bitmap;
      // 若 OffscreenCanvas 可用，提供标准画布上下文兼容 GPU/CPU 两种管线
      if (typeof OffscreenCanvas !== 'undefined') {
        if (!workCanvas || workCanvas.width !== bitmap.width || workCanvas.height !== bitmap.height) {
          workCanvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          workCtx = workCanvas.getContext('2d', { willReadFrequently: false });
        }
        workCtx.drawImage(bitmap, 0, 0);
        inputSource = workCanvas;
      }

      const res = landmarker.detectForVideo(inputSource, timestampMs);
      const inferMs = performance.now() - t0;
      const lm = res?.landmarks?.[0] ? res.landmarks[0].map((p) => ({ x: p.x, y: p.y, z: p.z })) : null;
      self.postMessage({ type: 'result', landmarks: lm, inferMs, timestampMs });
    } catch (err) {
      self.postMessage({
        type: 'detect-error',
        error: err?.message || String(err),
        timestampMs,
      });
    } finally {
      bitmap?.close?.();
    }
    return;
  }

  if (msg.type === 'close') {
    try {
      landmarker?.close?.();
    } catch {
      // ignore
    }
    landmarker = null;
    self.close();
  }
};
