import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_FG_ROOT = process.env.VFX_FG_ROOT || '';
const DEFAULT_DEPTH_ROOT = process.env.VFX_DEPTH_ROOT || '';

// 3D 深度空间 Contact AO 参数（在 1080p 处理尺度下，若输入是 4K 会自动按比例缩放输出）
const DEFAULT_PARAMS = {
  workWidth: 1080,         // 内部计算尺度（与深度图一致即可，速度极快）
  searchRadiusX: 38,       // 3D 地面搜索水平半径（px，以 1080w 为基准）
  searchRadiusY: 22,       // 3D 地面搜索垂直半径（px）
  depthWeight: 520.0,      // 深度差惩罚系数：越大则只有真正深度贴合地面的接触点才出阴影，悬空物体（如空中脚/篮球）自动过滤
  ySquash: 1.8,            // 地面透视纵深压扁比（让地面 AO 呈自然的透视椭圆）
  creviceSigma3D: 6.0,     // 1. 极近鞋底 3D 缝隙死黑半径
  creviceStrength: 0.95,
  ambientSigma3D: 18.0,    // 2. 周围地面 3D 环境漫散半径
  ambientStrength: 0.72,
  fps: 25,
};

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(q, (a) => { rl.close(); resolve(a.trim()); }));
}

function ensureFfmpeg() {
  const r = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
  if (r.error || r.status !== 0) throw new Error('未检测到 ffmpeg。');
}

function probeVideoInfo(filePath) {
  const r = spawnSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames', '-of', 'csv=s=x:p=0', filePath],
    { encoding: 'utf8', windowsHide: true }
  );
  const parts = (r.stdout || '').trim().split('x');
  if (parts.length < 2) return null;
  return {
    width: Number(parts[0]),
    height: Number(parts[1]),
    nbFrames: parts[2] && parts[2] !== 'N/A' ? Number(parts[2]) : null,
  };
}

function listImages(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(png|webp|jpg|jpeg)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((f) => path.join(dir, f));
}

function decodeToRgba(filePath, targetW, targetH) {
  const vf = targetW && targetH ? ['-vf', `scale=${targetW}:${targetH}:flags=bilinear`] : [];
  const r = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', filePath, ...vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
    { maxBuffer: (targetW || 4096) * (targetH || 4096) * 4 + 2 * 1024 * 1024, windowsHide: true }
  );
  if (r.status !== 0 || !r.stdout) {
    throw new Error(`解码失败: ${filePath}\n${r.stderr?.toString() || ''}`);
  }
  return r.stdout;
}

function encodeRgbaToPng(rgbaBuf, w, h, outPath, outW = w, outH = h) {
  const vf = outW !== w || outH !== h ? ['-vf', `scale=${outW}:${outH}:flags=bicubic`] : [];
  const r = spawnSync(
    'ffmpeg',
    ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-', ...vf, outPath],
    { input: rgbaBuf, windowsHide: true }
  );
  if (r.status !== 0) throw new Error(`编码 PNG 失败: ${outPath}`);
}

/**
 * 基于真实 3D Depth 空间的 Contact AO 计算
 * fgRgba: 前景图 (w x h)
 * depthRgba: 对应全场景深度图 (w x h, 白近黑远)
 */
