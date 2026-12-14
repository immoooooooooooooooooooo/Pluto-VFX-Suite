"""
Local Pure-Python NormalCrafter + Video-Depth-Anything 10-bit ProRes 4444 Batch Runner
Zero ComfyUI required. Optimized for RTX 5080 (16GB VRAM, Blackwell cu128).

Usage:
  python run_local_passes.py <video_or_folder> [--mode both|normal|depth] [--out-dir DIR]
                             [--normal-res 1024] [--depth-res 1920] [--depth-encoder vitl|vitb|vits]
                             [--fps 0] [--max-len -1] [--overwrite]
"""
import argparse
import gc
import os
import subprocess
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import PIL.Image
import torch

ROOT_DIR = Path(__file__).resolve().parent
REPOS_DIR = ROOT_DIR / "repos"
NC_DIR = REPOS_DIR / "NormalCrafter"
VDA_DIR = REPOS_DIR / "Video-Depth-Anything"
VIDEO_EXTS = {".mov", ".mp4", ".mkv", ".avi", ".webm"}


def discover_inputs(target: Path):
    if target.is_file():
        return [target]
    if target.is_dir():
        vids = sorted(
            p for p in target.iterdir()
            if p.is_file() and p.suffix.lower() in VIDEO_EXTS
            and not p.stem.endswith(("_normal", "_depth", "_normal_sharp"))
        )
        return vids
    raise FileNotFoundError(f"找不到输入路径: {target}")


def read_frames_cv2(video_path: Path, max_res: int, max_len: int = -1, ensure_even: bool = True):
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"无法打开视频: {video_path}")
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    src_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    src_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))

    if max_res > 0 and max(src_h, src_w) > max_res:
        scale = max_res / max(src_h, src_w)
        h = round(src_h * scale)
        w = round(src_w * scale)
    else:
        h, w = src_h, src_w

    if ensure_even:
        h = h if h % 2 == 0 else h + 1
        w = w if w % 2 == 0 else w + 1

    frames = []
    while True:
        ret, bgr = cap.read()
        if not ret:
            break
        if max_len > 0 and len(frames) >= max_len:
            break
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        if w != src_w or h != src_h:
            rgb = cv2.resize(rgb, (w, h), interpolation=cv2.INTER_AREA)
        frames.append(rgb)
    cap.release()
    if not frames:
        raise RuntimeError(f"视频无有效帧: {video_path}")
    return frames, src_fps, (src_w, src_h)


def encode_rgb16_to_prores4444(arr_u16: np.ndarray, out_mov: Path, fps: float):
    """arr_u16: (T, H, W, 3) uint16 -> True 10-bit ProRes 4444 .mov"""
    assert arr_u16.dtype == np.uint16 and arr_u16.ndim == 4 and arr_u16.shape[-1] == 3
    _, H, W, _ = arr_u16.shape
    out_mov.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb48le",
        "-s", f"{W}x{H}", "-r", f"{fps:.6f}".rstrip("0").rstrip("."), "-i", "-",
        "-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv444p10le",
        str(out_mov),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    proc.communicate(np.ascontiguousarray(arr_u16).tobytes())
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg 编码失败 ({proc.returncode}): {out_mov}")


