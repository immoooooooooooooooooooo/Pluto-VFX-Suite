import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.join(__dirname, 'runninghub_config.json');

const SKIP_DIRS = new Set([
  '_01_上传RunningHub_黑底MP4',
  '_02_Nuke前景序列_16bitPNG',
  '_03_RunningHub下载_MOV',
  '_04_Nuke通道序列_16bitPNG',
]);

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (ans) => {
    rl.close();
    resolve(ans.trim());
  }));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function runFfmpeg(args, label) {
  const res = spawnSync('ffmpeg', args, { stdio: 'inherit', windowsHide: true });
  if (res.error) throw new Error(`ffmpeg 启动失败 (${label}): ${res.error.message}`);
  if (res.status !== 0) throw new Error(`ffmpeg 执行失败 (${label}), 退出码: ${res.status}`);
}

function ensureFfmpeg() {
  const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
  if (res.error || res.status !== 0) {
    throw new Error('未检测到 ffmpeg，请确认系统 PATH 已安装 ffmpeg。');
  }
}

function probeImageSize(filePath) {
  const res = spawnSync('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height',
    '-of', 'csv=s=x:p=0',
    filePath,
  ], { encoding: 'utf8', windowsHide: true });
  if (res.status === 0 && res.stdout) {
    const m = res.stdout.trim().match(/^(\d+)x(\d+)$/);
    if (m) return { width: Number(m[1]), height: Number(m[2]) };
  }
  return null;
}

