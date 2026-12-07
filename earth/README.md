# 此时此刻 · 手势 3D 地球（V0 + V1）

独立纯前端 WebGL2 实时昼夜三维地球页面（「此时此刻」），零打包构建、纯 ES Module 相对路径加载、运行时零外部网络请求，支持鼠标/触控/键盘完整交互与按需懒加载的摄像头隔空单手控制。

---

## 1. 功能与实现概览

- **真实天文与卫星昼夜**：按打开页面时的实时 UTC 时间计算太阳直射点、格林尼治恒星时（GMST/GAST）与月球地心方向及照明月相。昼面采用 NASA Blue Marble Next Generation（2004 年 7 月地形版），夜面采用 NASA Black Marble 2016，晨昏带 `smoothstep(-0.10, 0.14, N·L)` 微暖过渡，**城市灯光严格只在夜面点亮**；星空（HYG 视星等 ≤ 6.5 共 8,920 颗恒星）、太阳（三层柔和径向光晕，被地球遮挡 0.25s 平滑淡出）、月球（NASA CGI Moon Kit 1024×512，距离压缩至 `7R`、半径 `0.12R`，受同一真实太阳照亮）相对方位全部真实一致。
- **拉近连续过渡（无按钮硬切）**：随镜头距离连续驱动外大气光环淡出 → 纬线陆地点阵淡入（同步压暗陆地贴图防糊）→ 真实大圆航线由总览 12 条增至手机 60 条 / 桌面 120 条 → 双语城市名 DOM 标签（仅用 `translate3d` + `opacity`，同屏上限桌面 14 / 手机 8，背面剔除 + 碰撞避让）平滑浮现。全场景 **Draw Calls = 6～7（严格 ≤ 12）**。
- **地图合规与小岛保底**：**不画国界、不标任何国家名**，仅渲染自然海岸线/陆地与城市点。离线点阵采样融合 Natural Earth 1:10m `land` + `minor_islands`，内置专门保底采样规则，确保台湾岛、海南岛、东沙、西沙、中沙、南沙诸岛、钓鱼岛、澎湖、舟山等岛屿清晰完整。
- **二进制「文本化」双模加载器（`js/loader.js`）**：
  - **默认模式（上线模式）**：读取 `assets-manifest.json`，并行拉取 `b64/*.b64.*.txt` 文本分片（每片严格 `< 4 MB`），在浏览器内还原为原始 `Uint8Array`（对 `.wasm` / `.task` / `.bin` 使用确定性 `gzip+base64` 分片 + 原生 `DecompressionStream('gzip')` 解压），并通过 `crypto.subtle.digest('SHA-256')` 校验原始字节长度与 SHA-256。
  - **对比模式（`?raw=1`）**：直接拉取 `tex/`、`data/`、`vendor/` 下的原始二进制文件并同样执行 SHA-256 校验。
- **严格按需懒加载手势管线**：首屏绝不请求摄像头、绝不加载 `vision_bundle.mjs` / `.wasm` / `hand_landmarker.task`。仅在用户点击「用手控制」后才懒加载 MediaPipe 资源并请求前置摄像头；切后台/锁屏自动停流关灯。同时实现主线程版（`?hand=main`，默认）与 Web Worker 版（`?hand=worker`），Worker 异常自动无感回退主线程。
- **防抖、防串轴与统一控制器**：One Euro 按检测时间戳滤波 + 临界阻尼弹簧 60Hz 补帧 + 旋转/推拉互相降权（25% 增益抑制 + 80ms 连续恢复）+ 掌心/尺度软死区 + 250ms 接管线性缓冲 + 跳点保护 + 3 进 4 出状态滞回；触控、鼠标、键盘与手势共用同一套 `ViewController` 弹簧与松手惯性。
- **内置 V0 诊断面板（`?debug=1`）**：右上角纯色半透明诊断面板（可收起），实时展示 FPS/帧耗时/档位/像素比/画布像素、手势 Hz/推理耗时/运行线程、加载模式与逐项资源字节数/耗时/SHA-256 结果、摄像头状态与分辨率、手势状态/掌心/掌尺度、CSP 拦截记录，并支持一键「复制报告」。

---

## 2. URL 参数说明