def run_normal_batch(videos, out_dir: Path, max_res: int, target_fps: float, max_len: int, overwrite: bool, cpu_offload: str):
    pending = []
    for v in videos:
        stem = v.stem.replace("_RH", "")
        out_mov = out_dir / f"{stem}_normal.mov"
        if out_mov.exists() and not overwrite:
            print(f"[Normal] ⏭ 跳过已存在: {out_mov.name}")
        else:
            pending.append((v, out_mov))
    if not pending:
        print("[Normal] 全部镜头均已完成。")
        return

    sys.path.insert(0, str(NC_DIR))
    from diffusers import AutoencoderKLTemporalDecoder
    from diffusers.training_utils import set_seed
    from normalcrafter.normal_crafter_ppl import NormalCrafterPipeline
    from normalcrafter.unet import DiffusersUNetSpatioTemporalConditionModelNormalCrafter

    print("\n⏳ [NormalCrafter] 正在加载模型权重 (fp16)...")
    t_load = time.time()
    unet = DiffusersUNetSpatioTemporalConditionModelNormalCrafter.from_pretrained(
        "Yanrui95/NormalCrafter", subfolder="unet", low_cpu_mem_usage=True
    )
    vae = AutoencoderKLTemporalDecoder.from_pretrained("Yanrui95/NormalCrafter", subfolder="vae")
    unet.to(dtype=torch.float16)
    vae.to(dtype=torch.float16)
    pipe = NormalCrafterPipeline.from_pretrained(
        "stabilityai/stable-video-diffusion-img2vid-xt",
        unet=unet,
        vae=vae,
        torch_dtype=torch.float16,
        variant="fp16",
    )
    if cpu_offload == "sequential":
        pipe.enable_sequential_cpu_offload()
    elif cpu_offload == "model":
        pipe.enable_model_cpu_offload()
    else:
        pipe.to("cuda")
    print(f"✅ [NormalCrafter] 模型加载完成 ({time.time() - t_load:.1f}s)")

    for idx, (vid, out_mov) in enumerate(pending, 1):
        t0 = time.time()
        res_candidates = [max_res] + [r for r in (1024, 896, 768) if r < max_res]
        success = False
        for try_res in res_candidates:
            try:
                frames_np, src_fps, _ = read_frames_cv2(vid, try_res, max_len=max_len, ensure_even=True)
                fps = target_fps if target_fps > 0 else src_fps
                pil_frames = [PIL.Image.fromarray(f) for f in frames_np]
                h, w = frames_np[0].shape[:2]
                print(f"\n[{idx}/{len(pending)}] ▶ NormalCrafter: {vid.name} ({len(pil_frames)}帧, {w}x{h}, {fps:.2f}fps)")
                set_seed(42)
                with torch.inference_mode():
                    normals = pipe(
                        pil_frames,
                        decode_chunk_size=2,
                        time_step_size=10,
                        window_size=14,
                    ).frames[0]
                normals = np.asarray(normals, dtype=np.float32)
                normals = np.clip(normals, -1.0, 1.0) * 0.5 + 0.5
                arr16 = np.clip(normals * 65535.0, 0, 65535).astype(np.uint16)
                encode_rgb16_to_prores4444(arr16, out_mov, fps)
                mb = out_mov.stat().st_size / (1024 * 1024)
                print(f"✅ 完成 {out_mov.name} ({mb:.1f} MB, {time.time() - t0:.1f}s)")
                success = True
                break
            except torch.cuda.OutOfMemoryError:
                print(f"⚠️ 显存不足 (max_res={try_res})，自动降级重试...")
                gc.collect()
                torch.cuda.empty_cache()
        if not success:
            print(f"❌ 跳过失败镜头: {vid.name}")
        gc.collect()
        torch.cuda.empty_cache()

    del pipe, unet, vae
    gc.collect()
    torch.cuda.empty_cache()


