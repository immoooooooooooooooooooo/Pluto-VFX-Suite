import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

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

function blur2D(src, out, tmp, w, h, r, passes = 2) {
  out.set(src);
  const rad = Math.max(0, Math.round(r));
  if (rad === 0) return;
  for (let p = 0; p < passes; p++) {
    boxBlurH(out, tmp, w, h, rad);
    boxBlurV(tmp, out, w, h, rad);
  }
}

function erodeMask(src, dst, tmp, w, h, r) {
  // Fast separable min filter (horizontal then vertical)
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 1.0;
      const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
      for (let k = x0; k <= x1; k++) {
        const v = src[row + k];
        if (v < m) m = v;
      }
      tmp[row + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 1.0;
      const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
      for (let k = y0; k <= y1; k++) {
        const v = tmp[k * w + x];
        if (v < m) m = v;
      }
      dst[y * w + x] = m;
    }
  }
}

function escapeConcat(p) {
  return p.replace(/\\/g, '/').replace(/'/g, "'\\''");
}

function findPngFilesInDir(d) {
  let files = fs.readdirSync(d).filter((f) => f.toLowerCase().endsWith('.png'));
  let dir = d;
  if (files.length === 0) {
    for (const sub of fs.readdirSync(d, { withFileTypes: true })) {
      if (!sub.isDirectory() || sub.name.startsWith('_')) continue;
      const sd = path.join(d, sub.name);
      const sf = fs.readdirSync(sd).filter((f) => f.toLowerCase().endsWith('.png'));
      if (sf.length > 0) { dir = sd; files = sf; break; }
    }
  }
  return files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => path.join(dir, f));
}

function findPngFiles(fgRoot, shot) {
  return findPngFilesInDir(path.join(fgRoot, shot));
}

function probeVideo(movPath) {
  const out = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,nb_frames',
    '-of', 'csv=p=0', movPath,
  ], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  const [w, h, nb] = out.split(',').map(Number);
  return { w, h, nb };
}