function computeDepth3DContactAO(fgRgba, depthRgba, w, h, params = DEFAULT_PARAMS, bgRgba = null) {
  const n = w * h;
  const alpha = new Float32Array(n);
  const depth = new Float32Array(n);

  let yMin = h;
  let yMax = -1;
  let xMin = w;
  let xMax = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const a = fgRgba[i * 4 + 3] / 255.0;
      alpha[i] = a;
      // 深度图取灰度 (0~1)
      depth[i] = (depthRgba[i * 4] * 0.299 + depthRgba[i * 4 + 1] * 0.587 + depthRgba[i * 4 + 2] * 0.114) / 255.0;
      if (a > 0.15) {
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
        if (x < xMin) xMin = x;
        if (x > xMax) xMax = x;
      }
    }
  }

  const shadowOut = new Float32Array(n);

  if (yMax >= yMin) {
    const fgH = Math.max(1, yMax - yMin);
    const rx = params.searchRadiusX;
    const ry = params.searchRadiusY;

    // 1. 从人物下方未被遮挡的真实地面区域，线性拟合地面深度梯度 d_ground(y) = slope * y + intercept
    //    这样就能把“脚底踩着的地面”和“小腿背后的远景背景墙”彻底区分开！
    const groundSampleTop = Math.min(h - 1, yMax + 2);
    const groundSampleBot = Math.min(h - 1, yMax + Math.max(40, Math.round(fgH * 0.25)));
    let sumY = 0, sumD = 0, sumYY = 0, sumYD = 0, cntG = 0;
    for (let y = groundSampleTop; y <= groundSampleBot; y += 2) {
      for (let x = Math.max(0, xMin - 40); x <= Math.min(w - 1, xMax + 40); x += 4) {
        const idx = y * w + x;
        if (alpha[idx] < 0.05) {
          const d = depth[idx];
          sumY += y;
          sumD += d;
          sumYY += y * y;
          sumYD += y * d;
          cntG++;
        }
      }
    }
    let gSlope = 0;
    let gIntercept = depth[Math.min(h - 1, yMax + 2) * w + Math.round((xMin + xMax) * 0.5)];
    if (cntG >= 10) {
      const denom = cntG * sumYY - sumY * sumY;
      if (Math.abs(denom) > 1e-6) {
        gSlope = (cntG * sumYD - sumY * sumD) / denom;
        gIntercept = (sumD - gSlope * sumY) / cntG;
      }
    }

    // 脚部局部地面 ROI（只计算脚和鞋附近）
    const roiTop = Math.max(0, yMax - Math.round(fgH * 0.25));
    const roiBot = Math.min(h - 1, yMax + ry + 10);
    const roiLeft = Math.max(0, xMin - rx - 10);
    const roiRight = Math.min(w - 1, xMax + rx + 10);

    // 预计算每个前景像素 Q 的“真实接地度” groundContact[Q]：
    // 1. 必须在人物底部透视支撑带内（heightFade）
    // 2. 用“局部地面深度连续性”判断脚底是否贴地：
    //    找到该列前景最底部边缘 cb，看它正下方紧邻的非前景像素（地面/背景）的深度 dBelow；
    //    如果脚真的踩在地面上，鞋底深度 depth[cb] 与脚下地面深度 dBelow 连续过渡（差值很小）；
    //    如果脚高高悬空，脚下是远景背景墙（黑的）或者离地面很远，dBelow 与鞋底深度差很大，自动剔除！
    const groundContact = new Float32Array(n);
    const perspBandY = yMax - Math.round(fgH * 0.22);

    for (let qx = roiLeft; qx <= roiRight; qx++) {
      // 找该列在支撑带内的最底部前景点
      let cb = -1;
      for (let qy = yMax; qy >= perspBandY; qy--) {
        if (alpha[qy * w + qx] > 0.2) {
          cb = qy;
          break;
        }
      }
      if (cb < 0) continue;

      // 采样该列鞋底正下方 3~10 px 的局部地面深度
      let belowSum = 0;
      let belowCnt = 0;
      for (let dy = 3; dy <= 10; dy++) {
        const by = cb + dy;
        if (by < h && alpha[by * w + qx] < 0.1) {
          belowSum += depth[by * w + qx];
          belowCnt++;
        }
      }
      if (belowCnt === 0) continue;
      const dBelow = belowSum / belowCnt;
      const dFoot = depth[cb * w + qx];

      // 局部深度连续性（真踩地时鞋底与正下方地面深度差很小；悬空脚背后是远景墙，深度差大）
      const localDiff = Math.abs(dFoot - dBelow);
      // 同时也检查鞋底下方深度是否接近地面平面趋势（容差放宽，防止反光绿幕造成深度斜率微偏误杀）
      const expectedGD = gSlope * cb + gIntercept;
      const planeDiff = Math.abs(dBelow - expectedGD);

      const touchWeight = Math.exp(-localDiff * localDiff * 240.0) * Math.exp(-planeDiff * planeDiff * 45.0);
      if (touchWeight < 0.05) continue;

      // 只从鞋底 cb 往上取一小段近地高度（如鞋帮厚度）参与 AO 遮蔽
      const footHeight = Math.max(8, Math.round(fgH * 0.06));
      const fTop = Math.max(roiTop, cb - footHeight);
      for (let qy = fTop; qy <= cb; qy++) {
        const qa = alpha[qy * w + qx];
        if (qa <= 0.2) continue;
        const hRel = (cb - qy) / footHeight;
        const hWeight = Math.exp(-2.5 * hRel);
        groundContact[qy * w + qx] = qa * hWeight * touchWeight;
      }
    }

    const inv2Crevice = 1.0 / (2.0 * 4.0 * 4.0);
    const inv2Ambient = 1.0 / (2.0 * 14.0 * 14.0);
    const step = 2;

    const rawShadow = new Float32Array(n);

    for (let py = roiTop; py <= roiBot; py++) {
      const expectedGroundD = gSlope * py + gIntercept;

      for (let px = roiLeft; px <= roiRight; px++) {
        const pIdx = py * w + px;
        if (alpha[pIdx] > 0.85) continue;

        const dP = depth[pIdx];
        const groundDiff = Math.abs(dP - expectedGroundD);
        // 温和的地面门控，屏蔽高处背景墙同时不误杀两脚外侧地面
        const isGroundWeight = Math.exp(-groundDiff * groundDiff * 40.0);
        if (isGroundWeight < 0.05) continue;

        let maxCrevice = 0;
        let occSumAmbient = 0;

        const y0 = Math.max(roiTop, py - ry);
        const y1 = Math.min(yMax, py + 5);
        const x0 = Math.max(roiLeft, px - rx);
        const x1 = Math.min(roiRight, px + rx);

        for (let qy = y0; qy <= y1; qy += step) {
          const dy = (py - qy) * 2.2;
          if (py - qy < -4) continue;

          const rowQ = qy * w;
          for (let qx = x0; qx <= x1; qx += step) {
            const wq = groundContact[rowQ + qx];
            if (wq <= 0.03) continue;

            const dx = px - qx;
            const dd = (dP - depth[rowQ + qx]) * 380.0;
            const dist3DSq = dx * dx + dy * dy + dd * dd;

            const c = wq * Math.exp(-dist3DSq * inv2Crevice);
            if (c > maxCrevice) maxCrevice = c;

            occSumAmbient += wq * Math.exp(-dist3DSq * inv2Ambient);
          }
        }

        const cVal = Math.min(1.0, maxCrevice * 1.25) * 0.90;
        const aVal = Math.min(1.0, occSumAmbient / 24.0) * 0.55;
        const combined = 1.0 - (1.0 - cVal) * (1.0 - aVal);
        rawShadow[pIdx] = Math.min(1.0, combined * isGroundWeight);
      }
    }

    // 对 ROI 内做一次轻柔 3x3 平滑，消除 2px 采样颗粒感
    for (let py = Math.max(1, roiTop); py <= Math.min(h - 2, roiBot); py++) {
      for (let px = Math.max(1, roiLeft); px <= Math.min(w - 2, roiRight); px++) {
        const i = py * w + px;
        shadowOut[i] =
          (rawShadow[i - w - 1] + rawShadow[i - w] * 2 + rawShadow[i - w + 1] +
           rawShadow[i - 1] * 2 + rawShadow[i] * 4 + rawShadow[i + 1] * 2 +
           rawShadow[i + w - 1] + rawShadow[i + w] * 2 + rawShadow[i + w + 1]) / 16.0;
      }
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

    const fgR = fgRgba[i * 4];
    const fgG = fgRgba[i * 4 + 1];
    const fgB = fgRgba[i * 4 + 2];

    compositedRgba[i * 4] = Math.round(Math.max(0, Math.min(255, fgR * a + bgShadedR * (1.0 - a))));
    compositedRgba[i * 4 + 1] = Math.round(Math.max(0, Math.min(255, fgG * a + bgShadedG * (1.0 - a))));
    compositedRgba[i * 4 + 2] = Math.round(Math.max(0, Math.min(255, fgB * a + bgShadedB * (1.0 - a))));
    compositedRgba[i * 4 + 3] = 255;
  }

  return { compositedRgba, shadowRgba };
}

