# Pluto VFX Suite

<p align="left">
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20WPF-0EA5E9?style=flat-square" alt="Platform"/>
  <img src="https://img.shields.io/badge/.NET-Framework%204.x-6366F1?style=flat-square" alt="DotNet"/>
  <img src="https://img.shields.io/badge/Node.js-18%2B-10B981?style=flat-square" alt="Node.js"/>
  <img src="https://img.shields.io/badge/FFmpeg-10--bit%20ProRes%204444-F59E0B?style=flat-square" alt="FFmpeg"/>
  <img src="https://img.shields.io/badge/Local%20GPU-NormalCrafter%20%2B%20VDA-EC4899?style=flat-square" alt="Local GPU"/>
  <img src="https://img.shields.io/badge/License-MIT-64748B?style=flat-square" alt="License"/>
</p>

原生 Windows WPF 暗黑工作站级影视后期桌面工具箱（无 `.bat` 黑框、零 Visual Studio 依赖单文件编译），集 **4K 10-bit 绿幕精抠**、**3D 透视落地阴影**、**Contact AO 接触阴影** 以及 **本地 GPU 离线 / 云端 10-bit ProRes 4444 法线与深度管线** 于一体，并在所有核心通道模块内建 **实时参数反馈与多视图预览窗**。

---

## 核心亮点

- **Dark Studio UI 统一工作台**：采用 `#0C0F16` / `#161C28` 低眩光暗黑设计规范，固定左侧导航栏与实时 3 项环境自检（`Node.js` · `FFmpeg` · `本地 GPU 离线引擎`），所有输入栏与预览区支持文件/文件夹直接拖入，各模块均配有 **↺ 重置** 按钮与底部实时日志抽屉。
- **4K 绿幕精抠 + QA 抽帧核验**：按扫描行动态采样自适应区分墙面与反光绿地，针对高速运动物体防闪烁/防缺口、自动清理墙面 `+` 标记点，支持自定义剪辑目标帧率（`原片 / 25 / 30`），非破坏性导出 4K 10-bit RGBA PNG 序列与中灰蓝底（`0x485060`）1080p 核验 MP4。
- **3D 透视落地阴影（含实时预览）**：基于单目透视相机模型生成 16-bit PNG 阴影通道供 Nuke 合成使用；支持拖动地平线、光源方位角、高度角、阴影柔化与浓度滑块实时预览投射效果，并支持镜头白名单过滤与参数重置。
- **Contact AO 接触阴影（3D 深度贴地 + 实时预览）**：
  - **3D 深度空间模式（主力）**：结合前景 PNG Alpha 与 `*_depth.mov` 深度图计算贴地衰减，自动剔除空中悬空物体（如起跳鞋底、空中篮球），彻底抑制反光地面引起的 AO 闪烁。
  - **2D 快速接触影模式**：无深度图时直接基于前景序列或视频快速生成物理接地影。
  - **实时预览窗**：支持 **合成 / 纯AO 通道** 一键切换、**接地 AO 浓度** 与 **贴地扩散范围** 实时滑动调节、**换帧 ↻** 以及预览区直接拖入切换参考帧。
- **本地 GPU 离线法线 & 深度管线（零 ComfyUI · 真 10-bit ProRes 4444）**：
  - 原生接入独立 Python GPU 引擎（`NormalCrafter` + `Video-Depth-Anything ViT-L`），直接从模型原始浮点推理结果通过管道编码 **真 10-bit ProRes 4444 (`.mov`)**，绕过 ComfyUI 与 8-bit 量化断层。
  - 内置显存不足分辨率自动阶梯降级（`1024 -> 896 -> 768`）、3 种显存卸载策略、断点续跑与 **16 帧快速试跑**。
