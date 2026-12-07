/**
 * MediaPipe Hand Landmarker Web Worker 线程实现 (js/hand/landmarker-worker.js)
 * V1.1 升级：
 * - 统一回传 landmarks、worldLandmarks、handedness(label+score)、送模尺寸 inputWidth/inputHeight、mediaTimeSec 与 inferMs
 * - 支持 Classic Worker + 本地 blob: Wasm 胶水加载，零外部请求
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

function extractHandResult(res) {
  const lmRaw = res?.landmarks?.[0] || null;
  const wlmRaw = res?.worldLandmarks?.[0] || null;
  const hArr = res?.handednesses?.[0] || res?.handedness?.[0] || null;
  const h0 = Array.isArray(hArr) ? hArr[0] : hArr;
  const idxFallback = h0?.index === 1 ? 'Left' : h0?.index === 0 ? 'Right' : '';

  return {
    landmarks: lmRaw ? lmRaw.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null,
    worldLandmarks: wlmRaw ? wlmRaw.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null,
    handedness: h0
      ? {
          label: h0.categoryName?.trim() || h0.displayName?.trim() || idxFallback,
          score: typeof h0.score === 'number' && Number.isFinite(h0.score) ? h0.score : 0,
          index: typeof h0.index === 'number' ? h0.index : -1,
        }
      : null,
  };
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
    const { bitmap, timestampMs, mediaTimeSec, dispatchWallMs } = msg;
    const w = bitmap?.width || 640;
    const h = bitmap?.height || 480;
    if (!landmarker || !bitmap) {
      bitmap?.close?.();
      self.postMessage({
        type: 'result',
        landmarks: null,
        worldLandmarks: null,
        handedness: null,
        inputWidth: w,
        inputHeight: h,
        inferMs: 0,
        timestampMs,
        mediaTimeSec,
        dispatchWallMs,
      });
      return;
    }

    const t0 = performance.now();
    try {
      let inputSource = bitmap;
      if (typeof OffscreenCanvas !== 'undefined') {
        if (!workCanvas || workCanvas.width !== w || workCanvas.height !== h) {
          workCanvas = new OffscreenCanvas(w, h);
          workCtx = workCanvas.getContext('2d', { willReadFrequently: false });
        }
        workCtx.drawImage(bitmap, 0, 0);
        inputSource = workCanvas;
      }

      const res = landmarker.detectForVideo(inputSource, timestampMs);
      const inferMs = performance.now() - t0;
      const extracted = extractHandResult(res);
      self.postMessage({
        type: 'result',
        ...extracted,
        inputWidth: w,
        inputHeight: h,
        inferMs,
        timestampMs,
        mediaTimeSec,
        dispatchWallMs,
      });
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
