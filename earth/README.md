# 此时此刻 · 手势 3D 地球（V1.6）

独立纯前端 WebGL2 实时昼夜三维地球页面（「此时此刻」），零打包构建、纯 ES Module 相对路径加载、运行时零外部网络请求，支持鼠标/触控/键盘完整交互与按需懒加载的摄像头隔空手势控制（支持五指身份识别、近距离分级保护与低延迟跟手）。

---

## V1.6 去掉白圈 + 修真机慢帧卡死（帧驱动退回 V1）

jayce 真机反馈：识别到手、骨架在动，但白色掌心圆环不动、做任何动作地球没反应，并要求「不要白色的圈」。

根因（代码核查）：精确度版把帧驱动从 V1 的 rAF + `video.currentTime` 去重改成 `requestVideoFrameCallback`，且 rAF 看门狗在 rVFC 模式下不派帧——rVFC 在 iPhone 上一旦停摆/变慢整条链路静默冻死；同时手机档位从 V1 的 480×360 采集、384 送模、20Hz 升到 640×480、480 送模、30Hz 无节流，主线程推理帧间隔被拉长到 100ms+；而 `tickTimeoutCheck` 规定抓握中 95ms 无新帧就冻结，恢复又要求 180ms 窗内连续 3 帧且位置与冻结前掌心一致——慢帧下抓取在两帧之间被打回冻结、永远恢复不了，冻结期掌心位置还不更新，所以骨架在动、白圈不动、地球不转。

| 位置 | 改前（V1.5） | 改后（V1.6） |
|---|---|---|
| 白色圆环光标 | `#hand-cursor` 圆环 + 提示小签 | 整个移除（index/CSS/cursor.js），近距大字横幅保留 |
| 帧驱动 | requestVideoFrameCallback 派帧，rAF 只看门狗不派帧 | 退回 V1：rAF 循环 + currentTime 去重 + 目标帧率节流，忙时丢帧 |
| 手机档位 | 640×480 采集、480 送模、30Hz 起步可升档 | 退回 V1：480×360 采集、384 送模、20Hz 起步，手机不自动升档（只降不升） |
| 无帧冻结门槛 | 抓握中 95ms 无帧即冻结 | 400ms 无帧才冻结；空帧在流（手真不在）仍立即冻结防跳 |
| 冻结恢复 | 180ms 窗、连续 3 帧、位置比冻结前掌心 | 600ms 窗、连续 2 帧；冻结期掌心跟随手更新，恢复核对不拿旧位置卡移动中的手 |
| 异常防御 | 手势回调/骨架更新抛错会静默冻链 | 单帧异常跳过该帧并继续；横幅/骨架更新各自 try/catch |

**自测。** `node tools/test-gesture-v11.mjs` 18 项全通过，新增第 14 项模拟真机慢帧：检测帧间隔 125ms（8Hz）且渲染 tick 持续跑，张掌抓取全程不被冻结打断、移动能转、掌心跟随；并断言 index/CSS/cursor 无 `hand-cursor` 残留、近距横幅保留。本地 390×844 与桌面实测：零控制台报错、零外部请求、无白圈、骨架窗元素在、拖动能转，太阳直射方向与 UTC 对得上。

**真机未测。** 需 jayce 刷新后实测：张掌能不能抓住、移动/推拉跟不跟手。

---

## V1.5 抓取判断退回 V1 简单逻辑（历史记录）

V1 在 iPhone 上能抓能转，判断只有一条：数非拇指伸直根数，≥3 张掌抓、≤1 握拳松，距离只在极端值（scale <0.058 或 >0.36）暂停。精确度版在此之上叠了多道门：namedPose 须为 OPEN_PALM（≥3 根可信长指 E≥0.84 且 0 根弯曲）、掌点可信 ≥4（不足直接冻结）、锚定距离窗（filtAbsScale ≤0.25，≥0.29 禁止新抓）、65ms 时间制姿态确认，驱动侧还有掌点可信 <4 不旋转、掌距对缺失/近距冻结缩放。真机上骨架与五指显示正常、距离提示合适却始终不抓，说明某道门在真机分布下恒不过（合成回归全过，合成数据与真机不一致）。V1.5 按 jayce 决定退回 V1 判断，改进项只保留不挡抓取的部分。

| 位置 | 改前（V1.4） | 改后（V1.5） |
|---|---|---|
| 抓取判定 | namedPose=OPEN_PALM + 掌点可信 ≥4 + 距离窗 + 65ms 确认，四门全过才抓 | V1 数指为主：伸直 ≥3 张掌；五指 E 状态为备选证据（任一成立即张掌）；连续 2 帧即抓，半握不重置计数 |
| 松手判定 | namedPose=FIST 50ms 确认，或非张掌 120ms 确认退出 | V1：伸直 ≤1 连续 3 帧松手，半握保持抓握 |
| 距离 | scale ≥0.29 禁止新抓，<0.058 拦截 | 只提示不拦截：太近弹「手太近了，往后一点」、太远提示靠近，张掌照样抓 |
| 掌点可信 | <4 冻结整手；<4 不旋转；距离对缺失冻结缩放 | 只影响骨架显示与掌心估算；旋转无条件驱动；缩放距离对齐全用中位数比，缺失退回绝对尺度比 |
| 丢手恢复 | 须掌点全可信 + namedPose 为张掌/保活/半握 | 张掌或伸直 ≥2 即可恢复，位置/尺度一致性核对保留（防跳变） |
| 保留的改进 | 五指骨架小窗、太近大字提示、推拉 3.8 增益与封顶、丢手冻结原地重锚、防串轴、低延迟滤波/弹簧 | 全部保留；锚定 scale 本身 >0.30 时封顶改按相对倍数，避免一抓就冻住推拉 |