function processShotSequence(fgInput, depthInput, singleFrameArg = null) {
  const fgStat = fs.statSync(fgInput);
  const dpStat = fs.statSync(depthInput);

  // 单帧快速测试模式
  if (fgStat.isFile() && dpStat.isFile() && /\.(png|webp|jpg|jpeg)$/i.test(fgInput) && /\.(png|webp|jpg|jpeg)$/i.test(depthInput)) {
    const info = probeVideoInfo(fgInput);
    const workW = Math.min(info.width, DEFAULT_PARAMS.workWidth);
    const workH = Math.round((info.height / info.width) * workW);
    const fgRgba = decodeToRgba(fgInput, workW, workH);
    const dpRgba = decodeToRgba(depthInput, workW, workH);
    const { compositedRgba, shadowRgba } = computeDepth3DContactAO(fgRgba, dpRgba, workW, workH, DEFAULT_PARAMS);

    const outComp = path.join(path.dirname(fgInput), `${path.basename(fgInput, path.extname(fgInput))}_3d_ao.png`);
    const outShadow = path.join(path.dirname(fgInput), `${path.basename(fgInput, path.extname(fgInput))}_3d_ao_alpha.png`);
    encodeRgbaToPng(compositedRgba, workW, workH, outComp);
    encodeRgbaToPng(shadowRgba, workW, workH, outShadow);
    console.log(`完成 3D Depth Contact AO:\n  合成: ${outComp}\n  通道: ${outShadow}`);
    return;
  }

  const fgFrames = fgStat.isDirectory() ? listImages(fgInput) : [fgInput];
  if (!fgFrames.length) {
    console.log(`跳过（无图片）: ${fgInput}`);
    return;
  }
  const outRoot = path.join(
    path.dirname(fgInput),
    `${path.basename(fgInput, path.extname(fgInput))}_3d_contact_ao`
  );
  const outShadowDir = path.join(outRoot, 'shadow_only_rgba');
  const outCompDir = path.join(outRoot, 'preview_frames');
  fs.mkdirSync(outShadowDir, { recursive: true });
  fs.mkdirSync(outCompDir, { recursive: true });

  const fgInfo = probeVideoInfo(fgFrames[0]);
  const outW = fgInfo.width;
  const outH = fgInfo.height;
  const workW = Math.min(fgInfo.width, DEFAULT_PARAMS.workWidth);
  const workH = Math.round((fgInfo.height / fgInfo.width) * workW);

  let dpFrames = [];
  let tmpDpDir = null;
  if (dpStat.isDirectory()) {
    dpFrames = listImages(depthInput);
  } else {
    tmpDpDir = path.join(outRoot, '_tmp_depth');
    fs.mkdirSync(tmpDpDir, { recursive: true });
    console.log('正在提取 Depth 帧...');
    const r = spawnSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-i', depthInput, '-vf', `scale=${workW}:${workH}:flags=bilinear`, path.join(tmpDpDir, 'd_%05d.png')],
      { windowsHide: true }
    );
    if (r.status !== 0) throw new Error('Depth 视频拆帧失败');
    dpFrames = listImages(tmpDpDir);
  }

  const total = Math.min(fgFrames.length, dpFrames.length);
  const startIdx = singleFrameArg ? Math.max(0, Number(singleFrameArg) - 1) : 0;
  const endIdx = singleFrameArg ? Math.min(total, startIdx + 1) : total;

  console.log(`开始处理 3D Depth Contact AO（${endIdx - startIdx} 帧，输出尺度 ${workW}x${workH}）...`);
  for (let i = startIdx; i < endIdx; i++) {
    const fgRgba = decodeToRgba(fgFrames[i], workW, workH);
    const dpRgba = decodeToRgba(dpFrames[i], workW, workH);
    const { compositedRgba, shadowRgba } = computeDepth3DContactAO(fgRgba, dpRgba, workW, workH, DEFAULT_PARAMS);

    const name = `frame_${String(i + 1).padStart(5, '0')}.png`;
    encodeRgbaToPng(shadowRgba, workW, workH, path.join(outShadowDir, name));
    encodeRgbaToPng(compositedRgba, workW, workH, path.join(outCompDir, name));

    if ((i + 1) % 10 === 0 || i === endIdx - 1) {
      process.stdout.write(`\r进度: ${i + 1}/${endIdx}`);
    }
  }

  if (!singleFrameArg) {
    console.log('\n正在合成预览 MP4...');
    const outMp4 = path.join(outRoot, 'contact_ao_3d_preview.mp4');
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
    console.log(`预览视频: ${outMp4}`);
  }

  if (tmpDpDir && fs.existsSync(tmpDpDir)) {
    fs.rmSync(tmpDpDir, { recursive: true, force: true });
  }
  console.log(`\n完成！纯 3D Contact AO 通道: ${outShadowDir}`);
}

