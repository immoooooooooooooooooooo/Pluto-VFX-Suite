import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 物理 Ground Contact AO 默认参数
const DEFAULT_PARAMS = {
  groundHeightRatio: 0.07, // 参与遮蔽地面的近地高度占前景总高的比例
  groundHeightMaxPx: 36,   // 近地高度上限（px）
  perspectiveBandRatio: 0.22, // 透视地面支撑带（人物底部 22% 高度内的局部脚底极值点都可判定为踩地，支持前后脚透视）
  creviceRx: 4,            // 1. 缝隙死黑层水平半径
  creviceRy: 2,            //    缝隙死黑层垂直半径
  creviceStrength: 0.95,   //    缝隙死黑浓度
  baseRx: 16,              // 2. 鞋底接触本体层水平半径
  baseRy: 5,               //    鞋底接触本体层垂直半径
  baseStrength: 0.85,      //    本体层浓度
  ambientRx: 44,           // 3. 周围地面环境漫散大晕水平半径
  ambientRy: 14,           //    周围地面环境漫散大晕垂直半径
  ambientStrength: 0.50,   //    漫散层浓度
  fps: 25,
};

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(q, (a) => { rl.close(); resolve(a.trim()); }));
}

function ensureFfmpeg() {
  const r = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
  if (r.error || r.status !== 0) {
    throw new Error('未检测到 ffmpeg，请确认系统 PATH 已安装 ffmpeg。');
  }
}

function probeSize(filePath) {
  const r = spawnSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', filePath],
    { encoding: 'utf8', windowsHide: true }
  );
  const m = (r.stdout || '').trim().match(/^(\d+)x(\d+)$/);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

function listPngs(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(png|webp|jpg|jpeg)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((f) => path.join(dir, f));
}

function decodeImageToRgba(filePath, width, height) {
  const r = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', filePath, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
    { maxBuffer: width * height * 4 + 1024 * 1024, windowsHide: true }
  );
  if (r.status !== 0 || !r.stdout || r.stdout.length < width * height * 4) {
    throw new Error(`解码失败: ${filePath}\n${r.stderr?.toString() || ''}`);
  }
  return r.stdout;
}

function encodeRgbaToPng(rgbaBuf, width, height, outPath) {
  const r = spawnSync(
    'ffmpeg',
    ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', '-', outPath],
    { input: rgbaBuf, windowsHide: true }
  );
  if (r.status !== 0) {
    throw new Error(`编码 PNG 失败: ${outPath}\n${r.stderr?.toString() || ''}`);
  }
}

function boxBlur1D_H(src, dst, w, h, radius) {
  if (radius < 1) {
    dst.set(src);
    return;
  }
  const div = radius * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let i = -radius; i <= radius; i++) {
      const cx = Math.max(0, Math.min(w - 1, i));
      sum += src[row + cx];
    }
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / div;
      const xOut = Math.max(0, x - radius);
      const xIn = Math.min(w - 1, x + radius + 1);
      sum += src[row + xIn] - src[row + xOut];
    }
  }
}

function boxBlur1D_V(src, dst, w, h, radius) {
  if (radius < 1) {
    dst.set(src);
    return;
  }
  const div = radius * 2 + 1;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -radius; i <= radius; i++) {
      const cy = Math.max(0, Math.min(h - 1, i));
      sum += src[cy * w + x];
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / div;
      const yOut = Math.max(0, y - radius);
      const yIn = Math.min(h - 1, y + radius + 1);
      sum += src[yIn * w + x] - src[yOut * w + x];
    }
  }
}

function gaussianBlurAniso(buf, w, h, radiusX, radiusY) {
  const rx = Math.max(0, Math.round(radiusX * 0.45));
  const ry = Math.max(0, Math.round(radiusY * 0.45));
  let a = Float32Array.from(buf);
  let b = new Float32Array(w * h);
  for (let pass = 0; pass < 3; pass++) {
    boxBlur1D_H(a, b, w, h, rx);
    boxBlur1D_V(b, a, w, h, ry);
  }
  return a;
}

/**
 * 基于近地高度场的 3 层物理 Ground Contact AO
 */
