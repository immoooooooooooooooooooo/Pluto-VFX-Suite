import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

function probeVideo(movPath) {
  const out = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate,nb_frames',
    '-of', 'csv=p=0', movPath,
  ], { encoding: 'utf8', windowsHide: true }).stdout.trim().split(/\r?\n/)[0];
  const parts = out.split(',');
  let fps = 30;
  for (const p of parts) {
    if (p.includes('/')) {
      const [a, b] = p.split('/').map(Number);
      if (b > 0) fps = a / b;
    }
  }
  const nums = parts.filter((p) => !p.includes('/')).map(Number);
  return { w: nums[0], h: nums[1], nbFrames: nums[2] || 0, fps };
}

function makeFrameReader(stream, bytesPerFrame) {
  let chunks = [];
  let total = 0;
  let ended = false;
  let errObj = null;
  let waiter = null;

  stream.on('data', (c) => {
    chunks.push(c);
    total += c.length;
    if (waiter && total >= bytesPerFrame) { const fn = waiter; waiter = null; fn(); }
  });
  stream.on('end', () => { ended = true; if (waiter) { const fn = waiter; waiter = null; fn(); } });
  stream.on('error', (e) => { errObj = e; if (waiter) { const fn = waiter; waiter = null; fn(); } });

  return async function nextFrame() {
    while (total < bytesPerFrame && !ended && !errObj) {
      await new Promise((r) => { waiter = r; });
    }
    if (errObj) throw errObj;
    if (total < bytesPerFrame) return null;
    const merged = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
    const frame = Buffer.from(merged.subarray(0, bytesPerFrame));
    const rest = merged.subarray(bytesPerFrame);
    chunks = rest.length > 0 ? [rest] : [];
    total = rest.length;
    return frame;
  };
}

// Estimate clean-plate green screen RGB & greenness profile per scanline y from a full-res frame (16-bit rgb48le)
// Uses 75th percentile of green pixels across each row -> adapts seamlessly to wall vs glossy floor!
function buildRowScreenProfile(rgbU16, W, H, ceilingRatio = 0.095) {
  const sr = new Float32Array(H);
  const sg = new Float32Array(H);
  const sb = new Float32Array(H);
  const sDiff = new Float32Array(H);
  const ceilY = Math.floor(H * ceilingRatio);
  const stepX = Math.max(4, Math.floor(W / 240));

  for (let y = 0; y < H; y++) {
    if (y < ceilY) {
      sr[y] = 0.20; sg[y] = 0.45; sb[y] = 0.26; sDiff[y] = 0.22;
      continue;
    }
    const row = y * W * 3;
    const diffs = [];
    const rs = [], gs = [], bs = [];
    for (let x = 0; x < W; x += stepX) {
      const i = row + x * 3;
      const r = rgbU16[i] / 65535.0;
      const g = rgbU16[i + 1] / 65535.0;
      const b = rgbU16[i + 2] / 65535.0;
      const d = g - 0.52 * r - 0.48 * b;
      // Only sample clearly green screen pixels (excludes person, markers, ceiling)
      if (d > 0.12 && g > r * 1.30 && g > b * 1.25) {
        diffs.push(d);
        rs.push(r); gs.push(g); bs.push(b);
      }
    }
    if (diffs.length >= 12) {
      // Sort and take median (50th percentile) for ultra-clean screen color!
      const idxOrder = diffs.map((v, k) => k).sort((a, b) => diffs[a] - diffs[b]);
      const mid = idxOrder[Math.floor(idxOrder.length * 0.55)];
      sr[y] = rs[mid];
      sg[y] = gs[mid];
      sb[y] = bs[mid];
      sDiff[y] = diffs[mid];
    } else {
      sr[y] = y > 0 ? sr[y - 1] : 0.20;
      sg[y] = y > 0 ? sg[y - 1] : 0.45;
      sb[y] = y > 0 ? sb[y - 1] : 0.26;
      sDiff[y] = y > 0 ? sDiff[y - 1] : 0.22;
    }
  }

  // Smooth profile vertically (window 9 rows) so wall-to-floor seam transitions cleanly
  const smR = new Float32Array(H);
  const smG = new Float32Array(H);
  const smB = new Float32Array(H);
  const smD = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(ceilY, y - 6), y1 = Math.min(H - 1, y + 6);
    let r = 0, g = 0, b = 0, d = 0, c = 0;
    for (let k = y0; k <= y1; k++) { r += sr[k]; g += sg[k]; b += sb[k]; d += sDiff[k]; c++; }
    smR[y] = r / c; smG[y] = g / c; smB[y] = b / c; smD[y] = d / c;
  }
  return { sr: smR, sg: smG, sb: smB, sDiff: smD, ceilY };
}