function discoverBatchPairs(fgRoot, depthRoot) {
  if (!fs.existsSync(fgRoot)) throw new Error(`前景根目录不存在: ${fgRoot}`);
  if (!fs.existsSync(depthRoot)) throw new Error(`Depth 目录不存在: ${depthRoot}`);

  const depthFiles = fs
    .readdirSync(depthRoot)
    .filter((f) => /_depth\.mov$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const pairs = [];
  for (const df of depthFiles) {
    const shot = df.replace(/_depth\.mov$/i, '');
    // 优先找 <shot>_sharp，没有则找 <shot>
    const candSharp = path.join(fgRoot, `${shot}_sharp`);
    const candPlain = path.join(fgRoot, shot);
    let fgDir = null;
    if (fs.existsSync(candSharp) && fs.statSync(candSharp).isDirectory()) fgDir = candSharp;
    else if (fs.existsSync(candPlain) && fs.statSync(candPlain).isDirectory()) fgDir = candPlain;

    if (fgDir) {
      pairs.push({
        shot,
        fgDir,
        depthFile: path.join(depthRoot, df),
      });
    }
  }
  return pairs;
}

async function runBatchMode() {
  const fgPrompt = DEFAULT_FG_ROOT ? `前景根目录（直接回车默认 ${DEFAULT_FG_ROOT}）: ` : '前景根目录: ';
  const dpPrompt = DEFAULT_DEPTH_ROOT ? `Depth 目录（直接回车默认 ${DEFAULT_DEPTH_ROOT}）: ` : 'Depth 目录: ';
  const fgRootIn = await ask(fgPrompt);
  const dpRootIn = await ask(dpPrompt);
  const fgRoot = (fgRootIn || DEFAULT_FG_ROOT).replace(/^["']|["']$/g, '').trim();
  const dpRoot = (dpRootIn || DEFAULT_DEPTH_ROOT).replace(/^["']|["']$/g, '').trim();

  if (!fgRoot || !fs.existsSync(fgRoot)) {
    throw new Error(`前景根目录不存在或未指定: ${fgRoot || '(空)'}（可通过环境变量 VFX_FG_ROOT 或交互输入指定）`);
  }
  if (!dpRoot || !fs.existsSync(dpRoot)) {
    throw new Error(`Depth 目录不存在或未指定: ${dpRoot || '(空)'}（可通过环境变量 VFX_DEPTH_ROOT 或交互输入指定）`);
  }

  const pairs = discoverBatchPairs(fgRoot, dpRoot);
  if (!pairs.length) {
    console.log('未找到可自动配对的镜头。');
    return;
  }

  console.log('\n自动识别到以下配对镜头：');
  pairs.forEach((p, idx) => {
    console.log(`  [${idx + 1}] ${p.shot.padEnd(10)} | 前景: ${path.basename(p.fgDir).padEnd(16)} | Depth: ${path.basename(p.depthFile)}`);
  });

  const sel = await ask('\n输入要跑的镜号（逗号分隔如 sc03,sc04，或直接回车全部运行）: ');
  let chosen = pairs;
  if (sel) {
    const wants = new Set(sel.split(/[,，\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean));
    chosen = pairs.filter((p) => wants.has(p.shot.toLowerCase()));
  }
  if (!chosen.length) {
    console.log('没有匹配的镜号，已取消。');
    return;
  }

  for (let i = 0; i < chosen.length; i++) {
    const p = chosen[i];
    console.log(`\n==================== [${i + 1}/${chosen.length}] ${p.shot} ====================`);
    processShotSequence(p.fgDir, p.depthFile);
  }
  console.log('\n全部批量任务处理完毕！');
}

async function main() {
  ensureFfmpeg();

  if (process.argv[2] === '--batch') {
    await runBatchMode();
    return;
  }

  let fgInput = process.argv[2];
  let depthInput = process.argv[3];
  const singleFrameArg = process.argv[4];

  if (!fgInput && !depthInput) {
    const mode = await ask('请选择模式: [1] 自动配对批量跑所有镜头  [2] 单镜手动拖入路径（直接回车选 1）: ');
    if (!mode || mode === '1') {
      await runBatchMode();
      return;
    }
  }

  if (!fgInput) fgInput = await ask('请拖入前景 PNG 序列文件夹或图片: ');
  if (!depthInput) depthInput = await ask('请拖入对应的 Depth 深度视频(.mov/.mp4)或深度序列文件夹: ');

  fgInput = fgInput.replace(/^["']|["']$/g, '').trim();
  depthInput = depthInput.replace(/^["']|["']$/g, '').trim();

  if (!fs.existsSync(fgInput)) throw new Error(`前景路径不存在: ${fgInput}`);
  if (!fs.existsSync(depthInput)) throw new Error(`深度路径不存在: ${depthInput}`);

  processShotSequence(fgInput, depthInput, singleFrameArg);
}

main().catch((err) => {
  console.error('出错:', err.message);
  process.exit(1);
});
