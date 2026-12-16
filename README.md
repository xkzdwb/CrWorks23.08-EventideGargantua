# EVENTIDE / GARGANTUA · 事件视界

这是一个可以直接双击打开的黑洞实时观测页，包含三个版本：

- **V1 · EVENTIDE**：原来的宽盘版本，使用细密的盘面弧线表现吸积流，标题是 **Where light surrenders.**
- **V2 · GARGANTUA**：按参考图重做的窄环版本，标题是 **A softer eternity.**，强调更细的奶油白／暖橙光晕、更干净的黑色视界和更柔的过渡。
- **V2.1 · GARGANTUA**：在 V2 基础上把吸积盘外半径延长到默认 `10 r_s`，并增加实时 `DISK RADIUS` 滑块（`5–14 r_s`）；Zoom 改为 FOV 缩放，`0.5×–2×` 下保持盘面形状；V1/V2 文件保持不变。

三个版本都不是把甜甜圈贴图放进场景：每个像素都从相机出发，沿 Schwarzschild 时空中的零测地线向前积分，直到落入事件视界、穿过吸积盘，或逃到星空。

## 直接运行

不需要安装依赖，不需要本地服务器：

1. 双击 `V1-Eventide.html` 看 **V1**
2. 双击 `V2-Gargantua.html` 看 **V2**
3. 双击 `V2.1-Gargantua.html` 看 **V2.1**
4. 也可以双击 `index.html`（它是 V2.1 的入口副本）

建议开启浏览器硬件加速。这是实时 WebGL 渲染，独立显卡或较新的集成显卡会更流畅。

命令行打开：

```bash
# Windows
start V1-Eventide.html
start V2-Gargantua.html
start V2.1-Gargantua.html

# macOS
open V1-Eventide.html
open V2-Gargantua.html
open V2.1-Gargantua.html

# Linux
xdg-open V1-Eventide.html
xdg-open V2-Gargantua.html
xdg-open V2.1-Gargantua.html
```

如果浏览器限制本地文件访问（一般不会，因为所有资源都已内联），可用一个临时静态服务器：

```bash
python -m http.server 8080
# 浏览器打开 http://localhost:8080/V1-Eventide.html
# 或 http://localhost:8080/V2-Gargantua.html
```

## 操作

| 操作 | 功能 |
| --- | --- |
| 拖拽 | 环绕旋转 |
| 滚轮 / 双指捏合 | 拉近、拉远 |
| `1` / `2` / `3` | 轨道 / 侧视 / 极视预设 |
| `Space` | 暂停 / 继续 |
| `R` | 重置视角 |
| `F` | 全屏 |
| `I` | 打开物理说明面板 |
| `Esc` | 关闭面板 |

V2/V2.1 右上角的滑杆按钮会打开图像调节面板，可调 bloom 强度、bloom 半径、bloom 阈值、盘亮度、透镜增益和自动环绕速度。V2.1 另有 `DISK RADIUS (r_s)` 滑块，默认 `10`，可在 `5–14 r_s` 之间实时改变吸积盘外径。底栏的 `DISK` 滑块位于 `Zoom` 左侧，两处同步。`RESET INSTRUMENT` 恢复默认参数。

## 物理模型

三个版本共用 `src/shaders.js` 的 Schwarzschild 零测地线追踪核心；V2 的盘面纹理、星图、相机和光晕参数在 `src/v2-shaders.js` / `src/v2-main.js`，V2.1 的盘外径参数在 `src/v2_1-shaders.js` / `src/v2_1-main.js`。

