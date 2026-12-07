/**
 * 双模资源加载器 (js/loader.js)
 * - 默认模式 (b64)：按 assets-manifest.json 拉取 <4MB 纯文本 base64 分片 -> 拼接解码 -> (按需 gzip 解压) ->
 *   还原逐字节一致的 Uint8Array -> 校验原始字节数与 SHA-256 (crypto.subtle)。
 * - 对比模式 (?raw=1)：直接请求原始二进制文件，同样记录耗时、字节数并校验 SHA-256。
 * - 所有状态实时通知订阅者（供 ?debug=1 V0 验证面板实时展示）。
 */
import * as THREE from '../vendor/three.module.js';

function bytesToHex(uint8) {
  let out = '';
  for (let i = 0; i < uint8.length; i++) {
    out += uint8[i].toString(16).padStart(2, '0');
  }
  return out;
}

function decodeBase64Chunks(chunksText) {
  // 分片切割点严格为 4 字符整数倍，可逐片解码直接写入单一目标缓冲区，避免拼出超大单字符串峰值内存
  let totalLen = 0;
  const cleanChunks = chunksText.map((s) => s.trim());
  for (let i = 0; i < cleanChunks.length; i++) {
    const s = cleanChunks[i];
    if (!s) continue;
    let pad = 0;
    if (s.endsWith('==')) pad = 2;
    else if (s.endsWith('=')) pad = 1;
    totalLen += (s.length * 3) / 4 - pad;
  }
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (let i = 0; i < cleanChunks.length; i++) {
    const s = cleanChunks[i];
    if (!s) continue;
    // 对 3.6MB 分片再按 256KB 子块解码以降低临时二进制字符串占用
    const SUB = 262144; // 4 的倍数
    for (let p = 0; p < s.length; p += SUB) {
      const binStr = atob(s.slice(p, p + SUB));
      const n = binStr.length;
      for (let k = 0; k < n; k++) {
        out[offset++] = binStr.charCodeAt(k);
      }
    }
  }
  return offset === out.length ? out : out.subarray(0, offset);
}