def run_depth_batch(videos, out_dir: Path, max_res: int, encoder: str, target_fps: float, max_len: int, overwrite: bool):
    pending = []
    for v in videos:
        stem = v.stem.replace("_RH", "")
        out_mov = out_dir / f"{stem}_depth.mov"
        if out_mov.exists() and not overwrite:
            print(f"[Depth] ⏭ 跳过已存在: {out_mov.name}")
        else:
            pending.append((v, out_mov))
    if not pending:
        print("[Depth] 全部镜头均已完成。")
        return

    sys.path.insert(0, str(VDA_DIR))
    from video_depth_anything.video_depth import VideoDepthAnything

    model_configs = {
        "vits": {"encoder": "vits", "features": 64, "out_channels": [48, 96, 192, 384]},
        "vitb": {"encoder": "vitb", "features": 128, "out_channels": [96, 192, 384, 768]},
        "vitl": {"encoder": "vitl", "features": 256, "out_channels": [256, 512, 1024, 1024]},
    }
    ckpt_path = VDA_DIR / "checkpoints" / f"video_depth_anything_{encoder}.pth"
    if not ckpt_path.exists():
        raise FileNotFoundError(f"找不到 Video-Depth-Anything 权重: {ckpt_path}")

    print(f"\n⏳ [Video-Depth-Anything] 正在加载 {encoder} 权重...")
    t_load = time.time()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = VideoDepthAnything(**model_configs[encoder], metric=False)
    model.load_state_dict(torch.load(str(ckpt_path), map_location="cpu"), strict=True)
    model = model.to(device).eval()
    print(f"✅ [Video-Depth-Anything] 模型加载完成 ({time.time() - t_load:.1f}s)")

    for idx, (vid, out_mov) in enumerate(pending, 1):
        t0 = time.time()
        frames_list, src_fps, _ = read_frames_cv2(vid, max_res, max_len=max_len, ensure_even=True)
        fps = target_fps if target_fps > 0 else src_fps
        frames_np = np.stack(frames_list, axis=0)
        h, w = frames_np.shape[1:3]
        print(f"\n[{idx}/{len(pending)}] ▶ Video-Depth-Anything ({encoder}): {vid.name} ({len(frames_np)}帧, {w}x{h}, {fps:.2f}fps)")
        with torch.inference_mode():
            depths, _ = model.infer_video_depth(frames_np, fps, input_size=518, device=device, fp32=False)
        depths = np.asarray(depths, dtype=np.float32)
        d_min = float(np.nanmin(depths))
        d_max = float(np.nanmax(depths))
        norm = np.clip((depths - d_min) / max(d_max - d_min, 1e-6), 0.0, 1.0)
        gray16 = (norm * 65535.0).astype(np.uint16)
        rgb16 = np.stack([gray16, gray16, gray16], axis=-1)
        encode_rgb16_to_prores4444(rgb16, out_mov, fps)
        mb = out_mov.stat().st_size / (1024 * 1024)
        print(f"✅ 完成 {out_mov.name} ({mb:.1f} MB, {time.time() - t0:.1f}s)")
        gc.collect()
        torch.cuda.empty_cache()

    del model
    gc.collect()
    torch.cuda.empty_cache()


def main():
    parser = argparse.ArgumentParser(description="Local Pure-Python NormalCrafter + Video-Depth-Anything (10-bit ProRes 4444)")
    parser.add_argument("input", help="输入视频文件(.mov/.mp4) 或包含多个视频的文件夹")
    parser.add_argument("--mode", choices=["both", "normal", "depth"], default="both", help="提取模式 (默认 both)")
    parser.add_argument("--out-dir", default="", help="输出目录 (默认在输入同级创建 _local_passes_10bit)")
    parser.add_argument("--normal-res", type=int, default=1024, help="NormalCrafter 最大边分辨率 (16GB显存推荐 1024，支持自动降级)")
    parser.add_argument("--depth-res", type=int, default=1920, help="Video-Depth-Anything 最大边分辨率 (默认 1920)")
    parser.add_argument("--depth-encoder", choices=["vitl", "vitb", "vits"], default="vitl", help="Depth 模型规模 (默认 vitl)")
    parser.add_argument("--cpu-offload", choices=["model", "sequential", "none"], default="model", help="NormalCrafter 显存卸载策略 (默认 model)")
    parser.add_argument("--fps", type=float, default=0, help="输出帧率 (0=保持原视频帧率，例如 30)")
    parser.add_argument("--max-len", type=int, default=-1, help="最多处理帧数 (-1=全片，测试可填 16)")
    parser.add_argument("--overwrite", action="store_true", help="覆盖已存在的输出文件")
    args = parser.parse_args()

    target = Path(args.input.strip().strip('"')).resolve()
    videos = discover_inputs(target)
    if not videos:
        print(f"未在 {target} 中找到视频文件。")
        return

    out_dir = Path(args.out_dir).resolve() if args.out_dir else (
        (target.parent if target.is_file() else target) / "_local_passes_10bit"
    )
    out_dir.mkdir(parents=True, exist_ok=True)

    gpu_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU"
    print("==================================================================")
    print(f"  本地纯 Python 法线/深度提取器 (真 10-bit ProRes 4444 | 零 ComfyUI)")
    print(f"  设备: {gpu_name} | 镜头数: {len(videos)} | 模式: {args.mode}")
    print(f"  输出目录: {out_dir}")
    print("==================================================================")

    if args.mode in ("both", "normal"):
        run_normal_batch(videos, out_dir, args.normal_res, args.fps, args.max_len, args.overwrite, args.cpu_offload)
    if args.mode in ("both", "depth"):
        run_depth_batch(videos, out_dir, args.depth_res, args.depth_encoder, args.fps, args.max_len, args.overwrite)

    print("\n🎉 全部处理完成！")


if __name__ == "__main__":
    main()