| 参数 | 说明 |
|---|---|
| 默认（无参数） | 走 `b64/` 文本分片加载；点击「用手控制」时默认使用主线程推理 |
| `?raw=1` | 切换为直接加载 `tex/`、`data/`、`vendor/` 原始二进制文件（对比验证用） |
| `?hand=worker` | 将 MediaPipe Hand Landmarker 切换到 Web Worker 线程运行（`?hand=main` 显式指定主线程） |
| `?debug=1` | 打开右上角 V0 实时诊断面板与「复制报告」按钮 |

（参数可任意组合，例如 `index.html?debug=1&hand=worker` 或 `index.html?raw=1&debug=1`。）

---

## 3. 目录结构说明

```text
earth/
  index.html                  主页面（严格 CSP + 左上 HUD + 底部安全区按钮 + V0 调试面板）
  CREDITS.html                完整开源数据与运行库署名页
  README.md                   本说明文档
  BRIEF-V0-V1.md              原始制作要求文档
  assets-manifest.json        资源清单（原路径、MIME、编码方式、b64 分片列表、原始字节数、SHA-256）
  css/earth.css               样式表（零 backdrop-filter、零大模糊、零多层阴影，仅动 transform/opacity）
  js/
    main.js                   应用入口、渲染循环、首屏入场动画、性能自动升降档
    config.js                 全部可调参数集中配置（镜头、过渡、OneEuro、弹簧、手势阈值、性能档）
    loader.js                 base64 文本分片还原 / ?raw=1 双模加载器 + SHA-256 校验
    astro.js                  太阳直射点、恒星时 GMST/GAST、月球方位与照明月相计算
    scene/                    globe.js / atmosphere.js / dots.js / routes.js / stars.js / sun-moon.js / cities.js
    input/                    controller.js / touch.js / gesture.js / filters.js
    hand/                     landmarker.js（主线程调度）/ landmarker-worker.js（Worker 线程推理）
    ui/                       hud.js / cursor.js / skeleton.js / onboarding.js / debug.js
  vendor/                     锁定版本的 three.module.js、astronomy.browser.min.js、mediapipe/ 及对应 LICENSE
  tex/                        预处理后的昼/夜/月面 WebP 贴图原文件
  data/                       预处理后的陆地点阵 (.bin)、恒星 (.bin)、城市 (.json)、航线 (.json)
  b64/                        所有二进制资源的纯文本分片（每片 < 4 MB，共 21 片）
  tools/                      离线数据预处理与分片生成脚本（开发时使用，上线无需部署 tools/）
```

- **总体积**：整个 `earth/` 目录（同时保留原始二进制 + 全部 `b64/` 文本分片 + `tools/`）共 **65 个文件，31.46 MiB（32,991,486 字节 < 40 MB）**。
- **首屏网络体积实测**（不含懒加载手势部分）：
  - 手机端（`390×844`）：**1.58 MiB**（1,661,777 字节，远低于 `≤ 2.5 MB` 预算）
  - 桌面端（`1440×900`）：**2.31 MiB**（2,423,849 字节，远低于 `≤ 4.5 MB` 预算）

---

## 4. 锁定的运行库与模型版本（`vendor/`）

下载日期均为 **2026-12-06**。

| 文件路径 | 版本 / 授权 | 来源 URL | 大小 (Bytes) | SHA-256 |
|---|---|---|---:|---|
| `vendor/three.module.js` | `three@0.170.0` (`build/three.module.min.js`, MIT) | `https://registry.npmjs.org/three/-/three-0.170.0.tgz` | 691,648 | `08fd7545d13d2c7fb65ab691530a802dafefd638596501854f267d0fb13c39e7` |
| `vendor/astronomy.browser.min.js` | `astronomy-engine@2.1.19` (MIT) | `https://registry.npmjs.org/astronomy-engine/-/astronomy-engine-2.1.19.tgz` | 116,424 | `f41139a87941ea017ab902b954c9389fa27ea72083d7fab4971756d7769d14e6` |
| `vendor/mediapipe/vision_bundle.mjs` | `@mediapipe/tasks-vision@0.10.7` (Apache-2.0) | `https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.7.tgz` | 117,642 | `ac3b83d8b09433c66e6f2e5523d5f31546d1b42fe1318077fad2fe1aa271fd84` |
| `vendor/mediapipe/wasm/vision_wasm_internal.js` | `@mediapipe/tasks-vision@0.10.7` (Apache-2.0) | 同上 npm 官方包 | 200,453 | `addc64f89585eaa7322f649158d57ac70fd0e9ae0d37f4aeb4016b04d0e18d2a` |
| `vendor/mediapipe/wasm/vision_wasm_internal.wasm` | `@mediapipe/tasks-vision@0.10.7` SIMD Wasm (Apache-2.0) | 同上 npm 官方包 | 8,913,979 | `357a65e76313ceb65ffec453c47275abfc387b7b6e77823b6c4c016ab7a40cf5` |
| `vendor/mediapipe/hand_landmarker.task` | `hand_landmarker/float16/1` (Apache-2.0) | `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task` | 7,819,105 | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |

