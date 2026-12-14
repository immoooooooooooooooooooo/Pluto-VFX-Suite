import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.join(__dirname, 'shadow_3d_config.json');

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(q, (a) => { rl.close(); resolve(a.trim()); }));
}

function ensureFfmpeg() {
  const r = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
  if (r.error || r.status !== 0) throw new Error('未检测到 ffmpeg，请确认系统 PATH 已安装 ffmpeg。');
}

function probeSize(filePath) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', filePath,
  ], { encoding: 'utf8', windowsHide: true });
  const m = (r.stdout || '').trim().match(/^(\d+)x(\d+)$/);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

function listPngs(dir) {
  return fs.readdirSync(dir)
    .filter((f) => path.extname(f).toLowerCase() === '.png')
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((f) => path.join(dir, f));
}

function detectStartFrame(firstFile) {
  const stem = path.basename(firstFile, path.extname(firstFile));
  const m = stem.match(/(\d+)$/);
  return m ? parseInt(m[1], 10) : 1;
}

function escapeConcat(p) {
  return p.replace(/\\/g, '/').replace(/'/g, "'\\''");
}

function discoverPngShots(rootDir, excludeList = []) {
  const ex = new Set(excludeList.map((s) => s.toLowerCase()));
  const shots = [];
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    if (ent.name.startsWith('.') || ent.name.startsWith('_') || ex.has(ent.name.toLowerCase())) continue;
    const sub = path.join(rootDir, ent.name);
    const pngs = listPngs(sub);
    if (pngs.length > 0) {
      shots.push({
        name: ent.name,
        dir: sub,
        files: pngs,
        startFrame: detectStartFrame(pngs[0]),
        size: probeSize(pngs[0]),
      });
    }
  }
  if (shots.length === 0) {
    const direct = listPngs(rootDir);
    if (direct.length > 0) {
      shots.push({
        name: path.basename(rootDir),
        dir: rootDir,
        files: direct,
        startFrame: detectStartFrame(direct[0]),
        size: probeSize(direct[0]),
      });
    }
  }
  return shots.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

// Fast O(W*H) separable box blur (3 passes = exact Gaussian)
function boxBlurH(src, dst, w, h, r) {
  if (r <= 0) { dst.set(src); return; }
  const inv = 1.0 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * (r + 1);
    for (let x = 1; x <= r; x++) sum += src[row + Math.min(x, w - 1)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum * inv;
      const xAdd = x + r + 1 < w ? x + r + 1 : w - 1;
      const xRem = x - r > 0 ? x - r : 0;
      sum += src[row + xAdd] - src[row + xRem];
    }
  }
}