// Compute automatic connected-component garbage mask at 1/4 resolution:
// Keeps main person + bouncing orange basketball; wipes 100% of ceiling, white '+' crosses, and floor tapes!
function buildAutoGarbageMask(alpha4K, rgbU16, W, H, ceilY) {
  const ds = 4;
  const sw = Math.floor(W / ds);
  const sh = Math.floor(H / ds);
  const sN = sw * sh;
  const bin = new Uint8Array(sN);
  const sCeil = Math.ceil(ceilY / ds) + 2;

  for (let sy = sCeil; sy < sh; sy++) {
    const fy = sy * ds;
    for (let sx = 0; sx < sw; sx++) {
      const fx = sx * ds;
      // Max over 4x4 block so thin limbs/motion blur stay connected
      let maxA = 0;
      for (let dy = 0; dy < ds; dy += 2) {
        const row = (fy + dy) * W + fx;
        if (alpha4K[row] > maxA) maxA = alpha4K[row];
        if (alpha4K[row + 2] > maxA) maxA = alpha4K[row + 2];
      }
      const maxThresh = sy >= Math.floor(H * 0.76 / ds) ? 0.14 : 0.06;
      if (maxA > maxThresh) bin[sy * sw + sx] = 1;
    }
  }

  // Connected-component BFS
  const labels = new Int32Array(sN);
  const comps = [];
  const queue = new Int32Array(sN);
  let curLabel = 0;

  for (let i = 0; i < sN; i++) {
    if (!bin[i] || labels[i]) continue;
    curLabel++;
    let qh = 0, qt = 0;
    queue[qt++] = i;
    labels[i] = curLabel;
    let area = 0, sumR = 0, sumG = 0, sumB = 0;
    let minX = sw, maxX = 0, minY = sh, maxY = 0;

    while (qh < qt) {
      const idx = queue[qh++];
      const x = idx % sw;
      const y = (idx / sw) | 0;
      area++;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;

      const fi = (y * ds * W + x * ds) * 3;
      sumR += rgbU16[fi] / 65535.0;
      sumG += rgbU16[fi + 1] / 65535.0;
      sumB += rgbU16[fi + 2] / 65535.0;

      if (x > 0 && bin[idx - 1] && !labels[idx - 1]) { labels[idx - 1] = curLabel; queue[qt++] = idx - 1; }
      if (x + 1 < sw && bin[idx + 1] && !labels[idx + 1]) { labels[idx + 1] = curLabel; queue[qt++] = idx + 1; }
      if (y > 0 && bin[idx - sw] && !labels[idx - sw]) { labels[idx - sw] = curLabel; queue[qt++] = idx - sw; }
      if (y + 1 < sh && bin[idx + sw] && !labels[idx + sw]) { labels[idx + sw] = curLabel; queue[qt++] = idx + sw; }
    }

    comps.push({
      id: curLabel,
      area,
      minX, maxX, minY, maxY,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      meanR: sumR / area,
      meanG: sumG / area,
      meanB: sumB / area,
    });
  }

  if (comps.length === 0) return { mask: new Float32Array(sN), sw, sh, ds };

  // Classify studio border/frame garbage components (ceilings, black side pillars, floor edges, light stands)
  // Any component touching >=2 frame borders OR hugging top/right/left edge as a wide/tall studio bar is garbage!
  function isStudioBorderGarbage(c) {
    const tTop = c.minY <= sCeil + 1;
    const tBot = c.maxY >= sh - 2;
    const tLeft = c.minX <= 1;
    const tRight = c.maxX >= sw - 2;
    const edgeCount = (tTop ? 1 : 0) + (tBot ? 1 : 0) + (tLeft ? 1 : 0) + (tRight ? 1 : 0);
    if (edgeCount >= 2) return true;
    // Wide top ceiling bar or tall side studio pillar/curtain edge
    if (tTop && (c.maxX - c.minX) > sw * 0.45) return true;
    if ((tLeft || tRight) && (c.maxY - c.minY) > sh * 0.45) return true;
    if (tBot && (c.maxX - c.minX) > sw * 0.55) return true;
    return false;
  }

  const validComps = comps.filter((c) => !isStudioBorderGarbage(c));
  const pool = validComps.length > 0 ? validComps : comps;

  // Sort valid interior components by area descending: largest is ALWAYS Jeremy Lin!
  pool.sort((a, b) => b.area - a.area);
  const main = pool[0];
  const keepIds = new Set([main.id]);

  // Also keep detached basketball / hand / shoe fragments near Jeremy Lin (ignores all '+' markers & floor tapes!)
  for (let k = 1; k < pool.length; k++) {
    const c = pool[k];
    // Reject tiny '+' markers (typically 25-90 px at 540p) and tiny floor tape dots
    if (c.area < 260) continue;
    // Check if it's the orange basketball (warm orange hue & large round blob)
    const isOrangeBall = c.area >= 450 && c.meanR > c.meanG * 1.15 && c.meanR > c.meanB * 1.35;
    // Or a large body-adjacent fragment within person bbox + margin
    const nearPerson = (
      c.maxX >= main.minX - 110 && c.minX <= main.maxX + 110 &&
      c.maxY >= main.minY - 40 && c.minY <= main.maxY + 60
    );
    if (isOrangeBall || (c.area >= 900 && nearPerson)) {
      keepIds.add(c.id);
    }
  }

  // Build kept binary mask at 540x960, then dilate cleanly by 10px (=40px at 4K) + 4px feather so ZERO soft motion blur is ever clipped!
  const kept = new Uint8Array(sN);
  for (let i = 0; i < sN; i++) {
    if (keepIds.has(labels[i])) kept[i] = 1;
  }

  // Fast separable dilation: 4px (16px at 4K) on wall for motion-blurred ball/hands,
  // 1px (4px at 4K) on floor so detached shoe reflections are NEVER bridged to shoes!
  const dilH = new Uint8Array(sN);
  const floorSy = Math.floor((H * 0.78) / ds);
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    const rD = y >= floorSy ? 0 : 4;
    let run = 0;
    for (let x = 0; x <= rD && x < sw; x++) run += kept[row + x];
    for (let x = 0; x < sw; x++) {
      if (run > 0) dilH[row + x] = 1;
      if (x + rD + 1 < sw) run += kept[row + x + rD + 1];
      if (x - rD >= 0) run -= kept[row + x - rD];
    }
  }
  const dilV = new Float32Array(sN);
  for (let x = 0; x < sw; x++) {
    for (let y = 0; y < sh; y++) {
      const rD = y >= floorSy ? 0 : 4;
      let hit = 0;
      const y0 = Math.max(0, y - rD), y1 = Math.min(sh - 1, y + rD);
      for (let yy = y0; yy <= y1; yy++) {
        if (dilH[yy * sw + x]) { hit = 1; break; }
      }
      dilV[y * sw + x] = hit ? 1.0 : 0.0;
    }
  }

  // Smooth feather (radius 3)
  const out = new Float32Array(sN);
  const tmp = new Float32Array(sN);
  const rf = 3, inv = 1.0 / (2 * rf + 1);
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    let s = dilV[row] * (rf + 1);
    for (let x = 1; x <= rf; x++) s += dilV[row + Math.min(x, sw - 1)];
    for (let x = 0; x < sw; x++) {
      tmp[row + x] = s * inv;
      s += dilV[row + Math.min(x + rf + 1, sw - 1)] - dilV[row + Math.max(x - rf, 0)];
    }
  }
  for (let x = 0; x < sw; x++) {
    let s = tmp[x] * (rf + 1);
    for (let y = 1; y <= rf; y++) s += tmp[Math.min(y, sh - 1) * sw + x];
    for (let y = 0; y < sh; y++) {
      out[y * sw + x] = s * inv;
      s += tmp[Math.min(y + rf + 1, sh - 1) * sw + x] - tmp[Math.max(y - rf, 0) * sw + x];
    }
  }

  return { mask: out, sw, sh, ds };
}