async function gunzipBytes(compressedUint8) {
  if (typeof DecompressionStream === 'function') {
    const ds = new DecompressionStream('gzip');
    const blob = new Blob([compressedUint8]);
    const decompressedStream = blob.stream().pipeThrough(ds);
    const ab = await new Response(decompressedStream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error('当前浏览器不支持 DecompressionStream(gzip)，请加 ?raw=1 测试或升级系统浏览器');
}

async function verifySha256(uint8, expectedHex) {
  if (!expectedHex) return 'skipped';
  if (!globalThis.crypto?.subtle?.digest) return 'unavailable';
  const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', uint8);
  const actualHex = bytesToHex(new Uint8Array(hashBuf));
  if (actualHex !== expectedHex.toLowerCase()) {
    throw new Error(`SHA-256 校验不匹配: 期望 ${expectedHex.slice(0, 12)}..., 实际 ${actualHex.slice(0, 12)}...`);
  }
  return 'ok';
}

export class AssetLoader {
  constructor({ useRaw = false, baseUrl = './' } = {}) {
    this.useRaw = Boolean(useRaw);
    this.baseUrl = baseUrl;
    this.manifest = null;
    this.manifestPromise = null;
    this.records = new Map();
    this.cachePromises = new Map();
    this.listeners = new Set();
  }

  get modeLabel() {
    return this.useRaw ? 'raw (原始二进制)' : 'b64 (文本分片)';
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    for (const fn of this.listeners) {
      try {
        fn(this.getSnapshot());
      } catch {
        // ignore listener error
      }
    }
  }

  _setRecord(id, patch) {
    const prev = this.records.get(id) || {
      id,
      path: '',
      group: '',
      status: 'waiting',
      bytes: 0,
      transferBytes: 0,
      durationMs: 0,
      sha256Status: '-',
      error: '',
    };
    this.records.set(id, { ...prev, ...patch });
    this._emit();
  }

  getSnapshot() {
    return {
      mode: this.useRaw ? 'raw' : 'b64',
      modeLabel: this.modeLabel,
      items: Array.from(this.records.values()),
    };
  }

  async ensureManifest() {
    if (this.manifest) return this.manifest;
    if (!this.manifestPromise) {
      this.manifestPromise = (async () => {
        const t0 = performance.now();
        const res = await fetch(`${this.baseUrl}assets-manifest.json`);
        if (!res.ok) throw new Error(`读取 assets-manifest.json 失败 (${res.status})`);
        const text = await res.text();
        const manifest = JSON.parse(text);
        this.manifest = manifest;
        for (const [id, meta] of Object.entries(manifest.assets || {})) {
          if (!this.records.has(id)) {
            this.records.set(id, {
              id,
              path: meta.path,
              group: meta.group || '',
              status: 'waiting',
              bytes: meta.bytes || 0,
              transferBytes: 0,
              durationMs: 0,
              sha256Status: '-',
              error: '',
            });
          }
        }
        this._setRecord('assets-manifest.json', {
          path: 'assets-manifest.json',
          group: 'boot-common',
          status: 'done',
          bytes: text.length,
          transferBytes: text.length,
          durationMs: Math.round(performance.now() - t0),
          sha256Status: 'n/a',
        });
        return manifest;
      })();
    }
    return this.manifestPromise;
  }

  async loadJson(id, relPath) {
    if (this.cachePromises.has(id)) return this.cachePromises.get(id);
    const p = (async () => {
      const t0 = performance.now();
      this._setRecord(id, { path: relPath, group: 'boot-common', status: 'loading', error: '' });
      try {
        const res = await fetch(`${this.baseUrl}${relPath}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const data = JSON.parse(text);
        const bytes = new TextEncoder().encode(text).byteLength;
        this._setRecord(id, {
          status: 'done',
          bytes,
          transferBytes: bytes,
          durationMs: Math.round(performance.now() - t0),
          sha256Status: 'n/a (json)',
        });
        return data;
      } catch (err) {
        this._setRecord(id, {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          error: err.message || String(err),
        });
        throw err;
      }
    })();
    this.cachePromises.set(id, p);
    return p;
  }

  async loadText(id, relPath, group = 'hand-lazy') {
    if (this.cachePromises.has(id)) return this.cachePromises.get(id);
    const p = (async () => {
      const t0 = performance.now();
      this._setRecord(id, { path: relPath, group, status: 'loading', error: '' });
      try {
        const res = await fetch(`${this.baseUrl}${relPath}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const bytes = text.length;
        this._setRecord(id, {
          status: 'done',
          bytes,
          transferBytes: bytes,
          durationMs: Math.round(performance.now() - t0),
          sha256Status: 'n/a (js)',
        });
        return text;
      } catch (err) {
        this._setRecord(id, {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          error: err.message || String(err),
        });
        throw err;
      }
    })();
    this.cachePromises.set(id, p);
    return p;
  }

  async loadBytes(assetId) {
    if (this.cachePromises.has(assetId)) return this.cachePromises.get(assetId);
    const p = (async () => {
      const manifest = await this.ensureManifest();
      const meta = manifest.assets?.[assetId];
      if (!meta) throw new Error(`清单中不存在资源: ${assetId}`);

      const t0 = performance.now();
      this._setRecord(assetId, {
        path: meta.path,
        group: meta.group || '',
        status: 'loading',
        bytes: meta.bytes,
        error: '',
      });

      try {
        let uint8;
        let transferBytes = 0;

        if (this.useRaw) {
          const res = await fetch(`${this.baseUrl}${meta.path}`);
          if (!res.ok) throw new Error(`HTTP ${res.status} (${meta.path})`);
          const ab = await res.arrayBuffer();
          uint8 = new Uint8Array(ab);
          transferBytes = uint8.byteLength;
        } else {
          const chunkTexts = await Promise.all(
            meta.chunks.map(async (chunkRel) => {
              const res = await fetch(`${this.baseUrl}${chunkRel}`);
              if (!res.ok) throw new Error(`分片加载失败 HTTP ${res.status} (${chunkRel})`);
              const txt = await res.text();
              transferBytes += txt.length;
              return txt;
            })
          );
          const decoded = decodeBase64Chunks(chunkTexts);
          uint8 = meta.encoding === 'gzip+base64' ? await gunzipBytes(decoded) : decoded;
        }

        if (meta.bytes && uint8.byteLength !== meta.bytes) {
          throw new Error(`字节数不匹配: 期望 ${meta.bytes}, 实际 ${uint8.byteLength}`);
        }

        const sha256Status = await verifySha256(uint8, meta.sha256);

        this._setRecord(assetId, {
          status: 'done',
          bytes: uint8.byteLength,
          transferBytes,
          durationMs: Math.round(performance.now() - t0),
          sha256Status,
        });
        return { uint8, meta };
      } catch (err) {
        this._setRecord(assetId, {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          sha256Status: 'fail',
          error: err.message || String(err),
        });
        this.cachePromises.delete(assetId);
        throw err;
      }
    })();

    this.cachePromises.set(assetId, p);
    return p;
  }

  /**
   * 加载贴图为 Three.js Texture：
   * 统一固定 texture.flipY = false（无论走 createImageBitmap 还是 Safari Image 回退，
   * WebGL 纹理内存第 0 行恒对应图像顶端北极 +90°，自定义 GLSL 统一用 vec2(vUv.x, 1.0 - vUv.y) 采样，
   * 彻底消除跨浏览器 UV 上下颠倒差异）。
   */
  async loadTexture(assetId, { srgb = true, anisotropy = 4 } = {}) {
    const { uint8, meta } = await this.loadBytes(assetId);
    const blob = new Blob([uint8], { type: meta.mime || 'image/webp' });

    let source;
    if (typeof createImageBitmap === 'function') {
      try {
        source = await createImageBitmap(blob, {
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        });
      } catch {
        source = await createImageBitmap(blob);
      }
    } else {
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.decoding = 'async';
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error(`图像解码失败: ${assetId}`));
          img.src = url;
        });
        source = img;
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    const tex = new THREE.Texture(source);
    tex.flipY = false;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = anisotropy;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * 懒加载手势识别所需的 MediaPipe wasm loader JS、wasm 二进制与 float16 模型：
   * 返回 { wasmLoaderBlobUrl, wasmBinaryBlobUrl, modelAssetBuffer, revoke() }
   * 注意：只有用户点击「用手控制」时才会调用本方法！
   */
  async loadHandAssets() {
    const [loaderJsText, wasmRes, modelRes] = await Promise.all([
      this.loadText('mediapipe_wasm_js', 'vendor/mediapipe/wasm/vision_wasm_internal.js', 'hand-lazy'),
      this.loadBytes('mediapipe_wasm'),
      this.loadBytes('hand_landmarker_model'),
    ]);

    const jsBlob = new Blob([loaderJsText], { type: 'text/javascript' });
    const wasmBlob = new Blob([wasmRes.uint8], { type: 'application/wasm' });
    const wasmLoaderBlobUrl = URL.createObjectURL(jsBlob);
    const wasmBinaryBlobUrl = URL.createObjectURL(wasmBlob);

    return {
      wasmLoaderPath: wasmLoaderBlobUrl,
      wasmBinaryPath: wasmBinaryBlobUrl,
      // 复制一份独立 Uint8Array，便于传给 Worker transfer 或多次初始化
      modelAssetBuffer: new Uint8Array(modelRes.uint8),
      revoke() {
        URL.revokeObjectURL(wasmLoaderBlobUrl);
        URL.revokeObjectURL(wasmBinaryBlobUrl);
      },
    };
  }
}