async function enhanceShot(shot, passDir, fgRoot, outDir, opts) {
  const inMov = opts.inMovPath || path.join(passDir, `${shot}_normal.mov`);
  const outMov = opts.outMovPath || path.join(outDir, `${shot}_normal_sharp.mov`);
  const pngs = opts.fgDirPath ? findPngFilesInDir(opts.fgDirPath) : findPngFiles(fgRoot, shot);
  const { w: rawW, h: rawH, nb } = probeVideo(inMov);
  const w = Math.max(rawW, 1080);
  const h = Math.max(rawH, 1920);
  const frameCount = Math.min(pngs.length, nb || pngs.length);
  const N = w * h;

  console.log(`\n▶ [${shot}] ${frameCount} 帧 | 输入 ${rawW}x${rawH} -> 输出 ${w}x${h} | normSharpen=${opts.normSharpen}, bumpGain=${opts.bumpGain}`);
  const t0 = Date.now();

  // Build concat list for FG PNGs
  const tmpList = path.join(outDir, `_tmp_fg_${shot}.txt`);
  const lines = [];
  for (let i = 0; i < frameCount; i++) {
    lines.push(`file '${escapeConcat(pngs[i])}'`);
    lines.push('duration 0.04');
  }
  fs.writeFileSync(tmpList, lines.join('\n'), 'utf8');

  // Spawn 2 decoders (Normal rgb48le scaled cleanly to w x h + FG rgba) and 1 encoder (ProRes 4444 10-bit)
  const decNmArgs = ['-v', 'error', '-i', inMov];
  if (rawW !== w || rawH !== h) {
    decNmArgs.push('-vf', `scale=${w}:${h}:flags=lanczos`);
  }
  decNmArgs.push('-frames:v', String(frameCount), '-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-');
  const decNm = spawn('ffmpeg', decNmArgs, { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });

  const decFg = spawn('ffmpeg', [
    '-v', 'error', '-f', 'concat', '-safe', '0', '-i', tmpList,
    '-vf', `scale=${w}:${h}:flags=area,format=rgba`,
    '-frames:v', String(frameCount),
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-',
  ], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });

  const encOut = spawn('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', `${w}x${h}`, '-r', '25', '-i', '-',
    '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv444p10le',
    outMov,
  ], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true });

  const nmFrameBytes = N * 6; // rgb48le = 6 bytes/px
  const fgFrameBytes = N * 4; // rgba = 4 bytes/px

  function makeFrameReader(stream, bytesPerFrame) {
    let chunks = [];
    let total = 0;
    let ended = false;
    let errObj = null;
    let waiter = null;

    stream.on('data', (chunk) => {
      chunks.push(chunk);
      total += chunk.length;
      if (waiter && total >= bytesPerFrame) {
        const wFn = waiter; waiter = null; wFn();
      }
    });
    stream.on('end', () => {
      ended = true;
      if (waiter) { const wFn = waiter; waiter = null; wFn(); }
    });
    stream.on('error', (e) => {
      errObj = e;
      if (waiter) { const wFn = waiter; waiter = null; wFn(); }
    });

    return async function nextFrame() {
      while (total < bytesPerFrame && !ended && !errObj) {
        await new Promise((r) => { waiter = r; });
      }
      if (errObj) throw errObj;
      if (total < bytesPerFrame) return null;
      const merged = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
      const frame = merged.subarray(0, bytesPerFrame);
      const rest = merged.subarray(bytesPerFrame);
      chunks = rest.length > 0 ? [rest] : [];
      total = rest.length;
      return frame;
    };
  }

  const readNm = makeFrameReader(decNm.stdout, nmFrameBytes);
  const readFg = makeFrameReader(decFg.stdout, fgFrameBytes);
  const encDone = new Promise((resolve, reject) => {
    encOut.on('error', reject);
    encOut.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`encoder exit ${code}`))));
  });

  // Reusable scratch buffers (zero GC pressure!)
  const nxArr = new Float32Array(N);
  const nyArr = new Float32Array(N);
  const nzArr = new Float32Array(N);
  const bxArr = new Float32Array(N);
  const byArr = new Float32Array(N);
  const alphaRaw = new Float32Array(N);
  const alphaInner = new Float32Array(N);
  const lumaRaw = new Float32Array(N);
  const lumaFine = new Float32Array(N);
  const lumaBroad = new Float32Array(N);
  const tmpBuf = new Float32Array(N);
  const outBuf = Buffer.allocUnsafe(nmFrameBytes);

  const normSharpen = opts.normSharpen;
  const bumpGain = opts.bumpGain;
  const logoCap = opts.logoCap;
  let beforeGradTotal = 0, afterGradTotal = 0, measuredFrames = 0;

  for (let t = 0; t < frameCount; t++) {
    const nmRaw = await readNm();
    const fgRaw = await readFg();
    if (!nmRaw || !fgRaw) break;

    const nmU16 = new Uint16Array(nmRaw.buffer, nmRaw.byteOffset, N * 3);
    const outU16 = new Uint16Array(outBuf.buffer, outBuf.byteOffset, N * 3);

    for (let i = 0; i < N; i++) {
      nxArr[i] = (nmU16[i * 3] / 65535.0) * 2.0 - 1.0;
      nyArr[i] = (nmU16[i * 3 + 1] / 65535.0) * 2.0 - 1.0;
      nzArr[i] = (nmU16[i * 3 + 2] / 65535.0) * 2.0 - 1.0;

      const a8 = fgRaw[i * 4 + 3];
      const aNorm = Math.min(1.0, Math.max(0.0, (a8 - 18) / 220.0));
      alphaRaw[i] = aNorm;

      if (aNorm > 0.05) {
        // Safe unpremult luminance + gentle Log fold lift
        const invA = a8 > 25 ? (255.0 / a8) : 1.0;
        const r = Math.min(1.0, (fgRaw[i * 4] / 255.0) * invA);
        const g = Math.min(1.0, (fgRaw[i * 4 + 1] / 255.0) * invA);
        const b = Math.min(1.0, (fgRaw[i * 4 + 2] / 255.0) * invA);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const lifted = Math.min(1.0, Math.max(0.0, (lum - 0.02) / 0.85));
        lumaRaw[i] = Math.pow(lifted, 0.78);
      } else {
        lumaRaw[i] = 0.0;
      }
    }

    // Eroded + softened interior mask (no edge haloing!)
    erodeMask(alphaRaw, alphaInner, tmpBuf, w, h, 4);
    blur2D(alphaInner, alphaRaw, tmpBuf, w, h, 3, 1); // reuse alphaRaw as final soft interior mask!

    // Stage 1: Normal tangent-space low-pass for high-pass sharpening
    blur2D(nxArr, bxArr, tmpBuf, w, h, 14, 2);
    blur2D(nyArr, byArr, tmpBuf, w, h, 14, 2);

    // Stage 2: Denoised band-pass FG cloth folds
    blur2D(lumaRaw, lumaFine, tmpBuf, w, h, 2, 2);
    blur2D(lumaFine, lumaBroad, tmpBuf, w, h, 16, 2);

    // Combine Stage 1 + Stage 2 + exact 3D unit-vector re-normalization
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const yUp = y > 0 ? y - 1 : 0;
      const yDn = y + 1 < h ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        const m = alphaRaw[i];
        if (m < 0.002) {
          // Keep background normal 100% untouched
          outU16[i * 3] = nmU16[i * 3];
          outU16[i * 3 + 1] = nmU16[i * 3 + 1];
          outU16[i * 3 + 2] = nmU16[i * 3 + 2];
          continue;
        }

        const xL = x > 0 ? x - 1 : 0;
        const xR = x + 1 < w ? x + 1 : w - 1;

        // Band-pass cloth height gradients (top-down image coords: nx_bump = -gx, ny_bump = +gy)
        const hL = lumaFine[row + xL] - lumaBroad[row + xL];
        const hR = lumaFine[row + xR] - lumaBroad[row + xR];
        const hU = lumaFine[yUp * w + x] - lumaBroad[yUp * w + x];
        const hD = lumaFine[yDn * w + x] - lumaBroad[yDn * w + x];

        const gx = (hR - hL) * 0.5;
        const gy = (hD - hU) * 0.5;
        const gMag = Math.hypot(gx, gy);
        const softCap = gMag > 1e-6 ? (logoCap / (gMag + logoCap)) : 1.0;

        const bumpX = -gx * bumpGain * softCap;
        const bumpY = +gy * bumpGain * softCap;

        let nx = nxArr[i] + m * (normSharpen * (nxArr[i] - bxArr[i]) + bumpX);
        let ny = nyArr[i] + m * (normSharpen * (nyArr[i] - byArr[i]) + bumpY);
        let nz = nzArr[i];

        if (nx > 0.98) nx = 0.98; else if (nx < -0.98) nx = -0.98;
        if (ny > 0.98) ny = 0.98; else if (ny < -0.98) ny = -0.98;
        if (nz < 0.12) nz = 0.12;

        const invLen = 1.0 / Math.hypot(nx, ny, nz);
        outU16[i * 3] = Math.round(((nx * invLen) * 0.5 + 0.5) * 65535.0);
        outU16[i * 3 + 1] = Math.round(((ny * invLen) * 0.5 + 0.5) * 65535.0);
        outU16[i * 3 + 2] = Math.round(((nz * invLen) * 0.5 + 0.5) * 65535.0);
      }
    }

    // Measure sharpness gain on middle frame
    if (t === Math.floor(frameCount / 2)) {
      let bSum = 0, aSum = 0, cnt = 0;
      for (let y = 4; y < h - 4; y += 2) {
        for (let x = 4; x < w - 4; x += 2) {
          const i = y * w + x;
          if (alphaRaw[i] < 0.9) continue;
          cnt++;
          const brx = (nmU16[(i + 2) * 3] - nmU16[(i - 2) * 3]) / 257.0;
          const bgx = (nmU16[(i + 2) * 3 + 1] - nmU16[(i - 2) * 3 + 1]) / 257.0;
          const bry = (nmU16[(i + 2 * w) * 3] - nmU16[(i - 2 * w) * 3]) / 257.0;
          const bgy = (nmU16[(i + 2 * w) * 3 + 1] - nmU16[(i - 2 * w) * 3 + 1]) / 257.0;
          bSum += Math.hypot(brx, bgx, bry, bgy);

          const arx = (outU16[(i + 2) * 3] - outU16[(i - 2) * 3]) / 257.0;
          const agx = (outU16[(i + 2) * 3 + 1] - outU16[(i - 2) * 3 + 1]) / 257.0;
          const ary = (outU16[(i + 2 * w) * 3] - outU16[(i - 2 * w) * 3]) / 257.0;
          const agy = (outU16[(i + 2 * w) * 3 + 1] - outU16[(i - 2 * w) * 3 + 1]) / 257.0;
          aSum += Math.hypot(arx, agx, ary, agy);
        }
      }
      if (cnt > 0) {
        beforeGradTotal = bSum / cnt;
        afterGradTotal = aSum / cnt;
        measuredFrames = 1;
      }
    }

    const ok = encOut.stdin.write(Buffer.from(outBuf));
    if (!ok) await new Promise((r) => encOut.stdin.once('drain', r));
    if ((t + 1) % 10 === 0 || t === frameCount - 1) {
      process.stdout.write(`\r  - 进度: ${t + 1}/${frameCount} 帧`);
    }
  }

  encOut.stdin.end();
  await encDone;
  if (fs.existsSync(tmpList)) fs.unlinkSync(tmpList);

  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  const mb = (fs.statSync(outMov).size / (1024 * 1024)).toFixed(1);
  const gainStr = measuredFrames ? ` | 纹理锐度 ${beforeGradTotal.toFixed(1)} -> ${afterGradTotal.toFixed(1)} (+${Math.round(((afterGradTotal / beforeGradTotal) - 1) * 100)}%)` : '';
  console.log(`\n✅ 完成 ${path.basename(outMov)} (${mb} MB, ${sec}s${gainStr})`);
}