function sanitizeName(name) {
  return name.replace(/[<>:"/\\|?*]+/g, '_');
}

function listPngFiles(dirPath) {
  return fs.readdirSync(dirPath)
    .filter((f) => {
      const ext = path.extname(f).toLowerCase();
      return ext === '.png' || ext === '.jpg' || ext === '.jpeg';
    })
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((f) => path.join(dirPath, f));
}

function detectStartFrame(firstFilePath) {
  const stem = path.basename(firstFilePath, path.extname(firstFilePath));
  const m = stem.match(/(\d+)$/);
  return m ? parseInt(m[1], 10) : 1;
}

function escapeConcatPath(p) {
  return p.replace(/\\/g, '/').replace(/'/g, "'\\''");
}

export function packPngSeqToBlackMp4(pngFiles, outMp4Path, fps = 25, uploadMaxDim = 1920) {
  if (fs.existsSync(outMp4Path)) return;
  const duration = (1 / fps).toFixed(6);
  const tmpList = `${outMp4Path}.concat.txt`;
  const lines = [];
  for (const fp of pngFiles) {
    lines.push(`file '${escapeConcatPath(fp)}'`);
    lines.push(`duration ${duration}`);
  }
  fs.writeFileSync(tmpList, lines.join('\n'), 'utf8');

  const scalePart = uploadMaxDim > 0
    ? `,scale='if(gt(max(iw,ih),${uploadMaxDim}),if(gte(iw,ih),${uploadMaxDim},-2),iw)':'if(gt(max(iw,ih),${uploadMaxDim}),if(gt(ih,iw),${uploadMaxDim},-2),ih)':flags=lanczos`
    : '';
  const filter = `[0:v]split=2[bg_ref][fg];[bg_ref]drawbox=x=0:y=0:w=iw:h=ih:color=black@1:t=fill,format=rgba[bg];[fg]format=rgba[fg2];[bg][fg2]overlay=format=auto${scalePart},format=yuv420p[out]`;
  try {
    runFfmpeg([
      '-y', '-v', 'error',
      '-f', 'concat', '-safe', '0', '-i', tmpList,
      '-filter_complex', filter, '-map', '[out]',
      '-r', String(fps), '-fps_mode', 'cfr', '-frames:v', String(pngFiles.length), '-an',
      '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-movflags', '+faststart',
      outMp4Path,
    ], `PNG序列转黑底MP4 (${path.basename(outMp4Path)})`);
  } finally {
    if (fs.existsSync(tmpList)) fs.unlinkSync(tmpList);
  }
}

function packVideoToBlackMp4(srcPath, outMp4Path) {
  if (fs.existsSync(outMp4Path)) return;
  const filter = "[0:v]split=2[bg_ref][fg];[bg_ref]drawbox=x=0:y=0:w=iw:h=ih:color=black@1:t=fill,format=rgba[bg];[fg]format=rgba,lut=a='clip((val-18)*255/220,0,255)'[fg2];[bg][fg2]overlay=format=auto,format=yuv420p[out]";
  runFfmpeg([
    '-y', '-v', 'error', '-i', srcPath,
    '-filter_complex', filter, '-map', '[out]', '-an',
    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-movflags', '+faststart',
    outMp4Path,
  ], `视频转黑底MP4 (${path.basename(outMp4Path)})`);
}

function groupSequencesInDir(dirPath, fallbackName) {
  const files = listPngFiles(dirPath);
  if (files.length === 0) return [];
  const groups = new Map();
  for (const fp of files) {
    const stem = path.basename(fp, path.extname(fp));
    // Match VFX naming: sc06.0001 / sc06_0001 / sc06-0001 / 0001
    const m = stem.match(/^(.*?)[._-]?(\d+)$/);
    const prefix = m && m[1] ? m[1] : fallbackName;
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push(fp);
  }
  const results = [];
  for (const [prefix, groupFiles] of groups.entries()) {
    const shotName = groups.size === 1 ? sanitizeName(fallbackName) : sanitizeName(prefix);
    results.push({
      type: 'png_seq',
      name: shotName,
      dir: dirPath,
      files: groupFiles,
      startFrame: detectStartFrame(groupFiles[0]),
      size: probeImageSize(groupFiles[0]),
    });
  }
  return results;
}

function discoverShots(rootDir, excludeList = []) {
  const excludeLower = new Set(excludeList.map((x) => String(x).toLowerCase()));
  const shots = [];
  const seenNames = new Set();

  function uniqueName(base) {
    let n = base;
    let k = 2;
    while (seenNames.has(n)) {
      n = `${base}_${k++}`;
    }
    seenNames.add(n);
    return n;
  }

  function scanDir(dirPath, depth) {
    if (depth > 3) return;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const folderLabel = path.basename(dirPath);
    const seqsHere = groupSequencesInDir(dirPath, folderLabel);
    for (const s of seqsHere) {
      s.name = uniqueName(s.name);
      shots.push(s);
    }

    for (const ent of entries) {
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.') || ent.name.startsWith('_0')) continue;
        if (excludeLower.has(ent.name.toLowerCase())) continue;
        scanDir(path.join(dirPath, ent.name), depth + 1);
      } else if (ent.isFile() && depth === 0) {
        const ext = path.extname(ent.name).toLowerCase();
        if (ext === '.mov' || ext === '.mp4') {
          const fullPath = path.join(dirPath, ent.name);
          shots.push({
            type: 'video',
            name: uniqueName(sanitizeName(path.basename(ent.name, ext))),
            file: fullPath,
            startFrame: 1,
            size: probeImageSize(fullPath),
          });
        }
      }
    }
  }

  scanDir(rootDir, 0);
  return shots.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

async function uploadVideo(cfg, mp4Path) {
  const stat = fs.statSync(mp4Path);
  const sizeMB = (stat.size / (1024 * 1024)).toFixed(2);
  if (stat.size > 30 * 1024 * 1024) {
    console.warn(`  [警告] ${path.basename(mp4Path)} 体积 ${sizeMB} MB 超过 30MB，如上传失败可调高 CRF。`);
  }

  const buf = fs.readFileSync(mp4Path);
  const form = new FormData();
  form.append('apiKey', cfg.apiKey);
  form.append('fileType', 'video');
  form.append('file', new Blob([buf], { type: 'video/mp4' }), path.basename(mp4Path));

  const url = `${cfg.baseUrl.replace(/\/$/, '')}/task/openapi/upload`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
    body: form,
  });
  const text = await resp.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`上传返回非 JSON (HTTP ${resp.status}): ${text.slice(0, 300)}`);
  }
  if (json.code !== 0) {
    throw new Error(`上传失败 (code=${json.code}): ${json.msg || text}`);
  }
  const fileName = json?.data?.fileName || json?.data?.filename || (typeof json?.data === 'string' ? json.data : null);
  if (!fileName) throw new Error(`上传响应缺少 fileName: ${text}`);
  return fileName;
}