**自测。** `node tools/test-gesture-v11.mjs` 17 项全通过，新增第 13 项模拟真机失败场景：scale 偏移至 0.32（旧窗外太近）与 0.045（太远）仍能抓能转且推拉有效；掌点可信仅 3 仍能抓、转、推拉；四长指指尖全部出画失信（E 无可信票）靠 V1 数指仍能抓能转；张掌/半握临界交替累积抓取；握拳仍松手。推拉 10 轮掉手 0，丢手恢复跳变 0，缩放总滞后估算 151.3ms 不回退。

**真机未测。** 本轮未用 iPhone Safari 前摄验证 V1.5，需 jayce 刷新后实测张掌抓取与推拉。

---

## V1.4 左右手均可控制（历史记录）

iPhone 14 Pro 前摄复测时，掌部骨架正常、五指显示伸直，但手别一直未锁定。旧逻辑把「锁定右手且当前帧也判为右手」作为抓取前提，因此卡在引导提示。V1.4 按掌部可信度和姿态处理抓取、旋转、推拉缩放和丢手恢复。张掌抓住地球，握拳或收手释放。

| 位置 | 改前 | 改后 |
|---|---|---|
| `js/input/gesture.js` 抓取、驱动和恢复 | 锁定手别与当前帧手别均须为右手，分类不一致会拦截、冻结或释放 | 删除整条手别拦截路径。默认模式按原有姿态、可信度、距离及冻结恢复规则处理，`?preset=v1` 使用旧版姿态判定 |
| `js/input/fingers.js` 掌心补偿 | `fullPalmOffsets` 只记录右手，判为左手会清空 | 五个掌点可信时记录偏移，局部出画时用偏移补偿掌心，整手丢失满 600 ms 清空偏移 |
| `js/input/fingers.js` 手别投票 | `frameHandedness`、`lockedHandedness` 和快照的 `handednessLabel` 同时用于操作和显示 | 当前帧标签只用于显示投票，快照只输出显示标签和分数。分数、投票数和重置时长沿用原值 |
| HUD、`js/ui/skeleton.js`、`js/ui/debug.js` | HUD 和骨架窗显示右手要求，手别不确定时骨架窗隐藏距离条 | HUD 提示「张掌抓住地球」或给出距离引导。骨架窗按投票显示「左手」「右手」或「手」，有掌部尺度时显示距离条。调试面板和诊断导出保留手别信息供排查 |

已核对主线程和 Worker 的推理结果提取。两条路径都独立传递掌部关键点和手别字段，`categoryName` 缺失时仍会传递关键点。`flipHandednessLabel` 和 `?fliphand=0|1` 只校正显示标签。

**自测。** `node tools/test-gesture-v11.mjs` 16 项全通过。左右手都能旋转和缩放，分类为空、分数在 0.48–0.52 波动、标签逐帧交替、任意标签及缺少 `categoryName` 的合成张掌序列均在 66.6 ms 抓取。抓握中改变手别，视角与缩放逐帧一致。冻结恢复跳变为 0，推拉 10 轮掉手 0 次，串指 0 次。触摸共享控制器的平移、缩放和释放通过冒烟测试。默认 b64 加载器在本地读取测试中校验 10 个资源的 SHA-256，外部请求为 0。

**真机未测。** 本轮未用 iPhone 14 Pro Safari 前摄验证 V1.4。上述耗时从合成关键点首帧计起。

---

## V1.2 右手锁定与张掌抓取修复（历史记录）

右手张掌抓住地球，移动旋转、推近放大、收远缩小，握拳或拿开松手。左手仍可显示骨架，确认后骨架窗和状态栏提示「请用右手」。有手入画但左右手证据不足时，立即提示「把右手掌心对准摄像头」，累积到有效右手证据即可继续抓取。

| 项目 | 修复前 | 修复后 |
|---|---|---|
| 左右手投票 | 分数 ≥ `0.75`，最近 5 帧 ≥ 4 票 | 分数 ≥ `0.505`，最近 5 帧 ≥ 3 票。缺失、无效或低于门槛的分数记空票，整手丢失 ≥ `600 ms` 后清空历史 |
| 控制资格 | 历史版本只显示手别，半成品尚未接入控制 | 抓取、驱动和丢手恢复均需锁定右手且当前帧同意。疑似换手时先冻结，确认左手后无惯性释放 |
| 掌部新抓门槛 | 五个掌点全可信 | 五点中 ≥ 4 点可信。距离和掌心用可信点估算，缺点时保留近距缩放保护，补齐后在当前视角和缩放原地重锚 |
| 长指伸直 E（进 / 出） | `≥ 0.89` / `< 0.83` | `≥ 0.84` / `< 0.80`。张掌仍需 ≥ 3 根可信伸直长指、0 根可信弯曲长指，抓取姿态确认仍为 ≥ `65 ms` |
| 单指防误判 | MCP 折回余弦 `0.25`，骨长比 `0.60–1.55`，指尖跳变 `0.35` 掌宽 | 保留这组阈值。手腕失信时跳过依赖手腕的 MCP 角度检查，掌宽失信时暂停更新归一化骨长基线 |