async function main() {
  const args = process.argv.slice(2);
  let normalArg = '', fgArg = '', outArg = '';
  let sharpenVal = 1.0, bumpVal = 11.0, logoCapVal = 0.04;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--normal' && args[i + 1]) { normalArg = args[++i]; continue; }
    if (args[i] === '--fg' && args[i + 1]) { fgArg = args[++i]; continue; }
    if (args[i] === '--out' && args[i + 1]) { outArg = args[++i]; continue; }
    if (args[i] === '--sharpen' && args[i + 1]) { sharpenVal = Number(args[++i]); continue; }
    if (args[i] === '--bump' && args[i + 1]) { bumpVal = Number(args[++i]); continue; }
    if (args[i] === '--logocap' && args[i + 1]) { logoCapVal = Number(args[++i]); continue; }
  }

  console.log('==================================================================');
  console.log('  3D 法线纹理增强器 (Tangent Unsharp + 4K实拍衣褶Bump融合 · 真10-bit ProRes)');
  console.log('==================================================================');

  if (normalArg && fgArg) {
    if (!fs.existsSync(normalArg)) throw new Error(`找不到法线视频: ${normalArg}`);
    if (!fs.existsSync(fgArg)) throw new Error(`找不到前景目录: ${fgArg}`);
    const normDir = path.dirname(normalArg);
    const stem = path.basename(normalArg, path.extname(normalArg));
    const finalOut = outArg || path.join(normDir, `${stem}_sharp.mov`);
    await enhanceShot(stem, normDir, fgArg, path.dirname(finalOut), {
      inMovPath: normalArg,
      fgDirPath: fgArg,
      outMovPath: finalOut,
      normSharpen: sharpenVal,
      bumpGain: bumpVal,
      logoCap: logoCapVal,
    });
    console.log('\n🎉 法线细节增强完成！');
    return;
  }

  const passDir = (process.env.VFX_PASS_DIR || '').trim();
  const fgRoot = (process.env.VFX_FG_ROOT || '').trim();
  if (!passDir || !fgRoot) {
    console.log('用法: node enhance_normal_detail.mjs --normal <in_normal.mov> --fg <fg_png_dir> [--out <out_sharp.mov>] [--sharpen 0.9] [--bump 10] [--logo-cap 0.04]');
    console.log('或设置环境变量 VFX_PASS_DIR 与 VFX_FG_ROOT 进行批量处理。');
    return;
  }
  const outDir = passDir; // Output brand-new *_normal_sharp.mov directly alongside originals (zero overwrite!)

  const jobs = [
    { shot: 'sc08',  normSharpen: 1.25, bumpGain: 14.0, logoCap: 0.040 },
    { shot: 'sc07',  normSharpen: 1.05, bumpGain: 12.0, logoCap: 0.040 },
    { shot: 'sc013', normSharpen: 1.05, bumpGain: 12.0, logoCap: 0.040 },
    { shot: 'sc04',  normSharpen: 0.85, bumpGain: 9.5,  logoCap: 0.035 },
    { shot: 'sc011', normSharpen: 0.85, bumpGain: 9.5,  logoCap: 0.035 },
    { shot: 'sc06',  normSharpen: 0.85, bumpGain: 9.5,  logoCap: 0.035 },
    { shot: 'sc010',   normSharpen: 0.85, bumpGain: 9.5,  logoCap: 0.035 },
    { shot: 'sc013-1', normSharpen: 1.05, bumpGain: 12.0, logoCap: 0.040 },
  ];

  const onlyArg = process.argv[2] || '';
  const filtered = onlyArg
    ? onlyArg.split(',').map((s) => jobs.find((j) => j.shot === s) || { shot: s, normSharpen: 1.0, bumpGain: 11.0, logoCap: 0.040 })
    : jobs;

  for (const job of filtered) {
    await enhanceShot(job.shot, passDir, fgRoot, outDir, job);
  }
  console.log('\n🎉 全部增强版 Normal (*_normal_sharp.mov) 已输出完成！');
}

main().catch((e) => {
  console.error(`\n[错误] ${e.message}`);
  process.exit(1);
});
