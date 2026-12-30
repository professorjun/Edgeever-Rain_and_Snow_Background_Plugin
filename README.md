# EdgeEver 液态玻璃外观插件（v4.0）

严格遵循 [EdgeEver 官方插件开发规范](https://github.com/tianma-if/edgeever/blob/main/docs/plugin-development.zh-CN.md) 与 [StyleKit「液态玻璃（liquid-glass）」光学规范](https://www.stylekit.top/api/design/liquid-glass/design.md?locale=zh) 的纯净无色玻璃质感，支持在 EdgeEver 插件市场直接填入 GitHub 链接一键下载运行。

## 实机效果预览

### 玻璃雨滴（Codrops RainEffect）

![玻璃雨滴实机效果](assets/preview-rain.jpg)

### 柔和飘雪与纯净液态玻璃（Three.js Bokeh Snow）

![柔和飘雪与纯净液态玻璃实机效果](assets/preview-snow.jpg)

## 核心特性

- **零假背景 + 专属「导入背景图片」窗口（[src/background-dialog.ts](src/background-dialog.ts) / [src/background-manager.ts](src/background-manager.ts)）**
  - 默认无任何内置假窗景，浅色为纯净冷灰素底（`#F2F4F7`），深色为纯净沉静素底（`#121519`）。
  - 支持在命令面板执行「导入 / 管理背景图片」或在光学工坊点击入口，上传/拖拽本地图片（自动压缩并持久化）或粘贴图片 URL，自由调节填充方式（铺满/适应）、背景压暗（`0%–65%`）并支持一键清除恢复素底。
- **互斥窗景氛围特效（默认关闭，无繁琐挡位）**
  - **玻璃雨滴（[src/codrops-rain.ts](src/codrops-rain.ts)）**：1:1 移植 Lucas Bebber 的 `codrops/RainEffect`（内联原版 `drop-alpha.png` / `drop-color.png` / `drop-shine2.png`），支持微水珠凝结、路径擦痕、面积守恒碰撞融合、清晰前景凸透镜折射、柔焦背景景深与 3D 视差。
  - **柔和飘雪（[src/three-snow.ts](src/three-snow.ts)）**：原生 WebGL2 渲染电影级远/中/近 3 层柔和失焦 Bokeh 雪团，轻柔微风与丝滑 3D 相机视差，并按主题与壁纸亮度自动切换深色纯白柔光 / 浅色淡冰蓝雪团。
  - **关闭（默认）**：纯净液态玻璃，完全释放未激活 WebGL 上下文，零后台开销。
- **鼠标指针拖影（独立双开关，可同时开启并与雨雪叠加）**
  - **极简水墨流体（[src/fluid-engine.ts](src/fluid-engine.ts)）**：7-Pass `RGBA16F` Ping-Pong FBO 欧拉 Navier-Stokes 流体求解器，默认极简水墨配色（浅色松烟墨 / 深色月白银墨），另提供极光青蓝、暗金丝绸、霓虹色散，支持一键泼墨与热更新参数。
  - **真实干涉水波（[src/wave-engine.ts](src/wave-engine.ts)）**：双缓冲 `RG16F` 9 点拉普拉斯 2D 波动方程高度场水波，支持与水墨流体同层透明叠加。
- **WebGPU / TSL 电影级 3D 悬浮挂件（[src/webgpu-object-engine.ts](src/webgpu-object-engine.ts) / [src/studio-layers.ts](src/studio-layers.ts)）**
  - 基于 Three.js `WebGPURenderer` + `TSL` + `RenderPipeline`（不支持 WebGPU 时自动降级 WebGL2），内置 5 种交互式 3D 渲染器：GPU 粒子雕塑、色散水晶玻璃、TSL 液态铬金、6D 形状匹配 ASCII、MRT 法线版画 / 蓝图 / 等高线；支持拖拽定位、自定义 SVG / 图片 / GLB 导入。
- **纯净无色透明玻璃三栏架构 + 0%–85% 透明度滑条（[src/styles.css](src/styles.css)）**
  - 三栏支持 0%（严格全透明、`0px` 模糊）到 85% 连续透明度微调，同时加深侧栏与笔记列表字色确保高对比清晰易读；滑条仅置于光学工坊与插件设置页，工作区零常驻悬浮条。
- **Chromium 实时 SVG 曲面折射与弹性物理**
  - 悬浮胶囊导航、搜索框、新建笔记、AI 悬浮按钮与 Radix 菜单通过真实 Snell 9-slice 位移贴图驱动 `backdrop-filter: url(#ee-lg-f-...)`，配 1px 随指针定向高光与弹性回弹。
- **内置「液态玻璃 · 光学与 WebGPU 工坊」**：单弹窗三 Tab 整合「外观与氛围」「背景图片」与「WebGPU 3D 挂件 (5)」，支持一键切换窗景特效、独立叠加开启水墨流体与干涉水波鼠标指针拖影、实时调节 0%–85% 透明度滑条与导入背景图片，高级光学调试台默认折叠。

## 安装与使用

### 1. EdgeEver 插件市场一键从 GitHub 链接安装（推荐，免手动构建）

打开 EdgeEver 的 **插件市场**（Web 端或官方桌面端均可）→ 点击 **「从链接安装」** → 直接粘贴以下任一链接即可自动下载并运行：

- **GitHub 仓库链接（符合官方 Release 规范）**：
  ```text
  https://github.com/professorjun/Edgeever-Rain_and_Snow_Background_Plugin
  ```
- **或 Manifest 直链**：
  ```text
  https://raw.githubusercontent.com/professorjun/Edgeever-Rain_and_Snow_Background_Plugin/main/manifest.json
  ```

### 2. 本地构建、自测与调试

```bash
npm run build
npm run typecheck
npm test
npm run dev
```

构建会自动输出并校验 `dist/`，并将 `main.js` / `styles.css` 同步至仓库根目录以匹配 `manifest.json`（`entry: "./main.js"`）：
- `manifest.json`（EdgeEver Plugin API v2）
- `main.js`（单文件无外部依赖 ESM 入口，≤ 5 MB）
- `styles.css`（纯无色玻璃与透明窗样式表，≤ 1 MB）
- `dist/checksums.json`（SHA-256 校验摘要）

本地调试可在 `https://<your-edgeever-domain>/plugins` 填写 `http://127.0.0.1:4178/manifest.json` 安装。

## 效果来源与开源参考

本项目三大核心视觉效果参考与基于以下开源项目实现：

| 视觉效果 | 来源 / 参考仓库 | 协议 | 说明 |
| --- | --- | --- | --- |
| **雪花效果** | [`mrdoob/three.js`](https://github.com/mrdoob/three.js) | MIT | 基于 Three.js 构建远/中/近 3 层 3D 景深柔和失焦 Bokeh 飘雪（[src/three-snow.ts](src/three-snow.ts)） |
| **雨效果** | [`codrops/RainEffect`](https://github.com/codrops/RainEffect) | Codrops License | 1:1 移植 Lucas Bebber 的 WebGL 玻璃雨滴折射、Metaball 融合模拟与水滴贴图（[src/codrops-rain.ts](src/codrops-rain.ts)） |
| **玻璃质感效果** | [`shulya-tech/liquid-glass`](https://github.com/shulya-tech/liquid-glass) | MIT | 液态玻璃光学质感与边缘物理表现参考（[src/optics.ts](src/optics.ts) / [src/styles.css](src/styles.css)） |

### 其他光学与样式开源署名

光学折射数学模型、圆角距离场、9-slice 位移贴图、无损 PNG 编码与玻璃边缘物理基于 MIT 协议改编或参考自（详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)）：
- [`9und30/glassy-liquid`](https://github.com/9und30/glassy-liquid/tree/2361eb1f03979703db988180028ccc6d5fc23fe5)（Copyright (c) 2026 thirtynine）
- [`rdev/liquid-glass-react`](https://github.com/rdev/liquid-glass-react/tree/ac48eab18d1f7f444ae30002d240cae29c863a21)
- [`shuding/liquid-glass`](https://github.com/shuding/liquid-glass/tree/a2d2e847f793430e3409a52927af815a23f4d372)
- [`bilalgursen/liquid-glass`](https://github.com/bilalgursen/liquid-glass)