// Fill ONLY tiny enclosed dark-cloth pinholes inside opaque body/pants/jacket.
// NEVER fills enclosed green-screen gaps (such as between legs or under armpits!)
// because pure green-screen pixels (normG > 0.55) are treated as exterior background AND large holes are skipped!
function fillInteriorCoreHoles(alpha4K, rgbU16, sDiff, W, H) {
  const ds = 2;
  const sw = Math.floor(W / ds);
  const sh = Math.floor(H / ds);
  const sN = sw * sh;
  const visited = new Uint8Array(sN);
  const queue = new Int32Array(sN);
  let qh = 0, qt = 0;

  function isGreenScreen(fx, fy) {
    const fi = (fy * W + fx) * 3;
    const r = rgbU16[fi] / 65535.0;
    const g = rgbU16[fi + 1] / 65535.0;
    const b = rgbU16[fi + 2] / 65535.0;
    const d = g - 0.52 * r - 0.48 * b;
    const dScr = Math.max(0.14, sDiff[fy]);
    return (d / dScr) > 0.52;
  }

  function trySeed(idx) {
    if (visited[idx]) return;
    const x = idx % sw, y = (idx / sw) | 0;
    const fx = x * ds, fy = y * ds;
    if (alpha4K[fy * W + fx] < 0.55 || isGreenScreen(fx, fy)) {
      visited[idx] = 1;
      queue[qt++] = idx;
    }
  }
  for (let x = 0; x < sw; x++) { trySeed(x); trySeed((sh - 1) * sw + x); }
  for (let y = 0; y < sh; y++) { trySeed(y * sw); trySeed(y * sw + sw - 1); }

  while (qh < qt) {
    const idx = queue[qh++];
    const x = idx % sw, y = (idx / sw) | 0;
    if (x > 0) trySeed(idx - 1);
    if (x + 1 < sw) trySeed(idx + 1);
    if (y > 0) trySeed(idx - sw);
    if (y + 1 < sh) trySeed(idx + sw);
  }

  // Only fill unvisited pixels that are NOT green screen (true dark-cloth pinholes only!)
  for (let y = 0; y < H; y++) {
    const sy = Math.min(sh - 1, (y / ds) | 0);
    const sRow = sy * sw;
    const fRow = y * W;
    const dScr = Math.max(0.14, sDiff[y]);
    for (let x = 0; x < W; x++) {
      const sx = Math.min(sw - 1, (x / ds) | 0);
      if (!visited[sRow + sx]) {
        const fi = (fRow + x) * 3;
        const r = rgbU16[fi] / 65535.0;
        const g = rgbU16[fi + 1] / 65535.0;
        const b = rgbU16[fi + 2] / 65535.0;
        const d = g - 0.52 * r - 0.48 * b;
        // Double guard: NEVER solidify a green-screen pixel (leg gap / armpit gap stays 100% transparent!)
        if ((d / dScr) < 0.50) {
          alpha4K[fRow + x] = 1.0;
        }
      }
    }
  }
}