function boxBlurV(src, dst, w, h, r) {
  if (r <= 0) { dst.set(src); return; }
  const inv = 1.0 / (2 * r + 1);
  for (let x = 0; x < w; x++) {
    let sum = src[x] * (r + 1);
    for (let y = 1; y <= r; y++) sum += src[Math.min(y, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum * inv;
      const yAdd = y + r + 1 < h ? y + r + 1 : h - 1;
      const yRem = y - r > 0 ? y - r : 0;
      sum += src[yAdd * w + x] - src[yRem * w + x];
    }
  }
}

function gaussianBlur2D(src, w, h, radiusX, radiusY, tmpA, tmpB) {
  const rx = Math.max(0, Math.round(radiusX));
  const ry = Math.max(0, Math.round(radiusY));
  const out = new Float32Array(w * h);
  out.set(src);
  if (rx === 0 && ry === 0) return out;
  for (let pass = 0; pass < 2; pass++) {
    boxBlurH(out, tmpA, w, h, rx);
    boxBlurV(tmpA, out, w, h, ry);
  }
  return out;
}

// Extract alpha frames from PNG sequence into compact Array of Uint8Array(W*H) via single FFmpeg pipe
function loadAlphaFrames(pngFiles, w, h, tmpListPath) {
  const lines = [];
  for (const fp of pngFiles) {
    lines.push(`file '${escapeConcat(fp)}'`);
    lines.push('duration 0.04');
  }
  fs.writeFileSync(tmpListPath, lines.join('\n'), 'utf8');

  const res = spawnSync('ffmpeg', [
    '-v', 'error',
    '-f', 'concat', '-safe', '0', '-i', tmpListPath,
    '-vf', `format=rgba,alphaextract,scale=${w}:${h}:flags=area`,
    '-frames:v', String(pngFiles.length),
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-',
  ], { maxBuffer: 1024 * 1024 * 512, windowsHide: true });

  if (fs.existsSync(tmpListPath)) fs.unlinkSync(tmpListPath);
  if (res.error || res.status !== 0) {
    throw new Error(`读取 Alpha 序列失败: ${res.stderr?.toString() || res.error?.message}`);
  }
  const buf = res.stdout;
  const frameSize = w * h;
  const frames = [];
  const count = Math.min(pngFiles.length, Math.floor(buf.length / frameSize));
  for (let i = 0; i < count; i++) {
    frames.push(buf.subarray(i * frameSize, (i + 1) * frameSize));
  }
  return frames;
}

function trackFeet(frames, w, h) {
  const rawU = new Float32Array(frames.length);
  const rawV = new Float32Array(frames.length);
  const valid = new Uint8Array(frames.length);

  const rowCounts = new Int32Array(h);
  for (let t = 0; t < frames.length; t++) {
    const a = frames[t];
    rowCounts.fill(0);
    let totalFg = 0;
    for (let y = 0; y < h; y++) {
      let c = 0;
      const off = y * w;
      for (let x = 0; x < w; x++) {
        if (a[off + x] > 90) c++;
      }
      rowCounts[y] = c;
      totalFg += c;
    }

    if (totalFg < 30) {
      valid[t] = 0;
      continue;
    }
    valid[t] = 1;

    // Robust 99.6th percentile bottom Y (ignores stray 1-2px keying dust)
    const skipBottom = Math.max(2, Math.floor(totalFg * 0.003));
    let acc = 0;
    let vFoot = h - 1;
    for (let y = h - 1; y >= 0; y--) {
      acc += rowCounts[y];
      if (acc >= skipBottom) {
        vFoot = y;
        break;
      }
    }

    // Horizontal center of planted foot pixels within bottom 3% height band
    const bandTop = Math.max(0, Math.floor(vFoot - h * 0.03));
    let sumX = 0;
    let sumW = 0;
    for (let y = bandTop; y <= vFoot; y++) {
      const off = y * w;
      for (let x = 0; x < w; x++) {
        const av = a[off + x];
        if (av > 90) {
          sumX += x * av;
          sumW += av;
        }
      }
    }
    rawU[t] = sumW > 0 ? sumX / sumW : w * 0.5;
    rawV[t] = vFoot;
  }

  // Fill any empty frames from nearest valid
  for (let t = 0; t < frames.length; t++) {
    if (!valid[t]) {
      rawU[t] = t > 0 ? rawU[t - 1] : w * 0.5;
      rawV[t] = t > 0 ? rawV[t - 1] : h * 0.85;
    }
  }

  // Light 3-frame temporal anti-jitter smoothing [0.2, 0.6, 0.2]
  const smoothU = new Float32Array(frames.length);
  const smoothV = new Float32Array(frames.length);
  for (let t = 0; t < frames.length; t++) {
    const t0 = Math.max(0, t - 1);
    const t2 = Math.min(frames.length - 1, t + 1);
    smoothU[t] = 0.2 * rawU[t0] + 0.6 * rawU[t] + 0.2 * rawU[t2];
    smoothV[t] = 0.2 * rawV[t0] + 0.6 * rawV[t] + 0.2 * rawV[t2];
  }
  return { uFoot: smoothU, vFoot: smoothV };
}

function buildCamera(w, h, cfg) {
  const cx = w * 0.5;
  const cy = h * 0.5;
  const fovRad = (Number(cfg.fovYDeg || 45) * Math.PI) / 180;
  const f = (h * 0.5) / Math.tan(fovRad * 0.5);
  const vHoriz = h * Number(cfg.horizonYRatio ?? 0.21);
  const pitch = Math.atan((cy - vHoriz) / f);
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const hCam = Number(cfg.cameraHeightMeters || 1.65);

  const azRad = (Number(cfg.lightAzimuthDeg ?? 52) * Math.PI) / 180;
  const elRad = (Number(cfg.lightElevationDeg ?? 40) * Math.PI) / 180;
  const castX = Math.sin(azRad);
  const castZ = -Math.cos(azRad);
  const rx = -castX;
  const ry = Math.tan(elRad);
  const rz = -castZ;

  // Well-conditioned adaptive card normal (never collapses even at 90 deg side light!)
  let nx = -0.45 * castX;
  let nz = (castZ <= 0 ? 1.0 : -1.0) * 0.55 - 0.45 * castZ;
  const nLen = Math.hypot(nx, nz) || 1.0;
  nx /= nLen;
  nz /= nLen;
  const denom = rx * nx + rz * nz;

  // Precompute ground coordinates (Xg, Zg) for every pixel (u, v) below horizon!
  const groundX = new Float32Array(w * h);
  const groundZ = new Float32Array(w * h);
  const hasGround = new Uint8Array(w * h);

  for (let v = 0; v < h; v++) {
    const dv = v - cy;
    const dy = -dv * cosP - f * sinP;
    if (dy >= -1e-5) continue;
    const tg = -hCam / dy;
    const dz = -dv * sinP + f * cosP;
    const Zg = tg * dz;
    if (Zg <= 0.1 || Zg > 80.0) continue;
    const row = v * w;
    for (let u = 0; u < w; u++) {
      const idx = row + u;
      groundX[idx] = tg * (u - cx);
      groundZ[idx] = Zg;
      hasGround[idx] = 1;
    }
  }

  return {
    cx, cy, f, sinP, cosP, hCam,
    rx, ry, rz, nx, nz, denom,
    groundX, groundZ, hasGround,
    raycastGround(u, v) {
      const dv = v - cy;
      const dy = -dv * cosP - f * sinP;
      if (dy >= -1e-5) return { X: 0, Z: 8.0 };
      const tg = -hCam / dy;
      const dz = -dv * sinP + f * cosP;
      return { X: tg * (u - cx), Z: Math.max(0.5, tg * dz) };
    },
  };
}

function renderSingleLightCast(alphaU8, uFoot, vFoot, w, h, cam, cfg, scratch, outBuf) {
  const { cx, cy, f, sinP, cosP, hCam, rx, ry, rz, nx, nz, denom, groundX, groundZ, hasGround } = cam;
  const footPos = cam.raycastGround(uFoot, vFoot);
  const X0 = footPos.X;
  const Z0 = footPos.Z;

  const castRaw = scratch.castRaw;
  const distMap = scratch.distMap;
  castRaw.fill(0);
  distMap.fill(0);

  for (let idx = 0; idx < w * h; idx++) {
    if (!hasGround[idx]) continue;
    const Xg = groundX[idx];
    const Zg = groundZ[idx];
    const s = ((X0 - Xg) * nx + (Z0 - Zg) * nz) / denom;
    if (s < -0.04 || s > 18.0) continue;
    const sClamped = s < 0 ? 0 : s;
    distMap[idx] = sClamped;

    const Xp = Xg + sClamped * rx;
    const Yp = sClamped * ry;
    const Zp = Zg + sClamped * rz;

    const vy = Yp - hCam;
    const camZ = -vy * sinP + Zp * cosP;
    if (camZ <= 0.1) continue;

    const uSrc = cx + (f * Xp) / camZ;
    const vSrc = cy + (f * (-vy * cosP - Zp * sinP)) / camZ;
    if (uSrc < 0 || uSrc >= w - 1 || vSrc < 0 || vSrc >= h - 1) continue;

    const x0 = uSrc | 0;
    const y0 = vSrc | 0;
    const fx = uSrc - x0;
    const fy = vSrc - y0;
    const r0 = y0 * w + x0;
    const r1 = r0 + w;
    castRaw[idx] = (
      alphaU8[r0] * (1 - fx) * (1 - fy) +
      alphaU8[r0 + 1] * fx * (1 - fy) +
      alphaU8[r1] * (1 - fx) * fy +
      alphaU8[r1 + 1] * fx * fy
    ) / 255.0;
  }

  const soft = Number(cfg.shadowSoftness ?? 2.0) * (h / 960.0);
  const L0 = gaussianBlur2D(castRaw, w, h, 1.8 * soft, 1.2 * soft, scratch.tmpA, scratch.tmpB);
  const L1 = gaussianBlur2D(castRaw, w, h, 5.5 * soft, 3.5 * soft, scratch.tmpA, scratch.tmpB);
  const L2 = gaussianBlur2D(castRaw, w, h, 13.0 * soft, 8.0 * soft, scratch.tmpA, scratch.tmpB);
  const L3 = gaussianBlur2D(castRaw, w, h, 26.0 * soft, 16.0 * soft, scratch.tmpA, scratch.tmpB);
  const L4 = gaussianBlur2D(castRaw, w, h, 46.0 * soft, 28.0 * soft, scratch.tmpA, scratch.tmpB);
  const levels = [L0, L1, L2, L3, L4];
  const distFade = Number(cfg.distanceFade ?? 0.32);

  for (let idx = 0; idx < w * h; idx++) {
    if (!hasGround[idx]) { outBuf[idx] = 0; continue; }
    const d = distMap[idx];
    const lvl = Math.min(3.999, Math.max(0, d / 0.80));
    const li = lvl | 0;
    const frac = lvl - li;
    const interp = levels[li][idx] * (1 - frac) + levels[li + 1][idx] * frac;
    outBuf[idx] = interp * Math.exp(-d * distFade);
  }
}

function renderShadowFrame(alphaU8, uFoot, vFoot, w, h, cams, cfg, scratch) {
  const contactRaw = scratch.contactRaw;
  contactRaw.fill(0);

  // 1. Cast shadow for 1 or 2 lights (dual stadium spotlights blend naturally!)
  const castSum = scratch.castSum;
  castSum.fill(0);
  const weightPerLight = cams.length > 1 ? 0.62 : 1.0;
  for (let ci = 0; ci < cams.length; ci++) {
    renderSingleLightCast(alphaU8, uFoot, vFoot, w, h, cams[ci], cfg, scratch, scratch.castOne);
    for (let idx = 0; idx < w * h; idx++) {
      castSum[idx] += scratch.castOne[idx] * weightPerLight;
    }
  }

  // 2. Planted-foot Contact Shadow AO (per-column lowest shoe detection so BOTH sneakers ground cleanly!)
  const maxLift = Math.max(8, Math.round(h * 0.048));
  const yScanTop = Math.max(0, Math.round(vFoot - maxLift));
  const yScanBot = Math.min(h - 1, Math.round(vFoot + 4));
  for (let x = 0; x < w; x++) {
    let colBot = -1;
    for (let y = yScanBot; y >= yScanTop; y--) {
      if (alphaU8[y * w + x] > 110) {
        colBot = y;
        break;
      }
    }
    if (colBot < 0) continue;
    let thick = 0;
    for (let k = 0; k < 10 && colBot - k >= 0; k++) {
      if (alphaU8[(colBot - k) * w + x] > 100) thick++;
    }
    if (thick < 6) continue;
    const liftRatio = Math.max(0, (vFoot - colBot) / maxLift);
    const groundWeight = Math.max(0, 1.0 - liftRatio * 0.65);
    for (let dy = -5; dy <= 4; dy++) {
      const dstY = colBot + dy;
      if (dstY >= 0 && dstY < h) {
        const vWt = (1.0 - Math.abs(dy + 0.5) / 5.5) * groundWeight;
        if (vWt > contactRaw[dstY * w + x]) contactRaw[dstY * w + x] = vWt;
      }
    }
  }

  const soft = Number(cfg.shadowSoftness ?? 2.0) * (h / 960.0);
  const contactBlur = gaussianBlur2D(contactRaw, w, h, 6.5 * soft, 3.0 * soft, scratch.tmpA, scratch.tmpB);

  const shadowStrength = Number(cfg.shadowStrength ?? 0.65);
  const contactStrength = Number(cfg.contactStrength ?? 0.85);
  const outU8 = scratch.outU8;
  for (let idx = 0; idx < w * h; idx++) {
    const castVal = Math.min(1.0, castSum[idx]) * shadowStrength;
    const cVal = Math.min(1.0, contactBlur[idx] * 1.45) * contactStrength;
    outU8[idx] = Math.round(Math.min(1.0, Math.max(castVal, cVal)) * 255);
  }
  return outU8;
}

async function processShot(shot, outRoot, cfg, maxFrames = 0) {
  const srcW = shot.size ? shot.size.width : 2160;
  const srcH = shot.size ? shot.size.height : 3840;
  const workH = Number(cfg.workHeight || 960);
  const workW = Math.round((srcW * workH) / srcH / 2) * 2;

  const files = maxFrames > 0 ? shot.files.slice(0, maxFrames) : shot.files;
  const seqDir = path.join(outRoot, `${shot.name}_shadow_3d`);
  fs.mkdirSync(seqDir, { recursive: true });

  console.log(`\n▶ [${shot.name}] ${files.length} 帧 | 原片 ${srcW}x${srcH} | 3D 阴影计算分辨率 ${workW}x${workH} | 起始帧 ${shot.startFrame}`);
  const tStart = Date.now();
  const tmpList = path.join(seqDir, '_alpha_concat.txt');
  const alphaFrames = loadAlphaFrames(files, workW, workH, tmpList);
  console.log(`  - Alpha 读取完成 (${alphaFrames.length} 帧)，自动追踪逐帧鞋底轨迹...`);

  const { uFoot, vFoot } = trackFeet(alphaFrames, workW, workH);
  console.log(`  - 鞋底轨迹: 第1帧(${Math.round(uFoot[0])},${Math.round(vFoot[0])}) -> 末帧(${Math.round(uFoot[alphaFrames.length - 1])},${Math.round(vFoot[alphaFrames.length - 1])})`);

  const cams = [buildCamera(workW, workH, cfg)];
  if (cfg.lightAzimuth2Deg != null && cfg.lightAzimuth2Deg !== '') {
    cams.push(buildCamera(workW, workH, { ...cfg, lightAzimuthDeg: Number(cfg.lightAzimuth2Deg) }));
  }
  const scratch = {
    castRaw: new Float32Array(workW * workH),
    castOne: new Float32Array(workW * workH),
    castSum: new Float32Array(workW * workH),
    distMap: new Float32Array(workW * workH),
    contactRaw: new Float32Array(workW * workH),
    tmpA: new Float32Array(workW * workH),
    tmpB: new Float32Array(workW * workH),
    outU8: new Uint8Array(workW * workH),
  };

  // Stream rendered shadow frames straight into FFmpeg -> full-res 16-bit PNG sequence!
  const outPattern = path.join(seqDir, `${shot.name}_shadow.%04d.png`);
  const ff = spawn('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${workW}x${workH}`, '-r', String(cfg.fps || 25), '-i', '-',
    '-vf', `scale=${srcW}:${srcH}:flags=lanczos`,
    '-pix_fmt', 'gray16be', '-start_number', String(shot.startFrame),
    outPattern,
  ], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true });

  const ffDone = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 输出退出码 ${code}`))));
  });

  for (let t = 0; t < alphaFrames.length; t++) {
    const outFrame = renderShadowFrame(alphaFrames[t], uFoot[t], vFoot[t], workW, workH, cams, cfg, scratch);
    const ok = ff.stdin.write(Buffer.from(outFrame));
    if (!ok) await new Promise((r) => ff.stdin.once('drain', r));
    if ((t + 1) % 25 === 0 || t === alphaFrames.length - 1) {
      process.stdout.write(`\r  - 渲染进度: ${t + 1}/${alphaFrames.length} 帧`);
    }
  }
  ff.stdin.end();
  await ffDone;
  const sec = ((Date.now() - tStart) / 1000).toFixed(1);
  console.log(`\n✅ 完成 [${shot.name}] (${sec}s) -> ${seqDir}`);
  return seqDir;
}

async function main() {
  const args = process.argv.slice(2);
  let outDirArg = '';
  let onlyArg = '';
  let maxFrames = 0;
  let pathArg = '';
  const overrides = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out-dir' && args[i + 1]) { outDirArg = args[++i]; continue; }
    if (args[i] === '--only' && args[i + 1]) { onlyArg = args[++i]; continue; }
    if (args[i] === '--max-frames' && args[i + 1]) { maxFrames = Number(args[++i]); continue; }
    if (args[i] === '--horizon' && args[i + 1]) { overrides.horizonYRatio = Number(args[++i]); continue; }
    if (args[i] === '--azimuth' && args[i + 1]) { overrides.lightAzimuthDeg = Number(args[++i]); continue; }
    if (args[i] === '--azimuth2' && args[i + 1]) { overrides.lightAzimuth2Deg = Number(args[++i]); continue; }
    if (args[i] === '--elevation' && args[i + 1]) { overrides.lightElevationDeg = Number(args[++i]); continue; }
    if (args[i] === '--softness' && args[i + 1]) { overrides.shadowSoftness = Number(args[++i]); continue; }
    if (args[i] === '--strength' && args[i + 1]) { overrides.shadowStrength = Number(args[++i]); continue; }
    if (args[i] === '--fade' && args[i + 1]) { overrides.distanceFade = Number(args[++i]); continue; }
    if (!args[i].startsWith('--') && !pathArg) { pathArg = args[i]; }
  }

  console.log('==================================================================');
  console.log('  [零K帧] 自动追脚 + 真3D透视落地阴影通道生成器 (Nuke 16-bit PNG)');
  console.log('==================================================================');
  ensureFfmpeg();

  const cfg = { ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')), ...overrides };
  let inputDir = pathArg.trim().replace(/^"|"$/g, '');
  if (!inputDir) {
    inputDir = (await ask('请把抠像 PNG 序列文件夹（或包含11个镜头的总目录）拖到这里按回车: ')).replace(/^"|"$/g, '');
  }
  if (!inputDir || !fs.existsSync(inputDir)) throw new Error(`文件夹不存在: ${inputDir}`);

  let shots = discoverPngShots(inputDir, cfg.excludeDirs || ['temp', 'TEMP']);
  if (onlyArg) {
    const allow = new Set(onlyArg.split(',').map((s) => s.trim().toLowerCase()));
    shots = shots.filter((s) => allow.has(s.name.toLowerCase()));
  }
  if (shots.length === 0) {
    console.log('未找到 PNG 序列。');
    process.exit(0);
  }

  const outRoot = outDirArg ? outDirArg.trim().replace(/^"|"$/g, '') : path.join(inputDir, '_05_Nuke_3D阴影通道_16bitPNG');
  fs.mkdirSync(outRoot, { recursive: true });
  console.log(`参数: 地平线=${cfg.horizonYRatio} | 投影方位=${cfg.lightAzimuthDeg}° | 高度角=${cfg.lightElevationDeg}° | 柔化=${cfg.shadowSoftness}`);
  console.log(`输出目录: ${outRoot}`);

  for (const shot of shots) {
    await processShot(shot, outRoot, cfg, maxFrames);
  }
  console.log('\n🎉 全部 3D 透视阴影通道生成完毕！在 Nuke 里用它做 Grade 的 mask 压暗背景 BG 即可！');
}

main().catch((err) => {
  console.error(`\n[错误] ${err.message}`);
  process.exit(1);
});