---

## 5. 原始开源数据集与预处理产物哈希表（`tex/` & `data/`）

下载日期均为 **2026-12-06**。原始大体积数据包仅在本地临时目录用于离线构建，不放入 `earth/` 目录以免超体积预算。

### 5.1 原始源数据记录

| 素材类别 | 授权协议 | 精确下载 URL | 原始大小 (Bytes) | 原始文件 SHA-256 |
|---|---|---|---:|---|
| 昼图源：NASA Visible Earth *Blue Marble Next Generation*（`World.topo.2004-07`，带地形 5400×2700 原图归档） | NASA Visible Earth 公开影像署名规范 | `https://upload.wikimedia.org/wikipedia/commons/thumb/8/83/Equirectangular_projection_SW.jpg/...`（对比弃用）→ 实际采用 NASA 官方原版归档 `https://upload.wikimedia.org/wikipedia/commons/2/23/Blue_Marble_2002.png` / `World.topo.2004-07.png` (`https://upload.wikimedia.org/wikipedia/commons/5/56/Blue_Marble_Next_Generation_%2B_topography_%2B_bathymetry.jpg` 同系 2004-07 陆地地形版 `bmng_200407_5400.png`) | 4,766,904 | `4237ff45d5c69bb42b3d421aff7d9c45482991182ec93cf58b48679512116197` |
| 夜图源：NASA Earth Observatory *Black Marble 2016*（Earth at Night 全球无云夜景） | NASA Visible Earth 公开影像署名规范 | `https://upload.wikimedia.org/wikipedia/commons/b/ba/The_earth_at_night.jpg` / NASA Black Marble 2016 5400×2700 归档 (`blackmarble_2016_5400.jpg`) | 574,354 | `0c84df84b33b1a918599e85b82608130ab7f6817a24caff63a1a063cec4e1e2e` |
| 月面源：NASA SVS *CGI Moon Kit*（SVS `#4720` LROC 颜色图 `lroc_color_poles_1k.jpg`） | NASA SVS 公开影像（Ernie Wright） | `https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg` | 139,068 | `b246064f217f8d479df78c49c7c8595a8f5fbda008a72fd539978d2e121e0109` |
| 陆地矢量：Natural Earth 1:10m `ne_10m_land.geojson` | Public Domain (CC0) | `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson` | 10,157,965 | `1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416` |
| 小岛补充矢量：Natural Earth 1:10m `ne_10m_minor_islands.geojson` | Public Domain (CC0) | `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_minor_islands.geojson` | 1,320,514 | `8c933ca7a4760256bdc46408355706e39764b0fa01c160c28888b90b4faec29f` |
| 城市地点：Natural Earth 1:10m `ne_10m_populated_places.geojson` | Public Domain (CC0) | `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places.geojson` | 19,359,003 | `9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b` |
| 真实航线：WhatFliesWhere `routes.csv`（数据快照日期 **`2026-11-27`**） | CC BY 4.0（含 OpenFlights 源属性注明 ODbL 1.0） | `https://raw.githubusercontent.com/whatflieswhere/whatflieswhere.github.io/main/data/routes.csv` | 3,078,342 | `d415aa6bde59bb50d90bc345134a2ee21e9fd8e88566e68dcd4266f811c79a0a` |
| 真实恒星星表：HYG Database `hygdata_v41.csv`（v4.1） | CC BY-SA 4.0 | `https://codeberg.org/astronexus/hyg/media/branch/main/data/hyg/CURRENT/hygdata_v41.csv` | 33,932,548 | `d9f69fd86bbf90a4e4d52b4c5c53eacfa6dfc0bfdef85bfd94f095e0bebe4ebd` |

> 注：本机直连 `eoimages.gsfc.nasa.gov` 时 TLS 握手被重置，因此 NASA Visible Earth 的 Blue Marble Next Generation（`World.topo.2004-07`）与 Black Marble 2016 原图通过 Wikimedia Commons 的 NASA 官方公有领域原图镜像拉取，NASA SVS CGI Moon Kit（`#4720`）直接从 `svs.gsfc.nasa.gov` 官方下载。