function computeContactShadowFrame(rgbaBuf, w, h, params = DEFAULT_PARAMS, bgRgba = null) {
  const n = w * h;
  const alpha = new Float32Array(n);

  let hasTransparency = false;
  for (let i = 0; i < n; i++) {
    if (rgbaBuf[i * 4 + 3] < 250) {
      hasTransparency = true;
      break;
    }
  }

  let yMin = h;
  let yMax = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      let a;
      if (hasTransparency) {
        a = rgbaBuf[idx * 4 + 3] / 255.0;
      } else {
        const lum = (rgbaBuf[idx * 4] * 0.299 + rgbaBuf[idx * 4 + 1] * 0.587 + rgbaBuf[idx * 4 + 2] * 0.114) / 255.0;
        a = Math.max(0, Math.min(1, (lum - 0.04) / 0.12));
      }
      alpha[idx] = a;
      if (a > 0.15) {
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
      }
    }
  }

  const shadowOut = new Float32Array(n);

  if (yMax >= yMin) {
    const fgH = Math.max(1, yMax - yMin);
    const yGroundGlobal = yMax;
    const aoMaxH = Math.max(10, Math.min(params.groundHeightMaxPx, Math.round(fgH * params.groundHeightRatio)));
    const perspLimitY = yGroundGlobal - Math.round(fgH * params.perspectiveBandRatio);

    // 1. 找到每列最底部的有效前景像素（排除上方悬空的独立小物体，如空中的篮球：
    //    如果某列底部与下方主体断层很大，先找主连通域或底部支撑带）
    const colBottom = new Int32Array(w).fill(-1);
    for (let x = 0; x < w; x++) {
      for (let y = yGroundGlobal; y >= perspLimitY; y--) {
        if (alpha[y * w + x] > 0.2) {
          colBottom[x] = y;
          break;
        }
      }
    }

    // 平滑 colBottom 寻找每只脚的局部最低点（透视下的多个接地峰）
    const localGround = new Int32Array(w).fill(-1);
    const footSearchWin = Math.max(12, Math.round(fgH * 0.06));
    for (let x = 0; x < w; x++) {
      if (colBottom[x] < 0) continue;
      // 检查在 [x - footSearchWin, x + footSearchWin] 窗口内，局部最高(最靠下)的底部高度
      let localMaxY = colBottom[x];
      for (let dx = -footSearchWin; dx <= footSearchWin; dx++) {
        const nx = x + dx;
        if (nx >= 0 && nx < w && colBottom[nx] > localMaxY) {
          localMaxY = colBottom[nx];
        }
      }
      // 只要当前列贴近所在局部脚底的最低线（差值 <= aoMaxH），就以该局部脚底为准
      if (localMaxY - colBottom[x] <= aoMaxH) {
        localGround[x] = localMaxY;
      }
    }

    const groundOccluderCrevice = new Float32Array(n);
    const groundOccluderBody = new Float32Array(n);

    for (let x = 0; x < w; x++) {
      const cb = colBottom[x];
      const lg = localGround[x];
      if (cb < 0 || lg < 0) continue;

      // 过滤掉明显像篮球一样独立悬空的孤立窄块（检查上方是否有腿部/身体相连）
      let connectedUp = false;
      const checkTop = Math.max(0, cb - Math.round(fgH * 0.22));
      let solidCount = 0;
      for (let y = cb; y >= checkTop; y--) {
        if (alpha[y * w + x] > 0.2) solidCount++;
      }
      if (solidCount > Math.max(8, fgH * 0.04)) connectedUp = true;
      // 也允许鞋尖（旁边列连着身体）
      if (!connectedUp) {
        for (let dx = -18; dx <= 18; dx += 6) {
          const nx = x + dx;
          if (nx < 0 || nx >= w || colBottom[nx] < 0) continue;
          let sc = 0;
          for (let y = colBottom[nx]; y >= Math.max(0, colBottom[nx] - Math.round(fgH * 0.22)); y--) {
            if (alpha[y * w + nx] > 0.2) sc++;
          }
          if (sc > Math.max(10, fgH * 0.06)) {
            connectedUp = true;
            break;
          }
        }
      }
      if (!connectedUp) continue;

      const distAboveLocal = lg - cb;
      const contactFactor = Math.exp(-2.8 * (distAboveLocal / aoMaxH));

      // 缝隙层：紧贴 cb 下方 0~2px
      for (let dy = 0; dy <= 2; dy++) {
        const ty = Math.min(h - 1, cb + dy);
        const val = alpha[cb * w + x] * Math.pow(contactFactor, 1.5);
        if (val > groundOccluderCrevice[ty * w + x]) {
          groundOccluderCrevice[ty * w + x] = val;
        }
      }

      // 本体与漫散层：把近地脚部厚度积分压扁到局部地面平面
      let occSum = 0;
      const sampleTop = Math.max(0, cb - Math.round(aoMaxH * 0.6));
      for (let y = cb; y >= sampleTop; y--) {
        const a = alpha[y * w + x];
        if (a > 0.1) {
          const hRel = (lg - y) / aoMaxH;
          occSum += a * Math.exp(-2.2 * hRel);
        }
      }
      const occNorm = Math.min(1.0, occSum / 6.0);
      for (let dy = -1; dy <= 6; dy++) {
        const ty = Math.max(0, Math.min(h - 1, cb + dy));
        if (occNorm > groundOccluderBody[ty * w + x]) {
          groundOccluderBody[ty * w + x] = occNorm;
        }
      }
    }

    const blurCrevice = gaussianBlurAniso(groundOccluderCrevice, w, h, params.creviceRx, params.creviceRy);
    const blurBase = gaussianBlurAniso(groundOccluderBody, w, h, params.baseRx, params.baseRy);
    const blurAmbient = gaussianBlurAniso(groundOccluderBody, w, h, params.ambientRx, params.ambientRy);

    for (let i = 0; i < n; i++) {
      const cVal = Math.min(1.0, blurCrevice[i] * 3.8) * params.creviceStrength;
      const bVal = Math.min(1.0, blurBase[i] * 2.2) * params.baseStrength;
      const aVal = Math.min(1.0, blurAmbient[i] * 1.6) * params.ambientStrength;

      const combined = 1.0 - (1.0 - cVal) * (1.0 - bVal) * (1.0 - aVal);
      shadowOut[i] = Math.min(1.0, combined);
    }
  }

  const compositedRgba = Buffer.allocUnsafe(n * 4);
  const shadowRgba = Buffer.allocUnsafe(n * 4);

  for (let i = 0; i < n; i++) {
    const s = shadowOut[i];
    const a = alpha[i];

    shadowRgba[i * 4] = 0;
    shadowRgba[i * 4 + 1] = 0;
    shadowRgba[i * 4 + 2] = 0;
    shadowRgba[i * 4 + 3] = Math.round(s * 255);

    const bgR = bgRgba ? bgRgba[i * 4] : 255;
    const bgG = bgRgba ? bgRgba[i * 4 + 1] : 255;
    const bgB = bgRgba ? bgRgba[i * 4 + 2] : 255;

    const bgShadedR = bgR * (1.0 - s);
    const bgShadedG = bgG * (1.0 - s);
    const bgShadedB = bgB * (1.0 - s);

    const fgR = rgbaBuf[i * 4];
    const fgG = rgbaBuf[i * 4 + 1];
    const fgB = rgbaBuf[i * 4 + 2];

    compositedRgba[i * 4] = Math.round(Math.max(0, Math.min(255, fgR * a + bgShadedR * (1.0 - a))));
    compositedRgba[i * 4 + 1] = Math.round(Math.max(0, Math.min(255, fgG * a + bgShadedG * (1.0 - a))));
    compositedRgba[i * 4 + 2] = Math.round(Math.max(0, Math.min(255, fgB * a + bgShadedB * (1.0 - a))));
    compositedRgba[i * 4 + 3] = 255;
  }

  return { compositedRgba, shadowRgba };
}