async function createTask(cfg, uploadedFileName) {
  const url = `${cfg.baseUrl.replace(/\/$/, '')}/task/openapi/create`;
  const payload = {
    apiKey: cfg.apiKey,
    workflowId: String(cfg.workflowId),
    nodeInfoList: [
      {
        nodeId: String(cfg.videoNodeId || '2'),
        fieldName: cfg.videoFieldName || 'video',
        fieldValue: uploadedFileName,
      },
    ],
  };
  if (cfg.instanceType && String(cfg.instanceType).trim() !== '') {
    payload.instanceType = String(cfg.instanceType).trim();
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify(payload),
  });
  const text = await resp.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`创建任务返回非 JSON (HTTP ${resp.status}): ${text.slice(0, 300)}`);
  }
  if (json.code !== 0) {
    throw new Error(`创建任务失败 (code=${json.code}): ${json.msg || text}`);
  }
  const taskId = json?.data?.taskId || (typeof json?.data === 'string' ? json.data : null);
  if (!taskId) throw new Error(`创建任务响应缺少 taskId: ${text}`);
  return String(taskId);
}

async function pollOutputs(cfg, taskId, shotLabel) {
  const url = `${cfg.baseUrl.replace(/\/$/, '')}/task/openapi/outputs`;
  const intervalMs = Math.max(3, Number(cfg.pollIntervalSec || 5)) * 1000;
  const deadline = Date.now() + Math.max(5, Number(cfg.maxWaitMinutes || 30)) * 60 * 1000;
  let lastState = '';
  let netErrs = 0;

  while (Date.now() < deadline) {
    let text, json;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({ apiKey: cfg.apiKey, taskId }),
      });
      text = await resp.text();
      json = JSON.parse(text);
      netErrs = 0;
    } catch (err) {
      netErrs++;
      if (netErrs >= 8) throw new Error(`轮询连续网络异常: ${err.message}`);
      await sleep(intervalMs);
      continue;
    }

    const code = json.code;
    if (code === 0 && Array.isArray(json.data)) return json.data;
    if (code === 813) {
      if (lastState !== 'QUEUED') {
        console.log(`  [${shotLabel}] Task ${taskId}: 云端排队中 (QUEUED)...`);
        lastState = 'QUEUED';
      }
    } else if (code === 804) {
      if (lastState !== 'RUNNING') {
        console.log(`  [${shotLabel}] Task ${taskId}: 云端推理中 (RUNNING)...`);
        lastState = 'RUNNING';
      }
    } else if (code === 805) {
      throw new Error(`云端任务执行失败 (code=805): ${json.msg || text}`);
    } else {
      throw new Error(`云端返回异常状态 (code=${code}): ${json.msg || text}`);
    }
    await sleep(intervalMs);
  }
  throw new Error(`等待超时 (超过 ${cfg.maxWaitMinutes || 30} 分钟), taskId=${taskId}`);
}

async function downloadFile(fileUrl, destPath) {
  const resp = await fetch(fileUrl);
  if (!resp.ok) throw new Error(`下载失败 HTTP ${resp.status}: ${fileUrl}`);
  fs.writeFileSync(destPath, Buffer.from(await resp.arrayBuffer()));
}