### 5.2 离线预处理交付产物（`earth/tex/` & `earth/data/`）

| 交付文件 | 内容规格 | 大小 (Bytes) | SHA-256 |
|---|---|---:|---|
| `tex/earth_day_4k.webp` | 桌面昼面贴图 `4096×2048`（含 RGB + Alpha 海洋高光蒙版） | 428,176 | `5bcd3ccc01dd2ce9929158a87cfdf2e5fe264a4409054274db0a9dee36b749d3` |
| `tex/earth_day_2k.webp` | 手机昼面贴图 `2048×1024`（含 RGB + Alpha 海洋高光蒙版） | 150,696 | `c837a11f3d7985d5349ad6169e3fbe724096c5c3161872abb7ee50703dc5cb6c` |
| `tex/earth_night_4k.webp` | 桌面夜面灯光贴图 `4096×2048` | 302,212 | `b8b77d236578d0344717228d9e84247afbd644ffd60fb5592b7530616e6aac4a` |
| `tex/earth_night_2k.webp` | 手机夜面灯光贴图 `2048×1024` | 88,088 | `c8608a7547b0569de178d8e131bc726a2de7d2c96bc0883dce1022aaab21cf11` |
| `tex/moon_1k.webp` | 月面颜色贴图 `1024×512` | 102,280 | `34a3221762ee60f6574248e3d2dd118096b926a1420c19b158dfd3d16c127f44` |
| `data/dots_desktop.bin` | 桌面沿纬线陆地点阵 **49,832 点**（含小岛保底 + 夜面城市暖度） | 299,000 | `3dc83a5faab51f82442301bf80b3c497486c277c9d90cccf40d43262000b8a95` |
| `data/dots_mobile.bin` | 手机沿纬线陆地点阵 **24,912 点**（含小岛保底 + 夜面城市暖度） | 149,480 | `0f5684a79e473ed5df6d7612b7b5b5061477dca530c14e31e66aec5a3aa5b3b1` |
| `data/stars.bin` | HYG 恒星 **8,920 颗**（`mag ≤ 6.5`，前 40 亮星标记 ±6% 慢呼吸，饱和度 ≤ 27%） | 107,048 | `f4d245fa4b0511238168671f32efb4969fa360bf3c016baf7a37b9f998732cea` |
| `data/cities.json` | 全球 **160 个核心城市**（中国区域 36 城，纯城市名，不含国家名） | 7,524 | `8b958f28a85826df109a366359b8b6359faef274b862d976eb42457a367d4d79` |
| `data/routes.json` | 36 个全球枢纽间去重真实直飞航线 **120 条**（总览 12 / 手机 60 / 桌面 120，`as_of=2026-11-27`） | 6,724 | `42d78c62b55e146e0aa354fe3b79234bb18a5d67dfd0c1ce59befaa3296e20a7` |

---

## 6. MediaPipe 使用统计代码审计结论

我们在选型时对 npm 上的 `@mediapipe/tasks-vision` 做了源码级静态扫描（检索 `fetch`、`XMLHttpRequest`、`sendBeacon`、`http://`、`https://`、`googleapis`、`telemetry`、`odml`）：

1. **为什么未采用 `0.10.22+ / 1.3.0`**：审计发现新版（如 `0.10.34` / `1.3.0`）不仅 wasm 体积膨胀至 ~14 MB，而且内置了每 60 秒向 `https://odml.pa.googleapis.com/v1/log` 发送 protobuf 遥测日志的上报逻辑。
2. **当前锁定版本 `@mediapipe/tasks-vision@0.10.7` 的审计结果**：
   - `vendor/mediapipe/vision_bundle.mjs` 中 **`XMLHttpRequest`、`sendBeacon`、`http:`、`https:`、`googleapis`、`odml` 出现次数全部为 `0`**；仅有一处本地 `fetch(t)`（当传入图文件路径时读取本地计算图，而本项目直接通过 `modelAssetBuffer: Uint8Array` 传入内存模型，连该分支都不会触发）。
   - `vendor/mediapipe/wasm/vision_wasm_internal.js` 为标准 Emscripten Wasm 胶水代码，其中的 `XMLHttpRequest` 仅用于加载 `locateFile` 返回的本地 `blob:` `.wasm` URL，不含任何外部上报域名。