**前摄映射。** 主线程与 Worker 均把未镜像帧送入模型，保留原始分类和分数。默认 `flipHandednessLabel=true`，把模型的 `Left` 校正为物理右手、`Right` 校正为物理左手。骨架与掌心只在显示坐标做一次水平镜像。按本地固定版本的分类图核对索引兜底为 `0 = Right`、`1 = Left`。二维掌面叉积会随翻掌变号，因此从投票中移除。 [MediaPipe Hands 镜像约定](https://chuoling.github.io/mediapipe/solutions/hands.html#multi_handedness) · [MediaPipe Tasks v0.10.7 分类图](https://github.com/google-ai-edge/mediapipe/blob/v0.10.7/mediapipe/tasks/cc/vision/hand_landmarker/hand_landmarks_detector_graph.cc#L121-L134)

**本轮已测。** `node tools/test-gesture-v11.mjs` 共 12 组通过。新增覆盖低分右手抓取、左手拒绝和提示、两种镜像约定、持续不确定时的引导和恢复、自然张掌及五个掌点分别失信。推拉 10 轮掉手 0 次，丢手冻结及恢复跳变为 0，串指 0 次。30 Hz 缩放算法链滞后 `61.3 ms`，加上测试假设的 `90 ms` 硬件延迟后估算 `151.3 ms`。用模拟推理结果核验主线程和 Worker 的标签透传，本地 b64 加载 10 个资源的 SHA-256 均通过，加载自测外部请求为 0。

**本轮未测。** iPhone 14 Pro Safari 前摄的真实左右手输出、低分分布、自然张掌抓取成功率及端到端延迟均未真机验证。下方 V1.1 浏览器记录为上一轮结果。

---

## 1. 功能与实现概览

- **真实天文与卫星昼夜**：按打开页面时的实时 UTC 时间计算太阳直射点、格林尼治恒星时（GMST/GAST）与月球地心方向及照明月相。昼面采用 NASA Blue Marble Next Generation（2004 年 7 月地形版），夜面采用 NASA Black Marble 2016，晨昏带 `smoothstep(-0.10, 0.14, N·L)` 微暖过渡，**城市灯光严格只在夜面点亮**；星空（HYG 视星等 ≤ 6.5 共 8,920 颗恒星）、太阳（三层柔和径向光晕，被地球遮挡 0.25s 平滑淡出）、月球（NASA CGI Moon Kit 1024×512，距离压缩至 `7R`、半径 `0.12R`，受同一真实太阳照亮）相对方位全部真实一致。
- **拉近连续过渡（无按钮硬切）**：随镜头距离连续驱动外大气光环淡出 → 纬线陆地点阵淡入（同步压暗陆地贴图防糊）→ 真实大圆航线由总览 12 条增至手机 60 条 / 桌面 120 条 → 双语城市名 DOM 标签（仅用 `translate3d` + `opacity`，同屏上限桌面 14 / 手机 8，背面剔除 + 碰撞避让）平滑浮现。全场景 **Draw Calls = 6～7（严格 ≤ 12）**。
- **地图合规与小岛保底**：**不画国界、不标任何国家名**，仅渲染自然海岸线/陆地与城市点。离线点阵采样融合 Natural Earth 1:10m `land` + `minor_islands`，内置专门保底采样规则，确保台湾岛、海南岛、东沙、西沙、中沙、南沙诸岛、钓鱼岛、澎湖、舟山等岛屿清晰完整。
- **二进制「文本化」双模加载器（`js/loader.js`）**：
  - **默认模式（上线模式）**：读取 `assets-manifest.json`，并行拉取 `b64/*.b64.*.txt` 文本分片（每片严格 `< 4 MB`），在浏览器内还原为原始 `Uint8Array`（对 `.wasm` / `.task` / `.bin` 使用确定性 `gzip+base64` 分片 + 原生 `DecompressionStream('gzip')` 解压），并通过 `crypto.subtle.digest('SHA-256')` 校验原始字节长度与 SHA-256。
  - **对比模式（`?raw=1`）**：直接拉取 `tex/`、`data/`、`vendor/` 下的原始二进制文件并同样执行 SHA-256 校验。
- **严格按需懒加载手势管线（V1.1 升级 30Hz 最新帧调度）**：首屏绝不请求摄像头、绝不加载 `vision_bundle.mjs` / `.wasm` / `hand_landmarker.task`。仅在用户点击「用手控制」后才懒加载 MediaPipe 资源并请求前置摄像头（`640×480 @ 30fps` 4:3 画幅）；切后台/锁屏自动停流关灯。基于 `requestVideoFrameCallback` 最新帧优先派发（最多 1 帧在途），统一回传 `landmarks`、`worldLandmarks`、`handedness`、送模尺寸与真实 `mediaTimeSec`；默认主线程（`?hand=main`），支持 Web Worker（`?hand=worker`）与后台空闲自检探针（`?hand=auto`）。
- **V1.1 五指身份、近距安全与低延迟跟手控制**：每指固定身份独立滞回状态机（取代旧版数根数）+ 右下角 `128×96`（点击展开 `288×216`）固定画幅五色骨架取景框；近距离分级保护与 600ms 首帧冻结原地恢复（不掉线、不甩飞、顶部高对比大字提示）；修复 One Euro `prevRaw` 导数定义 + 二维共速掌心滤波 + 五距离中位数 `ln(scale)` 滤波 + 手势独立快弹簧（30Hz 档 `35/36ms`，触控保持 `60/90ms` 不变）+ 二维位移滞回旋转死区 + `0ms` ramp + 纯增量无补回防串轴。
- **内置 V1.1 诊断面板（`?debug=1`）**：右上角纯色半透明诊断面板（可收起），实时展示 FPS/帧耗时/档位/画布像素、实际消费 Hz/升降档阶梯、推理 p50/p95 与全链 e2e p95、摄像头采集与送模尺寸、手势分区/scale/防串轴增益、左右手锁定与贴边点数、五指 `E/A/P` 与可信度、逐项资源 SHA-256 结果与 CSP 拦截数，并支持一键「复制报告」与「导出 10s Landmarks JSON」。

---

## 2. URL 参数说明

| 参数 | 默认状态 | 说明 |
|---|---|---|
| 无参数（默认） | 启用 | 走 `b64/` 文本分片加载；启用 V1.5 手势控制（任意一只手，V1 简单抓取判断）；点击「用手控制」时默认主线程 30Hz 推理 |
| `?raw=1` | 关 | 切换为直接加载 `tex/`、`data/`、`vendor/` 原始二进制文件（对比验证用） |
| `?debug=1` | 关 | 打开右上角 V1.1 实时诊断面板、「复制报告」与「导出10s」按钮 |
| `?hand=main\|worker\|auto` | `main` | 指定手部推理线程：`main` 主线程（默认）、`worker` Web Worker 线程、`auto` 空闲探针达标自动切 Worker（带看门狗回退） |
| `?preset=v1` | 关 | 回滚至 V1 旧版参数与数根数/硬松手逻辑，任意一只手均可操作，供同机 A/B 手感对比 |
| `?conf=low` | 关 | 实验开关：将 MediaPipe 置信度从 `0.55/0.50/0.55` 降至低档 `0.50/0.45/0.45` |
| `?res=512` | 关 | 实验开关：将默认送模长边从 `480` 提升至 `512` |
| `?fps=60` | 关 | 实验开关：请求摄像头 `ideal 60 / max 60 fps` |
| `?pad=0.85` | 关 | 实验开关：送模画面四周留黑边缩进至 `0.85`（测试贴边手容错） |
| `?pinch=1` | 关 | 实验开关：允许捏合标志位参与实验控制（默认 `pinch` 仅识别显示，绝不绑定缩放控制） |
| `?predict=1` | 关 | 实验开关：开启旋转短前瞻预测（`19ms`，封顶 `0.005` 画幅 ≈ `1.1°`，缩放永不预测） |
| `?fliphand=0\|1` | `1` | 仅校正显示标签（未镜像推理输入用 `1`，已镜像推理输入用 `0`） |

（参数可任意组合，例如 `index.html?debug=1&hand=worker` 或 `index.html?preset=v1&debug=1`。）

---

## 3. 目录结构说明

```text
earth/
  index.html                  主页面（严格 CSP + 左上 HUD + 近距大字提示横幅 + 五指骨架窗 + V1.1 调试面板）
  CREDITS.html                完整开源数据与运行库署名页
  README.md                   本说明文档
  BRIEF-V0-V1.md              V0 + V1 原始制作要求文档
  BRIEF-V1.1-FINAL.md         V1.1 手势精确度优化定案文档
  assets-manifest.json        资源清单（原路径、MIME、编码方式、b64 分片列表、原始字节数、SHA-256）
  css/earth.css               样式表（零 backdrop-filter、零大模糊、零多层阴影，仅动 transform/opacity）
  js/
    main.js                   应用入口、渲染循环、首屏入场动画、性能自动升降档
    config.js                 全部可调参数集中配置（含 V1.1 参数、实验 flags 与 ?preset=v1 回滚映射）
    loader.js                 base64 文本分片还原 / ?raw=1 双模加载器 + SHA-256 校验
    astro.js                  太阳直射点、恒星时 GMST/GAST、月球方位与照明月相计算
    scene/                    globe.js / atmosphere.js / dots.js / routes.js / stars.js / sun-moon.js / cities.js
    input/                    controller.js / touch.js / fingers.js（五指状态机）/ gesture.js / filters.js
    hand/                     landmarker.js（30Hz rVFC 调度与升降档）/ landmarker-worker.js（Worker 推理）
    ui/                       hud.js / cursor.js / skeleton.js（128×96↔288×216 五色骨架窗）/ onboarding.js / debug.js
  vendor/                     锁定版本的 three.module.js、astronomy.browser.min.js、mediapipe/ 及对应 LICENSE
  tex/                        预处理后的昼/夜/月面 WebP 贴图原文件
  data/                       预处理后的陆地点阵 (.bin)、恒星 (.bin)、城市 (.json)、航线 (.json)
  b64/                        所有二进制资源的纯文本分片（每片 < 4 MB，共 21 片）
  tools/                      离线数据预处理、分片生成与 V1.1 合成 Landmark 回归测试脚本（test-gesture-v11.mjs）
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
# 3. 运行合成 Landmark 全项回归（原 9 组与 V1.2 新增 3 组）
node tools/test-gesture-v11.mjs
```

---

## 10. V1.1 手势精确度与跟手度优化说明（`BRIEF-V1.1-FINAL.md`）

针对真机反馈的三项痛点（「手势有点跟不上」「手离太近了就识别不到」「先要识别手指、哪根是哪根」），V1.1 在不改画面与手势映射（张掌抓、移动转、推拉缩放、握拳/拿开松手）的前提下，按「手指地基 → 近距离安全 → 跟手调参」三批完成升级：

### 10.1 三批核心改动清单

1. **第一批（P0 地基）：五指固定身份状态机 + 固定画幅五色可展开骨架窗**
   - **全量管线透传**：主线程与 Worker 统一回传图像 `landmarks`、米制 `worldLandmarks`、`handedness`（`label + score`）、实际送模宽高 `inputWidth/inputHeight` 与真实视频帧 `mediaTimeSec`。写死镜像契约：模型吃未镜像全帧，显示层统一镜像一次；`flipHandednessLabel`（默认 `true`，支持 `?fliphand=0|1`）写成显式配置常量。
   - **每指独立状态机（`js/input/fingers.js`，彻底替代「数根数」）**：
     - 拇（`1–4`）、食（`5–8`）、中（`9–12`）、无（`13–16`）、小（`17–20`）各自独立维护 `extended（直）/ half（半）/ curled（弯）/ unknown（缺）` + 可信度 + 最后可信时刻。
     - 四长指采用自归一化伸直比 `E = |MCP→TIP| / 三段骨长和`（优先 `worldLandmarks`，图像坐标先做 `(x·W, y·H, z·W)` 宽高比校正，辅以 MCP 折角门槛防折入掌心误判伸直），进伸直 `E ≥ 0.89` / 出 `< 0.83`，进弯曲 `E ≤ 0.65` / 出 `> 0.74`，切换需 `≥ 2` 张可信帧且证据 `≥ 60ms`（毫秒制）。
     - 拇指不进抓/放投票，单独计算外展度 `A = |4−17|/掌宽` 与捏合距 `P = |4−8|/掌宽`（`P < 0.28` 进 `pinch`、`> 0.42` 出 `pinch`，仅显示验收，默认绝不绑定缩放控制）。
     - **废除「伸直 ≤ 1 即松手」**：张掌需 `≥ 3` 长指可信伸直且 `0` 可信弯曲；握拳释放必须看见 `≥ 3` 长指**可信真弯曲**；贴边（`< 0.02` 或 `> 0.98`）、出界、骨段长比异常（`< 0.60` 或 `> 1.55`）、不可能关节角、指尖单帧跳变 `> 0.35` 掌宽仅触发**单指未知冻结（`≤ 150ms` 灰虚线）**，绝不误判为弯曲松手，也不掉整手。
     - 左右手投票锁定：`score ≥ 0.75` 采信，`5` 帧中 `4` 帧同标签锁定，整手丢失 `≥ 600ms` 后重投票，仅用于骨架窗/调试显示，永不进入操控链路。
   - **骨架取景框改版（`js/ui/skeleton.js`）**：废除旧 `72px` 同色圆窗与 bbox 自适应缩放，改为右下安全区内 **`128×96`（点击展开 `288×216`）固定送模画幅取景框**；五指固定身份色（拇琥珀 `#F4C76B`、食天蓝 `#56B4E9`、中青绿 `#42C7A5`、无粉紫 `#D991C5`、小珊瑚橙 `#F28C58`、掌中性灰 `#8E99A8`）；抓握态改为**边框金光**；指尖旁带深色底单字「拇/食/中/无/小」，展开窗底部显示五字状态条「直/半/弯/缺」，左上显示「左手/右手/待确认」，右上显示锚定距离引导条；伸直亮实线+空心圆、半弯半填圆、弯曲实心圆、出画灰虚线+边缘方向箭头；Canvas 2D `30Hz` 节流重绘，`DPR ≤ 2`，只画骨架不画摄像头画面。

2. **第二批（P0 安全）：近距离分级保护、600ms 冻结原地恢复与缩放行程前移**
   - **删除 `scale > 0.36` 硬松手，改分级状态机**：`≤ 0.25` 正常驱动；`0.25–0.29` 接近轻提示「往后一点」；`≥ 0.29`（或掌根贴边/质量不足）进入**近距保护区**（冻结缩放封顶、掌点可信时保留旋转、暂停非张掌退出、弹顶部高对比大字强提示「手太近了，往后一点」）；部分出画时只要掌五点可信且 `≥ 3` 长指可信、`≥ 2` 伸直即可保活延续抓握。
   - **首帧冻结保持与零跳变原地恢复**：遇到空帧、可信掌点不足或近距跳点（`> 0.20` 掌心跳 / `> 25%` 尺度跳），首帧立即对齐当前渲染姿态冻结（`freezeGestureAtCurrentPose()`），清零弹簧与惯性速度（零甩飞）；有近距证据保留 **600ms** 接管窗口（普通横向移出 **180ms**，真握拳 **50ms** 快放），超时**无惯性**释放；窗口内连续 `3` 有效帧在最后可信掌心 `≤ 12%` 短边且尺度比 `0.65–1.35` 即**原地重锚**（首帧增量为 `0`、跳过 ramp）。
   - **近距丢手推断提示**：丢失前 `250ms` 内 `scale ≥ 0.28`，或 `scale ≥ 0.23` 且 `200ms` 内增长 `≥ 10%` 伴指尖贴边，空帧持续 `95ms`（`80–120ms`）即弹出顶部 `20–23px` 大字提示「试着把手往后一点」+ 边缘暖光晕（无 `backdrop-filter`），最短显示 `350ms`，恢复后 `scale < 0.23` 持续 `200ms` 滞回清除；主动握拳与正常距离横向移出 **0 误报**。
   - **缩放行程前移离开失效区**：缩放增益 `2.60 → 3.80`，对数死区 `0.045 → ±0.015` 位置滞回锁，有效尺度封顶 `min(anchor × 1.45, 0.30)`。在约 42cm（`scale ≈ 0.17`）张掌锚定后，推进到 `3.0×` 仅需 `scale ≈ 0.236`（约 31cm），全程处于 `≤ 0.25` 正常识别区。

3. **第三批（P1 跟手）：30Hz 最新帧调度、One Euro 导数修复与全链路低延迟调参**
   - **采集与最新帧优先调度（`js/hand/landmarker.js`）**：请求 `640×480 @ ideal 30 / max 30 fps`（4:3 保垂直 FOV），送模长边默认 `480`；采用 `requestVideoFrameCallback`（`rAF` 兜底）最新帧优先派发，最多 1 帧在途，去除旧版手机端 20Hz 硬门控；滤波器 `dt` 使用真实视频帧 `mediaTime` 差分；支持双向升降档阶梯 `480@30 ↔ 384@30 ↔ 384@24 ↔ 384@20 ↔ 384@15`（3s 健康窗、连续 2 窗超标降、稳定 15s 试升、失败冷却 30s）与 `?hand=auto` 空闲探针自检。
   - **One Euro 导数定义修复与五距离中位数 `ln(scale)`（`js/input/filters.js`）**：修复 V1 中 `(value - prevFiltered) / te` 的导数反馈衰减 bug，改为保存 `prevRaw` 计算真实差分 `(value - prevRaw) / te`；新增 `OneEuroFilter2D` 让掌心 `X/Y` 共用二维速度模长决定同一截止频率，消除斜向相位畸变；掌尺度改为 `{5-17, 5-13, 0-9, 0-5, 0-17}` 五组宽高比校正距离相对锚定基准的**中位数比值**取 `ln` 后再做 One Euro 滤波。
   - **手势专属快弹簧、二维位移滞回死区、`0ms` Ramp 与纯增量无补回防串轴**：手势控制采用专属分档快弹簧（30Hz 档旋转 `35ms` / 缩放 `36ms`，**触控弹簧 `60ms / 90ms` 完全不动**）；旋转死区改为二维位移滞回锁（`0.0015` 画幅越界启动，`100ms` 窗位置直径 `≤ 0.0008` 且速度 `< 0.008` 原地重锁）；取消 `250ms` 接管线性 ramp（`0ms`）；重构防串轴 `zoomGain`，每帧将 `(1 - zoomGain) × stepDelta` **纯增量永久并入 `suppressedScaleOffset` 后再进入纯增量缩放滞回锁**（并在平移停手瞬间吸收残余滤波尾巴），彻底根除 `zoomGain` 恢复时的补回跳变，同时触顶/触底增量夹紧反向立即响应无死行程。

---

### 10.2 改前（V1）vs 改后（V1.1）关键参数对照表

| 模块 / 参数项 | 改前（V1 / `?preset=v1`） | 改后（V1.1 最终值） | 修改原因（含试验起点微调说明） |
|---|---|---|---|
| **摄像头请求规格** | 手机 `480×360@30`、桌面 `640×480@30` | 统一 **`640×480 @ ideal 30 / max 30`** | 保 4:3 垂直 FOV，避免近距手指上下裁切，读回 `getSettings()` 实际尺寸 |
| **送模长边与调度率** | 手机 `384 @ 20Hz` 硬门控，无升档 | **`480 @ 30Hz`** rVFC 最新帧优先 + 5 档双向升降档 | 去掉 50ms 采样门控地板，3s 窗过载可降、15s 恢复可升回 |
| **MediaPipe 置信度** (`det / pres / track`) | `0.60 / 0.60 / 0.55` | **`0.55 / 0.50 / 0.55`**（`?conf=low` 试 `0.50/0.45/0.45`） | 降低近距离手掌透视变形时的整手丢帧率，配合单指可信度门控防噪 |
| **手指与姿态判定** | 2D 数根数（`≥3` 抓、`≤1` 放），连续 `3/4` 帧 | **五指独立 `E` 滞回状态机**（进直 `0.89`/出 `0.83`，进弯 `0.65`/出 `0.74`）+ **毫秒制确认**（张 `65ms` / 握 `50ms` / 退 `120ms`，均 `≥2` 帧） | 解决帧率波动改手感及近距指尖出画被误判成「伸直 ≤1 松手」的核心 bug |
| **骨架窗 UI** | `72px` 圆窗、bbox 自适应缩放、单色/抓握全手染金 | **`128×96`（点按展开 `288×216`）固定画幅框**、五指固定色、单字标+底栏状态、抓握金框 | 如实反映手在送模画幅中的真实位置与贴边情况，一眼核验五指哪根是哪根 |
| **One Euro 导数公式** | `(x - prevFiltered) / te`（量纲/反馈 bug） | **`(x - prevRaw) / te`** + `mediaTime` 真实 `dt` | 修复动态速度被已平滑值吃掉导致 `beta` 失效、群延迟高达 330–465ms 的根因 |
| **掌心 One Euro** (`minCutoff / beta / dCutoff / max / floor`) | 单轴独立 `1.0 Hz / 0.012 / 1.0 Hz / ∞ / 0` | 二维共速 **`1.3 Hz / 10.0 / 3.0 Hz / 12.0 Hz / 0.025 画幅/s`** | 两轴共速消除斜移椭圆畸变，运动时截止频率迅速升至 4–12Hz 大幅压低旋转滞后 |
| **掌尺度估计与 `ln(scale)` One Euro** (`minCutoff / beta / dCutoff / max / floor`) | 2 距离几何均值滤线性 `scale`：`0.6 Hz / 0.008 / 1.0 Hz / ∞ / 0` | 五距离中位数比值滤 `ln(scale)`：**`1.3 Hz / 16.0 / 3.0 Hz / 12.0 Hz / 0.05 ln/s`** | **调优说明**：brief 试验起点值为 `1.0 Hz / 7.0 / 2.5 Hz / 10 Hz / 0.07`，在 `0.25 ln/s` 推拉下有效截止仅 `2.26 Hz`（滤波延迟 ~70ms，总滞后 `202.6ms`）；微调至 `1.3 / 16.0 / 3.0 / 12.0 / 0.05` 后有效截止升至 `4.5 Hz`（滤波延迟降至 ~35ms），同时静止微噪滤波幅值 `< 0.0043 ln` 仍远低于 `±0.015` 死区，静止 10s `logZoom` 峰峰保持 `0.00000` |
| **临界阻尼弹簧半衰期**（旋转 / 缩放） | 触控与手势共用 `60ms / 90ms` | **触控保持 `60ms / 90ms` 不变**；手势独立分档：30Hz **`35 / 36ms`**、24Hz `42 / 44ms`、20Hz `50 / 54ms`、15Hz `65 / 72ms` | **调优说明**：brief 30Hz 缩放弹簧起点 `50ms` 单独贡献 ~43ms 跟踪滞后；收紧至与旋转同级的 `36ms`（其余降档阶梯同比例收紧）再省 ~16ms，使 30Hz 缩放总滞后从 `202.6ms` 精准压到 **`151.3ms`**，且完全不碰触控手感 |
| **旋转死区结构** | 每帧增量硬阈值 `0.0055 × 0.45` 画幅 | **二维位移滞回锁**：启动半径 **`0.0015` 画幅**，`100ms` 直径 `≤0.0008` 且速度 `<0.008` 重锁 | 消除逐帧增量死区吞慢移（`0.02` 画幅/s 慢移完成度达 `97.1%`），同时锁死停手微颤 |
| **推拉缩放增益与死区** | 增益 `2.60`，软死区 `0.045`，无有效尺度封顶 | 增益 **`3.80`**，纯增量位置滞回锁 **`±0.015`**，封顶 `min(anchor×1.45, 0.30)` | 42cm 锚定推至 `3.0×` 只需前推至 ~31cm（`scale≈0.236 ≤ 0.25`），全程避开近距盲区 |
| **接管 Ramp 缓冲** | `250ms` 线性增益爬坡 | **`0ms`（取消 Ramp）** | 确认帧直接在当前显示姿态原地锚定，首帧增量天然为 0，省去前 250ms 粘滞感 |
| **近距离与丢手释放策略** | `scale > 0.36` 立即松手；空帧 `220ms` 带惯性释放 | `0.25–0.29` 轻提示、`≥0.29` **冻缩放保旋转+强提示**；丢手**首帧冻结清速度**，近距 **600ms** / 普通 **180ms** 窗，`3` 帧原地重锚，超时**零惯性** | 彻底解决推到近处突然断联甩飞地球的问题，后退几厘米即可丝滑无缝接回 |
| **防串轴抑制与恢复** | 瞬时增益压至 `0.25`，`scale` 按总锚定位移乘当前增益 | 速度 EMA `τ=60ms`、证据 `40ms`、降 `τ=40ms`/升 `τ=100ms`；推拉压旋转至 **`0.35`**，平移压缩放至 **`0.45`**；**纯增量永久扣除被压位移** | 修复旧结构在 `zoomGain` 从 `0.45` 恢复到 `1.0` 时把压制期尺度变化偷补回来的 bug（补回量从 `0.118` 降至严格 **`0.00000`**），双轴复合动作保留率 `> 99%` |

---

## 11. 自测记录（已测 vs 未测，如实汇报）

### 11.1 V1.1 合成 Landmark 序列全项回归实测（`node tools/test-gesture-v11.mjs`）

9 大项合成解剖手序列（含 20Hz/30Hz 不均匀采样抖动、微噪、贴边、空帧、跳点、串轴）**100% 通过**：

| 测试项 | BRIEF-V1.1-FINAL 验收线 | 本轮实测结果 | 结论 |
|---|---|---|---|
| 1. 逐指弯曲（拇→食→中→无→小 直→半→弯→直）+ Pinch + 换手 | 串指 `0` 次；Pinch 不驱动缩放；换手 `≤ 300ms` | 串指 **`0` 次**；Pinch 期间缩放变化 `< 0.01`；丢手 ≥600ms 后换手 **`166ms`** 标对 | **PASS** |
| 2. 单指贴边失信冻结 & 部分出画保活 | 贴边指冻结不掉整手，其余指+掌可信保活旋转 | 食指/中指 `< 0.01` 贴边标记 `untrusted`，持续保活 `GRABBED` 并连续跟转 | **PASS** |
| 3. 推拉全程 10 轮（`scale 0.17 ↔ 0.238`） | `1× → ≥2.95× → ≤1.05×`，`0` 中断、`0` 强提示 | 10 轮峰值 **`3.00×`**、回落 **`1.00×`**，抓握中断 **`0` 次**，强提示 **`0` 次** | **PASS** |
| 4. 近距保护分区 & 近距丢手推断提示 | `≥0.29` 冻缩放保旋转；丢手提示 `≤ 150ms`；握拳/横移 `0` 误报 | `≥0.29` 缩放严格封顶且旋转保留；近距空帧 **`75ms`** 弹提示；主动握拳/横移各 10 轮误报 **`0` 次** | **PASS** |
| 5. 强制丢手（100/300/550/700ms）冻结与原地恢复 | 冻结漂移 `≤ 0.5° / ≤ 1%`，700ms 超时零惯性；恢复首帧跳变 `≤ 0.5° / ≤ 1%` | 冻结期间漂移 **`0.000° / 0.000%`**；700ms 超时后残余漂移 **`0.0000°`**；550ms 内 3 帧重锚跳变 **`0.000° / 0.000%`** | **PASS** |
| 6. 静止 10 秒微抖动零飘移（1.0× 及 2.1× 中途停手） | 旋转峰峰 `≤ 0.5°`，`logZoom` 峰峰 `≤ 0.008` | 1.0× 静止 10s 旋转峰峰 **`0.0000°`**、`logZoom` 峰峰 **`0.00000`**；2.1× 推停 10s `logZoom` 峰峰 **`0.00002`** | **PASS** |
| 7. 匀速相位滞后对比（V1@20Hz vs V1.1@30Hz/20Hz） | 含 ~90ms 硬件地板：旋转 `≤ 165ms`、缩放 `≤ 200ms`（目标压至 `~150ms`） | V1@20Hz 算法链 `232.7 / 391.7ms`（总滞后 `~323 / 482ms`）→ **V1.1@30Hz 算法链旋转 `71.4ms` / 缩放 `61.3ms`，含 90ms 地板总滞后旋转 `161.4ms` / 缩放 `151.3ms`**（V1.1@20Hz 算法链 `84.2 / 74.1ms`） | **PASS** |
| 8. 防串轴抑制、`zoomGain` 恢复零补回、复合保留与边界夹紧 | 平移副作用 `≤ 0.030 logZoom` 且恢复补回 `0`；推拉旋转副作用 `≤ 1.5°`；复合双轴保留 `≥ 85%` | 纯平移副作用 **`0.0129 logZoom`**，停手 `zoomGain→1.0` 恢复全过程补回 **`0.00000`**；纯推拉旋转副作用 **`0.10°`**；斜向复合保留 **缩放 `99.6%` / 旋转 `101.8%`**；3.0× 触顶微回拉立即下降零死行程 | **PASS** |
| 9. 首动延迟 P50/P95 & 慢移 `0.02` 画幅/s 完成度 | 旋转 `P50≤120 / P95≤170ms`，缩放 `P50≤180 / P95≤230ms`；慢移完成 `≥ 90%` | 40 相位实测（含 90ms 硬件地板）：旋转 **`P50 = 116.8ms / P95 = 126.8ms`**，缩放 **`P50 = 155.2ms / P95 = 168.5ms`**；`0.02` 画幅/s 慢移完成 **`97.1%`** | **PASS** |

### 11.2 本地静态服务器 + 无头 Chrome（Metal WebGL2）全链路与虚拟视频流实测

- **零报错、零外链与 SHA-256 全通过**：默认 `b64` 分片模式、`?raw=1` 模式、`?preset=v1` 回滚模式及 `CREDITS.html` 控制台 `error = 0`、未捕获异常 `= 0`、外部域名请求 `= 0`（100% 同源）、`securitypolicyviolation = 0`；未点「用手控制」前 MediaPipe 相关请求 `= 0`；全部二进制资源 `SHA-256` 校验 `ok`。
- **虚拟 30fps 动态手部视频流（`640×480@30fps` → 送模 `480×360`）主线程 vs Worker 实测对比**：

| 运行模式 | 实际运行线程 (`delegate`) | 升降档阶梯 | 实际识别消费 Hz | 单次推理 `p50 / p95` | 送出到结果全链 `e2e p95` | WebGL2 渲染帧率 | 控制台报错 / CSP 拦截 |
|---|---|---|---:|---:|---:|---:|---:|
| `?hand=main`（默认） | 主线程 (`GPU`) | `480@30` | **`31 Hz`**（稳定跑满 30fps 源） | **`8.4 ms / 9.7 ms`**（均值 `8.52 ms`） | **`16.5 ms`** | `60 fps` (`16.66 ms`) | `0 / 0` |
| `?hand=worker` | Web Worker (`GPU`) | `480@30` | **`31 Hz`**（稳定跑满 30fps 源） | **`9.8 ms / 11.7 ms`**（均值 `10.00 ms`） | **`18.8 ms`** | `60 fps` (`16.66 ms`) | `0 / 0` |
| `?hand=auto`（空闲探针） | 主线程 (`GPU`) | `480@30` | **`30 Hz`**（稳定跑满 30fps 源） | **`7.6 ms / 9.0 ms`**（均值 `7.68 ms`） | **`15.7 ms`** | `60 fps` (`16.66 ms`) | `0 / 0` |

  > 对比结论：主线程已稳定跑满 `60 fps`（帧耗时 `16.66ms ≤ 20ms`），Worker 因 `createImageBitmap` + 跨线程消息拷贝使推理+全链 `e2e p95` 多出约 `2.1–2.3ms` 且主线程无渲染改善空间，因此 `?hand=auto` 探针按规则保持在主线程不误切，默认保持 Worker 关闭符合定案预期。

- **双视口 UI 与触控回归核验（手机 `390×844` & 桌面 `1440×900`）**：
  - 右下角骨架取景框默认 `128×96`，点击平滑展开为 `288×216`（手机端位于底部「用手控制 / 复位」按钮上方不遮挡按钮），五指五色、指尖单字标、底栏「拇:直 食:直 中:直 无:直 小:直」、左上「右手」、右上距离条及抓握金框显示准确。
  - 近距保护/触顶时画面上中部高对比大字提示横幅与边缘柔和暖光晕正常弹出；`?debug=1` 面板新字段完整，「导出10s」成功生成包含帧率、手别、状态、scale 与 21 点坐标的 JSON（实测导出 16 帧，`preset: "v1.1"`）。
  - 鼠标/触控拖拽弹簧半衰期实测保持 **`60ms / 90ms`** 不变，松手惯性滑行（`133.7°/s` 起滑）与点击「复位」回正至 `28.0°N, 110.0°E, 1.00×` 无回归。

### 11.3 未测项（受限于当前无物理摄像头与无 iPhone 真机环境，如实标注）

以下物理真机项在当前开发环境中**未测**，需由 jayce / AJ 在 iPhone 14 Pro（Safari 前置摄像头、正常光线）真机验收与微调标定：
1. **真人隔空主观手感未测**：真手连续张掌旋转、推拉缩放、握拳松手的主观跟手丝滑度、真手生理微颤与长时间举手疲劳感**未测**。
2. **iPhone 14 Pro Safari 真机长时间发热与自动升降档曲线未测**：连续运行 5 分钟以上时的 SoC 发热情况、`480@30 ↔ 384@30 ↔ 384@24 ↔ 384@20 ↔ 384@15` 升降档阶梯在真机热节流下的触发时机及 Safari WebKit `requestVideoFrameCallback` 实机抖动**未测**。
3. **前置摄像头真实物理对焦极限、光学 FOV、最近识别距离与 `距离 ≈ k / scale` 系数标定未测**：30cm 必过线 / 25cm 探索值卷尺实测、真实手掌大小差异对 `scale` 分区阈值（`0.16–0.19` 锚定区、`0.25` 接近区、`0.29` 保护区）的影响，以及估算公式 `距离 ≈ 7.2 / scale (cm)` 的真机系数 `k` 标定**未测**。
4. **`flipHandednessLabel` 真机举物理右手首次现场核对未测**：当前按未镜像前置原图语义默认设为 `true`（并提供 `?fliphand=0|1` 参数），物理 iPhone Safari 前摄举右手是否 100% 对应显示「右手」在真机上**未测**。


## V1.7（2026-12-07 深夜，DeepSeek 审查后）
- 大肥鱼批评：前几版没真机读数就猜门、缓存没排除、混淆「没抓取」与「抓了但驱动没输出」。
- 落地：版本号 v1.7 常驻页脚、入口脚本/CSS 带 ?v=1.7 破缓存；gesture.debug 记录 ext/isOpen/openStreak/activeSource/noGrabReason/anchorFailReason/帧异常计数，?debug=1 面板显示「构建/抓取」「没抓原因」两行。
- 核对后不成立的批评：extractMainHandResult 不按 handedness 过滤；未抓取态本来就不会进 FROZEN_HOLD。
- 真机仍未测：jayce 刷新后先看页脚是不是 v1.7，再试张掌；不行就开 ?debug=1&v=1.7 截图诊断面板。
