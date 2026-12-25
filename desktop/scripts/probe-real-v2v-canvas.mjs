/* Manual real-account probe for the packaged desktop's 视频生视频 flow (NOT part of offline CI).
 *
 * Guarded by MUSE_REAL_PROBE=1 because it consumes real Muse video quota. It launches the packaged exe with a
 * throw-away Electron profile (accounts copied by the app's normal migration), drives the real canvas UI:
 * add 视频生成 → 视频生视频 → 上传参考视频 → 编辑原片 (edit) → 结尾续拍 (extend), and records the real backend
 * receipts + extracted frames. Both modes are retained (v2.4.3 restored the extend entry after an accidental removal).
 * The real user's canvas autosave is never opened by this probe.
 *
 * Run: MUSE_REAL_PROBE=1 node scripts/probe-real-v2v-canvas.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

if (process.env.MUSE_REAL_PROBE !== '1') {
  console.error('Refusing to spend real video quota without MUSE_REAL_PROBE=1.');
  process.exit(2);
}
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const projectRoot = path.resolve(desktopDir, '..');
const exe = path.join(desktopDir, 'release', 'win-unpacked', 'Muse2API Studio.exe');
const ffmpeg = path.join(projectRoot, 'runtime', 'ffmpeg', 'bin', 'ffmpeg.exe');
const refVideo = process.env.MUSE_REAL_V2V_REF || 'E:\\TMP\\v2v_ref_glasses.mp4';
const evidenceDir = path.join(projectRoot, 'docs', 'design', 'evidence');
const framesDir = path.join(evidenceDir, 'real-canvas-v2v-frames');
const shotsDir = path.join(projectRoot, 'docs', 'design', 'screenshots');
for (const p of [exe, ffmpeg, refVideo]) {
  if (!fs.existsSync(p)) { console.error('missing required file:', p); process.exit(1); }
}
fs.mkdirSync(framesDir, { recursive: true }); fs.mkdirSync(shotsDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const nowIso = () => new Date().toISOString();

const EDIT_PROMPT = '把参考视频整体调成暖金色夕阳色调：给画面加入柔和的金色夕阳光与温暖高光，保留两只透明玻璃杯的主体、桌面背景构图、缓慢推近的镜头运动与节奏不变；这是编辑原片，不要续拍或新增场景。';
const EXTEND_PROMPT = '接着参考视频的最后一帧继续往下拍：镜头保持同样缓慢的推近速度，玻璃杯与桌面构图延续，杯中茶水表面出现轻微涟漪，影调保持暖金色夕阳不变；这是续拍延长，不要重新开始或重复原片已有的内容。';

function probeVideo(file) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const text = String(r.stderr || '');
  const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const vid = /Video:\s*([^,\n]+).*?(\d{2,5})x(\d{2,5})/.exec(text);
  const fps = /(\d+(?:\.\d+)?)\s*fps/.exec(text);
  return {
    duration_s: dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : null,
    video_codec: vid ? vid[1].trim() : null, width: vid ? Number(vid[2]) : null, height: vid ? Number(vid[3]) : null,
    fps: fps ? Number(fps[1]) : null, has_audio: /Audio:/.test(text), ffmpeg_probe: text.trim(),
  };
}
function extractFrame(video, seconds, name) {
  const out = path.join(framesDir, name);
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(seconds), '-i', video, '-frames:v', '1', '-vf', 'scale=512:-2', out], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(out)) throw new Error('ffmpeg frame extraction failed: ' + String(r.stderr || '').slice(0, 400));
  return out;
}

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-real-v2v-probe-'));
const env = { ...process.env, MUSE_DESKTOP_CLOSE_TO_TRAY: '0', MUSE_DESKTOP_USER_DATA: profileDir };
delete env.MUSE_DESKTOP_DEMO; delete env.ELECTRON_RUN_AS_NODE;
const evidence = {
  tested_at: nowIso(), purpose: 'Real packaged desktop canvas end-to-end: local reference upload → 视频生视频 edit → 结尾续拍 extend (real Muse accounts, real quota; both modes kept in v2.4.3)',
  guard: 'throw-away Electron profile; real user canvas autosave untouched',
  reference: { path: refVideo, bytes: fs.statSync(refVideo).size, sha256: sha256(refVideo), probe: probeVideo(refVideo) },
  runs: [],
};
let app = null; let code = 0;
try {
  app = await electron.launch({ executablePath: exe, args: [], env, timeout: 120000 });
  const page = await app.firstWindow({ timeout: 60000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 90000 });
  const info = await page.evaluate(() => window.museDesktop.getInfo());
  if (!info.isPackaged || info.backendState !== 'running' || !info.backendOwned) throw new Error('packaged backend not running: ' + JSON.stringify(info));
  const statusRes = await page.evaluate(() => window.museDesktop.apiRequest('/admin/status'));
  const accountCount = statusRes?.data?.stats?.total || 0;
  evidence.packaged = { isPackaged: info.isPackaged, backendOwned: info.backendOwned, base: info.backendBase, accounts_visible: accountCount };
  console.log('packaged real probe: accounts visible =', accountCount, 'backend =', info.backendBase);
  if (accountCount < 1) throw new Error('no real accounts available in migrated profile');

  await page.evaluate(() => {
    localStorage.setItem('muse2api_studio_theme', 'dark');
    localStorage.setItem('muse2api_studio_page', 'canvas');
    localStorage.setItem('muse2api_studio_sidebar', 'expanded');
    localStorage.setItem('muse2api_canvas_v1', JSON.stringify({ version: 2, name: '真实视频生视频验证', nodes: [], edges: [], groups: [] }));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"]', { timeout: 30000 });
  await sleep(1300);
  await page.click('[data-testid="canvas-add-video"]');
  await page.waitForSelector('.canvas-node[data-node-type="video"]', { timeout: 10000 });
  await sleep(900);
  const nodeSel = '.canvas-node[data-node-type="video"]';
  const video = page.locator(nodeSel).first();
  await video.locator('[data-testid="video-mode-video"]').click();
  await sleep(450);
  await page.setInputFiles(`${nodeSel} [data-testid="video-ref-file-input"]`, refVideo);
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, `${nodeSel} [data-testid="video-ref-preview-el"]`, { timeout: 20000 });
  await sleep(900);
  const probed = await video.locator('[data-testid="video-duration"]').inputValue();
  evidence.ui = { tabs_present: await video.locator('[data-testid^="video-mode-"]').count(), probed_duration_s: Number(probed), ref_preview_ready: true, action_controls: await video.locator('[data-testid^="video-action-"]').count() };
  if (evidence.ui.action_controls !== 2) throw new Error('视频生视频 must expose both action buttons: ' + evidence.ui.action_controls);
  console.log('local reference preview ready; duration select =', probed, 's');
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);

  async function runStage(action, promptText, shotName, frameOffsets) {
    await video.locator(`[data-testid="video-action-${action}"]`).click();
    await sleep(400);
    const actionPressed = await video.locator(`[data-testid="video-action-${action}"]`).getAttribute('aria-pressed');
    if (actionPressed !== 'true') throw new Error('action toggle not selected: ' + action);
    await video.locator('[data-testid="draft-prompt"]').fill(promptText);
    await sleep(450);
    const started = Date.now(); const startedAt = nowIso();
    await video.locator('[data-testid="run-video"]').click();
    await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('data-node-status') === 'running', nodeSel, { timeout: 5000 });
    console.log(`[${action}] submitted ${startedAt} → status running; waiting for real Muse…`);
    await page.waitForFunction((sel) => ['success', 'error'].includes(document.querySelector(sel)?.getAttribute('data-node-status')), nodeSel, { timeout: 300000, polling: 1000 });
    const final = await page.evaluate((sel) => {
      const el = document.querySelector(sel); const raw = localStorage.getItem('muse2api_canvas_v1');
      let node = null; try { node = JSON.parse(raw).nodes[0]; } catch (_) {}
      return { status: el?.getAttribute('data-node-status'), error: el?.querySelector('[data-testid="node-error-video"]')?.textContent || '', node };
    }, nodeSel);
    if (final.status !== 'success') throw new Error(`[${action}] canvas run failed: ${final.error}`);
    // The autosave debounce may still be pending right after the status flips.
    await page.waitForFunction((sel) => { try { return JSON.parse(localStorage.getItem('muse2api_canvas_v1')).nodes[0].result?.url; } catch (_) { return false; } }, nodeSel, { timeout: 8000 });
    const waitSave = Date.now(); let savedNode = null;
    while (Date.now() - waitSave < 8000) { savedNode = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('muse2api_canvas_v1')).nodes[0]; } catch (_) { return null; } }); if (savedNode?.run?.status === 'success' && savedNode?.result?.url) break; await sleep(200); }
    if (!savedNode?.result?.url) throw new Error(`[${action}] result did not reach autosave`);
    const result = savedNode.result; const taskId = result.taskId;
    const detailRes = await page.evaluate((id) => window.museDesktop.apiRequest('/v1/videos/' + encodeURIComponent(id)), taskId);
    const task = detailRes?.data || {};
    const filename = path.basename(String(result.url).split('?')[0]);
    const mediaPath = path.join(profileDir, 'data', 'media', filename);
    if (!fs.existsSync(mediaPath)) throw new Error(`[${action}] real output file missing: ${mediaPath}`);
    const probe = probeVideo(mediaPath);
    const frames = {};
    for (const off of frameOffsets) frames[`${off}s`] = extractFrame(mediaPath, off, `${action}-${off}s.png`);
    const out = {
      chosenAction: action, prompt: promptText, started_at: startedAt, wall_seconds: Math.round((Date.now() - started) / 1000),
      canvas_node: { mode: savedNode.mode, videoAction: savedNode.videoAction, duration: savedNode.duration, result: { url: result.url, taskId: result.taskId, elapsed: result.elapsed, bytes: result.bytes, sourceMode: result.sourceMode, videoAction: result.videoAction } },
      backend_task: { id: task.id, kind: task.kind, status: task.status, progress: task.progress, elapsed: task.elapsed, total_elapsed: task.total_elapsed, account: task.account, url: task.url, api_prompt: task.api_prompt },
      output: { filename, bytes: fs.statSync(mediaPath).size, sha256: sha256(mediaPath), sha256_first16: sha256(mediaPath).slice(0, 16), identical_to_reference: sha256(mediaPath) === sha256(refVideo), ...probe, frames },
    };
    console.log(`[${action}] DONE wall=${out.wall_seconds}s task=${task.id} status=${task.status} account=${task.account} output=${out.output.bytes}B ${probe.width}x${probe.height} ${probe.duration_s}s codec=${probe.video_codec}`);
    const expectedMagic = action === 'extend' ? '无缝往下拍' : '不要接着它往下拍';
    if (!String(task.api_prompt || '').includes(expectedMagic)) throw new Error(`[${action}] backend task does not carry the expected instruction`);
    console.log(`[${action}] api_prompt contains expected instruction= true`);
    await page.click('[data-testid="canvas-fit"]'); await sleep(500);
    await page.evaluate(() => { document.querySelectorAll('video').forEach((v) => { try { v.pause(); v.currentTime = 0.2; } catch (_) {} }); }).catch(() => {});
    await sleep(900);
    const shot = path.join(shotsDir, shotName); await page.screenshot({ path: shot, timeout: 60000 }); out.screenshot = shot;
    return out;
  }

  evidence.runs.push(await runStage('edit', EDIT_PROMPT, 'canvas-20-real-video-edit-packaged-1440.png', [0.2, 4.0]));
  evidence.runs.push(await runStage('extend', EXTEND_PROMPT, 'canvas-21-real-video-extend-packaged-1440.png', [0.2, 2.5]));
  evidence.renderer_errors = errors;
  evidence.finished_at = nowIso();
  if (errors.length) code = 2;
} catch (e) {
  evidence.error = String(e && e.message || e); evidence.finished_at = nowIso(); code = 1;
  console.error('REAL CANVAS V2V PROBE FAILED:', evidence.error);
} finally {
  const out = path.join(evidenceDir, 'real-canvas-v2v-2026-12-25.json');
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  console.log('evidence:', out);
  if (app) await app.close().catch(() => {});
  await sleep(1500);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
}
process.exit(code);