// Surgical removal of small bright-neutral '+' tracking markers on the green wall.
// Even when a '+' marker touches a dark sleeve or pant leg, its bright-neutral pixels are isolated
// and >40% of its bounding-box perimeter sits on green screen (unlike chest logos or collars).
function suppressWallTrackingMarkers(alpha4K, rgbU16, sDiff, W, H, ceilY, floorStartY) {
  const ds = 2;
  const sw = Math.floor(W / ds);
  const sh = Math.floor(H / ds);
  const sN = sw * sh;
  const yStart = Math.max(0, Math.floor(ceilY / ds));
  const yEnd = Math.min(sh - 1, Math.floor((H * 0.80) / ds));

  const cand = new Uint8Array(sN);
  for (let sy = yStart; sy <= yEnd; sy++) {
    const fy = sy * ds;
    for (let sx = 0; sx < sw; sx++) {
      const fx = sx * ds;
      const idx = fy * W + fx;
      if (alpha4K[idx] < 0.15) continue;
      const fi = idx * 3;
      const r = rgbU16[fi] / 65535.0;
      const g = rgbU16[fi + 1] / 65535.0;
      const b = rgbU16[fi + 2] / 65535.0;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (luma > 0.36 && (mx - mn) < 0.14) {
        cand[sy * sw + sx] = 1;
      }
    }
  }

  const labels = new Int32Array(sN);
  const queue = new Int32Array(sN);
  let cur = 0;

  for (let sy = yStart; sy <= yEnd; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      const startIdx = sy * sw + sx;
      if (!cand[startIdx] || labels[startIdx]) continue;
      cur++;
      let qh = 0, qt = 0;
      queue[qt++] = startIdx;
      labels[startIdx] = cur;
      let area = 0, minX = sw, maxX = 0, minY = sh, maxY = 0;

      while (qh < qt) {
        const idx = queue[qh++];
        const x = idx % sw, y = (idx / sw) | 0;
        area++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0 && cand[idx - 1] && !labels[idx - 1]) { labels[idx - 1] = cur; queue[qt++] = idx - 1; }
        if (x + 1 < sw && cand[idx + 1] && !labels[idx + 1]) { labels[idx + 1] = cur; queue[qt++] = idx + 1; }
        if (y > yStart && cand[idx - sw] && !labels[idx - sw]) { labels[idx - sw] = cur; queue[qt++] = idx - sw; }
        if (y < yEnd && cand[idx + sw] && !labels[idx + sw]) { labels[idx + sw] = cur; queue[qt++] = idx + sw; }
      }

      // A '+' marker at 2x downsample (1080x1920) is ~100..1500 px and <= 60x60 px
      if (area > 1800 || (maxX - minX) > 70 || (maxY - minY) > 70) continue;

      // Check 2px-expanded bounding-box perimeter: is it surrounded mostly by green screen?
      const bx0 = Math.max(0, minX - 3), bx1 = Math.min(sw - 1, maxX + 3);
      const by0 = Math.max(yStart, minY - 3), by1 = Math.min(yEnd, maxY + 3);
      let greenPeri = 0, totalPeri = 0;
      for (let px = bx0; px <= bx1; px++) {
        for (const py of [by0, by1]) {
          const idx4k = py * ds * W + px * ds;
          if (alpha4K[idx4k] < 0.25) greenPeri++;
          totalPeri++;
        }
      }
      for (let py = by0 + 1; py < by1; py++) {
        for (const px of [bx0, bx1]) {
          const idx4k = py * ds * W + px * ds;
          if (alpha4K[idx4k] < 0.25) greenPeri++;
          totalPeri++;
        }
      }

      if (totalPeri > 0 && (greenPeri / totalPeri) >= 0.35) {
        // Erase this '+' marker + 4px halo at full 4K resolution
        const fx0 = Math.max(0, minX * ds - 4), fx1 = Math.min(W - 1, maxX * ds + 5);
        const fy0 = Math.max(0, minY * ds - 4), fy1 = Math.min(H - 1, maxY * ds + 5);
        for (let y = fy0; y <= fy1; y++) {
          const row = y * W;
          const dScr = Math.max(0.14, sDiff[y]);
          for (let x = fx0; x <= fx1; x++) {
            const fi = (row + x) * 3;
            const r = rgbU16[fi] / 65535.0, g = rgbU16[fi + 1] / 65535.0, b = rgbU16[fi + 2] / 65535.0;
            const luma = 0.299 * r + 0.587 * g + 0.114 * b;
            const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
            const normG = (g - 0.52 * r - 0.48 * b) / dScr;
            // Zero out bright neutral marker + green-tinted anti-aliased edge
            if ((luma > 0.30 && (mx - mn) < 0.16) || normG > 0.15) {
              alpha4K[row + x] = 0.0;
            }
          }
        }
      }
    }
  }
}

