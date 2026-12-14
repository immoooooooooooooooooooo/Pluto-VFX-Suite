# 本地纯 Python 法线 & 深度提取引擎（零 ComfyUI · 真 10-bit ProRes 4444）

独立离线 GPU 管线，直接调用官方 `NormalCrafter` + `Video-Depth-Anything (ViT-L)`，从模型原始浮点直接经 FFmpeg 编码输出 **真 10-bit ProRes 4444 (`.mov`)**，绕过 ComfyUI 节点打包与 8-bit 量化断层。

## 部署步骤

1. **创建 Python 虚拟环境并安装 PyTorch CUDA**：
   ```powershell
   cd local_normal_depth
   python -m venv .venv
   .\.venv\Scripts\python -m pip install --upgrade pip
   # RTX 50xx (Blackwell) 请使用 cu128；RTX 30/40xx 可用 cu124/cu121
   .\.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128
   .\.venv\Scripts\python -m pip install -r requirements.txt
   ```

2. **克隆官方推理仓库到 `local_normal_depth/repos/`**：
   ```powershell
   mkdir repos
   git clone https://github.com/Binyr/NormalCrafter repos/NormalCrafter
   git clone https://github.com/DepthAnything/Video-Depth-Anything repos/Video-Depth-Anything
   ```

3. **拉取模型权重**（支持设置 `HF_ENDPOINT` 镜像）：
   ```powershell
   .\.venv\Scripts\python -X utf8 download_weights.py
   ```

4. **运行提取**（或直接在 **Pluto VFX Suite** 桌面界面中调用）：
   ```powershell
   .\.venv\Scripts\python -X utf8 -u run_local_passes.py "path/to/video_or_folder" --mode both --normal-res 1024 --depth-res 1920
   ```

## 常用 CLI 参数
- `--mode both|normal|depth`：仅法线、仅深度或两者都出（默认 `both`）
- `--out-dir DIR`：输出目录（默认在输入同级新建 `_local_passes_10bit`）
- `--normal-res 1024`：NormalCrafter 最大边分辨率（显存不足时自动降级 `896 -> 768`）
- `--depth-res 1920`：Video-Depth-Anything 最大边分辨率
- `--depth-encoder vitl|vitb|vits`：Depth 模型规格（默认 `vitl`）
- `--cpu-offload model|sequential|none`：显存卸载策略（默认 `model`）
- `--fps 30`：强制对齐目标帧率（`0` = 保持原视频帧率）
- `--max-len 16`：仅提取前 16 帧快速试跑（`-1` = 全片）
- `--overwrite`：覆盖已有输出（默认支持断点续跑自动跳过）