- **法线微纹理增强 & 实时四视图通道预览**：
  - **法线微纹理增强**：针对 AI 生成偏糊法线执行切线空间锐化（Tangent Unsharp）+ 4K 实拍前景衣褶 High-Pass Bump 注入 + 印花文字梯度软限幅防假凸起 + 内缩 Alpha 边缘保护，输出非破坏性 `*_sharp.mov`。
  - **右侧实时通道预览窗**：支持 **`法线 / 深度 / 对比 / 打光`** 四视图即时切换（增强模式下 `对比` 自动显示 **左原法线 | 右增强法线** 50/50 琥珀分隔线分屏，`打光` 提供实时 3D 双灯融光 + 向下衰减菲涅尔边缘光核验；输出目录若已生成真实 `*_normal.mov` / `*_depth.mov` 将自动优先加载真实通道帧）。

---

## 功能模块与实机截图

### 1. 4K 绿幕精抠 (`key_greenscreen_4k.mjs`)
- 支持单文件或文件夹拖入（`.mov` / `.mp4`），一键切换 **QA 抽帧 1:1 放大核验** 与 **全序列导出**。
- 支持一键对齐剪辑目标帧率（`保持原片` / `25 fps` / `30 fps`），可选同步输出 1080p 中灰蓝底预览视频。

![4K 绿幕精抠](docs/screenshots/01_keying_4k.png)

### 2. 3D 透视落地阴影 (`auto_3d_shadow_pass.mjs`)
- 拖入已抠像前景 PNG 序列总目录或单镜目录，支持 **按镜号过滤**（如 `sc06,sc08`）与 Nuke 16-bit 阴影通道输出。
- 右侧 **实时 3D 预览窗** 随光源方位角、高度角、地平线位置、柔化度与强度滑块即时重绘，支持 `换帧 ↻` 与 `重置默认参数`。

![3D 透视落地阴影](docs/screenshots/02_shadow_3d_preview.png)

### 3. Contact AO 接触阴影 (`contact_shadow_3d_depth.mjs` / `contact_shadow.mjs`)
- 上方胶囊切换 **3D 深度空间 Contact AO** 与 **2D 快速接触影**；支持前景序列 + `*_depth.mov` 单镜生成或全目录 **⚡ 批量自动配对**。
- 右侧 **AO 预览窗** 支持拖动 **接地 AO 浓度** / **贴地扩散范围**，一键在 `合成` 与 `纯AO` 白底通道间切换核验。

![Contact AO 接触阴影](docs/screenshots/03_contact_ao_preview.png)

### 4. 法线 & 深度 · 本地 GPU 离线 10-bit 提取 (`run_local_passes.py`)
- 一键切换 **本地 GPU 提取 (推荐)** / **RunningHub / 黑底 MP4** / **法线微纹理增强** 三大工作模式。
- 支持选择输出通道（`Normal + Depth` / `仅 Normal` / `仅 Depth`）、最大边分辨率、帧率对齐、显存卸载策略与 **⚡ 16 帧测试**，并在右侧实时预览 **法线 / 深度 50/50 对比分屏**。

![本地 GPU 法线与深度提取](docs/screenshots/04_normal_depth_local.png)

### 5. 法线微纹理增强 & 实时 3D 打光核验 (`enhance_normal_detail.mjs`)
- 拖入 `*_normal.mov` 与对应 4K 实拍前景 PNG 序列，实时调节 **法线本身锐化**、**4K 实拍衣褶融合** 与 **印花防凸起上限**。
- 切换右侧 **`对比`** 或 **`打光`** 视图，即可无需进入 Nuke 实时预览衣褶清晰度增强与 3D 双灯打光表现。

![法线微纹理增强与实时 3D 打光](docs/screenshots/05_normal_enhance_relight.png)

---

## 目录结构