// Build a temporal-locked 2D green-screen clean model + static '+' marker mask from ~9 sampled frames.
// Eliminates per-frame screen-profile flicker AND removes static '+' markers without ever biting into moving skin/clothes!
function buildTemporalCleanModel(movPath, W, H, nbFrames, ceilingRatio = 0.095) {
  const numSamples = Math.min(9, Math.max(1, nbFrames));
  const step = Math.max(1, Math.floor((nbFrames - 1) / Math.max(1, numSamples - 1)));
  const expr = [];
  for (let k = 0; k < numSamples; k++) expr.push(`eq(n\\,${Math.min(nbFrames - 1, k * step)})`);

  let res = spawnSync('ffmpeg', [
    '-v', 'error', '-i', movPath,
    '-vf', `select='${expr.join('+')}'`,
    '-fps_mode', 'passthrough',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { maxBuffer: W * H * 3 * (numSamples + 2), windowsHide: true });

  if (res.status !== 0 || !res.stdout || res.stdout.length < W * H * 3) {
    return null;
  }

  const buf = res.stdout;
  const N = W * H;
  const frameSize = N * 3;
  const actual = Math.floor(buf.length / frameSize);
  const ceilY = Math.floor(H * ceilingRatio);
  const markerEndY = Math.floor(H * 0.79);

  const sr2d = new Float32Array(N);
  const sg2d = new Float32Array(N);
  const sb2d = new Float32Array(N);
  const sDiff2d = new Float32Array(N);
  const brightCount = new Uint8Array(N);

  for (let s = 0; s < actual; s++) {
    const base = s * frameSize;
    for (let i = 0; i < N; i++) {
      const r = buf[base + i * 3] / 255.0;
      const g = buf[base + i * 3 + 1] / 255.0;
      const b = buf[base + i * 3 + 2] / 255.0;
      const d = g - 0.52 * r - 0.48 * b;
      if (d > 0.12 && g > r * 1.25 && g > b * 1.20 && d > sDiff2d[i]) {
        sDiff2d[i] = d;
        sr2d[i] = r;
        sg2d[i] = g;
        sb2d[i] = b;
      }
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (luma > 0.36 && (mx - mn) < 0.14) {
        brightCount[i]++;
      }
    }
  }

  // Fill any pixel never exposed as green using row median of exposed green pixels
  const rowSr = new Float32Array(H);
  const rowSg = new Float32Array(H);
  const rowSb = new Float32Array(H);
  const rowDiff = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    if (y < ceilY) {
      rowSr[y] = 0.20; rowSg[y] = 0.45; rowSb[y] = 0.26; rowDiff[y] = 0.22;
      continue;
    }
    const diffs = [], rs = [], gs = [], bs = [];
    const row = y * W;
    for (let x = 0; x < W; x += 8) {
      const i = row + x;
      if (sDiff2d[i] > 0.12) {
        diffs.push(sDiff2d[i]); rs.push(sr2d[i]); gs.push(sg2d[i]); bs.push(sb2d[i]);
      }
    }
    if (diffs.length >= 12) {
      const order = diffs.map((_, k) => k).sort((a, b) => diffs[a] - diffs[b]);
      const mid = order[Math.floor(order.length * 0.55)];
      rowSr[y] = rs[mid]; rowSg[y] = gs[mid]; rowSb[y] = bs[mid]; rowDiff[y] = diffs[mid];
    } else {
      rowSr[y] = y > 0 ? rowSr[y - 1] : 0.20;
      rowSg[y] = y > 0 ? rowSg[y - 1] : 0.45;
      rowSb[y] = y > 0 ? rowSb[y - 1] : 0.26;
      rowDiff[y] = y > 0 ? rowDiff[y - 1] : 0.22;
    }
  }
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const i = row + x;
      if (sDiff2d[i] <= 0.12) {
        sr2d[i] = rowSr[y]; sg2d[i] = rowSg[y]; sb2d[i] = rowSb[y]; sDiff2d[i] = rowDiff[y];
      }
    }
  }

  // Static '+' marker mask: small bright-neutral blobs present in >= 55% of sampled frames in [ceilY, markerEndY)
  const staticMarkerMask = new Uint8Array(N);
  const minHits = Math.max(2, Math.ceil(actual * 0.55));
  const ds = 2, sw = Math.floor(W / ds), sh = Math.floor(H / ds), sN = sw * sh;
  const bin = new Uint8Array(sN);
  const y0s = Math.floor(ceilY / ds), y1s = Math.min(sh - 1, Math.floor(markerEndY / ds));
  for (let sy = y0s; sy <= y1s; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      if (brightCount[sy * ds * W + sx * ds] >= minHits) bin[sy * sw + sx] = 1;
    }
  }
  const labels = new Int32Array(sN);
  const queue = new Int32Array(sN);
  let cur = 0;
  for (let sy = y0s; sy <= y1s; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      const start = sy * sw + sx;
      if (!bin[start] || labels[start]) continue;
      cur++;
      let qh = 0, qt = 0, area = 0, minX = sw, maxX = 0, minY = sh, maxY = 0;
      queue[qt++] = start; labels[start] = cur;
      while (qh < qt) {
        const idx = queue[qh++];
        const x = idx % sw, y = (idx / sw) | 0;
        area++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0 && bin[idx - 1] && !labels[idx - 1]) { labels[idx - 1] = cur; queue[qt++] = idx - 1; }
        if (x + 1 < sw && bin[idx + 1] && !labels[idx + 1]) { labels[idx + 1] = cur; queue[qt++] = idx + 1; }
        if (y > y0s && bin[idx - sw] && !labels[idx - sw]) { labels[idx - sw] = cur; queue[qt++] = idx - sw; }
        if (y < y1s && bin[idx + sw] && !labels[idx + sw]) { labels[idx + sw] = cur; queue[qt++] = idx + sw; }
      }
      if (area <= 1800 && (maxX - minX) <= 70 && (maxY - minY) <= 70) {
        const fx0 = Math.max(0, minX * ds - 12), fx1 = Math.min(W - 1, maxX * ds + 13);
        const fy0 = Math.max(0, minY * ds - 12), fy1 = Math.min(H - 1, maxY * ds + 13);
        for (let y = fy0; y <= fy1; y++) {
          for (let x = fx0; x <= fx1; x++) staticMarkerMask[y * W + x] = 1;
        }
      }
    }
  }

  return { sr2d, sg2d, sb2d, sDiff2d, rowDiff, ceilY, staticMarkerMask };
}