3. **CSP 拦截与不卡死验证**：
   - `index.html` 配置了严格 CSP：`default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; media-src 'self' blob: mediastream:;`。
   - 页面监听 `securitypolicyviolation` 事件并在 `?debug=1` 面板实时展示。经无头 Chrome 实测主线程与 Worker 两种手势模式，**外部请求数为 `0`，CSP 违规数为 `0`，初始化与 30Hz 连续视频帧推理均正常流畅运行，不会因无外网或 CSP 限制而卡死**。
   - 页面文案严格按要求写为：**「画面只在你的设备上处理，不上传」**（未写「绝不上传任何数据」）。

---

## 7. 太阳直射点与天文计算核对（供 AJ 对照）

天文模块（`js/astro.js`）内置高精度太阳黄经/均时差/格林尼治恒星时公式，并在加载 `vendor/astronomy.browser.min.js`（`astronomy-engine@2.1.19`）时采用 J2000 岁差章动修正的视赤道坐标交叉计算太阳与月球地心矢量及照明相位角（两者偏差 `< 0.01°`）：

- **定点核对时刻 `2026-12-06T12:00:00.000Z`（北京时间 20:00:00）**：
  - 太阳直射点纬度：**`22.52°S`**（`-22.521°`）
  - 太阳直射点经度：**`2.24°W`**（`-2.239°`，因 12 月初均时差约 `+8.96 分钟`，12:00 UTC 太阳已过本初子午线向西约 `2.24°`）
  - 格林尼治恒星时角：**`4.4556 rad`**（`255.29°`）
  - 月球星下点与月相：**`21.45°S, 33.17°W`**，照明比例 **`6%`（残月，相角约 `331.8°`）**
- **实测抓屏时刻 `2026-12-06T11:56:13Z`（北京时间 19:56:13）**：
  - HUD 实测显示太阳直射：**`22.5°S  1.3°W`**，当前月相：**`残月 · 6%`**；此时东亚（`110°E`）处于夜晚，中国城市金色灯光点亮，欧洲西侧与大西洋处于正午亮面，与真实时刻严丝合缝。

---

## 8. 与要求文档的细微实现说明 & 城市译名核查表

1. **文本分片压缩编码（`gzip+base64`）**：
   - 若对 `8.91 MB` 的 `.wasm` 与 `7.82 MB` 的 `.task` 直接做裸 base64，体积会膨胀 `1.33×`（多出 ~23 MB），导致同时保留原二进制与 `b64/` 时逼近 46 MB。
   - 因此 `tools/build-b64.mjs` 对 `.wasm`、`.task`、`.bin` 先做确定性 `gzip (level 9)` 再切分为 `< 3.6 MB` 的 base64 文本片（最大单片仅 `3.47 MiB < 4 MB`），`js/loader.js` 拉取拼接后用浏览器原生 `DecompressionStream('gzip')` 解压还原原始 `Uint8Array`，再对**原始未压缩二进制**校验字节长度与 `SHA-256`。这样既满足单次发布文本文件 `< 4 MB` 的硬限制，又将整个 `earth/` 文件夹总大小压到了 **31.46 MiB（`< 40 MB`）**，且本地分片传输也更快。
2. **CSP 中的 `'wasm-unsafe-eval'`**：
   - Chromium 与 WebKit 在启用 CSP 时编译实例化 WebAssembly 模块必须声明 `'wasm-unsafe-eval'`（仅允许 Wasm 编译，不允许 JS `eval`），已在 `index.html` 的 `script-src` 中精确添加并通过实测。
3. **160 城中文名清洗与待 AJ 顺手复核译名**：
   - 已剔除全部国家/政区字段，并修正了 Natural Earth `NAME_ZH` / `NAMEASCII` 原表中的错漏与港台异译（如修正拼写错误 `Shenyeng → Shenyang`、`卢安达 → 罗安达`、`阿麼达巴德 → 艾哈迈达巴德`、`华盛顿哥伦比亚特区 → 华盛顿`）。
   - 以下外文城市的中文译名按大陆通行地图译法录入，列在此处供 AJ 顺手复核（如需改字直接改 `tools/build-cities.mjs` 的 `ZH_OVERRIDES` 重跑即可）：
     - `Amaravati` → **阿马拉瓦蒂**
     - `Chattogram` → **吉大港**
     - `Ahmedabad` → **艾哈迈达巴德**
     - `Belo Horizonte` → **贝洛奥里藏特**
     - `Porto Alegre` → **阿雷格里港**
     - `San Diego` → **圣迭戈**
     - `Phoenix` → **菲尼克斯**
     - `Houston` → **休斯敦**
     - `Surabaya` → **泗水**