- **度规**：Schwarzschild 度规，非旋转黑洞。几何单位 `G = c = 1`，事件视界半径 `r_s = 1`，质量 `M = r_s / 2 = 0.5`。
- **光线**：零测地线。把 Binet 方程 `d²u/dφ² + u = 3 M u²`（`u = 1/r`）写成笛卡尔形式 `a = -3 M h² x / r⁵`，其中 `h = |x × v|` 沿光线守恒。
- **积分**：四阶 Runge–Kutta，自适应步长；靠近视界和光子球时自动缩小步长。光线在 `r < 1.02 r_s` 时被标记为捕获，在 `r > 48 r_s` 时采样星空并逃逸。
- **阴影与光子环**：阴影来自测地线捕获截面；光子球位于 `1.5 r_s`，临界碰撞参数约为 `3√3/2 r_s ≈ 2.598 r_s`。
- **V1 吸积盘**：几何薄、光学厚的薄盘，范围约 `3 r_s` 到 `8.5 r_s`；每次穿过 `y = 0` 平面时按线性插值求交点，累积发射与光学深度。
- **V2 吸积盘**：窄亮环范围 `3 r_s` 到 `6 r_s`，用旋转剪切坐标上的多尺度 `threadField` 生成柔丝；盘外缘保留低亮度暖色薄雾。事件视界的黑色由测地线捕获直接产生，不再叠加屏幕空间遮罩。
- **V2.1 吸积盘**：沿用 V2 的 `threadField`，外半径由 `uDiskOuter` 控制，默认 `10 r_s`，滑杆范围 `5–14 r_s`；内缘取 `2.2 r_s`（内侧 plunging-region 发射层），让盘面前缘越过光子环，低倍率下不会只剩一块黑盘。
- **温度与颜色**：盘温按黑体近似转换为 RGB，并计算相对论多普勒增亮/变暗和引力红移。V1 的温度幂指数和 V2 的冷暖分离分别调校。
- **星空**：程序化生成的等距柱状星空纹理，包含银河带、背景星和少量亮星；被黑洞弯曲后形成透镜弧。

这是“物理驱动的实时渲染”，不是完整的广义相对论磁流体模拟：盘是薄盘模型，未包含 Kerr 自旋、盘厚、辐射转移和磁场。Bloom 只做光晕扩散，不参与视界几何或光线捕获。

## 项目结构

```text
08黑洞 · 事件视界/
├─ V1-Eventide.html        # V1 最终单文件（直接打开）
├─ V2-Gargantua.html       # V2 最终单文件（直接打开）
├─ V2.1-Gargantua.html     # V2.1 最终单文件（直接打开）
├─ Eventide.html           # V1 的旧名副本
├─ index.html              # V2.1 的入口副本
├─ src.html                # V1 HTML 模板
├─ src/v2.html             # V2 HTML 模板
├─ src/v2_1.html           # V2.1 HTML 模板
├─ src/
│  ├─ main.js              # V1 场景、相机、OrbitControls、UI、渲染循环
│  ├─ shaders.js           # 共用测地线、盘面、黑体、星空和最终合成着色器
│  ├─ v2-main.js           # V2 场景、窄环相机、调参面板
│  ├─ v2-shaders.js        # V2 窄环、柔丝盘面和星图
│  ├─ v2_1-main.js         # V2.1 场景、可调盘外径
│  ├─ v2_1-shaders.js      # V2.1 可调外径的柔丝盘面
│  └─ style.css            # 观测站版式与响应式布局
├─ vendor/
│  ├─ three.module.js      # Three.js r165
│  └─ jsm/                 # OrbitControls、EffectComposer、UnrealBloomPass 等
├─ tools/
│  ├─ build.py             # 把 JS/CSS/Three.js 内联成三个 HTML
│  ├─ esbuild.exe          # Windows 构建器
│  ├─ capture.py           # 桌面端 Playwright 验收
│  └─ capture_mobile.py    # 390×844 手机布局验收
├─ preview.png             # V1 桌面主视图
├─ preview-edge.png        # V1 侧视
├─ preview-polar.png       # V1 极视
├─ preview-physics.png     # V1 物理面板
├─ preview-mobile.png      # V1 手机视图
├─ preview-v2.png          # V2 桌面主视图
├─ preview-v2-edge.png     # V2 侧视
├─ preview-v2-polar.png    # V2 极视
├─ preview-v2-physics.png  # V2 物理面板
├─ preview-v2-tune.png     # V2 调参面板
├─ preview-mobile-v2.png   # V2 手机视图
├─ preview-v21.png         # V2.1 桌面主视图
├─ preview-v21-tune.png    # V2.1 调参面板
├─ preview-mobile-v21.png  # V2.1 手机视图
├─ README.md
└─ THIRD_PARTY_NOTICES.md
```

