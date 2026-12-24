# EdgeEver 液态玻璃外观插件（v3.8）

严格遵循 [EdgeEver 官方插件开发规范](https://github.com/tianma-if/edgeever/blob/main/docs/plugin-development.zh-CN.md) 与 [StyleKit「液态玻璃（liquid-glass）」光学规范](https://www.stylekit.top/api/design/liquid-glass/design.md?locale=zh) 的纯净无色玻璃质感，支持在 EdgeEver 插件市场直接填入 GitHub 链接一键下载运行。

## 核心特性

- **零假背景 + 专属「导入背景图片」窗口（[src/background-dialog.ts](src/background-dialog.ts) / [src/background-manager.ts](src/background-manager.ts)）**
  - 默认无任何内置假窗景，浅色为纯净冷灰素底（`#F2F4F7`），深色为纯净沉静素底（`#121519`）。
  - 支持在命令面板执行「导入 / 管理背景图片」或在光学工坊点击入口，上传/拖拽本地图片（自动压缩并持久化）或粘贴图片 URL，自由调节填充方式（铺满/适应）、背景压暗（`0%–65%`）并支持一键清除恢复素底。
- **四种天气特效一键切换（[src/rain-glass-gl.ts](src/rain-glass-gl.ts) / [src/raindrop-merge-engine.ts](src/raindrop-merge-engine.ts)）**
  - **3D 景深雪景（默认）**：WebGL 单 draw call 驱动 3,600 颗带真实 6 瓣分枝雪晶 SDF、3D 翻滚透视、柔和失焦雪团、阵风湍流与冰晶星芒闪烁的透明雪花。
  - **真实雨窗（WebGL）**：预乘 alpha 透明圆润凸透镜高度场（双高光、底部弯月焦散、浅色冷蓝暗边与零脏灰竖条）；有导入图时真实折射并擦亮凝雾。
  - **水珠融合（rainyday 风格，原创 MIT Canvas 2D）**：离散水珠随机凝结、重力抖动滑落、**两两碰撞按面积守恒融合成大水珠并加速流下**、留拖尾细珠，并对导入背景图做倒置凸透镜折射。
  - **干燥玻璃**：清空画布并暂停渲染循环，零额外开销。
- **纯净无色透明玻璃三栏架构 + 0%–85% 透明度滑条（[src/styles.css](src/styles.css)）**
  - 三栏支持 0%（严格全透明、`0px` 模糊）到 85% 连续透明度微调，同时加深侧栏与笔记列表字色确保高对比清晰易读；滑条仅置于光学工坊与插件设置页，工作区零常驻悬浮条。
- **Chromium 实时 SVG 曲面折射与弹性物理**
  - 悬浮胶囊导航、搜索框、新建笔记、AI 悬浮按钮与 Radix 菜单通过真实 Snell 9-slice 位移贴图驱动 `backdrop-filter: url(#ee-lg-f-...)`，配 1px 随指针定向高光与弹性回弹。
- **内置「液态玻璃工坊」**：单弹窗双 Tab 整合「外观与雨雪」与「背景图片」，支持一键切换 3D 景深雪景 / 真实雨窗 / 水珠融合 / 干燥玻璃、调节雨雪密度、玻璃凝雾与 0%–85% 透明度滑条，高级光学调试台默认折叠。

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

## 开源署名

光学折射数学模型、圆角距离场、9-slice 位移贴图与无损 PNG 编码基于 MIT 协议改编自：
- [`9und30/glassy-liquid`](https://github.com/9und30/glassy-liquid/tree/2361eb1f03979703db988180028ccc6d5fc23fe5)（Copyright (c) 2026 thirtynine）
- [`rdev/liquid-glass-react`](https://github.com/rdev/liquid-glass-react/tree/ac48eab18d1f7f444ae30002d240cae29c863a21)
- [`shuding/liquid-glass`](https://github.com/shuding/liquid-glass/tree/a2d2e847f793430e3409a52927af815a23f4d372)