function detectPassTag(item, idx, cfg) {
  const nodeId = item?.nodeId != null ? String(item.nodeId) : '';
  const urlLower = String(item?.fileUrl || '').toLowerCase();
  if (nodeId && nodeId === String(cfg.normalNodeId)) return 'normal';
  if (nodeId && nodeId === String(cfg.depthNodeId)) return 'depth';
  if (urlLower.includes('normal')) return 'normal';
  if (urlLower.includes('depth')) return 'depth';
  return `pass${idx + 1}`;
}

function convertPassMovToPng(movPath, seqDir, prefix, shot, cfg) {
  const startNum = shot.startFrame || 1;
  const padStart = String(startNum).padStart(4, '0');
  const firstPng = path.join(seqDir, `${prefix}_${padStart}.png`);
  if (fs.existsSync(firstPng)) return;

  fs.mkdirSync(seqDir, { recursive: true });
  const args = ['-y', '-v', 'error', '-i', movPath];

  let targetW = Number(cfg.targetWidth || 0);
  let targetH = Number(cfg.targetHeight || 0);
  if (cfg.autoMatchSourceResolution !== false && shot.size) {
    targetW = shot.size.width;
    targetH = shot.size.height;
  }
  if (targetW > 0 && targetH > 0) {
    args.push('-vf', `scale=${targetW}:${targetH}:flags=lanczos`);
  }
  args.push('-pix_fmt', 'rgb48be', '-start_number', String(startNum), path.join(seqDir, `${prefix}_%04d.png`));
  runFfmpeg(args, `${prefix} 16-bit PNG`);
}

async function processShot(shot, dirs, cfg, localOnly) {
  const base = shot.name;
  const startPad = String(shot.startFrame || 1).padStart(4, '0');
  const mp4Path = path.join(dirs.outMp4Dir, `${base}_RH.mp4`);

  if (!localOnly) {
    const normalCheck = path.join(dirs.outPassPngRoot, `${base}_normal`, `${base}_normal_${startPad}.png`);
    const depthCheck = path.join(dirs.outPassPngRoot, `${base}_depth`, `${base}_depth_${startPad}.png`);
    if (fs.existsSync(normalCheck) && fs.existsSync(depthCheck)) {
      console.log(`[跳过] ${base}（Normal 与 Depth 16-bit PNG 序列已存在）`);
      return { shot: base, status: 'skipped' };
    }
  }

  const sizeLabel = shot.size ? `${shot.size.width}x${shot.size.height}` : 'auto';
  const countLabel = shot.type === 'png_seq' ? `${shot.files.length} 帧 PNG (起始帧 ${shot.startFrame})` : '视频文件';
  console.log(`\n▶ 处理镜头：${base} | ${countLabel} | ${sizeLabel}`);

  const fps = Number(cfg.fps || 25);
  const uploadMaxDim = Number(cfg.uploadMaxDim ?? 1920);
  if (shot.type === 'png_seq') {
    if (!fs.existsSync(mp4Path)) {
      console.log(`  [${base}] 将 PNG 序列打包为纯黑底 MP4 (${fps}fps, 上传长边上限 ${uploadMaxDim}px)...`);
      packPngSeqToBlackMp4(shot.files, mp4Path, fps, uploadMaxDim);
    } else {
      console.log(`  [${base}] 复用已生成的黑底 MP4`);
    }
  } else {
    packVideoToBlackMp4(shot.file, mp4Path);
  }

  if (localOnly) {
    console.log(`✅ [仅本地转码] 完成：${path.basename(mp4Path)}`);
    return { shot: base, status: 'done' };
  }

  console.log(`  [${base}] 上传视频到 RunningHub...`);
  const remoteFileName = await uploadVideo(cfg, mp4Path);
  console.log(`  [${base}] 上传成功 -> ${remoteFileName}`);

  console.log(`  [${base}] 提交 ComfyUI 任务 (workflowId=${cfg.workflowId})...`);
  const taskId = await createTask(cfg, remoteFileName);
  console.log(`  [${base}] 已提交 TaskId = ${taskId}`);

  const outputs = await pollOutputs(cfg, taskId, base);
  if (!outputs.length) throw new Error(`任务 ${taskId} 完成但未返回任何输出文件`);

  const shotMovDir = path.join(dirs.outMovRoot, base);
  fs.mkdirSync(shotMovDir, { recursive: true });

  const videoOutputs = outputs.filter((o) => {
    const u = String(o?.fileUrl || '').toLowerCase();
    const t = String(o?.fileType || '').toLowerCase();
    return t.includes('video') || u.endsWith('.mov') || u.endsWith('.mp4') || u.endsWith('.webm');
  });
  const targetOutputs = videoOutputs.length > 0 ? videoOutputs : outputs;

  const usedTags = new Set();
  for (let i = 0; i < targetOutputs.length; i++) {
    const item = targetOutputs[i];
    if (!item?.fileUrl) continue;
    let tag = detectPassTag(item, i, cfg);
    if (usedTags.has(tag)) tag = `${tag}_${i + 1}`;
    usedTags.add(tag);

    const urlExtMatch = item.fileUrl.split('?')[0].match(/\.[a-zA-Z0-9]+$/);
    const ext = urlExtMatch ? urlExtMatch[0].toLowerCase() : '.mov';
    const localFile = path.join(shotMovDir, `${base}_${tag}${ext}`);

    console.log(`  [${base}] 下载 ${tag} -> ${path.basename(localFile)}`);
    await downloadFile(item.fileUrl, localFile);

    if (ext === '.mov' || ext === '.mp4' || ext === '.webm') {
      const seqDir = path.join(dirs.outPassPngRoot, `${base}_${tag}`);
      console.log(`  [${base}] 转为 Nuke 16-bit PNG 序列 (对齐尺寸 ${sizeLabel}, 起始帧 ${shot.startFrame})...`);
      convertPassMovToPng(localFile, seqDir, `${base}_${tag}`, shot, cfg);
    }
  }

  console.log(`✅ 完成镜头：${base}`);
  return { shot: base, status: 'done', taskId };
}