## 构建

项目不依赖 npm，也不需要 `npm install`。Windows 下直接运行：

```bash
python tools/build.py
```

构建会：

1. 用内置的 `tools/esbuild.exe` 打包 `src/main.js`、`src/v2-main.js` 和 `src/v2_1-main.js`；
2. 把 `src/style.css` 内联进 `src.html`、`src/v2.html` 和 `src/v2_1.html`；
3. 生成 `V1-Eventide.html`、`V2-Gargantua.html` 和 `V2.1-Gargantua.html`；`index.html` 当前为 V2.1 的入口副本。

输出文件约 547 KiB / 554 KiB / 555 KiB，可离线运行。若在 macOS / Linux 上重建，把 `tools/build.py` 里的 `ESBUILD` 指向系统安装的 `esbuild` 即可；最终产物本身已经构建好，不重建就不需要 esbuild。

## 实测运行结果

本次在 Windows + 无头 Edge 中实际运行：

- **V1 桌面 1440×900**：页面加载成功，`calls = 1`，控制台无 error / warning，页面无异常；拖拽旋转、滚轮缩放、三个预设、物理面板、暂停、键盘 `2` 切到侧视均通过；`RESULT PASS`。
- **V2 桌面 1440×900**：页面加载成功，`calls = 1`，控制台无 error / warning；拖拽、滚轮、预设、物理面板、暂停、键盘切换均通过；调参面板打开并通过滑杆实际改变 `bloom-strength`（输出从 0.44 变为 0.80）；`RESULT PASS`。
- **V1 手机 390×844**：加载成功，`calls = 1`，`scrollWidth = viewport = 390`，无横向溢出；物理面板打开 / 关闭通过；`RESULT PASS`。
- **V2 手机 390×844**：加载成功，`calls = 1`，`scrollWidth = viewport = 390`；物理面板打开 / 关闭通过；`RESULT PASS`。
- **V2.1 桌面 1440×900**：加载成功，`calls = 1`，控制台无 error / warning；拖拽、滚轮、三个预设、物理面板、暂停、键盘切换均通过；滚轮从 `FOV 38` 缩到 `FOV 26.4`；`DISK RADIUS` 滑块从 `10.00` 调到 `10.50` 后盘面实时变长；`RESULT PASS`。
- **V2.1 手机 390×844**：加载成功，`calls = 1`，`scrollWidth = viewport = 390`；物理面板打开 / 关闭通过；`RESULT PASS`。
- 桌面帧率在无头 Edge 环境中实测约 `73–163 FPS`（V2.1 长盘面开销更高，随机器负载与 GPU 波动）；页面不锁帧。
- 验收脚本：`python tools/capture.py Eventide.html`、`python tools/capture.py V2-Gargantua.html`、`python tools/capture.py V2.1-Gargantua.html`、`python tools/capture_mobile.py Eventide.html`、`python tools/capture_mobile.py V2-Gargantua.html`、`python tools/capture_mobile.py V2.1-Gargantua.html`。脚本使用 Playwright + Edge；没有 Playwright 时不影响直接打开 HTML。

![V1 主视图](preview.png)

![V2 主视图](preview-v2.png)

![V2 侧视](preview-v2-edge.png)

![V2.1 主视图](preview-v21.png)

## 第三方许可

- Three.js r165，MIT License，Copyright © 2010-2024 Three.js Authors。
- esbuild，MIT License，Copyright © 2020 Evan Wallace。

完整许可文本见 `THIRD_PARTY_NOTICES.md`。