async function main() {
  ensureFfmpeg();

  let inputPath = process.argv[2];
  let bgPath = process.argv[3] || '';

  if (!inputPath) {
    inputPath = await ask('请拖入前景图片 / PNG序列文件夹 / 视频路径，然后回车: ');
  }
  inputPath = inputPath.replace(/^["']|["']$/g, '').trim();
  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error(`输入路径不存在: ${inputPath}`);
  }

  if (bgPath) {
    bgPath = bgPath.replace(/^["']|["']$/g, '').trim();
  }

  const stat = fs.statSync(inputPath);

  if (stat.isFile() && /\.(png|webp|jpg|jpeg)$/i.test(inputPath)) {
    const size = probeSize(inputPath);
    if (!size) throw new Error('无法读取图片分辨率');
    const rgba = decodeImageToRgba(inputPath, size.width, size.height);
    const bgRgba = bgPath && fs.existsSync(bgPath) ? decodeImageToRgba(bgPath, size.width, size.height) : null;

    const { compositedRgba, shadowRgba } = computeContactShadowFrame(rgba, size.width, size.height, DEFAULT_PARAMS, bgRgba);

    const dir = path.dirname(inputPath);
    const stem = path.basename(inputPath, path.extname(inputPath));
    const outComp = path.join(dir, `${stem}_contact_shadow.png`);
    const outMask = path.join(dir, `${stem}_shadow_alpha.png`);

    encodeRgbaToPng(compositedRgba, size.width, size.height, outComp);
    encodeRgbaToPng(shadowRgba, size.width, size.height, outMask);

    console.log(`完成单帧处理：`);
    console.log(`  合成预览: ${outComp}`);
    console.log(`  纯阴影通道(RGBA): ${outMask}`);
    return;
  }

  let frames = [];
  let outRoot;
  let tempExtractDir = null;

  if (stat.isDirectory()) {
    frames = listPngs(inputPath);
    if (!frames.length) throw new Error(`文件夹内没有图片: ${inputPath}`);
    outRoot = path.join(path.dirname(inputPath), `${path.basename(inputPath)}_contact_shadow`);
  } else {
    const stem = path.basename(inputPath, path.extname(inputPath));
    outRoot = path.join(path.dirname(inputPath), `${stem}_contact_shadow`);
    tempExtractDir = path.join(outRoot, '_tmp_src');
    fs.mkdirSync(tempExtractDir, { recursive: true });
    console.log('正在从视频拆帧...');
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', inputPath, path.join(tempExtractDir, 'frame_%05d.png')], { windowsHide: true });
    if (r.status !== 0) throw new Error(`视频拆帧失败: ${r.stderr?.toString()}`);
    frames = listPngs(tempExtractDir);
  }

  const size = probeSize(frames[0]);
  if (!size) throw new Error('无法探测首帧分辨率');

  const outShadowDir = path.join(outRoot, 'shadow_only_rgba');
  const outCompDir = path.join(outRoot, 'preview_frames');
  fs.mkdirSync(outShadowDir, { recursive: true });
  fs.mkdirSync(outCompDir, { recursive: true });

  const bgRgba = bgPath && fs.existsSync(bgPath) ? decodeImageToRgba(bgPath, size.width, size.height) : null;

  console.log(`开始处理 ${frames.length} 帧 (${size.width}x${size.height})...`);
  for (let i = 0; i < frames.length; i++) {
    const fp = frames[i];
    const rgba = decodeImageToRgba(fp, size.width, size.height);
    const { compositedRgba, shadowRgba } = computeContactShadowFrame(rgba, size.width, size.height, DEFAULT_PARAMS, bgRgba);

    const name = `frame_${String(i + 1).padStart(5, '0')}.png`;
    encodeRgbaToPng(shadowRgba, size.width, size.height, path.join(outShadowDir, name));
    encodeRgbaToPng(compositedRgba, size.width, size.height, path.join(outCompDir, name));

    if ((i + 1) % 10 === 0 || i === frames.length - 1) {
      process.stdout.write(`\r进度: ${i + 1}/${frames.length}`);
    }
  }
  console.log('\n正在合成预览 MP4...');
  const outMp4 = path.join(outRoot, 'contact_shadow_preview.mp4');
  spawnSync(
    'ffmpeg',
    [
      '-y', '-v', 'error',
      '-framerate', String(DEFAULT_PARAMS.fps),
      '-i', path.join(outCompDir, 'frame_%05d.png'),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
      outMp4,
    ],
    { windowsHide: true }
  );

  if (tempExtractDir && fs.existsSync(tempExtractDir)) {
    fs.rmSync(tempExtractDir, { recursive: true, force: true });
  }

  console.log('全部完成！输出目录：');
  console.log(`  1. 纯接触阴影通道(RGBA PNG序列): ${outShadowDir}`);
  console.log(`  2. 序列预览视频(MP4): ${outMp4}`);
}

main().catch((err) => {
  console.error('出错:', err.message);
  process.exit(1);
});