async function main() {
  const args = process.argv.slice(2);
  const localOnly = args.includes('--local-only');
  let outDirArg = '';
  let onlyArg = '';
  let excludeArg = '';
  let pathArg = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--local-only') continue;
    if (args[i] === '--out-dir' && args[i + 1]) { outDirArg = args[++i]; continue; }
    if (args[i] === '--only' && args[i + 1]) { onlyArg = args[++i]; continue; }
    if (args[i] === '--exclude' && args[i + 1]) { excludeArg = args[++i]; continue; }
    if (!args[i].startsWith('--') && !pathArg) { pathArg = args[i]; }
  }

  console.log('==================================================================');
  console.log(localOnly
    ? '  [PNG 序列专用] 本地一键批量转 RunningHub 纯黑底 MP4'
    : '  [PNG 序列专用] RunningHub API 全自动一条龙批量工具 (v2)');
  console.log('==================================================================');

  ensureFfmpeg();

  const cfg = fs.existsSync(CONFIG_PATH)
    ? JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
    : { fps: 25, targetWidth: 1080, targetHeight: 1920, autoMatchSourceResolution: true, excludeDirs: ['temp'] };

  if (!localOnly) {
    const badKey = !cfg.apiKey || cfg.apiKey.includes('粘贴到这里') || cfg.apiKey === 'YOUR_RUNNINGHUB_API_KEY';
    const badWf = !cfg.workflowId || String(cfg.workflowId).includes('粘贴到这里') || String(cfg.workflowId) === 'YOUR_WORKFLOW_ID';
    if (badKey || badWf) {
      console.log('\n[首次使用配置提示]');
      console.log(`请先在配置文件里填入你的 apiKey 和 workflowId：\n  ${CONFIG_PATH}\n`);
      console.log('  1. apiKey     -> https://www.runninghub.cn/call-api 控制台复制');
      console.log('  2. workflowId -> 打开你保存好的 NormalCrafter+VideoDepth 工作流，网址末尾数字');
      console.log('  3. videoNodeId-> 默认 "2"（VHS_LoadVideo 节点 ID）\n');
      spawnSync('notepad.exe', [CONFIG_PATH], { stdio: 'ignore' });
      process.exit(1);
    }
  }

  let inputDir = pathArg.trim().replace(/^"|"$/g, '');
  if (!inputDir) {
    inputDir = (await ask('请把包含 PNG 序列子文件夹的总目录拖到这里（或粘贴路径）后按回车: ')).replace(/^"|"$/g, '');
  }
  if (!inputDir || !fs.existsSync(inputDir) || !fs.statSync(inputDir).isDirectory()) {
    throw new Error(`文件夹不存在：${inputDir}`);
  }

  const excludeList = [
    ...(Array.isArray(cfg.excludeDirs) ? cfg.excludeDirs : ['temp', 'TEMP']),
    ...(excludeArg ? excludeArg.split(',').map((s) => s.trim()).filter(Boolean) : []),
  ];
  let shots = discoverShots(inputDir, excludeList);
  if (onlyArg) {
    const allow = new Set(onlyArg.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    shots = shots.filter((s) => allow.has(s.name.toLowerCase()));
  }
  if (shots.length === 0) {
    console.log('[提示] 未在该目录（或其直接子文件夹）中找到符合条件的 PNG 序列或视频文件。');
    process.exit(0);
  }

  const outputBaseDir = outDirArg ? outDirArg.trim().replace(/^"|"$/g, '') : inputDir;
  const dirs = {
    outMp4Dir: path.join(outputBaseDir, '_01_上传RunningHub_黑底MP4'),
    outMovRoot: path.join(outputBaseDir, '_03_RunningHub下载_MOV'),
    outPassPngRoot: path.join(outputBaseDir, '_04_Nuke通道序列_16bitPNG'),
  };
  fs.mkdirSync(dirs.outMp4Dir, { recursive: true });
  if (!localOnly) {
    fs.mkdirSync(dirs.outMovRoot, { recursive: true });
    fs.mkdirSync(dirs.outPassPngRoot, { recursive: true });
  }

  const concurrency = localOnly ? 1 : Math.max(1, Math.min(5, Number(cfg.concurrency || 2)));
  console.log(`\n共识别到 ${shots.length} 个镜头：`);
  shots.forEach((s, i) => {
    const info = s.type === 'png_seq' ? `${s.files.length} 帧 PNG, 起始帧 ${s.startFrame}` : '视频';
    const sz = s.size ? `${s.size.width}x${s.size.height}` : 'auto';
    console.log(`  ${String(i + 1).padStart(2, '0')}. ${s.name}  (${info}, ${sz})`);
  });
  console.log('');

  const results = [];
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= shots.length) break;
      try {
        results.push(await processShot(shots[idx], dirs, cfg, localOnly));
      } catch (err) {
        console.error(`❌ 镜头失败 [${shots[idx].name}]: ${err.message}`);
        results.push({ shot: shots[idx].name, status: 'failed', error: err.message });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, shots.length) }, () => worker()));

  const ok = results.filter((r) => r.status === 'done').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;
  const failed = results.filter((r) => r.status === 'failed');

  console.log('\n==================================================================');
  console.log(`全部结束！成功: ${ok} | 跳过已完成: ${skipped} | 失败: ${failed.length}`);
  if (localOnly) {
    console.log(`黑底 MP4 已输出到：${dirs.outMp4Dir}`);
  } else {
    console.log(`Nuke 16-bit Normal/Depth 序列已输出到：${dirs.outPassPngRoot}`);
  }
  if (failed.length > 0) {
    console.log('失败清单（重新拖一次文件夹即可断点续跑）：');
    failed.forEach((f) => console.log(`  - ${f.shot}: ${f.error}`));
  }
  console.log('==================================================================');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  main().catch((err) => {
    console.error(`\n[致命错误] ${err.message}`);
    process.exit(1);
  });
}
