"""
Download official weights for Local NormalCrafter + Video-Depth-Anything (Zero ComfyUI).
Supports HuggingFace mirror automatically if HF_ENDPOINT is set.
"""
import os
from pathlib import Path
from huggingface_hub import hf_hub_download, snapshot_download

ROOT = Path(__file__).resolve().parent
VDA_CKPT_DIR = ROOT / "repos" / "Video-Depth-Anything" / "checkpoints"
VDA_CKPT_DIR.mkdir(parents=True, exist_ok=True)


def main():
    print("1/3 正在下载 Video-Depth-Anything ViT-L 权重 (~1.4 GB)...")
    vda_path = hf_hub_download(
        repo_id="depth-anything/Video-Depth-Anything-Large",
        filename="video_depth_anything_vitl.pth",
        local_dir=str(VDA_CKPT_DIR),
    )
    print(f"  ✅ Video-Depth-Anything 就绪: {vda_path}")

    print("\n2/3 正在下载 NormalCrafter (UNet + VAE) 权重...")
    nc_dir = snapshot_download(repo_id="Yanrui95/NormalCrafter")
    print(f"  ✅ NormalCrafter 就绪: {nc_dir}")

    print("\n3/3 正在下载 SVD-XT 配套组件 (仅 image_encoder / feature_extractor / scheduler，跳过冗余 unet/vae)...")
    svd_dir = snapshot_download(
        repo_id="stabilityai/stable-video-diffusion-img2vid-xt",
        allow_patterns=[
            "model_index.json",
            "scheduler/*",
            "feature_extractor/*",
            "image_encoder/*fp16*",
            "image_encoder/*.json",
        ],
    )
    print(f"  ✅ SVD-XT 组件就绪: {svd_dir}")
    print("\n🎉 全部权重已就绪！现在可以离线运行 run_local_passes.py 了。")


if __name__ == "__main__":
    main()