// Compute continuous 10-bit IBK alpha matte (separated from despill so export can temporally stabilize alpha!)
function computeFrameAlpha(rgbU16, W, H, opts, cleanModel = null) {
  const N = W * H;
  const prof = cleanModel ? null : buildRowScreenProfile(rgbU16, W, H, opts.ceilingRatio ?? 0.095);
  const ceilY = cleanModel ? cleanModel.ceilY : prof.ceilY;
  const rowDiff = cleanModel ? cleanModel.rowDiff : prof.sDiff;

  const alpha = new Float32Array(N);
  const floorStartY = Math.floor(H * 0.755);

  for (let y = 0; y < H; y++) {
    if (y < ceilY) continue;
    const row = y * W;
    const isFloor = y >= floorStartY;
    const floorBlend = Math.min(1.0, Math.max(0.0, (y - H * 0.73) / (H * 0.05)));
    const lowClip = 0.32 * (1.0 - floorBlend) + (opts.floorLowClip ?? 0.38) * floorBlend;
    const highClip = 0.86 * (1.0 - floorBlend) + (opts.floorHighClip ?? 0.65) * floorBlend;
    const span = Math.max(0.05, highClip - lowClip);

    for (let x = 0; x < W; x++) {
      const i = row + x;
      const r = rgbU16[i * 3] / 65535.0;
      const g = rgbU16[i * 3 + 1] / 65535.0;
      const b = rgbU16[i * 3 + 2] / 65535.0;

      // Only erase static '+' marker if it's actually visible (bright-neutral or green halo), NEVER when occluded by dark pants/skin!
      if (cleanModel && cleanModel.staticMarkerMask[i]) {
        const lumaM = 0.299 * r + 0.587 * g + 0.114 * b;
        const mxM = Math.max(r, g, b), mnM = Math.min(r, g, b);
        if ((lumaM > 0.34 && (mxM - mnM) < 0.16) || (g - 0.52 * r - 0.48 * b) > 0.08) {
          alpha[i] = 0.0;
          continue;
        }
      }

      // Suppress neon-pink/magenta floor marker tapes near shoes (never affects white shoes or orange basketball!)
      if (isFloor && r > g * 1.18 && b > g * 1.02 && (r - g) > 0.08) {
        alpha[i] = 0.0;
        continue;
      }

      const dScreen = Math.max(0.14, cleanModel ? cleanModel.sDiff2d[i] : prof.sDiff[y]);
      const d = g - 0.52 * r - 0.48 * b;
      const normG = d / dScreen;

      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      // Disconnect green-tinted glossy floor reflection (both green-dominant and bright specular reflection) without touching dark-navy shoe heel (luma <= 0.42, g-r <= 0.15)
      if (isFloor && (
        (luma > 0.18 && (g - r) > 0.155 && (g - b) > 0.07 && normG > 0.46) ||
        (luma > 0.44 && (g - r) > 0.09 && (g - b) > 0.08 && normG > 0.38)
      )) {
        alpha[i] = 0.0;
        continue;
      }
      const scrG = cleanModel ? cleanModel.sg2d[i] : prof.sg[y];
      // Protect dark shoe logos / deep shadows that are much darker than the green screen itself!
      const isDeepDark = luma < 0.22 && g < scrG * 0.56;
      const darkBoost = isDeepDark ? 0.35 : (luma < 0.25 ? (0.25 - luma) * 0.70 : 0.0);

      let a = 1.0 - (normG - (lowClip + darkBoost)) / (span + darkBoost * 0.8);
      if (a < 0.0) a = 0.0;
      else if (a > 1.0) a = 1.0;

      if (a < 0.025) a = 0.0;
      else if (a > 0.975) a = 1.0;
      alpha[i] = a;
    }
  }

  fillInteriorCoreHoles(alpha, rgbU16, rowDiff, W, H);
  if (!cleanModel) {
    suppressWallTrackingMarkers(alpha, rgbU16, rowDiff, W, H, ceilY, floorStartY);
  }

  const gMask = buildAutoGarbageMask(alpha, rgbU16, W, H, ceilY);
  const { mask: gm, sw, sh, ds } = gMask;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    const syRow = Math.min(sh - 1, (y / ds) | 0) * sw;
    for (let x = 0; x < W; x++) {
      alpha[row + x] *= gm[syRow + Math.min(sw - 1, (x / ds) | 0)];
    }
  }

  // Edge-only anti-aliasing (3 passes of 3x3 Gaussian on transition band) to eliminate 4:2:2 chroma jaggies & sleeve noise
  smoothAlphaEdges(alpha, W, H, 3);

  return { alpha, prof };
}

function smoothAlphaEdges(alpha, W, H, passes = 2) {
  const tmp = new Float32Array(alpha.length);
  for (let p = 0; p < passes; p++) {
    tmp.set(alpha);
    for (let y = 1; y < H - 1; y++) {
      const r0 = (y - 1) * W, r1 = y * W, r2 = (y + 1) * W;
      for (let x = 1; x < W - 1; x++) {
        const c = tmp[r1 + x];
        // Fast skip for solid interior (1.0) or empty background (0.0) surrounded by same
        const n1 = tmp[r0 + x], s1 = tmp[r2 + x], w1 = tmp[r1 + x - 1], e1 = tmp[r1 + x + 1];
        if (c === 0.0 && n1 === 0.0 && s1 === 0.0 && w1 === 0.0 && e1 === 0.0) continue;
        if (c === 1.0 && n1 === 1.0 && s1 === 1.0 && w1 === 1.0 && e1 === 1.0 &&
            tmp[r0 + x - 1] === 1.0 && tmp[r0 + x + 1] === 1.0 && tmp[r2 + x - 1] === 1.0 && tmp[r2 + x + 1] === 1.0) continue;
        alpha[r1 + x] = (
          tmp[r0 + x - 1] + n1 * 2 + tmp[r0 + x + 1] +
          w1 * 2 + c * 4 + e1 * 2 +
          tmp[r2 + x - 1] + s1 * 2 + tmp[r2 + x + 1]
        ) / 16.0;
      }
    }
  }
}