```text
Pluto-VFX-Suite/
├── build.ps1                          # 零 VS 依赖一键编译脚本（调用系统 .NET csc.exe）
├── DESIGN.md                          # Dark Studio UI 色彩与排版规范
├── 使用说明.md                         # 团队向导式快速操作说明
├── docs/
│   └── screenshots/                   # 5 个核心模块实时预览截图
├── src/
│   ├── MainWindow.xaml                # WPF 界面定义（Runtime XamlReader 动态加载）
│   └── Program.cs                     # 主控制器、异步进程管线、实时预览渲染引擎
├── core/
│   ├── key_greenscreen_4k.mjs         # 4K 10-bit 绿幕精抠与 QA 抽帧核验
│   ├── auto_3d_shadow_pass.mjs        # 3D 透视落地阴影通道生成
│   ├── shadow_3d_config.json          # 3D 阴影默认相机/光源参数
│   ├── contact_shadow_3d_depth.mjs    # 3D 深度空间防闪烁 Contact AO
│   ├── contact_shadow.mjs             # 2D 物理接触影快速生成
│   ├── enhance_normal_detail.mjs      # 10-bit 法线切线锐化 + 4K 衣褶 Bump 增强
│   ├── runninghub_batch_api_v2_png.mjs# RunningHub API 批量上传/下载与黑底 MP4 打包
│   └── runninghub_config.json         # RunningHub API 配置模板
└── local_normal_depth/
    ├── run_local_passes.py            # NormalCrafter + VDA 纯 Python 10-bit ProRes 批处理
    ├── download_weights.py            # 官方模型权重拉取脚本（支持 HF_ENDPOINT 镜像）
    ├── requirements.txt               # Python 依赖清单
    └── README.md                      # 本地 GPU 离线环境部署指南
```

---

## 快速开始

### 方式 A：直接下载编译版（推荐给制作同事）
1. 在本仓库 [Releases](../../releases) 下载打包好的 `Pluto_VFX_Suite.exe` 与 `core/`、`使用说明.md`。
2. 确保本机已安装 **[Node.js (v18+)](https://nodejs.org/)** 与 **[FFmpeg](https://ffmpeg.org/)**（包含 `ffprobe`，已加入系统 `PATH`）。
3. 双击 `Pluto_VFX_Suite.exe` 即可启动，左下角将自动显示环境自检绿灯。

### 方式 B：从源码一键编译（无需安装 Visual Studio）
Windows 10 / 11 自带 `.NET Framework 4.x` 编译器 `csc.exe`，直接在仓库根目录运行：

```powershell
git clone https://github.com/immoooooooooooooooooooo/Pluto-VFX-Suite.git
cd Pluto-VFX-Suite
powershell -ExecutionPolicy Bypass -File .\build.ps1
.\Pluto_VFX_Suite.exe
```

---

## 本地 GPU 离线引擎部署（可选）

如需启用 **法线 & 深度 · 本地 GPU 提取**（绕过 ComfyUI 直接输出真 10-bit ProRes 4444），请按 [`local_normal_depth/README.md`](local_normal_depth/README.md) 在 `local_normal_depth/` 下创建独立 `.venv` 虚拟环境、克隆 `NormalCrafter` 与 `Video-Depth-Anything` 仓库并执行 `download_weights.py`。

`Pluto_VFX_Suite.exe` 启动时会自动按以下顺序探测引擎目录（也可直接在界面右上角 `指定目录` 手动绑定，或设置环境变量 `PLUTO_LOCAL_AI_DIR`）：
1. `<exe_dir>\local_normal_depth`
2. `<exe_parent_dir>\local_normal_depth`
3. 环境变量 `%PLUTO_LOCAL_AI_DIR%`

---

## RunningHub API 与批处理环境变量（可选）

- **RunningHub 云端提取**：在工具内点击 `⚙ 配置 API`，或编辑 [`core/runninghub_config.json`](core/runninghub_config.json) 填入你自己的 `apiKey` 与 `workflowId`（切勿将真实密钥提交到公共仓库）。
- **无交互批量根目录**：`core/contact_shadow_3d_depth.mjs --batch` 与 `core/enhance_normal_detail.mjs` 支持通过环境变量指定默认根目录：
  - `VFX_FG_ROOT`：前景抠像 PNG 序列根目录
  - `VFX_DEPTH_ROOT` / `VFX_PASS_DIR`：深度或法线通道根目录

---

## 设计规范

界面色彩、字体与圆角规范详见 [`DESIGN.md`](DESIGN.md)。

## License

本项目基于 [MIT License](LICENSE) 开源。