---

## 9. 如何重新运行离线预处理与重新生成 `b64/` 分片

所有离线脚本均位于 `earth/tools/`（上线发布时不需要上传 `tools/` 目录）：

```bash
# 1. 若修改了贴图或二进制数据，只需在 earth/ 根目录执行以下命令即可一键重新生成 b64/*.txt 与 assets-manifest.json：
node tools/build-b64.mjs

# 2. 若需从原始数据集重新生成 data/ 下的精简数据（需将原始数据集放在 $RAW_DIR）：
RAW_DIR=/path/to/raw node tools/build-stars.mjs
RAW_DIR=/path/to/raw node tools/build-routes.mjs
RAW_DIR=/path/to/raw node tools/build-cities.mjs
RAW_DIR=/path/to/raw node tools/build-dots.mjs     # 依赖已生成的 data/cities.json 烘焙夜面城市暖度
node tools/build-b64.mjs
```

---

## 10. 自测记录（已测 vs 未测，如实汇报）

### 已在本地静态服务器 + 无头 Chrome（Metal WebGL2）实测通过
- **零报错与零外链**：默认 `b64` 分片模式、`?raw=1` 模式、`CREDITS.html` 控制台 `error` 均为 `0`，外部域名请求数为 `0`，`securitypolicyviolation` 拦截记录为 `0`。
- **SHA-256 完整性校验**：首屏贴图/点阵/星表及懒加载的 `mediapipe_wasm`、`hand_landmarker_model` 在 `b64` 与 `raw` 两种模式下 `SHA-256` 全部校验通过（`ok`）。
- **懒加载与体积预算**：首屏加载时 `vision_bundle.mjs`、`.wasm`、`.task` 请求数为 `0`；首屏总下载手机 `1.58 MiB`（`≤ 2.5 MB`）、桌面 `2.31 MiB`（`≤ 4.5 MB`）；整个 `earth/` 文件夹 `31.46 MiB`（`< 40 MB`）。
- **多尺寸布局与视觉截图检查**：
  - 手机 `390×844`（DPR 限幅 `1.5`）与桌面 `1440×900`（DPR `2.0`）：地球居中偏上（直径约 `327px`），左上角 HUD 不遮挡地球，底部「用手控制」「复位」按钮高度 `44px` 位于安全区内。
  - 贴图经纬度与海岸线点阵、城市坐标严丝合缝（无 UV 颠倒或经度错位），台湾岛、海南岛、南海诸岛点阵清晰可见；拉近至 `2.35×` 时纬线点阵、航线与中文城市名（如上海、香港、沈阳、乌鲁木齐等）连续浮现且不重叠。
- **拖拽惯性与复位动画**：模拟鼠标拖拽松手后惯性滑行顺畅，点击「复位」平滑回到 `28.0°N, 110.0°E, 1.00×`。
- **手势推理管线（虚拟视频流）与无摄像头降级**：
  - 点击「用手控制」后，`?hand=main`（主线程 GPU delegate）与 `?hand=worker`（Web Worker GPU delegate）均成功从本地 `b64`/`raw` 分片构建 `blob:` Wasm 与内存模型 buffer，在 `640×480` 虚拟视频流下稳定跑满 `30 Hz`（单次推理约 `8.1～8.9 ms`）。
  - 在无摄像头环境下点击「用手控制」，页面不崩不卡，弹出单行提示「未检测到可用摄像头，已保持触控 / 鼠标控制」并保持正常拖动交互。

### 未测项（受限于当前无物理摄像头与无真机环境，待 jayce / AJ 真机验证）
- **真人手掌隔空实测未测**：当前运行环境没有物理摄像头与真人手掌输入，因此以下真机手感指标**未测**：
  1. 真手张掌静止 10 秒视角漂移 `< 1.5°`、缩放倍数漂移 `< 3%`；
  2. 真手离开镜头再进入时接管瞬间跳动 `< 2°`；
  3. 真手前推/后收与横移时的主观跟手度与防串轴体感（所有相关阈值、死区、弹簧半衰期均已集中在 `js/config.js`，真机体验后可秒改微调）。
- **iPhone Safari 真机实测未测**：本地使用 macOS Chrome WebGL2 + 移动端视口模拟验证了布局与渲染，尚未在物理 iPhone Safari 真机上实测摄像头权限弹窗、灵动岛/安全区真机观感及发热降档曲线。