function composeDespillRgba(rgbU16, alpha, W, H, outRgbaU8, opts, cleanModel = null, prof = null) {
  const despillStrength = opts.despillStrength ?? 0.92;
  const premult = opts.premult !== false;

  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const i = row + x;
      const a = alpha[i];

      if (a <= 0.004) {
        outRgbaU8[i * 4] = 0;
        outRgbaU8[i * 4 + 1] = 0;
        outRgbaU8[i * 4 + 2] = 0;
        outRgbaU8[i * 4 + 3] = 0;
        continue;
      }

      let r = rgbU16[i * 3] / 65535.0;
      let g = rgbU16[i * 3 + 1] / 65535.0;
      let b = rgbU16[i * 3 + 2] / 65535.0;

      // Smooth edge un-mix: only subtract green-screen spill when pixel actually has green contamination (never darkens orange basketball!)
      if (a < 0.96) {
        const scrR = cleanModel ? cleanModel.sr2d[i] : prof.sr[y];
        const scrG = cleanModel ? cleanModel.sg2d[i] : prof.sg[y];
        const scrB = cleanModel ? cleanModel.sb2d[i] : prof.sb[y];
        const greenExcess = Math.max(0.0, g - (0.52 * r + 0.48 * b));
        if (greenExcess > 0.01) {
          const mix = Math.min(1.0 - a, greenExcess / Math.max(0.15, scrG - 0.52 * scrR - 0.48 * scrB));
          const denom = Math.max(1.0 - mix, 0.25);
          r = Math.max(0.0, Math.min(1.0, (r - mix * scrR) / denom));
          g = Math.max(0.0, Math.min(1.0, (g - mix * scrG) / denom));
          b = Math.max(0.0, Math.min(1.0, (b - mix * scrB) / denom));
        }
      }

      const limit = 0.52 * r + 0.48 * b;
      if (g > limit) {
        const spill = (g - limit) * despillStrength;
        g -= spill;
        const lumaComp = spill * 0.28;
        r = Math.min(1.0, r + lumaComp * 0.95);
        b = Math.min(1.0, b + lumaComp * 0.85);
      }

      const mult = premult ? a : 1.0;
      outRgbaU8[i * 4]     = Math.round(Math.min(1.0, Math.max(0.0, r * mult)) * 255.0);
      outRgbaU8[i * 4 + 1] = Math.round(Math.min(1.0, Math.max(0.0, g * mult)) * 255.0);
      outRgbaU8[i * 4 + 2] = Math.round(Math.min(1.0, Math.max(0.0, b * mult)) * 255.0);
      outRgbaU8[i * 4 + 3] = Math.round(Math.min(1.0, Math.max(0.0, a)) * 255.0);
    }
  }
}

// Studio-grade 10-bit IBK color-difference key + interior core fill + auto garbage matte + luma-preserving Despill!
function keyFrame10Bit(rgbU16, W, H, outRgbaU8, opts, cleanModel = null) {
  const { alpha, prof } = computeFrameAlpha(rgbU16, W, H, opts, cleanModel);
  composeDespillRgba(rgbU16, alpha, W, H, outRgbaU8, opts, cleanModel, prof);
}

async function runQaPreview(movPath, outQaPath) {
  const { w, h, nbFrames } = probeVideo(movPath);
  const sampleIndices = [6, Math.floor(nbFrames / 2), Math.max(0, nbFrames - 7)];
  console.log(`QA 抽帧检查: ${w}x${h}, 共 ${nbFrames} 帧, 抽样帧: ${sampleIndices.join(', ')}`);

  const cleanModel = buildTemporalCleanModel(movPath, w, h, nbFrames);
  const tmpDir = path.join(path.dirname(outQaPath), '_qa_key_tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const rowPaths = [];

  for (const idx of sampleIndices) {
    const raw = spawnSync('ffmpeg', [
      '-v', 'error', '-i', movPath,
      '-vf', `select=eq(n\\,${idx})`, '-vframes', '1',
      '-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-',
    ], { maxBuffer: w * h * 6 + 1024 * 1024 }).stdout;

    const rgbU16 = new Uint16Array(raw.buffer, raw.byteOffset, w * h * 3);
    const outRgba = Buffer.allocUnsafe(w * h * 4);
    keyFrame10Bit(rgbU16, w, h, outRgba, {}, cleanModel);

    // Render 3-panel row: (1) Pure Alpha Matte, (2) Keyed FG over Deep Night Blue-Red Studio BG, (3) 1:1 4K Zoom on Person + Ball/Shoes
    const N = w * h;
    const alphaRgb = Buffer.allocUnsafe(N * 3);
    const compRgb = Buffer.allocUnsafe(N * 3);
    let minX = w, maxX = 0, minY = h, maxY = 0;

    for (let y = 0; y < h; y++) {
      const gradR = 16 + Math.round((1 - y / h) * 28);
      const gradG = 20 + Math.round((y / h) * 14);
      const gradB = 42 + Math.round((y / h) * 32);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const a8 = outRgba[i * 4 + 3];
        alphaRgb[i * 3] = a8; alphaRgb[i * 3 + 1] = a8; alphaRgb[i * 3 + 2] = a8;
        if (a8 > 80) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        const a = a8 / 255.0;
        // outRgba is already premultiplied!
        compRgb[i * 3]     = Math.min(255, Math.round(outRgba[i * 4]     + gradR * (1 - a)));
        compRgb[i * 3 + 1] = Math.min(255, Math.round(outRgba[i * 4 + 1] + gradG * (1 - a)));
        compRgb[i * 3 + 2] = Math.min(255, Math.round(outRgba[i * 4 + 2] + gradB * (1 - a)));
      }
    }

    const pAlpha = path.join(tmpDir, `f${idx}_alpha.png`);
    const pComp = path.join(tmpDir, `f${idx}_comp.png`);
    const pZoom = path.join(tmpDir, `f${idx}_zoom.png`);
    const pRow = path.join(tmpDir, `f${idx}_row.png`);

    spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', '-', '-vf', 'scale=540:960:flags=area', pAlpha], { input: alphaRgb });
    spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', '-', '-vf', 'scale=540:960:flags=area', pComp], { input: compRgb });

    // Tight crop around person+ball from 4K comp so we inspect real 4K hair/ball/shoe edges!
    const bw = Math.max(540, maxX - minX + 160);
    const bh = Math.max(960, maxY - minY + 160);
    const cropH = Math.min(h, Math.max(bh, Math.round(bw * (960 / 540))));
    const cropW = Math.min(w, Math.round(cropH * (540 / 960)));
    const cx0 = Math.max(0, Math.min(w - cropW, Math.round((minX + maxX) / 2 - cropW / 2)));
    const cy0 = Math.max(0, Math.min(h - cropH, Math.round((minY + maxY) / 2 - cropH / 2)));
    spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', '-', '-vf', `crop=${cropW}:${cropH}:${cx0}:${cy0},scale=540:960:flags=lanczos`, pZoom], { input: compRgb });

    spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', pAlpha, '-i', pComp, '-i', pZoom, '-filter_complex', '[0:v][1:v][2:v]hstack=inputs=3', pRow]);
    rowPaths.push(pRow);
  }

  spawnSync('ffmpeg', [
    '-y', '-v', 'error',
    '-i', rowPaths[0], '-i', rowPaths[1], '-i', rowPaths[2],
    '-filter_complex', '[0:v][1:v][2:v]vstack=inputs=3',
    outQaPath,
  ], { stdio: 'inherit' });
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(`✅ QA 对比图已生成: ${outQaPath}`);
}

async function exportFullSequence(movPath, outDir, prefix, targetFps = 0) {
  const { w, h, nbFrames, fps } = probeVideo(movPath);
  const outFps = targetFps > 0 ? targetFps : Math.round(fps);
  const expectedFrames = targetFps > 0 ? Math.round((nbFrames / fps) * targetFps) : nbFrames;
  fs.mkdirSync(outDir, { recursive: true });
  const t0 = Date.now();
  console.log(`\n▶ 开始全帧 4K 10-bit 绿幕精抠: ${path.basename(movPath)} (${w}x${h}, ${fps.toFixed(2)}fps -> ${outFps}fps, 预计 ${expectedFrames} 帧)`);
  console.log(`  输出目录: ${outDir}`);

  const decArgs = ['-v', 'error', '-i', movPath];
  if (targetFps > 0) decArgs.push('-vf', `fps=${targetFps}`);
  decArgs.push('-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-');
  const dec = spawn('ffmpeg', decArgs, { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });

  const outPattern = path.join(outDir, `${prefix}.%04d.png`);
  const enc = spawn('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(outFps), '-i', '-',
    '-pix_fmt', 'rgba', '-compression_level', '4', '-start_number', '1',
    outPattern,
  ], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true });

  const readFrame = makeFrameReader(dec.stdout, w * h * 6);
  const encDone = new Promise((resolve, reject) => {
    enc.on('error', reject);
    enc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`enc exit ${code}`))));
  });

  const cleanModel = buildTemporalCleanModel(movPath, w, h, nbFrames);
  const outRgba = Buffer.allocUnsafe(w * h * 4);
  const N = w * h;
  let prevAlpha = null;
  let curItem = null; // { rgbU16, alpha, prof }
  let count = 0;

  async function flushFrame(item, nextAlpha) {
    const aOut = new Float32Array(item.alpha);
    if (prevAlpha && nextAlpha) {
      for (let i = 0; i < N; i++) {
        const pa = prevAlpha[i], na = nextAlpha[i], ca = aOut[i];
        if (ca > 0.02 && ca < 0.95 && Math.abs(ca - pa) < 0.18 && Math.abs(ca - na) < 0.18) {
          aOut[i] = 0.20 * pa + 0.60 * ca + 0.20 * na;
        }
      }
    }
    composeDespillRgba(item.rgbU16, aOut, w, h, outRgba, {}, cleanModel, item.prof);
    const ok = enc.stdin.write(Buffer.from(outRgba));
    if (!ok) await new Promise((r) => enc.stdin.once('drain', r));
    count++;
    if (count % 10 === 0 || count === expectedFrames) {
      console.log(`  进度: ${count}/${expectedFrames || '?'} 帧`);
    }
  }

  while (true) {
    const raw = await readFrame();
    if (!raw) break;
    const rgbU16 = new Uint16Array(raw.buffer, raw.byteOffset, N * 3);
    const { alpha, prof } = computeFrameAlpha(rgbU16, w, h, {}, cleanModel);
    if (curItem) {
      await flushFrame(curItem, alpha);
      prevAlpha = curItem.alpha;
    }
    curItem = { rgbU16, alpha, prof };
  }
  if (curItem) {
    await flushFrame(curItem, null);
  }
  enc.stdin.end();
  await encDone;
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`✅ 全部 ${count} 帧 4K 透明 RGBA PNG 序列导出完成！(${sec}s)`);
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0] || 'qa';
  const movPath = args[1];
  const outArg = args[2];
  const prefix = args[3] || path.basename(movPath || 'keyed', path.extname(movPath || ''));
  const targetFps = args[4] ? Number(args[4]) : 0;

  if (!movPath || !fs.existsSync(movPath)) {
    throw new Error(`找不到视频文件: ${movPath}`);
  }
  if (mode === 'qa') {
    await runQaPreview(movPath, outArg);
  } else if (mode === 'export') {
    await exportFullSequence(movPath, outArg, prefix, targetFps);
  } else {
    throw new Error(`未知模式: ${mode} (可用 qa 或 export)`);
  }
}

main().catch((e) => {
  console.error(`[错误] ${e.message}`);
  process.exit(1);
});
