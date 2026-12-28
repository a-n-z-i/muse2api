/* Flow Canvas E2E — real Electron main/preload/renderer against a local mock backend on 127.0.0.1:18610.
 * Covers: docked library + socket geometry, node drag, Hand/Space/middle-mouse pan, cursor-anchored wheel zoom and fit,
 * library add/drag-in, typed port validation, connect/hover-delete/reconnect/disconnect, double-click rename + accent colours,
 * streaming SSE + interrupted partial output + non-stream fallback, whole-workflow execution and text→image→video chaining
 * (generated still read back through the sandboxed media IPC), text→video, image editing and image-to-video with uploads,
 * v2 autosave/reload, double-click quick-add search, marquee multi-select, multi-drag, Ctrl+D/Ctrl+C/X/V, Delete, undo/redo,
 * groups (Ctrl+G, rename, colour, move members, corner resize, dissolve), native workflow export via a stubbed Save dialog,
 * invalid-file rejection, import round-trip, templates, 1440/1221/1120 layouts.
 */
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const projectRoot = path.resolve(desktopDir, '..');
const outDir = path.join(projectRoot, 'docs', 'design', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
const fixtureImage = path.join(__dirname, 'fixtures', 'playground-ref.png');
const genResultPng = path.join(__dirname, 'fixtures', 'canvas-result.png');
const editResultPng = path.join(__dirname, 'fixtures', 'canvas-edit-result.png');
const demoReel = path.join(desktopDir, 'public', 'demo', 'reel-1.mp4');
const demoReel2 = path.join(desktopDir, 'public', 'demo', 'reel-2.mp4');
const refB64 = fs.readFileSync(fixtureImage).toString('base64');
const genB64 = fs.readFileSync(genResultPng).toString('base64');
const editB64 = fs.readFileSync(editResultPng).toString('base64');
const reel1B64 = fs.readFileSync(demoReel).toString('base64');
const reel2B64 = fs.readFileSync(demoReel2).toString('base64');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULT_PROMPT = '雨夜霓虹下的未来城市，一只戴着透明宇航头盔的橘猫漂浮在街角，镜头缓慢推近，电影感光影，细节丰富';
const DEFAULT_DRAFT = '用三个镜头描述这只雨夜里的宇航橘猫。';
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }

const captured = { chat: [], imageTasks: [], imageEdits: [], videos: [], mediaReads: [] };
const mockPolls = new Map();
const mockVideoProbes = new Map();
const stats = { total: 0, enabled: 0, disabled: 0, healthy: 0, error: 0, expiring: 0, expired: 0 };
function json(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}
function sseEvent(obj) { return 'data: ' + JSON.stringify(obj) + '\n\n'; }
function serveBuffer(req, res, type, data) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (!m) { res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-store' }); res.end(req.method === 'HEAD' ? undefined : data); return; }
  let start = m[1] ? Number(m[1]) : 0; let end = m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
  if (start > end || start >= data.length) { res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }); res.end(); return; }
  const chunk = data.subarray(start, end + 1);
  res.writeHead(206, { 'Content-Type': type, 'Content-Length': chunk.length, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : chunk);
}

const mock = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:18610');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  let body = null; try { body = raw ? JSON.parse(raw) : null; } catch (_) {}
  const p = u.pathname;
  if (p === '/healthz') return json(res, 200, { status: 'ok', time: Math.floor(Date.now() / 1000) });
  if (p === '/readyz') return json(res, 200, { status: 'ready', accounts: 0, browser_running: false });
  if (p === '/admin/status') return json(res, 200, { accounts: [], stats, generation_queue: { queue_timeout: 3600 }, tasks: [], media_count: 0, browser_running: false, essential_cookies: ['hatch_sess'], base_url: '', user_proxy: { enabled: false, server: '', username: '', has_password: false }, config: { site: 'https://muse.ai/', cdp_port: 19210, image_timeout: 240, video_timeout: 600, chat_timeout: 300, host: '127.0.0.1', port: 18610, public_base: '' } });
  if (p === '/admin/accounts') return json(res, 200, { accounts: [], stats });
  if (p === '/admin/tasks') return json(res, 200, { tasks: [] });
  if (p === '/admin/media') return json(res, 200, { media: [], count: 0 });
  if (p === '/admin/keepalive/status') return json(res, 200, { running: false });
  if (p === '/admin/generation-queue') return json(res, 200, { queue_timeout: 3600 });
  if (p === '/admin/proxy') return json(res, 200, { enabled: false, server: '', username: '', has_password: false });
  if (p === '/v1/models') return json(res, 200, { object: 'list', data: [] });

  if (p === '/v1/chat/completions' && req.method === 'POST') {
    captured.chat.push(body);
    if (body && body.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive' });
      const model = body.model || 'muse-spark';
      res.write(sseEvent({ id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] }));
      const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user')?.content || '';
      if (String(lastUser).includes('触发流式错误')) {
        await sleep(80);
        res.write(sseEvent({ id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { content: '部分输出' }, finish_reason: null }] }));
        await sleep(100);
        res.write(sseEvent({ error: { message: '模拟上游中断，请重试', type: 'server_error', code: 502 } }));
        res.write('data: [DONE]\n\n'); res.end(); return;
      }
      const pieces = ['你好，', '这是', '流式', '输出测试。\n', '```python\nprint("hi")\n```'];
      for (const piece of pieces) {
        await sleep(230);
        const event = sseEvent({ id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] });
        const buf = Buffer.from(event, 'utf8'); const cut = Math.max(1, Math.floor(buf.length / 2));
        res.write(buf.subarray(0, cut)); await sleep(14); res.write(buf.subarray(cut));
      }
      res.write(sseEvent({ id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { total_tokens: 42 } }));
      res.write('data: [DONE]\n\n'); res.end(); return;
    }
    return json(res, 200, { id: 'chatcmpl-mock-plain', object: 'chat.completion', created: 1, model: body?.model || 'muse-spark', choices: [{ index: 0, message: { role: 'assistant', content: '非流式完整回复（mock）' }, finish_reason: 'stop' }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
  }

  if (p === '/v1/images/tasks' && req.method === 'POST') {
    captured.imageTasks.push(body);
    const id = `img_text_mock_${captured.imageTasks.length}`;
    return json(res, 202, { id, task_id: id, status: 'queued', progress: 0 });
  }
  if (p === '/v1/images/edits' && req.method === 'POST') {
    captured.imageEdits.push(body);
    const id = `img_edit_mock_${captured.imageEdits.length}`;
    return json(res, 202, { id, task_id: id, status: 'queued', progress: 0 });
  }
  let m = /^\/v1\/images\/tasks\/(img_text_mock_\d+)$/.exec(p);
  if (m && req.method === 'GET') {
    const reqBody = captured.imageTasks[Number(m[1].split('_').pop()) - 1] || {};
    if ((Number(reqBody.n) || 1) > 1) {
      const n = Number(reqBody.n); const bytes = fs.statSync(genResultPng).size;
      const images = Array.from({ length: n }, (_, i) => ({ filename: `mock-batch-${i + 1}.png`, url: `/v1/media/mock-batch-${i + 1}.png`, size: bytes, kind: 'image', width: 960, height: 600, upstream_width: 960, upstream_height: 600, size_applied: 'matched', index: i, account: `mock-acc-${i + 1}` }));
      return json(res, 200, { id: m[1], status: 'completed', progress: 100, n, completed_count: n, failed_count: 0, partial: false, images, data: images.map((x) => ({ ...x, bytes: x.size, size: '960x600' })) });
    }
    return json(res, 200, { id: m[1], status: 'completed', progress: 100, result: { filename: 'mock-image.png', url: '/v1/media/mock-image.png', bytes: fs.statSync(genResultPng).size, width: 960, height: 600, upstream_width: 960, upstream_height: 600, size_applied: 'exact' }, data: [{ url: '/v1/media/mock-image.png', bytes: fs.statSync(genResultPng).size, width: 960, height: 600, upstream_width: 960, upstream_height: 600, size: '960x600', size_applied: 'exact' }] });
  }
  m = /^\/v1\/images\/tasks\/(img_edit_mock_\d+)$/.exec(p);
  if (m && req.method === 'GET') {
    // Mirror the completed backend receipt: explicit 4K/custom pixels are the output dimensions,
    // while the upstream native size stays reported separately (so upscaling is visible).
    const lastEdit = captured.imageEdits[captured.imageEdits.length - 1] || {};
    let outW = 960, outH = 600, upstreamW = 960, upstreamH = 600;
    if (lastEdit.resolution === '4k') { outW = 2304; outH = 4096; }
    const custom = /^(\d+)x(\d+)$/.exec(String(lastEdit.resolution || ''));
    if (custom) { outW = Number(custom[1]); outH = Number(custom[2]); if (custom[1] === '1600') { upstreamW = 960; upstreamH = 600; } else { upstreamW = outW; upstreamH = outH; } }
    if (lastEdit.resolution === '4k') { upstreamW = 960; upstreamH = 600; }
    const meta = { width: outW, height: outH, upstream_width: upstreamW, upstream_height: upstreamH, size_applied: 'exact' };
    // Mirror the backend's copy-intent policy receipt so the canvas can show why absolute clean-up was suspended.
    const copyIntent = /文案|广告语|标语|口号|卖点|标题|文字|排版|logo|slogan|text/i.test(String(lastEdit.prompt || ''));
    const cleanOn = lastEdit.clean_output !== false;
    const cleanReceipt = { clean_output: cleanOn, clean_output_effective: cleanOn && !copyIntent, clean_output_copy_intent: copyIntent, clean_output_reason: !cleanOn ? 'clean_output_off' : copyIntent ? 'copy_requested_conflict' : 'clean_scoped_to_overlay' };
    // v3.0 live-progress scenario (only when explicitly requested by the E2E prompt marker): emit real intermediate
    // phases and incrementally expose each completed batch image, mirroring app.py's task.images updates.
    if (String(lastEdit.prompt || '').includes('__LIVE_PROGRESS__')) {
      const poll = (mockPolls.get(m[1]) || 0) + 1; mockPolls.set(m[1], poll);
      const n = Number(lastEdit.n) || 1; const bytes = fs.statSync(editResultPng).size;
      const all = Array.from({ length: n }, (_, i) => ({ filename: `mock-edit-batch-${i + 1}.png`, url: `/v1/media/mock-edit-batch-${i + 1}.png`, size: bytes, kind: 'image', index: i, account: `mock-acc-${i + 1}`, ...meta }));
      if (poll < 5) {
        const stages = [[25, '模型正在理解素材与要求', 0], [40, '模型正在生成内容', 1], [62, '生成结果已出现，等待媒体就绪', 1], [92, '正在保存成片与生成预览', 2]][poll - 1];
        return json(res, 200, { id: m[1], status: 'processing', progress: stages[0], stage_label: stages[1], n, images: all.slice(0, stages[2]), completed_count: stages[2], failures: [], ...cleanReceipt });
      }
      return json(res, 200, { id: m[1], status: 'completed', progress: 100, n, completed_count: n, failed_count: 0, partial: false, images: all, data: all.map((x) => ({ ...x, bytes: x.size, size: `${outW}x${outH}` })), result: all[0], ...cleanReceipt });
    }
    if ((Number(lastEdit.n) || 1) > 1) {
      const n = Number(lastEdit.n); const bytes = fs.statSync(editResultPng).size;
      const images = Array.from({ length: n }, (_, i) => ({ filename: `mock-edit-batch-${i + 1}.png`, url: `/v1/media/mock-edit-batch-${i + 1}.png`, size: bytes, kind: 'image', index: i, account: `mock-acc-${i + 1}`, ...meta }));
      return json(res, 200, { id: m[1], status: 'completed', progress: 100, n, completed_count: n, failed_count: 0, partial: false, images, data: images.map((x) => ({ ...x, bytes: x.size, size: `${outW}x${outH}` })), ...cleanReceipt });
    }
    return json(res, 200, { id: m[1], status: 'completed', progress: 100, result: { filename: 'mock-edit.png', url: '/v1/media/mock-edit.png', bytes: fs.statSync(editResultPng).size, ...meta }, data: [{ url: '/v1/media/mock-edit.png', bytes: fs.statSync(editResultPng).size, ...meta, size: `${outW}x${outH}` }], ...cleanReceipt });
  }

  if (p === '/v1/videos' && req.method === 'POST') {
    captured.videos.push(body);
    const id = `vid_mock_${captured.videos.length}`;
    let probe;
    const probeMedia = [...(Array.isArray(body.images) ? body.images : []).map((ref) => ({ ref, kind: 'image' })), ...(Array.isArray(body.videos) ? body.videos : []).map((ref) => ({ ref, kind: 'video' }))];
    if (probeMedia.length >= 2) {
      const inputs = probeMedia.map(({ ref, kind }, index) => {
        const mm = /^data:([^;]+);base64,(.*)$/s.exec(String(ref || ''));
        const raw = Buffer.from(mm ? mm[2] : '', 'base64');
        return { index, kind, mime: mm ? mm[1] : (kind === 'video' ? 'video/mp4' : 'image/png'), bytes: raw.length, sha256_16: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16) };
      });
      probe = { schema: 'muse.attach-probe.v1', source: 'mocked-backend', endpoint: 'POST /v1/videos', model: body.model, requested_video_mode: body.video_mode || 'auto', effective_video_mode: body.video_mode || 'auto', received: inputs.length, kinds: inputs.map((x) => x.kind), inputs, expected: null, mounted: 0, status: 'queued', complete: false, sent: false, files: [], events: [] };
      mockVideoProbes.set(id, { base: probe, inputs });
    }
    return json(res, 200, { id, task_id: id, status: 'queued', progress: 2, stage_label: '已入队，等待可用账号', ...(probe ? { attachment_probe: probe } : {}) });
  }
  m = /^\/v1\/videos\/(vid_mock_\d+)$/.exec(p);
  if (m && req.method === 'GET') {
    const videoReq = captured.videos[Number(m[1].split('_').pop()) - 1] || {};
    // 视频生视频 keeps both backend modes: edit renders an edited clip, extend renders a longer continuation clip.
    const resultUrl = videoReq.video_mode === 'extend' ? '/v1/media/mock-video-extended.mp4' : videoReq.video_mode === 'edit' ? '/v1/media/mock-video-edited.mp4' : '/v1/media/mock-video.mp4';
    const probeEntry = mockVideoProbes.get(m[1]);
    if (probeEntry) {
      const poll = (mockPolls.get(m[1]) || 0) + 1; mockPolls.set(m[1], poll);
      const n = probeEntry.inputs.length;
      const files = probeEntry.inputs.map((x) => ({ index: x.index + 1, mime: x.mime, bytes: x.bytes, sha256_16: x.sha256_16 }));
      const mounted = Math.min(n, poll);
      const events = Array.from({ length: mounted }, (_, i) => ({ after_file: i + 1, confirmed_mounted: i + 1, needed: i + 1, elapsed_s: Number(((i + 1) * 0.35).toFixed(2)) }));
      const sent = poll >= n + 1; const complete = poll >= n;
      const attachment_probe = { ...probeEntry.base, expected: n, mounted: complete ? n : mounted, status: sent ? 'sent' : complete ? 'mounted' : 'uploading', complete, sent, elapsed_s: Number((poll * 0.3).toFixed(2)), files: complete ? files : files.slice(0, mounted), events };
      if (!sent) return json(res, 200, { id: m[1], status: 'processing', progress: complete ? 18 : 15, stage: complete ? 'prompt_sent' : 'preparing', stage_label: complete ? '提示词已发送，等待模型受理' : '正在逐个上传参考素材到浏览器输入框', attachment_probe });
      if (poll === n + 1) return json(res, 200, { id: m[1], status: 'processing', progress: 40, stage: 'generating', stage_label: '模型正在生成内容', attachment_probe });
      return json(res, 200, { id: m[1], status: 'succeeded', progress: 100, result: { url: resultUrl, bytes: fs.statSync(demoReel).size, filename: 'mock-video.mp4' }, attachment_probe });
    }
    if (String(videoReq.prompt || '').includes('__SLOW_VIDEO__')) {
      const poll = (mockPolls.get(m[1]) || 0) + 1; mockPolls.set(m[1], poll);
      const phases = [[2, 'queued', '已入队，等待可用账号'], [15, 'preparing', '已分配账号，正在准备生成环境'], [18, 'prompt_sent', '提示词已发送，等待模型受理'], [40, 'generating', '模型正在生成内容'], [66, 'extracting', '正在读取原始视频结果'], [90, 'finalizing', '正在保存成片与生成预览']];
      if (poll <= phases.length) return json(res, 200, { id: m[1], status: poll <= 1 ? 'queued' : 'processing', progress: phases[poll - 1][0], stage: phases[poll - 1][1], stage_label: phases[poll - 1][2] });
    }
    return json(res, 200, { id: m[1], status: 'succeeded', progress: 100, result: { url: resultUrl, bytes: fs.statSync(demoReel).size } });
  }

  if (p === '/v1/media/mock-image.png') return serveBuffer(req, res, 'image/png', fs.readFileSync(genResultPng));
  if (p === '/v1/media/mock-edit.png') return serveBuffer(req, res, 'image/png', fs.readFileSync(editResultPng));
  if (/^\/v1\/media\/mock-(?:edit-)?batch-\d+\.png$/.test(p)) return serveBuffer(req, res, 'image/png', fs.readFileSync(p.includes('edit') ? editResultPng : genResultPng));
  if (p === '/v1/media/mock-video.mp4') return serveBuffer(req, res, 'video/mp4', fs.readFileSync(demoReel));
  if (p === '/v1/media/mock-video-edited.mp4' || p === '/v1/media/mock-video-extended.mp4') return serveBuffer(req, res, 'video/mp4', fs.readFileSync(demoReel));
  json(res, 404, { detail: 'mock backend: unhandled ' + req.method + ' ' + p });
});
await new Promise((resolve) => mock.listen(18610, '127.0.0.1', resolve));
console.log('mock backend listening on 127.0.0.1:18610');

let app = null;
const errors = [];
// Throw-away Electron userData: the E2E never touches the real user's canvas autosave, login session or accounts.
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-canvas-e2e-'));
const exportFile = path.join(os.tmpdir(), `muse-canvas-e2e-${process.pid}.muse2api-flow.json`);
const badFile = path.join(os.tmpdir(), `muse-canvas-e2e-${process.pid}.bad.json`);
try {
  const env = { ...process.env, MUSE_DESKTOP_CLOSE_TO_TRAY: '0', MUSE_DESKTOP_WIDTH: '1440', MUSE_DESKTOP_HEIGHT: '900', MUSE_DESKTOP_USER_DATA: profileDir };
  delete env.MUSE_DESKTOP_DEMO; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: electronPath, args: [desktopDir], env, timeout: 120000 });
  const page = await app.firstWindow({ timeout: 60000 });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  await page.evaluate(() => {
    localStorage.setItem('muse2api_studio_theme', 'dark');
    localStorage.setItem('muse2api_studio_page', 'canvas');
    localStorage.setItem('muse2api_studio_sidebar', 'expanded');
    localStorage.removeItem('muse2api_canvas_v1');
  });
  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"]', { timeout: 30000 });
  await sleep(1500);

  const nodeSel = (type) => `.canvas-node[data-node-type="${type}"]`;
  const node = (type) => page.locator(nodeSel(type)).first();
  const countNodes = () => page.locator('.canvas-node').count();
  const countEdges = () => page.locator('[data-testid="canvas-edge"]').count();
  const attrOf = (type, name) => page.evaluate(({ sel, name }) => document.querySelector(sel)?.getAttribute(name), { sel: nodeSel(type), name });
  const zoomPct = async () => parseInt((await page.textContent('[data-testid="canvas-zoom-value"]')).replace('%', ''), 10);
  const worldStyle = () => page.locator('.canvas-world').getAttribute('style');
  const shellClass = () => page.locator('[data-testid="page-canvas"]').getAttribute('class');
  async function waitStatus(type, status, timeout = 20000) {
    // Local mock tasks can finish between two polls. When callers wait for 'running' to confirm submission,
    // accept an already-finished state too; the following waitIdle() assertion still requires a real success.
    await page.waitForFunction(({ sel, status }) => { const s = document.querySelector(sel)?.getAttribute('data-node-status'); return s === status || (status === 'running' && (s === 'success' || s === 'error')); }, { sel: nodeSel(type), status }, { timeout });
  }
  async function waitIdle(type, timeout = 25000) {
    await page.waitForFunction((sel) => { const s = document.querySelector(sel)?.getAttribute('data-node-status'); return s === 'success' || s === 'error'; }, nodeSel(type), { timeout });
    return attrOf(type, 'data-node-status');
  }
async function waitSaved(timeout = 6000) {
  try {
    await page.waitForFunction(() => document.querySelector('[data-testid="canvas-save-state"]')?.textContent.includes('已自动保存'), null, { timeout });
  } catch (e) {
    const diag = await page.evaluate(() => {
      let rawLen = -1; let rawError = '';
      try { rawLen = (localStorage.getItem('muse2api_canvas_v1') || '').length; } catch (err) { rawError = String(err); }
      return { saveText: document.querySelector('[data-testid="canvas-save-state"]')?.textContent || '', rawLen, rawError, title: document.querySelector('[data-testid="canvas-save-state"]')?.getAttribute('title') || '' };
    }).catch((err) => ({ diagError: String(err) }));
    throw new Error('autosave not confirmed within ' + timeout + 'ms: ' + JSON.stringify(diag) + ' (' + e.message + ')');
  }
}
  async function shot(name, settle = 420) {
    await page.mouse.move(300, 884); await sleep(settle);
    // Pause any playing preview so the compositor is quiet and the captured frame is deterministic.
    await page.evaluate(() => { document.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch (_) {} }); }).catch(() => {});
    await sleep(120);
    await page.screenshot({ path: path.join(outDir, name), timeout: 60000 });
    console.log('captured', name);
  }
  async function center(locator) { const b = await locator.boundingBox(); assert(b, 'locator has no bounding box'); return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b }; }
  async function dragPoints(a, b, steps = 14, button = 'left') {
    await page.mouse.move(a.x, a.y); await sleep(60); await page.mouse.down({ button }); await sleep(90);
    for (let i = 1; i <= steps; i += 1) { await page.mouse.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps); await sleep(16); }
    await page.mouse.move(b.x, b.y); await sleep(260); await page.mouse.up({ button }); await sleep(300);
  }
  async function dragLocators(a, b, steps = 14) { const ca = await center(a); const cb = await center(b); await dragPoints(ca, cb, steps); }
  const port = (type, dir, id) => node(type).locator(`.c-port[data-port-dir="${dir}"][data-port-id="${id}"]`);
  async function applyTemplate(id, expectName) {
    await page.click('[data-testid="canvas-template-btn"]');
    await page.waitForSelector('[data-testid="canvas-template-menu"]');
    await page.click(`[data-testid="template-${id}"]`);
    await page.getByRole('button', { name: '替换当前画布' }).click();
    await page.waitForFunction((name) => document.querySelector('[data-testid="canvas-name"]')?.textContent === name, expectName, { timeout: 5000 });
    await sleep(1050);
  }
  async function layoutReport() {
    return await page.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
      const lib = document.querySelector('[data-testid="canvas-library"]'); const stage = document.querySelector('[data-testid="canvas-stage"]');
      return { lib: r(lib), stage: r(stage), nodes: [...document.querySelectorAll('.canvas-node')].map((el) => ({ id: el.dataset.nodeId, type: el.dataset.nodeType, ...r(el) })), scrollW: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight };
    });
  }
  /** Pixel-level geometry audit: every rendered wire must start on its source OUTPUT socket and end on its target INPUT socket. */
  async function geometryReport() {
    return await page.evaluate(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
      const nodes = new Map([...document.querySelectorAll('.canvas-node')].map((el) => [el.dataset.nodeId, rect(el)]));
      const edges = [...document.querySelectorAll('[data-testid="canvas-edge"]')].map((g) => {
        const path = g.querySelector('.c-edge-line'); const a = path.getPointAtLength(0); const b = path.getPointAtLength(path.getTotalLength()); const m = path.getScreenCTM();
        const p1 = new DOMPoint(a.x, a.y).matrixTransform(m); const p2 = new DOMPoint(b.x, b.y).matrixTransform(m);
        const src = document.querySelector(`.canvas-node[data-node-id="${g.dataset.fromNode}"] .c-port[data-port-dir="out"][data-port-id="${g.dataset.fromPort}"]`);
        const dst = document.querySelector(`.canvas-node[data-node-id="${g.dataset.toNode}"] .c-port[data-port-dir="in"][data-port-id="${g.dataset.toPort}"]`);
        if (!src || !dst) return { id: g.dataset.edgeId, missingPort: true };
        const sr = rect(src); const dr = rect(dst); const sc = { x: sr.x + sr.w / 2, y: sr.y + sr.h / 2 }; const dc = { x: dr.x + dr.w / 2, y: dr.y + dr.h / 2 };
        const sn = nodes.get(g.dataset.fromNode); const dn = nodes.get(g.dataset.toNode);
        return { id: g.dataset.edgeId, type: g.dataset.edgeType, from: g.dataset.fromNode, to: g.dataset.toNode, startOffset: Math.hypot(p1.x - sc.x, p1.y - sc.y), endOffset: Math.hypot(p2.x - dc.x, p2.y - dc.y), startOnRight: sc.x > sn.x + sn.w / 2, endOnLeft: dc.x < dn.x + dn.w / 2 };
      });
      const portDock = [...document.querySelectorAll('.canvas-node')].flatMap((el) => {
        const nr = rect(el);
        return [...el.querySelectorAll('.c-port')].map((p) => { const pr = rect(p); const cx = pr.x + pr.w / 2; return { dir: p.dataset.portDir, sideOk: p.dataset.portDir === 'in' ? Math.abs(cx - nr.x) <= 1.6 : Math.abs(cx - nr.right) <= 1.6 }; });
      });
      return { edges, portDock };
    });
  }
  async function assertGeometry(label) {
    const rep = await geometryReport();
    for (const e of rep.edges) {
      assert(!e.missingPort, `${label}: edge ${e.id} references a missing socket`);
      assert(e.startOffset < 1.3 && e.endOffset < 1.3, `${label}: wire ${e.type} ${e.id} is not anchored to its sockets (start ${e.startOffset.toFixed(2)}px, end ${e.endOffset.toFixed(2)}px)`);
      assert(e.startOnRight && e.endOnLeft, `${label}: wire ${e.type} attaches to the wrong side (output must be right, input left)`);
    }
    for (const p of rep.portDock) assert(p.sideOk, `${label}: a ${p.dir} socket is not docked on the node edge`);
    return rep;
  }
  function assertLayout(tag, l, { collapsed = false } = {}) {
    assert(Math.abs(l.lib.right - l.stage.x) <= 1.5, `${tag}: node library is not docked beside the stage (lib.right=${l.lib.right}, stage.x=${l.stage.x})`);
    if (!collapsed) assert(l.lib.w >= 230, `${tag}: docked node library should be expanded, got width ${l.lib.w}`);
    if (collapsed) assert(l.lib.w <= 70, `${tag}: narrow layout should fold library to rail, got width ${l.lib.w}`);
    assert(l.scrollW <= l.vw, `${tag}: page overflows horizontally`);
    for (const n of l.nodes) assert(n.x >= l.stage.x - 1 && n.right <= l.stage.right + 1 && n.y >= l.stage.y - 1 && n.bottom <= l.stage.bottom + 1, `${tag}: node ${n.type} outside stage: ${JSON.stringify(n)} vs ${JSON.stringify(l.stage)}`);
  }

  /* ========== 1. default graph, docked library, socket geometry ========== */
  assert(await countNodes() === 4, 'default workflow must start with four nodes');
  assert(await countEdges() === 3, 'default workflow must start with three links');
  assert((await page.textContent('[data-testid="canvas-name"]')) === '灵感流水线', 'default template name mismatch');
  assert(await page.locator('[data-testid="canvas-add-prompt"]').count() === 1, 'node library missing');
  assert(await page.locator('[data-testid="canvas-add-prompt"]').isVisible(), 'node library should start docked and visible at 1440');
  assert(await node('chat').getAttribute('data-node-status') === 'idle', 'chat should start idle');
  assert(await page.inputValue(`${nodeSel('prompt')} [data-testid="prompt-textarea"]`) === DEFAULT_PROMPT, 'default prompt text mismatch');
  const layout1440 = await layoutReport();
  assertLayout('1440', layout1440);
  const geo0 = await assertGeometry('default graph');
  assert(await page.isDisabled('[data-testid="canvas-undo"]') && await page.isDisabled('[data-testid="canvas-redo"]'), 'fresh canvas should have empty undo/redo stacks');
  assert(await page.locator('[data-testid="canvas-import-btn"]').isVisible() && await page.locator('[data-testid="canvas-export-btn"]').isVisible(), 'import/export buttons missing');
  console.log('default geometry:', JSON.stringify({ zoom: await zoomPct(), library: layout1440.lib, stage: layout1440.stage, wireOffsetsPx: geo0.edges.map((e) => ({ type: e.type, start: +e.startOffset.toFixed(2), end: +e.endOffset.toFixed(2) })) }));
  console.log('PASS: docked node library never covers the stage; 4 nodes / 3 links fit 1440 and every wire lands exactly on its output→input sockets');
  await shot('canvas-01-pipeline-idle-1440.png');

  /* ========== 2. pan (hand / space / middle mouse) + smooth anchored zoom + fit ========== */
  const baseZoom = await zoomPct(); const initialWorld = await worldStyle();
  const st0 = layout1440.stage; const blank = { x: st0.x + 140, y: st0.bottom - 100 };
  const imageStyleBefore = await node('image').getAttribute('style');
  await page.click('[data-testid="canvas-mode-hand"]'); await sleep(150);
  assert((await shellClass()).includes('is-hand'), 'hand mode class missing');
  await dragPoints(blank, { x: blank.x - 54, y: blank.y - 32 }, 10);
  assert(await worldStyle() !== initialWorld, 'hand-mode drag did not pan the canvas');
  assert(await node('image').getAttribute('style') === imageStyleBefore, 'hand-mode panning must not move nodes in world space');
  const worldAfterHand = await worldStyle();
  await page.click('[data-testid="canvas-mode-select"]'); await sleep(150);
  assert(!(await shellClass()).includes('is-hand'), 'select mode should be restored');
  // Hold Space and drag with the left button: temporary hand mode from Select.
  await page.keyboard.down('Space'); await sleep(120);
  assert((await shellClass()).includes('is-hand'), 'holding Space should switch to temporary hand mode');
  await dragPoints(blank, { x: blank.x + 36, y: blank.y + 18 }, 8);
  await page.keyboard.up('Space'); await sleep(180);
  assert(await worldStyle() !== worldAfterHand, 'Space + drag did not pan the canvas');
  assert(!(await shellClass()).includes('is-hand'), 'releasing Space should leave temporary hand mode');
  const worldAfterSpace = await worldStyle();
  // Middle-button drag pans even while Select mode is active.
  await dragPoints(blank, { x: blank.x + 22, y: blank.y - 14 }, 8, 'middle');
  assert(await worldStyle() !== worldAfterSpace, 'middle-button drag did not pan the canvas');
  await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  assert(await zoomPct() === baseZoom, `fit should restore the initial ${baseZoom}% framing, got ${await zoomPct()}%`);
  assert(await worldStyle() === initialWorld, 'fit should restore the same view transform after panning only');
  // Wheel zoom is continuous and anchored on the cursor.
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.wheel(0, -360); await sleep(420);
  const zoomIn = await zoomPct();
  assert(zoomIn > baseZoom && zoomIn <= 400, `wheel up should zoom in smoothly (${baseZoom}% -> ${zoomIn}%)`);
  await page.mouse.wheel(0, 360); await sleep(420);
  const zoomBack = await zoomPct();
  assert(zoomBack < zoomIn && Math.abs(zoomBack - baseZoom) <= 2, `wheel down should return smoothly to the anchored zoom (${zoomIn}% -> ${zoomBack}%, baseline ${baseZoom}%)`);
  await page.click('[data-testid="canvas-fit"]'); await sleep(450);
  console.log(`PASS: infinite pan via Hand / Space+drag / middle mouse; wheel zoom ${baseZoom}% -> ${zoomIn}% -> ${zoomBack}%; fit restores exact framing`);
  await assertGeometry('after viewport moves');

  /* ========== 3. create from library, type guard, delete/reconnect edge, undo/redo cascades ========== */
  await page.click('[data-testid="canvas-add-prompt"]'); await sleep(450);
  assert(await countNodes() === 5, 'library click did not add prompt node');
  const newPrompt = page.locator(nodeSel('prompt')).last();
  assert((await newPrompt.getAttribute('class')).includes('is-selected'), 'new node should be selected');
  await sleep(450); await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  const edgesBeforeInvalid = await countEdges();
  await dragLocators(newPrompt.locator('.c-port[data-port-dir="out"]'), port('video', 'in', 'image'));
  assert(await countEdges() === edgesBeforeInvalid, 'type-mismatched connection must be rejected');
  const toastText = await page.locator('.fui-Toast').last().innerText().catch(() => '');
  assert(toastText.includes('无法连接') && toastText.includes('类型不匹配'), 'invalid connection should explain the type mismatch: ' + toastText);
  await dragLocators(newPrompt.locator('.c-port[data-port-dir="out"]'), port('chat', 'in', 'text'));
  assert(await countEdges() === 4, 'valid text→text connection was not created');
  assert((await port('chat', 'in', 'text').getAttribute('class')).includes('is-connected'), 'chat input should show connected state');
  await assertGeometry('after new text link into chat input');
  // Hover × on the orange link, then reconnect the still-present output by dragging it again.
  const orangeEdge = page.locator('[data-testid="canvas-edge"][data-edge-type="image"]');
  assert(await orangeEdge.count() === 1, 'expected one image edge before delete');
  await orangeEdge.locator('.c-edge-hit').hover({ force: true }); await sleep(250);
  await orangeEdge.locator('.c-edge-x').click(); await sleep(320);
  assert(await countEdges() === 3, 'edge hover delete did not remove the image link');
  assert(await page.locator('[data-testid="canvas-edge"][data-edge-type="image"]').count() === 0, 'image edge still rendered after delete');
  assert(!(await port('video', 'in', 'image').getAttribute('class')).includes('is-connected'), 'video image input should disconnect after edge delete');
  await dragLocators(node('image').locator('.c-port[data-port-dir="out"][data-port-id="image"]'), port('video', 'in', 'image'));
  assert(await countEdges() === 4 && await page.locator('[data-testid="canvas-edge"][data-edge-type="image"]').count() === 1, 'reconnect image→video failed');
  assert((await port('video', 'in', 'image').getAttribute('class')).includes('is-connected'), 'video image input should be connected again');
  await assertGeometry('after reconnecting image output → video input');
  // Delete the extra prompt: its attached text link disappears too. Undo restores both; redo removes both again.
  const newHead = await center(newPrompt.locator('.c-node-head'));
  await page.mouse.click(newHead.x, newHead.y); await sleep(220);
  assert((await newPrompt.getAttribute('class')).includes('is-selected'), 'clicking added node should select it');
  await page.keyboard.press('Delete'); await sleep(380);
  assert(await countNodes() === 4 && await countEdges() === 3, 'deleting a node must also remove its attached links');
  assert(!(await page.isDisabled('[data-testid="canvas-undo"]')), 'undo button should enable after delete');
  await page.keyboard.press('Control+z'); await sleep(420);
  assert(await countNodes() === 5 && await countEdges() === 4, 'Ctrl+Z did not restore the deleted node and its link');
  await assertGeometry('after undo of node deletion');
  await page.keyboard.press('Control+y'); await sleep(420);
  assert(await countNodes() === 4 && await countEdges() === 3, 'Ctrl+Y did not redo the cascaded node deletion');
  assert(!(await port('chat', 'in', 'text').getAttribute('class')).includes('is-connected'), 'chat input should be free again after redo');
  await page.click('[data-testid="canvas-fit"]'); await sleep(420);
  console.log('PASS: library create → type mismatch rejected → valid link → hover × → reconnect → cascade delete → Ctrl+Z/Ctrl+Y restore and redo');

  /* ========== 4. node customisation: rename title, accent colour, undo/redo ========== */
  await page.locator(`${nodeSel('prompt')} [data-testid="node-title"]`).dblclick(); await sleep(200);
  await page.waitForSelector(`${nodeSel('prompt')} [data-testid="node-title-input"]`);
  await page.fill(`${nodeSel('prompt')} [data-testid="node-title-input"]`, '主视觉提示词');
  await page.keyboard.press('Enter'); await sleep(320);
  assert((await node('prompt').locator('[data-testid="node-title"]').innerText()) === '主视觉提示词', 'custom title was not applied');
  assert((await page.locator('[data-testid="selection-label"]').innerText()).includes('主视觉提示词'), 'selection toolbar should show the custom title');
  await page.click('[data-testid="node-color-#ffb35c"]'); await sleep(320);
  assert((await node('prompt').evaluate((el) => el.style.getPropertyValue('--node-accent'))) === '#ffb35c', 'node accent override was not applied');
  await page.mouse.click(300, 880); // blur / neutral area; keyboard shortcuts need body focus
  await page.keyboard.press('Control+z'); await sleep(320);
  assert((await node('prompt').evaluate((el) => el.style.getPropertyValue('--node-accent'))) !== '#ffb35c', 'undo should revert the colour change');
  assert((await node('prompt').locator('[data-testid="node-title"]').innerText()) === '主视觉提示词', 'undoing colour must not revert the title');
  await page.keyboard.press('Control+z'); await sleep(320);
  assert((await node('prompt').locator('[data-testid="node-title"]').innerText()) === '文本提示', 'second undo should revert the rename');
  await page.keyboard.press('Control+y'); await sleep(320);
  assert((await node('prompt').locator('[data-testid="node-title"]').innerText()) === '主视觉提示词', 'redo should restore the rename');
  await page.keyboard.press('Control+y'); await sleep(320);
  assert((await node('prompt').evaluate((el) => el.style.getPropertyValue('--node-accent'))) === '#ffb35c', 'second redo should restore the colour');
  console.log('PASS: double-click rename + accent colour customisation with per-step undo/redo');

  /* ========== 5. chat node: SSE streaming, interrupted partial, non-stream fallback ========== */
  await node('chat').locator('[data-testid="chat-send"]').click();
  await page.waitForFunction((sel) => { const n = document.querySelector(sel); const a = n?.querySelector('[data-testid="canvas-chat-message"][data-role="assistant"]'); return n?.dataset.nodeStatus === 'running' && a?.innerText.includes('你好，'); }, nodeSel('chat'), { timeout: 6000 });
  const partialText = await node('chat').locator('[data-testid="canvas-chat-message"][data-role="assistant"]').last().innerText();
  assert(partialText.includes('你好，') && !partialText.includes('print("hi")'), 'streaming should show incremental partial text before completion: ' + partialText);
  await shot('canvas-02-chat-streaming-1440.png', 120);
  assert(await waitIdle('chat') === 'success', 'streaming chat should finish successfully');
  const streamText = await node('chat').locator('[data-testid="canvas-chat-thread"]').innerText();
  assert(streamText.includes('你好，这是流式输出测试。') && streamText.includes('print("hi")'), 'streamed final answer missing: ' + streamText);
  assert(captured.chat.length === 1 && captured.chat[0].stream === true && captured.chat[0].model === 'muse-spark', 'stream request payload wrong');
  assert(captured.chat[0].messages.length === 1 && captured.chat[0].messages[0].role === 'user' && captured.chat[0].messages[0].content === DEFAULT_DRAFT, 'first chat request messages wrong: ' + JSON.stringify(captured.chat[0].messages));
  assert(await page.inputValue(`${nodeSel('chat')} [data-testid="chat-input"]`) === '', 'composer should clear after sending');
  console.log('captured chat (stream):', JSON.stringify({ stream: captured.chat[0].stream, messages: captured.chat[0].messages.length, partialObserved: partialText.replace(/\s+/g, ' ').slice(0, 44) }));
  await page.fill(`${nodeSel('chat')} [data-testid="chat-input"]`, '触发流式错误');
  await node('chat').locator('[data-testid="chat-send"]').click();
  assert(await waitIdle('chat') === 'error', 'error SSE event should mark node failed');
  const errText = await node('chat').innerText();
  assert(errText.includes('部分输出') && errText.includes('模拟上游中断，请重试'), 'partial output and error reason must both be visible: ' + errText.slice(0, 420));
  assert((await node('chat').locator('[data-testid="node-status"]').innerText()).includes('执行失败'), 'error status line missing');
  await page.click(`${nodeSel('chat')} [data-testid="chat-stream-toggle"]`); await sleep(200);
  assert(await node('chat').locator('[data-testid="chat-stream-toggle"]').getAttribute('aria-checked') === 'false', 'stream switch did not turn off');
  await page.fill(`${nodeSel('chat')} [data-testid="chat-input"]`, '请用非流式回答');
  await node('chat').locator('[data-testid="chat-send"]').click();
  assert(await waitIdle('chat') === 'success', 'non-stream chat should finish successfully');
  const plainText = await node('chat').locator('[data-testid="canvas-chat-message"][data-role="assistant"]').last().innerText();
  assert(plainText.includes('非流式完整回复（mock）'), 'non-stream reply missing: ' + plainText);
  assert(captured.chat.length === 3 && captured.chat[2].stream === false, 'non-stream request did not send stream=false');
  assert(!captured.chat[2].messages.some((m) => String(m.content).includes('部分输出')), 'interrupted partial assistant output leaked into the next request history');
  console.log('PASS: chat node SSE partial → final → error event keeps partial + reason → toggle non-stream returns complete reply');

  /* ========== 6. whole workflow through the real execution engine ========== */
  await applyTemplate('pipeline', '灵感流水线');
  assert(await countNodes() === 4 && await countEdges() === 3, 'fresh pipeline should have 4 nodes / 3 links');
  assert(await node('video').locator('[data-testid="video-result-el"]').count() === 0, 'fresh video node should have no result');
  const tRun = Date.now();
  await page.click('[data-testid="canvas-run-all"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="canvas-run-all"]')?.disabled === true, null, { timeout: 3000 });
  await page.waitForFunction(() => [...document.querySelectorAll('.canvas-node')].filter((n) => ['chat', 'image', 'video'].includes(n.dataset.nodeType)).every((n) => n.dataset.nodeStatus === 'success' || n.dataset.nodeStatus === 'error'), null, { timeout: 40000 });
  await sleep(700);
  console.log('whole workflow wall time ms:', Date.now() - tRun);
  const runDebug = await page.evaluate(() => ({ statuses: [...document.querySelectorAll('.canvas-node')].map((n) => `${n.dataset.nodeType}:${n.dataset.nodeStatus}`), errors: [...document.querySelectorAll('.c-error-box')].map((e) => e.innerText), captured: null }));
  for (const type of ['chat', 'image', 'video']) assert(await attrOf(type, 'data-node-status') === 'success', `${type} node failed in Run workflow: ${JSON.stringify(runDebug)} requests=${JSON.stringify({ chat: captured.chat.length, imageTasks: captured.imageTasks.length, videos: captured.videos.length })}`);
  assert(captured.chat.length === 4 && captured.chat[3].stream === true && captured.chat[3].messages[0].content === DEFAULT_DRAFT, 'workflow chat request wrong');
  assert(captured.imageTasks.length === 1, 'workflow should call /v1/images/tasks once');
  const genReq = captured.imageTasks[0];
  assert(genReq.model === 'muse-image-2.0' && genReq.prompt === DEFAULT_PROMPT && genReq.size === '16:9' && genReq.resolution === '3k' && genReq.timeout === 600 && !('images' in genReq), 'text-to-image payload wrong: ' + JSON.stringify({ ...genReq, prompt: genReq.prompt?.slice(0, 30) }));
  assert(captured.videos.length === 1, 'workflow should call /v1/videos once');
  const vidReq = captured.videos[0];
  assert(vidReq.model === 'muse-video-2.0' && vidReq.prompt === DEFAULT_PROMPT && vidReq.duration === 8 && !('size' in vidReq), 'image-to-video payload wrong');
  assert(Array.isArray(vidReq.images) && vidReq.images.length === 1, 'image-to-video must send exactly one starting frame');
  assert(vidReq.images[0] === `data:image/png;base64,${genB64}`, 'starting frame is not the generated PNG read back through the local media bridge');
  const resultState = await page.evaluate(() => ({
    img: document.querySelector('[data-testid="image-result-img"]')?.getAttribute('src'), imgLoaded: Boolean(document.querySelector('[data-testid="image-result-img"]')?.naturalWidth > 0),
    video: document.querySelector('[data-testid="video-result-el"]')?.getAttribute('src'), chat: [...document.querySelectorAll('.canvas-node[data-node-type="chat"] [data-testid="canvas-chat-message"]')].map((e) => e.innerText).join('\n'),
    statuses: [...document.querySelectorAll('.canvas-node')].map((n) => `${n.dataset.nodeType}:${n.dataset.nodeStatus}`), errors: [...document.querySelectorAll('.c-error-box')].map((e) => e.innerText),
  }));
  assert(resultState.imgLoaded && resultState.img.includes('/v1/media/mock-image.png'), 'image result did not render: ' + resultState.img);
  assert(resultState.video && resultState.video.includes('/v1/media/mock-video.mp4'), 'video result element missing: ' + resultState.video);
  assert(resultState.chat.includes('流式输出测试'), 'workflow chat reply missing on canvas');
  assert(resultState.errors.length === 0, 'workflow nodes reported errors: ' + resultState.errors.join(' | '));
  await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  await assertGeometry('completed pipeline');
  await shot('canvas-03-pipeline-complete-1440.png', 3600);
  console.log('captured workflow requests:', JSON.stringify({ chatStream: captured.chat[3].stream, image: { model: genReq.model, promptChars: genReq.prompt.length, size: genReq.size }, video: { model: vidReq.model, duration: vidReq.duration, size: vidReq.size || null, images: vidReq.images.length, imageBytes: Buffer.from(vidReq.images[0].split(',')[1], 'base64').length } }));
  console.log('PASS: Run workflow executes chat → text-to-image → image-to-video; generated still feeds the video node through the loopback-only media IPC');

  /* ========== 7. autosave v2 across reload ========== */
  await waitSaved();
  const savedRaw = await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1'));
  const saved = JSON.parse(savedRaw);
  assert(saved.version === 2 && Array.isArray(saved.groups) && saved.nodes.length === 4 && saved.edges.length === 3, 'autosave v2 document shape wrong');
  assert(saved.nodes.every((n) => n.run.status !== 'running'), 'autosaved document must not persist running state');
  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"]', { timeout: 30000 }); await sleep(1500);
  assert(await countNodes() === 4 && await countEdges() === 3, 'graph was not restored after reload');
  for (const type of ['chat', 'image', 'video']) assert(await attrOf(type, 'data-node-status') === 'success', `${type} result status lost after reload`);
  assert((await page.locator(`${nodeSel('chat')} [data-testid="canvas-chat-thread"]`).innerText()).includes('流式输出测试'), 'chat messages were not restored');
  assert(await page.locator('[data-testid="image-result-img"]').count() === 1 && await page.locator('[data-testid="video-result-el"]').count() === 1, 'media results were not restored');
  await assertGeometry('after reload');
  console.log('PASS: v2 autosave restores workflow, chat history, generated media and node statuses after reload');

  /* ========== 8. text→video via per-node controls ========== */
  await node('video').locator('[data-testid="video-mode-text"]').click(); await sleep(250);
  assert(await node('video').locator('[data-testid="video-result-el"]').count() === 0, 'switching to text-to-video should clear old video result');
  await node('video').locator('[data-testid="video-duration"]').selectOption('10'); await sleep(200);
  const videosBeforeText = captured.videos.length;
  await node('video').locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'text-to-video node failed');
  assert(captured.videos.length === videosBeforeText + 1, 'text-to-video did not POST /v1/videos exactly once');
  const textReq = captured.videos[captured.videos.length - 1];
  assert(textReq.model === 'muse-video-2.0' && textReq.prompt === DEFAULT_PROMPT && textReq.duration === 10 && textReq.size === '16:9' && !('images' in textReq), 'text-to-video payload wrong: ' + JSON.stringify({ ...textReq, prompt: textReq.prompt?.slice(0, 20) }));
  assert(await node('video').locator('[data-testid="video-result-el"]').count() === 1, 'text-to-video result did not render');
  console.log('PASS: video node switched to 文生视频 → duration 10 / size 16:9 / no images → result rendered');

  /* ========== 9. image edit template: missing-reference guard, upload, linked references ========== */
  await applyTemplate('editImage', '图像编辑');
  assert(await countNodes() === 3 && await countEdges() === 2, 'edit template shape wrong');
  await assertGeometry('edit template wires');
  // High-resolution pixel controls are visible and independent from the ratio selector.
  assert(await node('image').locator('[data-testid="image-resolution"]').inputValue() === '3k', 'new image node should default to 3K output, not a low preset');
  assert((await node('image').locator('[data-testid="image-target-size"]').innerText()).includes('原比例 · 长边3072px'), 'edit auto default should explain the 3K long-edge target');
  assert((await node('image').locator('[data-testid="image-resolution"] option').allInnerTexts()).join('|') === '2K · 高清|3K · 超清（推荐）|4K · 超高清|原图像素 · 不放大（仅编辑）|自定义像素…', 'resolution selector labels wrong');
  await node('image').locator('[data-testid="run-image"]').click(); await sleep(350);
  assert(await attrOf('image', 'data-node-status') === 'error', 'image edit without a reference must fail validation');
  assert(captured.imageEdits.length === 0, 'image edit without a reference must not send a request');
  const missingRefText = await node('image').locator('[data-testid="node-error-image"]').innerText();
  assert(missingRefText.includes('还没有输出图像'), 'missing-reference reason should point at the empty upstream asset: ' + missingRefText);
  await page.setInputFiles('[data-testid="asset-file-input"]', fixtureImage);
  await page.waitForSelector('[data-testid="asset-preview"] img', { timeout: 8000 });
  assert((await node('asset').innerText()).includes('素材就绪'), 'asset node should report ready after upload');
  assert((await node('image').locator('[data-testid="image-ref-linked-note"]').innerText()).includes('1 张参考图'), 'image node should show a compact linked source/count note instead of duplicating the asset preview');
  await node('image').locator('[data-testid="run-image"]').click();
  await waitStatus('image', 'running', 3000);
  assert(await waitIdle('image') === 'success', 'image edit node failed');
  assert(captured.imageEdits.length === 1, '/v1/images/edits not called once');
  const editReq = captured.imageEdits[0];
  assert(editReq.model === 'muse-image-2.0' && editReq.prompt.includes('日落时的海边') && editReq.async === true && editReq.timeout === 600, 'image edit payload wrong');
  assert(editReq.size === 'auto' && editReq.resolution === '3k' && editReq.clean_output === true, 'image edit must explicitly request reference-aspect 3K output and default clean_output=true: ' + JSON.stringify({ size: editReq.size, resolution: editReq.resolution, clean_output: editReq.clean_output }));
  assert(Array.isArray(editReq.images) && editReq.images.length === 1 && editReq.images[0] === `data:image/png;base64,${refB64}`, 'image edit did not send the uploaded reference');
  await page.waitForFunction(() => { const i = document.querySelector('[data-testid="image-result-img"]'); return Boolean(i && i.naturalWidth > 0); }, null, { timeout: 10000 }).catch(() => {});
  assert(await page.evaluate(() => { const i = document.querySelector('[data-testid="image-result-img"]'); return Boolean(i && i.naturalWidth > 0); }), 'image edit result did not render');
  const editCaption = await node('image').locator('[data-testid="image-result"] .c-result-caption').innerText();
  assert(editCaption.includes('输出 960×600 px'), 'image result should show actual output pixel dimensions (not file KB): ' + editCaption);
  assert(!/\bKB\b|\bMB\b/.test(editCaption), 'image caption should lead with pixels, not file-size KB/MB: ' + editCaption);
  assert(await node('image').locator('[data-testid="image-clean-toggle"]').getAttribute('aria-checked') === 'true', 'clean-output switch should default on in edit mode');
  // Clicking the already-active mode is a no-op: it must not wipe the result that is being previewed.
  await node('image').locator('[data-testid="image-mode-edit"]').click(); await sleep(260);
  assert(await node('image').locator('[data-testid="image-result-img"]').count() === 1 && await attrOf('image', 'data-node-status') === 'success', 'clicking the active edit tab must keep the current result');
  await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  await shot('canvas-04-image-edit-1440.png', 3400);
  // Turn the visible clean-output switch off and choose a fixed ratio: both choices must reach the backend.
  await node('image').locator('[data-testid="image-clean-toggle"]').click(); await sleep(220);
  assert(await node('image').locator('[data-testid="image-clean-toggle"]').getAttribute('aria-checked') === 'false', 'clean-output switch did not turn off');
  assert((await node('image').locator('[data-testid="image-clean-toggle"]').innerText()).includes('保留文案'), 'clean-output off state should say poster copy is kept');
  await node('image').locator('[data-testid="image-size"]').selectOption('9:16'); await sleep(200);
  assert((await node('image').locator('[data-testid="image-target-size"]').innerText()) === '1728×3072 px', '3K + 9:16 should preview exact 1728×3072 pixels');
  await node('image').locator('[data-testid="run-image"]').click();
  await waitStatus('image', 'running', 3000);
  assert(await waitIdle('image') === 'success', 'second image edit with clean_output=false failed');
  assert(captured.imageEdits.length === 2, 'second image edit did not POST /v1/images/edits');
  const editReq2 = captured.imageEdits[1];
  assert(editReq2.size === '9:16' && editReq2.resolution === '3k' && editReq2.clean_output === false && editReq2.prompt.includes('日落时的海边'), 'fixed ratio / 3K resolution / clean_output=false were not submitted: ' + JSON.stringify({ size: editReq2.size, resolution: editReq2.resolution, clean_output: editReq2.clean_output }));
  assert(Array.isArray(editReq2.images) && editReq2.images.length === 1 && editReq2.images[0] === `data:image/png;base64,${refB64}`, 'second edit lost the reference image');
  // 4K tier keeps the same 9:16 ratio but changes the real target pixels to 2304×4096.
  await node('image').locator('[data-testid="image-resolution"]').selectOption('4k'); await sleep(220);
  assert((await node('image').locator('[data-testid="image-target-size"]').innerText()) === '2304×4096 px', '4K + 9:16 should preview exact 2304×4096 pixels');
  await node('image').locator('[data-testid="run-image"]').click();
  await waitStatus('image', 'running', 3000);
  assert(await waitIdle('image') === 'success', '4K image edit failed');
  assert(captured.imageEdits.length === 3, '4K image edit did not POST /v1/images/edits');
  const editReq3 = captured.imageEdits[2];
  assert(editReq3.size === '9:16' && editReq3.resolution === '4k' && editReq3.clean_output === false && editReq3.images.length === 1 && editReq3.images[0] === `data:image/png;base64,${refB64}`, '4K edit payload lost ratio/reference/clean toggle: ' + JSON.stringify({ size: editReq3.size, resolution: editReq3.resolution, clean: editReq3.clean_output, images: editReq3.images?.length }));
  const caption4k = await node('image').locator('[data-testid="image-result"] .c-result-caption').innerText();
  assert(caption4k.includes('输出 2304×4096 px') && caption4k.includes('上游原图 960×600 等比放大'), '4K caption must show actual pixels and transparently disclose upscaled native source: ' + caption4k);
  // Custom pixels: selects prefill from 4K+9:16, both numbers are editable, exact WxH overrides ratio preset.
  await node('image').locator('[data-testid="image-resolution"]').selectOption('custom'); await sleep(220);
  assert(await node('image').locator('[data-testid="image-custom-width"]').inputValue() === '2304' && await node('image').locator('[data-testid="image-custom-height"]').inputValue() === '4096', 'custom inputs should prefill from current tier+ratio');
  await node('image').locator('[data-testid="image-custom-width"]').fill('1600');
  await node('image').locator('[data-testid="image-custom-height"]').fill('2400'); await sleep(220);
  assert((await node('image').locator('[data-testid="image-target-size"]').innerText()) === '自定义 1600×2400 px', 'custom target summary did not update live');
  await node('image').locator('[data-testid="run-image"]').click();
  await waitStatus('image', 'running', 3000);
  assert(await waitIdle('image') === 'success', 'custom-pixel image edit failed');
  assert(captured.imageEdits.length === 4, 'custom-pixel edit did not POST /v1/images/edits');
  const editReq4 = captured.imageEdits[3];
  assert(editReq4.resolution === '1600x2400' && editReq4.size === 'auto' && editReq4.clean_output === false && editReq4.images.length === 1 && editReq4.images[0] === `data:image/png;base64,${refB64}`, 'custom pixels must override ratio, retain clean toggle and reference: ' + JSON.stringify({ size: editReq4.size, resolution: editReq4.resolution, clean: editReq4.clean_output, images: editReq4.images?.length }));
  const captionCustom = await node('image').locator('[data-testid="image-result"] .c-result-caption').innerText();
  assert(captionCustom.includes('输出 1600×2400 px') && captionCustom.includes('上游原图 960×600 等比放大'), 'custom-pixel caption wrong: ' + captionCustom);
  // Invalid pixels are rejected in the renderer before any request leaves the app.
  await node('image').locator('[data-testid="image-custom-width"]').fill('10'); await sleep(180);
  await node('image').locator('[data-testid="run-image"]').click(); await sleep(350);
  assert(captured.imageEdits.length === 4, 'invalid custom pixel size must not reach backend');
  const pixelError = await node('image').locator('[data-testid="node-error-image"]').innerText();
  assert(pixelError.includes('自定义分辨率') && pixelError.includes('16–8192'), 'invalid custom pixels should show clear range error: ' + pixelError);
  // Percent/original role: selecting original pixels forces auto ratio; choosing a fixed ratio restores 3K.
  await node('image').locator('[data-testid="image-resolution"]').selectOption('original'); await sleep(200);
  assert(await node('image').locator('[data-testid="image-size"]').inputValue() === 'auto' && (await node('image').locator('[data-testid="image-target-size"]').innerText()).includes('原图像素（不放大）'), 'original-pixel mode should follow reference size exactly');
  await node('image').locator('[data-testid="image-size"]').selectOption('16:9'); await sleep(200);
  assert(await node('image').locator('[data-testid="image-resolution"]').inputValue() === '3k' && (await node('image').locator('[data-testid="image-target-size"]').innerText()) === '3072×1728 px', 'fixed ratio should leave original-only mode and restore 3K target');
  console.log('PASS: image edit sends explicit resolution: default auto→3K reference-aspect, 9:16→3K, 4K, custom 1600×2400 override + pixel caption/upscale disclosure; invalid pixels rejected locally; original-only & ratio switch consistent');

  /* ========== 9b. batch image generation: text-to-image n=3 + image edit n=4 ========== */
  await applyTemplate('text2image', '文生图');
  assert(await node('image').locator('[data-testid="image-batch-count"]').inputValue() === '1', 'new node should default to single image');
  assert((await node('image').locator('[data-testid="image-batch-summary"]').innerText()).includes('单张 · 1 次生成'), 'single batch summary missing');
  assert((await node('image').locator('[data-testid="image-batch-count"] option').allInnerTexts()).join('|') === '1 张 · 单张|2 张 · 批量|3 张 · 批量|4 张 · 批量|6 张 · 批量|8 张 · 批量', 'batch count options wrong');
  await node('image').locator('[data-testid="image-batch-count"]').selectOption('3'); await sleep(200);
  assert((await node('image').locator('[data-testid="image-batch-summary"]').innerText()) === '批量 3 张 · 逐张出图', 'batch plan did not reflect 3 images');
  const textTasksBefore = captured.imageTasks.length;
  await node('image').locator('[data-testid="run-image"]').click();
  await waitStatus('image', 'running', 3000);
  assert(await waitIdle('image') === 'success', 'text-to-image batch n=3 failed');
  assert(captured.imageTasks.length === textTasksBefore + 1, 'a batch run must create exactly one parent task');
  const textBatchReq = captured.imageTasks[captured.imageTasks.length - 1];
  assert(textBatchReq.n === 3 && textBatchReq.model === 'muse-image-2.0' && textBatchReq.size === '16:9' && textBatchReq.resolution === '3k' && !('images' in textBatchReq), 'text batch payload wrong: ' + JSON.stringify({ ...textBatchReq, prompt: textBatchReq.prompt?.slice(0, 24) }));
  await node('image').locator('[data-testid="image-batch-gallery"]').waitFor({ timeout: 8000 });
  assert(await node('image').locator('[data-testid="image-batch-gallery"] .c-batch-thumb').count() === 3 && await node('image').locator('[data-testid="image-batch-gallery"] .c-batch-slot').count() === 0, 'text batch should render 3 thumbnails with no missing slots');
  const textBatchSrcs = await node('image').locator('[data-testid="image-batch-gallery"] img').evaluateAll((els) => els.map((e) => e.getAttribute('src')));
  assert(textBatchSrcs.length === 3 && textBatchSrcs[0].includes('/v1/media/mock-batch-1.png') && textBatchSrcs[1].includes('/v1/media/mock-batch-2.png') && textBatchSrcs[2].includes('/v1/media/mock-batch-3.png'), 'text batch thumbnail URLs wrong: ' + JSON.stringify(textBatchSrcs));
  assert((await node('image').locator('[data-testid="image-batch-thumb-0"]').getAttribute('class')).includes('is-active'), 'first batch thumbnail should be active initially');
  assert((await node('image').locator('[data-testid="image-batch-status"]').innerText()).includes('本次完成 3/3 张'), 'text batch completion summary wrong');
  await node('image').locator('[data-testid="image-batch-thumb-1"]').click(); await sleep(250);
  assert((await node('image').locator('[data-testid="image-result-img"]').getAttribute('src')).includes('/v1/media/mock-batch-2.png'), 'clicking second thumbnail did not switch the main image');
  assert((await node('image').locator('[data-testid="image-batch-thumb-1"]').getAttribute('class')).includes('is-active') && !(await node('image').locator('[data-testid="image-batch-thumb-0"]').getAttribute('class')).includes('is-active'), 'thumbnail active highlight did not move');
  assert(captured.imageTasks.length === textTasksBefore + 1, 'switching preview among finished batch outputs must not call backend again');
  await waitSaved();
  const savedTextBatch = JSON.parse(await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1'))).nodes.find((n) => n.type === 'image');
  assert(savedTextBatch.batchCount === 3 && savedTextBatch.results.length === 3 && savedTextBatch.activeResultIndex === 1 && savedTextBatch.result.url === '/v1/media/mock-batch-2.png', 'batch outputs/selection were not autosaved');
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);
  await shot('canvas-15-batch-text2image-1440.png', 800);
  console.log('PASS: text-to-image batch 3 × 3K → one parent task n=3, three thumbnails, click switches preview without new request, selection + all results autosaved');

  await applyTemplate('editImage', '图像编辑');
  await page.setInputFiles('[data-testid="asset-file-input"]', fixtureImage);
  await page.waitForSelector('[data-testid="asset-preview"] img', { timeout: 8000 });
  await node('image').locator('[data-testid="image-batch-count"]').selectOption('4'); await sleep(220);
  const editsBeforeBatch = captured.imageEdits.length;
  await node('image').locator('[data-testid="run-image"]').click();
  await waitStatus('image', 'running', 3000);
  assert(await waitIdle('image') === 'success', 'image edit batch n=4 failed');
  assert(captured.imageEdits.length === editsBeforeBatch + 1, 'batch edit must send exactly one parent request');
  const editBatchReq = captured.imageEdits[captured.imageEdits.length - 1];
  assert(editBatchReq.n === 4 && editBatchReq.size === 'auto' && editBatchReq.resolution === '3k' && editBatchReq.clean_output === true && editBatchReq.images.length === 1 && editBatchReq.images[0] === `data:image/png;base64,${refB64}` && editBatchReq.prompt.includes('日落时的海边'), 'image-edit batch payload lost reference/prompt/params: ' + JSON.stringify({ n: editBatchReq.n, size: editBatchReq.size, res: editBatchReq.resolution, clean: editBatchReq.clean_output, refs: editBatchReq.images?.length }));
  await node('image').locator('[data-testid="image-batch-gallery"]').waitFor({ timeout: 8000 });
  assert(await node('image').locator('[data-testid="image-batch-gallery"] .c-batch-thumb').count() === 4, 'edit batch should render 4 thumbnails');
  const editBatchSrcs = await node('image').locator('[data-testid="image-batch-gallery"] img').evaluateAll((els) => els.map((e) => e.getAttribute('src')));
  assert(editBatchSrcs.length === 4 && editBatchSrcs[3].includes('/v1/media/mock-edit-batch-4.png'), 'edit batch thumbnail URLs wrong: ' + JSON.stringify(editBatchSrcs));
  await node('image').locator('[data-testid="image-batch-thumb-3"]').click(); await sleep(250);
  assert((await node('image').locator('[data-testid="image-result-img"]').getAttribute('src')).includes('/v1/media/mock-edit-batch-4.png'), 'selecting fourth edit variant failed');
  assert((await node('image').locator('[data-testid="image-batch-status"]').innerText()).includes('本次完成 4/4 张'), 'edit batch summary wrong');
  await waitSaved();
  await page.reload(); await page.waitForSelector('[data-testid="page-canvas"] .canvas-node[data-node-type="image"]', { timeout: 30000 }); await sleep(1800);
  assert(await node('image').locator('[data-testid="image-batch-gallery"] .c-batch-thumb').count() === 4, 'edit batch gallery did not survive reload');
  assert((await node('image').locator('[data-testid="image-result-img"]').getAttribute('src')).includes('/v1/media/mock-edit-batch-4.png') && (await node('image').locator('[data-testid="image-batch-thumb-3"]').getAttribute('class')).includes('is-active'), 'selected fourth edit variant was not restored after reload');
  await shot('canvas-16-batch-image-edit-1440.png', 800);
  console.log('PASS: image edit batch 4 × 3K → one request with n=4 + original reference/prompt/clean_output, four thumbnails, fourth selected, gallery + active selection restored after reload');

  /* ========== 10. image-to-video template with uploaded first frame ========== */
  await applyTemplate('image2video', '图生视频');
  assert(await countNodes() === 3 && await countEdges() === 2, 'i2v template shape wrong');
  await assertGeometry('image-to-video template wires');
  await page.setInputFiles('[data-testid="asset-file-input"]', fixtureImage);
  await page.waitForSelector('[data-testid="asset-preview"] img', { timeout: 8000 });
  assert(await node('video').locator('[data-testid="bound-ref-preview"] img').count() === 1, 'asset output not previewed in video node');
  const videosBeforeI2V = captured.videos.length;
  await node('video').locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'image-to-video template node failed');
  assert(captured.videos.length === videosBeforeI2V + 1, 'image-to-video template did not call /v1/videos once');
  const i2vReq = captured.videos[captured.videos.length - 1];
  assert(i2vReq.model === 'muse-video-2.0' && i2vReq.duration === 8 && i2vReq.prompt.includes('缓慢旋转') && !('size' in i2vReq), 'image-to-video template payload wrong');
  assert(Array.isArray(i2vReq.images) && i2vReq.images.length === 1 && i2vReq.images[0] === `data:image/png;base64,${refB64}`, 'image-to-video did not send uploaded starting frame');
  assert(await node('video').locator('[data-testid="video-result-el"]').count() === 1, 'image-to-video result video missing');
  await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  await shot('canvas-05-image-to-video-1440.png');
  console.log('PASS: image-to-video template → upload first-frame asset → /v1/videos (images=1, auto ratio, duration 8) → rendered');

  /* ========== 10b. copy/clean-output policy receipt + video-to-video on the desktop canvas ========== */
  // A. The exact real poster prompt keeps the visible switch as requested (clean_output=true) but the backend receipt
  // suspends absolute clean-up; the node must surface that on the canvas instead of silently doing the opposite.
  await applyTemplate('editImage', '图像编辑');
  await page.setInputFiles('[data-testid="asset-file-input"]', fixtureImage);
  await page.waitForSelector('[data-testid="asset-preview"] img', { timeout: 8000 });
  const COPY_PROMPT = '生成a+亚马逊海报+精修加文案+保留商品细节。3k画质';
  await page.locator(`${nodeSel('prompt')} [data-testid="prompt-textarea"]`).fill(COPY_PROMPT); await sleep(320);
  assert(await node('image').locator('[data-testid="image-clean-toggle"]').getAttribute('aria-checked') === 'true', 'clean-output switch should still default on for the copy prompt');
  const preRunCopyNotice = await node('image').locator('[data-testid="image-clean-notice"]').innerText();
  assert(preRunCopyNotice.includes('自动停用绝对去字') && preRunCopyNotice.includes('商品包装标签'), 'copy prompt should show a live heads-up before running: ' + preRunCopyNotice);
  const editsBeforeCopyPolicy = captured.imageEdits.length;
  await node('image').locator('[data-testid="run-image"]').click();
  await waitStatus('image', 'running', 3000);
  assert(await waitIdle('image') === 'success', 'copy-policy image edit failed');
  assert(captured.imageEdits.length === editsBeforeCopyPolicy + 1, 'copy-policy image edit did not POST exactly once');
  const copyPolicyReq = captured.imageEdits[captured.imageEdits.length - 1];
  assert(copyPolicyReq.prompt === COPY_PROMPT && copyPolicyReq.clean_output === true && copyPolicyReq.images.length === 1 && copyPolicyReq.images[0] === `data:image/png;base64,${refB64}`, 'copy-policy request lost prompt/reference/requested clean_output');
  await page.waitForFunction(() => (document.querySelector('[data-testid="image-clean-notice"]')?.textContent || '').includes('后端已自动停用绝对去字'), null, { timeout: 8000 });
  const doneCopyNotice = await node('image').locator('[data-testid="image-clean-notice"]').innerText();
  assert(doneCopyNotice.includes('保留海报文字与商品包装标签'), 'completed copy request should explain the effective backend policy: ' + doneCopyNotice);
  assert(await node('image').locator('[data-testid="image-clean-toggle"]').getAttribute('aria-checked') === 'true', 'requested switch state should remain visible after backend auto-suspends clean-up');
  await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  await shot('canvas-17-image-copy-clean-policy-1440.png');
  console.log('PASS: poster-copy + product-detail prompt keeps requested clean_output=true on the wire, shows live heads-up, and renders backend receipt effective=false (copy_requested_conflict)');

  // B. Video node → 视频生视频 with a local reference clip. v2.4.4 keeps BOTH modes: 编辑原片 (edit) and 结尾续拍 (extend).
  //    It also keeps the connected 图片素材: orange image input + local video → both images[] and videos[] in the request.
  await applyTemplate('image2video', '图生视频');
  await page.setInputFiles('[data-testid="asset-file-input"]', fixtureImage);
  await page.waitForSelector('[data-testid="asset-preview"] img', { timeout: 8000 });
  await node('video').locator('[data-testid="video-mode-video"]').click(); await sleep(350);
  assert(await node('video').locator('[data-testid="video-mode-video"]').getAttribute('aria-selected') === 'true', 'video-to-video tab did not activate');
  assert(await node('video').locator('[data-testid="video-result-el"]').count() === 0, 'switching to video-to-video should clear the old clip');
  assert(await node('video').locator('[data-testid="video-size"]').inputValue() === 'auto' && await node('video').locator('[data-testid="video-size"]').isDisabled(), 'video-to-video should follow the reference frame');
  assert(await node('video').locator('[data-testid="video-action-edit"]').count() === 1 && await node('video').locator('[data-testid="video-action-extend"]').count() === 1 && await node('video').locator('.c-video-action').count() === 1, 'both 编辑原片 and 结尾续拍 action buttons must be present');
  assert(await node('video').locator('[data-testid="video-action-edit"]').getAttribute('aria-pressed') === 'true' && await node('video').locator('[data-testid="video-action-extend"]').getAttribute('aria-pressed') === 'false', 'edit should be the default video-to-video action');
  const editModeNote = await node('video').locator('[data-testid="video-v2v-note"]').innerText();
  assert(editModeNote.includes('不续拍') && editModeNote.includes('时长是最终成片时长'), 'edit note should say it rewrites the clip and that duration is the final clip length: ' + editModeNote);
  assert((await node('video').locator('[data-testid="run-video"]').innerText()).includes('编辑视频'), 'run button should say 编辑视频 in edit mode');
  assert((await node('video').locator('[data-testid="node-status"]').innerText()).includes('视频编辑'), 'idle status should say 视频编辑 in edit mode');
  // The orange 图片素材 → 视频节点「参考图输入」 edge was visible before, but the video mode used to hide and drop it.
  assert(await node('video').locator('[data-testid="video-image-ref-section"] [data-testid="bound-ref-preview"]').count() === 1, 'video-to-video should visibly preview the connected 图片素材 as 参考图（可选）');
  assert((await node('video').locator('[data-testid="video-image-ref-section"] .c-ref-caption').innerText()).includes('来自 · 图片素材'), 'video-mode reference image caption should name its upstream source');
  assert((await node('video').locator('[data-testid="video-image-note"]').innerText()).includes('一起送入'), 'video-mode image note should say the image is sent with the request');
  const expectedRefImage = `data:image/png;base64,${refB64}`;
  const reelBytes = fs.readFileSync(demoReel);
  await page.setInputFiles(`${nodeSel('video')} [data-testid="video-ref-file-input"]`, demoReel);
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, `${nodeSel('video')} [data-testid="video-ref-preview-el"]`, { timeout: 15000 });
  await sleep(650);
  const probedDuration = await node('video').locator('[data-testid="video-duration"]').inputValue();
  assert(Number(probedDuration) >= 4 && Number(probedDuration) <= 30, 'duration should follow the local reference clip within 4–30s, got ' + probedDuration);
  const EDIT_PROMPT = '把参考视频整体调成黑白电影风格，保留主体、构图与镜头缓慢推近的节奏，不要续拍';
  await page.locator(`${nodeSel('prompt')} [data-testid="prompt-textarea"]`).fill(EDIT_PROMPT); await sleep(320);
  const videosBeforeEdit = captured.videos.length;
  await node('video').locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'local-reference video edit failed');
  assert(captured.videos.length === videosBeforeEdit + 1, 'video edit did not POST /v1/videos exactly once');
  const localEditReq = captured.videos[captured.videos.length - 1];
  assert(localEditReq.model === 'muse-video-2.0' && localEditReq.prompt === EDIT_PROMPT && localEditReq.video_mode === 'edit' && Number(localEditReq.duration) === Number(probedDuration), 'video edit payload wrong: ' + JSON.stringify({ model: localEditReq.model, prompt: localEditReq.prompt, mode: localEditReq.video_mode, duration: localEditReq.duration }));
  assert(!('size' in localEditReq), 'video edit must omit size so it follows the reference clip frame');
  assert(Array.isArray(localEditReq.images) && localEditReq.images.length === 1 && localEditReq.images[0] === expectedRefImage, 'video edit dropped or altered the connected reference image: images=' + JSON.stringify(localEditReq.images?.map((x) => String(x).slice(0, 32))));
  assert(Array.isArray(localEditReq.videos) && localEditReq.videos.length === 1 && localEditReq.videos[0].startsWith('data:video/mp4;base64,'), 'video edit did not send the uploaded clip through videos[]');
  const localSentBytes = Buffer.from(localEditReq.videos[0].split(',')[1], 'base64');
  assert(localSentBytes.equals(reelBytes), 'videos[0] bytes differ from the uploaded local reference clip');
  const editResultSrc = await node('video').locator('[data-testid="video-result-el"]').getAttribute('src');
  assert(editResultSrc.includes('/v1/media/mock-video-edited.mp4'), 'video edit result should be the new edited clip, not the reference: ' + editResultSrc);
  assert((await node('video').locator('.c-result-caption').innerText()).includes('编辑原片'), 'video edit caption should name the actual action');
  await waitSaved();
  const videoNodeId = await attrOf('video', 'data-node-id');
  const autosaveWithVideo = await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1'));
  assert(!autosaveWithVideo.includes('data:video'), 'localStorage autosave must never inline the reference clip data URL');
  const savedVideoNode = JSON.parse(autosaveWithVideo).nodes.find((n) => n.id === videoNodeId);
  assert(savedVideoNode.mode === 'video' && savedVideoNode.videoAction === 'edit' && typeof savedVideoNode.draftVideoId === 'string' && !('draftVideo' in savedVideoNode), 'video node autosave should persist mode/action + draftVideoId only');
  await page.click('[data-testid="canvas-fit"]'); await sleep(550);
  await shot('canvas-18-video-to-video-edit-1440.png');
  console.log('PASS: video-to-video exposes both modes and visibly previews connected 图片素材 → edit request carries images[0] byte-exact AND videos[0] byte-exact with video_mode=edit (no size) → edited clip rendered, autosave keeps mode/action + draftVideoId');

  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"] [data-node-type="video"]', { timeout: 30000 });
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, `${nodeSel('video')} [data-testid="video-ref-preview-el"]`, { timeout: 20000 });
  await sleep(700);
  assert(await node('video').locator('[data-testid="video-mode-video"]').getAttribute('aria-selected') === 'true', 'video-to-video mode was not restored after reload');
  assert((await node('video').locator('[data-testid="video-result-el"]').getAttribute('src')).includes('/v1/media/mock-video-edited.mp4'), 'edited clip result was not restored after reload');
  assert(await node('video').locator('[data-testid="video-action-edit"]').getAttribute('aria-pressed') === 'true' && await node('video').locator('[data-testid="video-action-extend"]').count() === 1, 'edit action and the 结尾续拍 option must both survive reload');
  assert(await node('video').locator('[data-testid="video-image-ref-section"] [data-testid="bound-ref-preview"] img').count() === 1, 'connected reference image preview should survive reload');
  console.log('PASS: reload restores video-to-video mode, the edit action, the edited result, the connected image preview and the locally uploaded reference clip from IndexedDB');

  await node('video').locator('[data-testid="video-action-extend"]').click(); await sleep(320);
  assert(await node('video').locator('[data-testid="video-action-extend"]').getAttribute('aria-pressed') === 'true' && await node('video').locator('[data-testid="video-action-edit"]').getAttribute('aria-pressed') === 'false', 'extend action did not activate');
  const extendNote = await node('video').locator('[data-testid="video-v2v-note"]').innerText();
  assert(extendNote.includes('新增的续拍时长') && extendNote.includes('最终成片 = 原片 + 续拍'), 'extend note should explain that selected duration is added after the original clip: ' + extendNote);
  assert((await node('video').locator('[data-testid="run-video"]').innerText()).includes('续拍视频'), 'run button should say 续拍视频 in extend mode');
  const videosBeforeExtend = captured.videos.length;
  await node('video').locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'video extend failed');
  assert(captured.videos.length === videosBeforeExtend + 1, 'video extend did not POST /v1/videos exactly once');
  const extendReq = captured.videos[captured.videos.length - 1];
  assert(extendReq.video_mode === 'extend' && extendReq.videos?.length === 1 && Buffer.from(extendReq.videos[0].split(',')[1], 'base64').equals(reelBytes) && extendReq.prompt === EDIT_PROMPT && Number(extendReq.duration) === Number(probedDuration), 'video extend payload wrong: ' + JSON.stringify({ mode: extendReq.video_mode, prompt: extendReq.prompt, duration: extendReq.duration }));
  assert(!('size' in extendReq), 'video extend must omit size so it follows the reference clip frame');
  assert(Array.isArray(extendReq.images) && extendReq.images.length === 1 && extendReq.images[0] === expectedRefImage, 'video extend dropped or altered the connected reference image');
  assert(await node('video').locator('[data-testid="video-image-ref-section"] [data-testid="bound-ref-preview"]').count() === 1, 'extend mode should keep showing the connected reference image');
  const extendResultSrc = await node('video').locator('[data-testid="video-result-el"]').getAttribute('src');
  assert(extendResultSrc.includes('/v1/media/mock-video-extended.mp4'), 'extend result should be the extended clip: ' + extendResultSrc);
  assert((await node('video').locator('.c-result-caption').innerText()).includes('续拍原片'), 'extend caption should name the actual action');
  await page.waitForFunction((id) => { try { const n = JSON.parse(localStorage.getItem('muse2api_canvas_v1')).nodes.find((x) => x.id === id); return n?.result?.videoAction === 'extend' && n?.result?.url?.includes('/v1/media/mock-video-extended.mp4') && n?.run?.status === 'success'; } catch (_) { return false; } }, videoNodeId, { timeout: 8000 });
  const savedExtendedNode = await page.evaluate((id) => JSON.parse(localStorage.getItem('muse2api_canvas_v1')).nodes.find((x) => x.id === id), videoNodeId);
  assert(savedExtendedNode.videoAction === 'extend' && savedExtendedNode.result?.videoAction === 'extend', 'extend action and its result should be autosaved as extend');
  console.log('PASS: switching to 结尾续拍 keeps both the connected image and reference clip, explains 成片=原片+续拍, sends video_mode=extend with images[0] and videos[0] byte-exact (no size), renders the extended clip and persists action=extend');

  // C. Chain: first video node result → downstream video node's typed video input, read back via the loopback-only video IPC.
  await page.click('[data-testid="canvas-add-video"]'); await sleep(950);
  assert(await page.locator(nodeSel('video')).count() === 2, 'library should add a second video node');
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);
  const firstVideo = page.locator(`${nodeSel('video')}[data-node-id="${videoNodeId}"]`);
  const secondVideoId = await page.evaluate(({ sel, first }) => [...document.querySelectorAll(sel)].map((n) => n.dataset.nodeId).find((id) => id && id !== first), { sel: nodeSel('video'), first: videoNodeId });
  assert(Boolean(secondVideoId), 'second video node id missing');
  const secondVideo = page.locator(`${nodeSel('video')}[data-node-id="${secondVideoId}"]`);
  await dragLocators(firstVideo.locator('.c-port[data-port-dir="out"][data-port-id="video"]'), secondVideo.locator('.c-port[data-port-dir="in"][data-port-id="video"]'));
  assert(await page.locator(`[data-testid="canvas-edge"][data-to-node="${secondVideoId}"][data-to-port="video"]`).count() === 1, 'video output did not connect to the second video node 参考视频输入');
  await secondVideo.locator('[data-testid="video-mode-video"]').click(); await sleep(450);
  const boundVideoSel = `${nodeSel('video')}[data-node-id="${secondVideoId}"] [data-testid="video-ref-preview-el"]`;
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && (v.getAttribute('src') || '').includes('/v1/media/mock-video-extended.mp4') && v.readyState >= 1); }, boundVideoSel, { timeout: 15000 });
  assert(await secondVideo.locator('[data-testid="bound-video-ref-preview"]').count() === 1, 'upstream extended clip preview is not wired into downstream video input');
  assert(await secondVideo.locator('[data-testid="video-action-edit"]').getAttribute('aria-pressed') === 'true' && await secondVideo.locator('[data-testid="video-action-extend"]').count() === 1, 'downstream video node should default to edit and still offer extend');
  const chainPrompt = '把这段视频改成暖金色夕阳色调，保持镜头运动与主体动作不变';
  await secondVideo.locator('[data-testid="draft-prompt"]').fill(chainPrompt); await sleep(300);
  const videosBeforeChain = captured.videos.length;
  await secondVideo.locator('[data-testid="run-video"]').click();
  await page.waitForFunction(({ sel }) => document.querySelector(sel)?.getAttribute('data-node-status') === 'success', { sel: `${nodeSel('video')}[data-node-id="${secondVideoId}"]` }, { timeout: 30000 });
  assert(captured.videos.length === videosBeforeChain + 1, 'chained video edit did not POST /v1/videos exactly once');
  const chainReq = captured.videos[captured.videos.length - 1];
  assert(chainReq.video_mode === 'edit' && chainReq.prompt === chainPrompt && Array.isArray(chainReq.videos) && chainReq.videos.length === 1, 'chained edit payload wrong');
  assert(!('images' in chainReq), 'a video node with no reference image must not send images[]');
  assert(Buffer.from(chainReq.videos[0].split(',')[1], 'base64').equals(reelBytes), 'generated upstream clip was not read back byte-exact through media:video-data-url');
  assert((await secondVideo.locator('[data-testid="video-result-el"]').getAttribute('src')).includes('/v1/media/mock-video-edited.mp4'), 'chained video edit result missing');
  assert((await secondVideo.locator('.c-result-caption').innerText()).includes('编辑原片'), 'chained result should be labelled 编辑原片');
  await page.click('[data-testid="canvas-fit"]'); await sleep(550);
  await shot('canvas-19-video-to-video-chain-1440.png');
  console.log('PASS: generated video → downstream typed video port → read via loopback-only media:video-data-url → second video edit (videos[] byte-exact, video_mode=edit) → rendered');

  /* ========== 10c. v2.4.1 视频素材 source node → purple output → 视频生视频 ========== */
  await applyTemplate('blank', '未命名画布');
  assert(await page.locator('[data-testid="canvas-add-videoAsset"]').count() === 1, 'node library is missing the 视频素材 source node');
  const videoAssetLibText = await page.locator('[data-testid="canvas-add-videoAsset"]').innerText();
  assert(videoAssetLibText.includes('视频素材') && videoAssetLibText.includes('上传参考视频') && videoAssetLibText.includes('输出视频'), '视频素材 library card text wrong: ' + videoAssetLibText);
  await page.click('[data-testid="canvas-add-videoAsset"]'); await sleep(750);
  assert(await countNodes() === 1 && await node('videoAsset').getAttribute('data-node-type') === 'videoAsset', 'clicking 视频素材 did not add the source node');
  assert(await node('videoAsset').locator('[data-testid="video-asset-dropzone"]').count() === 1 && await node('videoAsset').locator('.c-port[data-port-dir="out"][data-port-id="video"][data-port-type="video"]').count() === 1, '视频素材 should offer a local dropzone and a purple video output port');
  const sourceNodeId = await attrOf('videoAsset', 'data-node-id');
  await page.setInputFiles(`${nodeSel('videoAsset')} [data-testid="video-asset-file-input"]`, demoReel);
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, `${nodeSel('videoAsset')} [data-testid="video-asset-preview-el"]`, { timeout: 15000 });
  await sleep(500);
  const videoAssetText = await node('videoAsset').innerText();
  assert(videoAssetText.includes('已载入视频素材') && videoAssetText.includes('可从「视频输出」端口连出') && videoAssetText.includes('reel-1.mp4'), '视频素材 should show the uploaded clip preview/name/ready state: ' + videoAssetText);
  await page.click('[data-testid="canvas-add-video"]'); await sleep(950);
  await page.click('[data-testid="canvas-fit"]'); await sleep(700);
  assert(await countNodes() === 2 && await countEdges() === 0, 'blank graph should now contain one 视频素材 and one 视频生成');
  const assetSource = node('videoAsset'); const editTarget = node('video');
  const editTargetId = await attrOf('video', 'data-node-id');
  await editTarget.locator('[data-testid="video-mode-video"]').click(); await sleep(450);
  await dragLocators(assetSource.locator('.c-port[data-port-dir="out"][data-port-id="video"]'), editTarget.locator('.c-port[data-port-dir="in"][data-port-id="video"]'));
  assert(await page.locator(`[data-testid="canvas-edge"][data-edge-type="video"][data-from-node="${sourceNodeId}"][data-from-port="video"][data-to-node="${editTargetId}"][data-to-port="video"]`).count() === 1, '视频素材 紫色视频输出 did not connect to the video node 参考视频输入');
  const sourceBoundSel = `${nodeSel('video')}[data-node-id="${editTargetId}"] [data-testid="video-ref-preview-el"]`;
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, sourceBoundSel, { timeout: 15000 });
  assert(await editTarget.locator('[data-testid="bound-video-ref-preview"]').count() === 1 && (await editTarget.locator('.c-ref-caption').innerText()).includes('来自 · 视频素材'), 'video node should preview the clip arriving from 视频素材');
  assert(await editTarget.locator('.c-port[data-port-dir="in"][data-port-id="image"]').getAttribute('data-port-type') === 'image', 'orange image input should remain distinct from the purple video input');
  // v2.4.4: optional local reference image inside video-to-video. Upload a still into the video node itself; it must be sent
  // alongside the video-asset clip and survive reload (small image draft is autosaved; large video bytes are not).
  await editTarget.locator('[data-testid="video-image-ref-section"] [data-testid="ref-file-input"]').setInputFiles(fixtureImage);
  const localRefImgSel = `${nodeSel('video')}[data-node-id="${editTargetId}"] [data-testid="video-image-ref-section"] [data-testid="bound-ref-preview"] img`;
  await page.waitForFunction(({ sel, expected }) => document.querySelector(sel)?.getAttribute('src') === expected, { sel: localRefImgSel, expected: expectedRefImage }, { timeout: 8000 });
  assert((await editTarget.locator('[data-testid="video-image-ref-section"] .c-ref-caption').innerText()).includes('本地上传'), 'local reference image caption should say 本地上传');
  const SOURCE_EDIT_PROMPT = '把这段视频调成清冷蓝调电影风格，保留两只玻璃杯的主体、构图与缓慢推近的节奏，不要续拍';
  await editTarget.locator('[data-testid="draft-prompt"]').fill(SOURCE_EDIT_PROMPT); await sleep(350);
  const videosBeforeSourceEdit = captured.videos.length;
  await editTarget.locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'video edit sourced from 视频素材 failed');
  assert(captured.videos.length === videosBeforeSourceEdit + 1, '视频素材-sourced edit did not POST /v1/videos exactly once');
  const sourceEditReq = captured.videos[captured.videos.length - 1];
  assert(sourceEditReq.video_mode === 'edit' && sourceEditReq.prompt === SOURCE_EDIT_PROMPT && !('size' in sourceEditReq), '视频素材-sourced payload wrong');
  assert(Array.isArray(sourceEditReq.images) && sourceEditReq.images.length === 1 && sourceEditReq.images[0] === expectedRefImage, 'locally uploaded reference image was not sent in images[] with the video-asset clip');
  assert(Array.isArray(sourceEditReq.videos) && sourceEditReq.videos.length === 1 && Buffer.from(sourceEditReq.videos[0].split(',')[1], 'base64').equals(reelBytes), '视频素材 output bytes did not reach /v1/videos unchanged');
  assert((await node('video').locator('[data-testid="video-result-el"]').getAttribute('src')).includes('/v1/media/mock-video-edited.mp4'), '视频素材-sourced edit result missing');
  await waitSaved();
  const autosaveSource = await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1'));
  assert(!autosaveSource.includes('data:video'), '视频素材 autosave must not inline video bytes');
  const savedSource = JSON.parse(autosaveSource).nodes.find((n) => n.id === sourceNodeId);
  assert(savedSource.type === 'videoAsset' && typeof savedSource.draftVideoId === 'string' && !('draftVideo' in savedSource), '视频素材 autosave should keep draftVideoId only');
  const savedTarget = JSON.parse(autosaveSource).nodes.find((n) => n.id === editTargetId);
  assert(savedTarget?.draftImage?.dataUrl === expectedRefImage && !('draftVideo' in savedTarget) && !('draftVideoId' in savedTarget), 'video node autosave should keep the small local reference image and must not inline the upstream-bound clip');
  await page.click('[data-testid="canvas-fit"]'); await sleep(600);
  await shot('canvas-22-video-asset-source-edit-1440.png');
  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"] [data-node-type="videoAsset"]', { timeout: 30000 });
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, `${nodeSel('videoAsset')} [data-testid="video-asset-preview-el"]`, { timeout: 20000 });
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, sourceBoundSel, { timeout: 20000 });
  await page.waitForFunction(({ sel, expected }) => document.querySelector(sel)?.getAttribute('src') === expected, { sel: localRefImgSel, expected: expectedRefImage }, { timeout: 10000 });
  await sleep(650);
  assert(await page.locator(`[data-testid="canvas-edge"][data-from-node="${sourceNodeId}"][data-from-port="video"][data-to-node="${editTargetId}"][data-to-port="video"]`).count() === 1, '视频素材→视频生视频 link was not restored after reload');
  assert(await page.locator(nodeSel('videoAsset')).count() === 1 && (await node('videoAsset').innerText()).includes('已载入视频素材'), '视频素材 upload/preview was not restored from IndexedDB after reload');
  assert((await node('video').locator('[data-testid="video-result-el"]').getAttribute('src')).includes('/v1/media/mock-video-edited.mp4'), 'video result behind the 视频素材 link was not restored');
  assert(await node('video').locator('[data-testid="video-image-ref-section"] [data-testid="bound-ref-preview"] img').count() === 1, 'local reference image preview inside the video node was not restored after reload');
  console.log('PASS: 视频素材节点 → 视频生成节点内再本地上传参考图 → 图片与视频同时以字节一致送入 /v1/videos edit（images[0]+videos[0]）→ 成片渲染；自动保存保留小参考图与 draftVideoId（不含 data:video），reload 后素材预览/参考图/连线/结果全恢复');

  /* ========== 10d. v2.5.0 全能参考：多张参考图 + 多段参考视频（端口接入 + 本地上传多选 + @引用 + 持久化） ========== */
  await applyTemplate('blank', '未命名画布');
  assert(await page.locator('[data-testid="canvas-add-asset"]').count() === 1, 'node library is missing 图片素材');
  await page.click('[data-testid="canvas-add-asset"]'); await sleep(750);
  await page.click('[data-testid="canvas-add-videoAsset"]'); await sleep(750);
  await page.click('[data-testid="canvas-add-video"]'); await sleep(950);
  assert(await countNodes() === 3, 'omni setup should have 图片素材 + 视频素材 + 视频生成');
  await page.click('[data-testid="canvas-fit"]'); await sleep(700);
  await page.setInputFiles('[data-testid="asset-file-input"]', editResultPng);
  await page.waitForSelector('[data-testid="asset-preview"] img', { timeout: 8000 });
  await page.setInputFiles(`${nodeSel('videoAsset')} [data-testid="video-asset-file-input"]`, demoReel2);
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, `${nodeSel('videoAsset')} [data-testid="video-asset-preview-el"]`, { timeout: 15000 });
  const omniNodeId = await attrOf('video', 'data-node-id');
  await node('video').locator('[data-testid="video-mode-reference"]').click(); await sleep(450);
  assert(await node('video').locator('[data-testid="video-mode-reference"]').getAttribute('aria-selected') === 'true', '全能参考 tab did not activate');
  assert(await page.locator(`${nodeSel('video')} [data-testid^="video-mode-"]`).count() === 4, 'video node should now offer four tabs including 全能参考');
  assert((await node('video').locator('[data-testid="run-video"]').innerText()).includes('全能参考生成'), 'run button should say 全能参考生成');
  assert((await node('video').locator('[data-testid="node-status"]').innerText()).includes('全能参考'), 'idle status should say 全能参考');
  assert(await node('video').locator('[data-testid="omni-empty"]').count() === 1 && (await node('video').locator('[data-testid="omni-ref-count"]').innerText()).includes('已选 0/10'), 'omni tray should start empty');
  assert((await node('video').locator('[data-testid="video-omni-note"]').innerText()).includes('多张参考图 + 多段参考视频'), 'omni explanation note missing');
  await node('video').locator('[data-testid="video-duration"]').selectOption('10'); await sleep(220);
  assert(await node('video').locator('[data-testid="video-size"]').inputValue() === '16:9', 'omni mode should expose normal aspect ratio selection (default 16:9)');

  // Bound orange 图片素材 → @Image1 and purple 视频素材 → @Video1 come first; local uploads follow them.
  await dragLocators(node('asset').locator('.c-port[data-port-dir="out"][data-port-id="image"]'), node('video').locator('.c-port[data-port-dir="in"][data-port-id="image"]'));
  await dragLocators(node('videoAsset').locator('.c-port[data-port-dir="out"][data-port-id="video"]'), node('video').locator('.c-port[data-port-dir="in"][data-port-id="video"]'));
  assert(await page.locator(`[data-testid="canvas-edge"][data-edge-type="image"][data-to-node="${omniNodeId}"][data-to-port="image"]`).count() === 1 && await page.locator(`[data-testid="canvas-edge"][data-edge-type="video"][data-to-node="${omniNodeId}"][data-to-port="video"]`).count() === 1, 'omni bound image/video links missing');
  await page.waitForSelector(`${nodeSel('video')} [data-testid="omni-bound-image"]`, { timeout: 8000 });
  await page.waitForSelector(`${nodeSel('video')} [data-testid="omni-bound-video"]`, { timeout: 8000 });
  assert((await node('video').locator('[data-testid="omni-bound-image"]').innerText()).includes('@Image1') && (await node('video').locator('[data-testid="omni-bound-video"]').innerText()).includes('@Video1'), 'bound ports should be numbered @Image1 / @Video1');
  assert((await node('video').locator('[data-testid="omni-ref-count"]').innerText()).includes('已选 2/10 · 图片 1 · 视频 1'), 'bound-only omni count wrong');

  // Multi-select local images (2) and videos (3, then remove the last one) through the real hidden file inputs.
  await node('video').locator('[data-testid="omni-image-file-input"]').setInputFiles([fixtureImage, genResultPng]);
  await page.waitForSelector(`${nodeSel('video')} [data-testid="omni-image-3"]`, { timeout: 15000 });
  assert(await node('video').locator('[data-testid="omni-image-2"]').count() === 1 && (await node('video').locator('[data-testid="omni-tag-image-2"]').innerText()).trim() === '@Image2' && (await node('video').locator('[data-testid="omni-tag-image-3"]').innerText()).trim() === '@Image3', 'local images should be numbered @Image2/@Image3 after bound @Image1');
  assert((await node('video').locator('[data-testid="omni-ref-count"]').innerText()).includes('已选 4/10 · 图片 3 · 视频 1'), 'omni count after adding two images wrong');
  await node('video').locator('[data-testid="omni-video-file-input"]').setInputFiles([demoReel, demoReel2, demoReel]);
  await page.waitForSelector(`${nodeSel('video')} [data-testid="omni-video-4"]`, { timeout: 20000 });
  assert((await node('video').locator('[data-testid="omni-ref-count"]').innerText()).includes('已选 7/10 · 图片 3 · 视频 4'), 'omni count after adding three videos wrong');
  assert((await node('video').locator('[data-testid="omni-tag-video-2"]').innerText()).trim() === '@Video2' && (await node('video').locator('[data-testid="omni-tag-video-4"]').innerText()).trim() === '@Video4', 'local videos should continue numbering after bound @Video1');
  await node('video').locator('[data-testid="omni-remove-video-4"]').click(); await sleep(420);
  assert(await node('video').locator('[data-testid="omni-video-4"]').count() === 0 && await node('video').locator('[data-testid="omni-tag-video-2"]').count() === 1 && await node('video').locator('[data-testid="omni-tag-video-3"]').count() === 1, 'removing one local video should keep the other two and renumber compactly');
  assert((await node('video').locator('[data-testid="omni-ref-count"]').innerText()).includes('已选 6/10 · 图片 3 · 视频 3'), 'omni count after removing one video wrong');
  // Clicking a thumbnail tag inserts its @ token into the local prompt.
  await node('video').locator('[data-testid="omni-tag-image-2"]').click(); await node('video').locator('[data-testid="omni-tag-video-2"]').click(); await sleep(320);
  const inserted = await node('video').locator('[data-testid="draft-prompt"]').inputValue();
  assert(inserted.includes('@Image2') && inserted.includes('@Video2'), 'clicking omni tags should insert @Image2 and @Video2 into the prompt: ' + inserted);
  const OMNI_PROMPT = '@Image1 的高光商品摆在 @Image2 与 @Image3 的场景中，@Video1 的主角按 @Video2 的动作与 @Video3 的运镜节奏演出一段全新的电影短片';
  await node('video').locator('[data-testid="draft-prompt"]').fill(OMNI_PROMPT); await sleep(350);
  const videosBeforeOmni = captured.videos.length;
  await node('video').locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'omni reference video task failed');
  assert(captured.videos.length === videosBeforeOmni + 1, 'omni reference did not POST /v1/videos exactly once');
  const omniReq = captured.videos[captured.videos.length - 1];
  const expectedOmniImages = [`data:image/png;base64,${editB64}`, `data:image/png;base64,${refB64}`, `data:image/png;base64,${genB64}`];
  const expectedOmniVideos = [`data:video/mp4;base64,${reel2B64}`, `data:video/mp4;base64,${reel1B64}`, `data:video/mp4;base64,${reel2B64}`];
  assert(omniReq.model === 'muse-video-2.0' && omniReq.prompt === OMNI_PROMPT && Number(omniReq.duration) === 10 && omniReq.size === '16:9' && omniReq.video_mode === 'reference', 'omni request envelope wrong: ' + JSON.stringify({ model: omniReq.model, duration: omniReq.duration, size: omniReq.size, video_mode: omniReq.video_mode, prompt: omniReq.prompt }));
  assert(JSON.stringify(omniReq.images) === JSON.stringify(expectedOmniImages), 'omni request images[] should be [bound @Image1, local @Image2, local @Image3] byte-exact: got ' + JSON.stringify((omniReq.images || []).map((x) => String(x).slice(0, 30))));
  assert(JSON.stringify(omniReq.videos) === JSON.stringify(expectedOmniVideos), 'omni request videos[] should be [bound @Video1, local @Video2, local @Video3] byte-exact: got ' + JSON.stringify((omniReq.videos || []).map((x) => String(x).slice(0, 30))));
  const omniResultSrc = await node('video').locator('[data-testid="video-result-el"]').getAttribute('src');
  assert(omniResultSrc.includes('/v1/media/mock-video.mp4'), 'omni result video missing: ' + omniResultSrc);
  assert((await node('video').locator('.c-result-caption').innerText()).includes('全能参考'), 'omni result caption should say 全能参考');
  await page.waitForFunction((id) => { try { const n = JSON.parse(localStorage.getItem('muse2api_canvas_v1')).nodes.find((x) => x.id === id); return n?.mode === 'omni' && n?.omniRefIds?.length === 4 && n?.run?.status === 'success'; } catch (_) { return false; } }, omniNodeId, { timeout: 10000 });
  const rawOmniAutosave = await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1'));
  const savedOmniNode = JSON.parse(rawOmniAutosave).nodes.find((n) => n.id === omniNodeId);
  const savedOmniText = JSON.stringify(savedOmniNode);
  assert(Array.isArray(savedOmniNode.omniRefIds) && savedOmniNode.omniRefIds.length === 4 && !('omniRefs' in savedOmniNode) && !savedOmniText.includes('data:image') && !savedOmniText.includes('data:video'), 'omni autosave should keep only four ids, never inline image/video bytes');
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);
  await shot('canvas-23-omni-reference-1440.png');
  console.log('PASS: 全能参考 → bound 图片素材/视频素材 become @Image1/@Video1, local multi-select adds @Image2/@Image3 and @Video2/@Video3 (remove works), tag clicks insert tokens → one request carries images[3] + videos[3] byte-exact + duration 10 + size 16:9 + video_mode=reference → result renders, autosave keeps only 4 local ids');

  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"] [data-node-type="video"]', { timeout: 30000 });
  await page.waitForSelector(`${nodeSel('video')} [data-testid="omni-image-3"]`, { timeout: 20000 });
  await page.waitForSelector(`${nodeSel('video')} [data-testid="omni-video-3"]`, { timeout: 20000 });
  await sleep(700);
  assert(await node('video').locator('[data-testid="video-mode-reference"]').getAttribute('aria-selected') === 'true', 'omni mode was not restored after reload');
  assert(await node('video').locator('[data-testid="omni-bound-image"]').count() === 1 && await node('video').locator('[data-testid="omni-bound-video"]').count() === 1, 'bound port references were not restored after reload');
  assert(await node('video').locator('[data-testid="omni-video-4"]').count() === 0 && await node('video').locator('[data-testid="omni-video-2"]').count() === 1 && await node('video').locator('[data-testid="omni-video-3"]').count() === 1, 'local videos should restore from IndexedDB as two items after removed third stays gone');
  assert((await node('video').locator('[data-testid="omni-ref-count"]').innerText()).includes('已选 6/10 · 图片 3 · 视频 3'), 'restored omni count wrong');
  const restoredImgLoaded = await node('video').locator('[data-testid="omni-image-2"] img').evaluate((el) => Boolean(el.complete && el.naturalWidth > 0)).catch(() => false);
  assert(restoredImgLoaded, 'restored local reference image preview did not load from IndexedDB');
  assert((await node('video').locator('[data-testid="video-result-el"]').getAttribute('src')).includes('/v1/media/mock-video.mp4'), 'omni result was not restored after reload');
  assert((await node('video').locator('.c-result-caption').innerText()).includes('全能参考'), 'restored omni result caption wrong');
  console.log('PASS: reload restores 全能参考 mode, both bound ports, two local images + two local videos from IndexedDB, reference counter 6/10 and the omni result');

  /* ========== 10e. v2.6.0 图片素材替换/移除可见可点 + 提示词输入 @ 弹出上传素材、提交时转换 @ImageN/@VideoN ========== */
  await applyTemplate('blank', '未命名画布');
  await page.click('[data-testid="canvas-add-prompt"]'); await sleep(650);
  await page.click('[data-testid="canvas-add-asset"]'); await sleep(650);
  await page.click('[data-testid="canvas-add-videoAsset"]'); await sleep(650);
  await page.click('[data-testid="canvas-add-video"]'); await sleep(850);
  assert(await countNodes() === 4, 'mention setup should have 文本提示 + 图片素材 + 视频素材 + 视频生成');
  await page.click('[data-testid="canvas-fit"]'); await sleep(700);
  await page.setInputFiles('[data-testid="asset-file-input"]', fixtureImage);
  await page.waitForFunction((b64) => { const img = document.querySelector('[data-testid="asset-preview"] img'); return Boolean(img && img.getAttribute('src') === 'data:image/png;base64,' + b64 && img.complete && img.naturalWidth > 0); }, refB64, { timeout: 12000 });
  // Previously these two buttons sat inside the fixed-height overflow:hidden preview and were clipped out of sight.
  const imageReplace = node('asset').locator('[data-testid="asset-replace"]'); const imageRemove = node('asset').locator('[data-testid="asset-remove"]');
  const actionProbe = async (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { visible: Boolean(el.offsetWidth && el.offsetHeight), hit: Boolean(hit && (hit === el || el.contains(hit))), w: Math.round(r.width), h: Math.round(r.height), text: el.textContent.trim() }; });
  const replaceProbe = await actionProbe(imageReplace); const removeProbe = await actionProbe(imageRemove);
  assert(replaceProbe.visible && replaceProbe.hit && replaceProbe.w > 30 && replaceProbe.text.includes('替换'), '图片素材 替换 button should be visible and clickable, not clipped: ' + JSON.stringify(replaceProbe));
  assert(removeProbe.visible && removeProbe.hit && removeProbe.w > 30 && removeProbe.text.includes('移除'), '图片素材 移除 button should be visible and clickable, not clipped: ' + JSON.stringify(removeProbe));
  await page.setInputFiles(`${nodeSel('videoAsset')} [data-testid="video-asset-file-input"]`, demoReel);
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return Boolean(v && /^data:video\/mp4;base64,/.test(v.getAttribute('src') || '') && v.readyState >= 1); }, `${nodeSel('videoAsset')} [data-testid="video-asset-preview-el"]`, { timeout: 15000 });
  assert(await actionProbe(node('videoAsset').locator('[data-testid="video-asset-replace"]')).then((p) => p.visible && p.hit) && await actionProbe(node('videoAsset').locator('[data-testid="video-asset-remove"]')).then((p) => p.visible && p.hit), 'video asset replace/remove should stay visible');
  // Real clicks through the visible 替换 file chooser, then 移除, then upload again for the mention scenario.
  const [replaceChooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), imageReplace.click()]);
  await replaceChooser.setFiles(genResultPng);
  await page.waitForFunction((b64) => document.querySelector('[data-testid="asset-preview"] img')?.getAttribute('src') === 'data:image/png;base64,' + b64, genB64, { timeout: 12000 });
  assert((await node('asset').locator('[data-testid="asset-preview"]').innerText()).includes('canvas-result.png'), '图片素材 替换 did not switch to the chosen file');
  await imageRemove.click(); await sleep(450);
  assert(await node('asset').locator('[data-testid="asset-preview"]').count() === 0 && await node('asset').locator('[data-testid="asset-dropzone"]').count() === 1, '图片素材 移除 should clear the preview and show dropzone');
  await page.setInputFiles('[data-testid="asset-file-input"]', fixtureImage);
  await page.waitForFunction((b64) => document.querySelector('[data-testid="asset-preview"] img')?.getAttribute('src') === 'data:image/png;base64,' + b64, refB64, { timeout: 12000 });
  console.log('PASS: 图片素材 now shows hit-testable 替换 / 移除 controls below the preview just like 视频素材; real file-chooser replace → 移除 → re-upload all work');

  await dragLocators(node('prompt').locator('.c-port[data-port-dir="out"][data-port-id="text"]'), node('video').locator('.c-port[data-port-dir="in"][data-port-id="text"]'));
  assert(await node('prompt').locator('[data-testid="prompt-textarea"]').getAttribute('aria-autocomplete') === 'list', 'text prompt feeding a video node should enable the @ mention picker');
  await node('video').locator('[data-testid="video-mode-reference"]').click(); await sleep(450);
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);
  const promptArea = node('prompt').locator('[data-testid="prompt-textarea"]');
  await promptArea.fill('让 @'); await sleep(450);
  await page.waitForSelector('[data-testid="mention-menu"]', { timeout: 5000 });
  const mentionRows = await page.locator('[data-testid^="mention-option-"]').evaluateAll((els) => els.map((el) => ({ kind: el.dataset.assetKind, name: el.dataset.assetName, text: el.textContent.trim() })));
  assert(mentionRows.length === 2 && mentionRows[0].kind === 'image' && mentionRows[0].name === 'playground-ref.png' && mentionRows[1].kind === 'video' && mentionRows[1].name === 'reel-1.mp4', 'typing @ should list uploaded images first then uploaded videos: ' + JSON.stringify(mentionRows));
  assert(await page.locator('[data-testid="mention-menu"] img').count() === 1 && await page.locator('[data-testid="mention-menu"] video').count() === 1, 'mention rows should show real image/video thumbnails');
  assert((await page.locator('[data-testid="mention-menu"]').innerText()).includes('提交时自动转为 @ImageN / @VideoN'), 'mention menu should explain canonical conversion at submit');
  await shot('canvas-24-mention-picker-1440.png');
  // Typing a query filters the uploaded assets; Enter chooses with the keyboard.
  await promptArea.fill('让 @play'); await sleep(350);
  assert(await page.locator('[data-testid^="mention-option-"]').count() === 1 && await page.locator('[data-testid="mention-option-image-1"]').getAttribute('data-asset-name') === 'playground-ref.png', 'typing @play should filter to the uploaded playground-ref.png image');
  await promptArea.press('Enter'); await sleep(500);
  const afterImageMention = await promptArea.inputValue();
  assert(afterImageMention === '让 @playground-ref.png ', 'choosing the image should insert its readable label, not a hard-coded number: ' + JSON.stringify(afterImageMention));
  assert(await page.locator('[data-testid="mention-menu"]').count() === 0, 'choosing a mention should close the picker');
  await promptArea.fill('让 @playground-ref.png 走进 @reel'); await sleep(400);
  assert(await page.locator('[data-testid^="mention-option-"]').count() === 1 && await page.locator('[data-testid^="mention-option-video-"]').getAttribute('data-asset-name') === 'reel-1.mp4', 'typing @reel should filter to the uploaded reel-1.mp4 video');
  await promptArea.press('Enter'); await sleep(500);
  const afterVideoMention = await promptArea.inputValue();
  assert(afterVideoMention === '让 @playground-ref.png 走进 @reel-1.mp4 ', 'choosing the video should insert its readable filename label: ' + JSON.stringify(afterVideoMention));
  const VISIBLE_MENTION_PROMPT = '让 @playground-ref.png 走进 @reel-1.mp4 的镜头里，生成一支全新的商品短片';
  await promptArea.fill(VISIBLE_MENTION_PROMPT); await sleep(500);
  assert(await page.locator('[data-testid="mention-menu"]').count() === 0, 'picker should close once the readable mention is followed by a space');
  assert(await promptArea.inputValue() === VISIBLE_MENTION_PROMPT && !VISIBLE_MENTION_PROMPT.includes('@Image') && !VISIBLE_MENTION_PROMPT.includes('@Video'), 'editor should keep readable labels before submit');
  const savedMentionState = await page.waitForFunction(({ pid, visible }) => { try { const g = JSON.parse(localStorage.getItem('muse2api_canvas_v1')); const p = g.nodes.find((n) => n.id === pid); const a = g.nodes.find((n) => n.type === 'asset'); const va = g.nodes.find((n) => n.type === 'videoAsset'); if (!p || p.text !== visible || p.mentions?.length !== 2 || !a?.asset?.id || !va?.draftVideoId) return false; return p.mentions[0].assetId === a.asset.id && p.mentions[0].kind === 'image' && p.mentions[0].label === '@playground-ref.png' && p.mentions[0].name === 'playground-ref.png' && p.mentions[1].assetId === va.draftVideoId && p.mentions[1].kind === 'video' && p.mentions[1].label === '@reel-1.mp4'; } catch (_) { return false; } }, { pid: await attrOf('prompt', 'data-node-id'), visible: VISIBLE_MENTION_PROMPT }, { timeout: 10000 });
  assert(savedMentionState, 'autosave should persist readable prompt + two stable id mentions (never numeric tokens yet)');
  const videosBeforeMention = captured.videos.length;
  await node('video').locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'omni generation with named @ mentions failed');
  assert(captured.videos.length === videosBeforeMention + 1, 'named mention run should POST /v1/videos exactly once');
  const mentionReq = captured.videos[captured.videos.length - 1];
  const CANONICAL_PROMPT = '让 @Image1 走进 @Video1 的镜头里，生成一支全新的商品短片';
  assert(mentionReq.prompt === CANONICAL_PROMPT, 'submitted prompt should convert readable mentions to exact @Image1/@Video1 (digits, no braces): ' + JSON.stringify(mentionReq.prompt));
  assert(!/@(?:Image|Video)\{/.test(mentionReq.prompt) && !mentionReq.prompt.includes('@playground-ref.png') && !mentionReq.prompt.includes('@reel-1.mp4'), 'submitted prompt must contain canonical numeric tokens only');
  assert(JSON.stringify(mentionReq.images) === JSON.stringify([`data:image/png;base64,${refB64}`]), 'mentioned uploaded image should be auto-attached byte-exact as images[0] even without a wire/tray upload');
  assert(JSON.stringify(mentionReq.videos) === JSON.stringify([`data:video/mp4;base64,${reel1B64}`]), 'mentioned uploaded video should be auto-attached byte-exact as videos[0]');
  assert(mentionReq.video_mode === 'reference' && Number(mentionReq.duration) === 8 && mentionReq.size === '16:9', 'mention-generated omni request envelope wrong: ' + JSON.stringify({ mode: mentionReq.video_mode, duration: mentionReq.duration, size: mentionReq.size }));
  assert((await node('video').locator('.c-result-caption').innerText()).includes('全能参考'), 'mention-generated omni result should render as 全能参考');
  await page.click('[data-testid="canvas-fit"]'); await sleep(700);
  await shot('canvas-25-mention-submitted-1440.png');
  console.log('PASS: typing @ in 文本提示 opens a portal picker listing uploaded image + video with thumbnails/types; filtering + Enter inserts readable @filename labels; autosave keeps readable text + two asset ids; submitting converts ONLY in the request to exact @Image1 / @Video1 (no braces, filenames gone) and auto-attaches both referenced uploads byte-exact → omni result success');

  await page.reload();
  await page.waitForSelector(`${nodeSel('prompt')} [data-testid="prompt-textarea"]`, { timeout: 30000 });
  await sleep(700);
  assert(await node('prompt').locator('[data-testid="prompt-textarea"]').inputValue() === VISIBLE_MENTION_PROMPT, 'readable mention prompt should survive reload');
  const reloadedMentions = JSON.parse(await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1'))).nodes.find((n) => n.type === 'prompt').mentions;
  assert(reloadedMentions?.length === 2 && reloadedMentions[0].label === '@playground-ref.png' && reloadedMentions[1].label === '@reel-1.mp4', 'mention id metadata should survive normalization/reload');
  // Second path: local prompt inside the video node. Removing the upstream text node frees the local MentionTextarea.
  await node('prompt').locator('[data-testid="node-delete-prompt"]').click(); await sleep(650);
  const localMentionArea = node('video').locator('[data-testid="draft-prompt"]');
  assert(await localMentionArea.count() === 1, 'video local prompt should appear after removing upstream text');
  await localMentionArea.fill('参考 @reel'); await sleep(450);
  assert(await page.locator('[data-testid^="mention-option-"]').count() === 1 && await page.locator('[data-testid^="mention-option-video-"]').getAttribute('data-asset-name') === 'reel-1.mp4', 'video local prompt @ picker should also list uploaded assets');
  await localMentionArea.press('Enter'); await sleep(450);
  assert(await localMentionArea.inputValue() === '参考 @reel-1.mp4 ', 'local prompt should insert the readable video label');
  const LOCAL_VISIBLE_PROMPT = '参考 @reel-1.mp4 的运镜与节奏，创作一支全新的短片';
  await localMentionArea.fill(LOCAL_VISIBLE_PROMPT); await sleep(450);
  const beforeLocalRun = captured.videos.length;
  await node('video').locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'local-prompt omni generation with named mention failed');
  assert(captured.videos.length === beforeLocalRun + 1, 'local mention run should POST /v1/videos exactly once');
  const localReq = captured.videos[captured.videos.length - 1];
  assert(localReq.prompt === '参考 @Video1 的运镜与节奏，创作一支全新的短片', 'local prompt mention should convert to @Video1: ' + JSON.stringify(localReq.prompt));
  assert(localReq.video_mode === 'reference' && localReq.images === undefined && JSON.stringify(localReq.videos) === JSON.stringify([`data:video/mp4;base64,${reel1B64}`]), 'video-only mention should attach just the referenced video and omit images[]');
  await page.waitForFunction(({ id, visible }) => { try { const n = JSON.parse(localStorage.getItem('muse2api_canvas_v1')).nodes.find((x) => x.id === id); return n?.draftPrompt === visible && n?.draftMentions?.length === 1 && n.draftMentions[0].label === '@reel-1.mp4' && n.draftMentions[0].kind === 'video'; } catch (_) { return false; } }, { id: await attrOf('video', 'data-node-id'), visible: LOCAL_VISIBLE_PROMPT }, { timeout: 10000 });
  console.log('PASS: reload restores readable mentions + ids; video node local prompt also offers the @ picker, persists draftMentions and converts when submitted (@reel-1.mp4 → @Video1, video-only omit images)');

  /* ========== 10f. v3.0 multi-image generation + live observed progress + incremental preview + lossless download ========== */
  await applyTemplate('blank', '未命名画布');
  await page.click('[data-testid="canvas-add-asset"]'); await sleep(650);
  await page.click('[data-testid="canvas-add-image"]'); await sleep(650);
  await page.click('[data-testid="canvas-add-video"]'); await sleep(750);
  await page.click('[data-testid="canvas-add-preview"]'); await sleep(650);
  assert(await countNodes() === 4, 'v3.0 setup should have 图片素材 + 图像生成 + 视频生成 + 输出预览');
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);
  // Multi-image input belongs to 图片素材, not crammed into the generation node.
  assert(await node('image').locator('[data-testid="image-ref-tray"]').count() === 0 && await node('image').locator('[data-testid="ref-file-input"]').count() === 0, 'image generation node must not host its own multi-image upload tray');
  const assetInput = node('asset').locator('[data-testid="asset-file-input"]');
  assert(await assetInput.getAttribute('multiple') !== null, '图片素材 file input should allow selecting multiple images');
  await assetInput.setInputFiles([fixtureImage, genResultPng, editResultPng]);
  await page.waitForFunction(() => document.querySelectorAll('.canvas-node[data-node-type="asset"] [data-testid^="asset-tile-"]').length === 3, null, { timeout: 20000 });
  assert((await node('asset').locator('[data-testid="asset-preview"]').getAttribute('data-count')) === '3' && (await node('asset').locator('[data-testid="asset-preview"]').innerText()).includes('等 3 张'), 'asset node should display all three uploaded images together');
  const multiSrcs = await node('asset').locator('[data-testid^="asset-tile-"] img').evaluateAll((els) => els.map((e) => e.getAttribute('src')));
  assert(JSON.stringify(multiSrcs) === JSON.stringify([`data:image/png;base64,${refB64}`, `data:image/png;base64,${genB64}`, `data:image/png;base64,${editB64}`]), 'three asset-node images should preserve selection order and bytes');
  assert((await node('asset').locator('[data-testid="asset-multi-hint"]').innerText()).includes('3 张图片会按顺序一起送入下游'), 'asset node should explain that all images are forwarded downstream');
  await dragLocators(node('asset').locator('.c-port[data-port-dir="out"][data-port-id="image"]'), node('image').locator('.c-port[data-port-dir="in"][data-port-id="image"]'));
  assert((await node('image').locator('[data-testid="image-ref-linked-note"]').innerText()).includes('3 张参考图'), 'image node should show compact linked count only, fed by one orange connection from 图片素材');
  assert(await node('image').locator('[data-testid="asset-preview"]').count() === 0 && await node('image').locator('[data-testid="image-ref-grid"]').count() === 0, 'image generation node should not duplicate uploaded thumbnails');
  const imgPrompt = node('image').locator('[data-testid="draft-prompt"]');
  await imgPrompt.fill('融合 @'); await sleep(350);
  assert(await page.locator('[data-testid^="mention-option-"]').count() === 3, 'image node @ picker should list all three uploaded local references');
  await imgPrompt.press('Enter'); await sleep(350);
  await imgPrompt.fill((await imgPrompt.inputValue()) + '的主角与 @canvas-r'); await sleep(300); await imgPrompt.press('Enter'); await sleep(350);
  await imgPrompt.fill((await imgPrompt.inputValue()) + '的场景制作 @canvas-edit'); await sleep(300); await imgPrompt.press('Enter'); await sleep(350);
  const refsVisible = await imgPrompt.inputValue();
  assert(refsVisible.includes('@playground-ref.png') && refsVisible.includes('@canvas-result.png') && refsVisible.includes('@canvas-edit-result.png'), 'image picker should insert three readable labels: ' + JSON.stringify(refsVisible));
  const REF_VISIBLE = '融合 @playground-ref.png 的主角与 @canvas-result.png 的场景制作 @canvas-edit-result.png 的产品海报';
  await imgPrompt.fill(REF_VISIBLE); await sleep(450);
  const genRefsBefore = captured.imageTasks.length;
  await node('image').locator('[data-testid="run-image"]').click(); await waitStatus('image', 'running', 3000);
  assert(await waitIdle('image') === 'success', 'multi-reference text-to-image generation failed');
  assert(captured.imageTasks.length === genRefsBefore + 1, 'multi-reference generation should POST /v1/images/tasks once');
  const multiGenReq = captured.imageTasks[captured.imageTasks.length - 1];
  assert(multiGenReq.prompt === '融合 @Image1 的主角与 @Image2 的场景制作 @Image3 的产品海报' && !/@Image\{/.test(multiGenReq.prompt), 'generation request should canonicalize image mentions: ' + JSON.stringify(multiGenReq.prompt));
  assert(JSON.stringify(multiGenReq.images) === JSON.stringify([`data:image/png;base64,${refB64}`, `data:image/png;base64,${genB64}`, `data:image/png;base64,${editB64}`]), 'three references must be sent in order byte-exact in generation mode');
  assert(multiGenReq.n === 1 && multiGenReq.size === '16:9' && multiGenReq.resolution === '3k', 'multi-ref generation lost model/size/resolution');
  // v3.0.1 regression: re-uploading the same filenames creates fresh asset ids while the prompt still holds old ids.
  // The next run must rebind by readable filename and still send every current reference image (no false missing-ref error).
  await page.waitForFunction(() => { try { return JSON.parse(localStorage.getItem('muse2api_canvas_v1')).nodes.find((n) => n.type === 'asset')?.assets?.length === 3; } catch (_) { return false; } }, null, { timeout: 10000 });
  const oldAssetIds = (JSON.parse(await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1'))).nodes.find((n) => n.type === 'asset').assets || []).map((a) => a.id);
  const [assetReplaceChooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), node('asset').locator('[data-testid="asset-replace"]').click()]);
  await assetReplaceChooser.setFiles([fixtureImage, genResultPng, editResultPng]);
  await page.waitForFunction((oldIds) => { try { const g = JSON.parse(localStorage.getItem('muse2api_canvas_v1')); const a = g.nodes.find((n) => n.type === 'asset'); return a?.assets?.length === 3 && a.assets.every((x) => !oldIds.includes(x.id)); } catch (_) { return false; } }, oldAssetIds, { timeout: 15000 });
  assert(oldAssetIds.length === 3, 'stale-id regression precondition: three original asset ids expected');
  assert((await imgPrompt.inputValue()) === REF_VISIBLE, 'readable prompt labels should remain after replacing asset files');
  console.log('PASS: 图像生成多图参考 → 实时多选3张本地图(@Image1/@Image2/@Image3)，@选择器列全部素材，生成请求带 images[3] 字节一致 + 规范提示词，不再被单图截断');

  // Edit batch with the E2E-only __LIVE_PROGRESS__ marker: mock reports real phase transitions and incrementally completed images.
  await node('image').locator('[data-testid="image-mode-edit"]').click(); await sleep(350);
  await node('image').locator('[data-testid="image-batch-count"]').selectOption('4'); await sleep(220);
  const LIVE_PROMPT = '__LIVE_PROGRESS__ 融合 @playground-ref.png 与 @canvas-result.png 的主体，参考 @canvas-edit-result.png 的配色，生成四张海报变体';
  await imgPrompt.fill(LIVE_PROMPT); await sleep(450);
  await dragLocators(node('image').locator('.c-port[data-port-dir="out"][data-port-id="image"]'), node('preview').locator('.c-port[data-port-dir="in"][data-port-id="image"]'));
  await dragLocators(node('video').locator('.c-port[data-port-dir="out"][data-port-id="video"]'), node('preview').locator('.c-port[data-port-dir="in"][data-port-id="video"]'));
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);
  const editsBeforeLive = captured.imageEdits.length;
  await node('image').locator('[data-testid="run-image"]').click();
  await waitStatus('image', 'running', 3000);
  const imageSeen = []; let imagePartialWhileRunning = false; imageSeen.last = '';
  for (let i = 0; i < 180; i += 1) {
    const state = await page.evaluate(() => { const n = document.querySelector('.canvas-node[data-node-type="image"]'); const p = n?.querySelector('[data-testid="image-run-progress"]'); const img = n?.querySelector('[data-testid="image-result-img"]'); return { status: n?.dataset.nodeStatus, progress: p ? Number(p.getAttribute('data-progress')) : null, label: p?.querySelector('.c-run-progress-head span')?.textContent || '', partialUrl: img?.getAttribute('src') || '' }; });
    if (state.status === 'running' && state.partialUrl.includes('/v1/media/mock-edit-batch-')) imagePartialWhileRunning = true;
    if (state.progress !== null && imageSeen[imageSeen.length - 1] !== state.progress) { imageSeen.push(state.progress); imageSeen.last = state.label; }
    if (state.status !== 'running') break;
    await sleep(25);
  }
  assert(await waitIdle('image') === 'success', 'live-progress multi-image edit batch failed');
  assert(captured.imageEdits.length === editsBeforeLive + 1, 'live edit batch should POST /v1/images/edits once');
  const liveReq = captured.imageEdits[captured.imageEdits.length - 1];
  assert(liveReq.images.length === 3 && JSON.stringify(liveReq.images) === JSON.stringify(multiGenReq.images) && liveReq.n === 4, 'multi-image edit batch should keep all three refs and n=4');
  assert(liveReq.prompt === '__LIVE_PROGRESS__ 融合 @Image1 与 @Image2 的主体，参考 @Image3 的配色，生成四张海报变体', 'image edit request prompt canonicalization wrong: ' + JSON.stringify(liveReq.prompt));
  assert(imageSeen.includes(40) && imageSeen.some((p) => p >= 62) && imageSeen.some((p) => p >= 92), 'progress bar should follow actual reported phases (25→40→62→92): ' + JSON.stringify(imageSeen));
  assert(imagePartialWhileRunning, 'completed batch images should appear while the parent task is still running, not only at the end');
  assert(await node('image').locator('[data-testid="image-run-progress"]').count() === 0 && await node('image').locator('[data-testid="image-batch-gallery"] .c-batch-thumb').count() === 4, 'final gallery should show four images and clear the running bar');
  console.log('PASS: 批量图像生成实时进度 → 观察到真实阶段 ' + JSON.stringify(imageSeen) + '；中途任务仍 running 时已渲染先完成的 mock-edit-batch 成片，最终 4/4 缩略图，无终态前黑箱等待');

  // Original-byte downloads through the existing main-process media:save bridge (stub only the native dialog path).
  const downloadImageFile = path.join(os.tmpdir(), `muse-canvas-e2e-${process.pid}.original-image.png`);
  const downloadVideoFile = path.join(os.tmpdir(), `muse-canvas-e2e-${process.pid}.original-video.mp4`);
  try { fs.rmSync(downloadImageFile, { force: true }); } catch (_) {}
  await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, downloadImageFile);
  await node('image').locator('[data-testid="image-download"]').click();
  for (let i = 0; i < 60 && !fs.existsSync(downloadImageFile); i += 1) await sleep(100);
  console.log('image download probe:', JSON.stringify({ exists: fs.existsSync(downloadImageFile), actual: fs.existsSync(downloadImageFile) ? fs.statSync(downloadImageFile).size : 0, expected: fs.statSync(editResultPng).size, toast: await page.locator('.fui-Toast').last().innerText().catch(() => '') }));
  assert(fs.existsSync(downloadImageFile) && fs.readFileSync(downloadImageFile).equals(fs.readFileSync(editResultPng)), 'image download should save the original generated PNG bytes, not a thumbnail/screenshot');
  const imgMetric = await node('image').locator('[data-testid="image-result-img"]').evaluate((el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return { nw: el.naturalWidth, nh: el.naturalHeight, w: r.width, h: r.height, fit: s.objectFit, complete: el.complete && el.naturalWidth > 0 }; });
  assert(imgMetric.complete && imgMetric.fit === 'contain' && Math.abs(imgMetric.w / imgMetric.h - imgMetric.nw / imgMetric.nh) < 0.04, 'canvas image result should preserve intrinsic aspect ratio without cropping: ' + JSON.stringify(imgMetric));
  await page.waitForSelector(`${nodeSel('preview')} [data-testid="preview-image"]`, { timeout: 10000 });
  await page.waitForFunction(() => { const el = document.querySelector('[data-testid="preview-image"]'); return Boolean(el && el.complete && el.naturalWidth > 0); }, null, { timeout: 10000 });
  const previewImgMetric = await page.evaluate(() => { const el = document.querySelector('[data-testid="preview-image"]'); const r = el.getBoundingClientRect(); const s = getComputedStyle(el); const block = el.closest('.c-preview-block')?.getBoundingClientRect(); return { nw: el.naturalWidth, nh: el.naturalHeight, w: r.width, h: r.height, fit: s.objectFit, within: block ? r.left >= block.left - 1 && r.right <= block.right + 1 && r.top >= block.top - 1 && r.bottom <= block.bottom + 1 : false }; });
  assert(previewImgMetric.fit === 'contain' && previewImgMetric.within && Math.abs(previewImgMetric.w / previewImgMetric.h - previewImgMetric.nw / previewImgMetric.nh) < 0.04, 'output-preview image should be fully visible, uncropped and preserve aspect: ' + JSON.stringify(previewImgMetric));
  assert(await node('preview').locator('[data-testid="preview-download-image"]').isVisible(), 'preview image should expose download-original button');

  // Video node slow scenario: observe staged backend progress, final video preview + original download.
  await node('video').locator('[data-testid="draft-prompt"]').fill('__SLOW_VIDEO__ 镜头缓慢推进，霓虹光影在雨夜流动'); await sleep(400);
  const SLOW_VIDEO_PROMPT = '__SLOW_VIDEO__ 镜头缓慢推进，霓虹光影在雨夜流动';
  await node('video').locator('[data-testid="run-video"]').click();
  await waitStatus('video', 'running', 3000);
  const videoSeen = []; let videoLabelSeen = '';
  for (let i = 0; i < 260; i += 1) {
    const state = await page.evaluate(() => { const n = document.querySelector('.canvas-node[data-node-type="video"]'); const p = n?.querySelector('[data-testid="video-run-progress"]'); return { status: n?.dataset.nodeStatus, progress: p ? Number(p.getAttribute('data-progress')) : null, label: p?.querySelector('.c-run-progress-head span')?.textContent || '' }; });
    if (state.progress !== null && videoSeen[videoSeen.length - 1] !== state.progress) { videoSeen.push(state.progress); if (state.label) videoLabelSeen = state.label; }
    if (state.status !== 'running') break;
    await sleep(25);
  }
  assert(await waitIdle('video') === 'success', 'slow-progress video generation failed');
  assert(videoSeen.includes(18) && videoSeen.includes(40) && videoSeen.some((p) => p >= 66) && videoSeen.length >= 4, 'video progress bar should track backend phase callbacks (queued→prepared→prompt sent→generating→extracting…): ' + JSON.stringify(videoSeen));
  assert(videoLabelSeen.length > 0, 'video progress should display a human-readable backend phase label');
  const videoReqLive = captured.videos[captured.videos.length - 1];
  assert(videoReqLive.prompt === SLOW_VIDEO_PROMPT && videoReqLive.video_mode === undefined, 'slow video request changed unexpectedly');
  await page.waitForSelector(`${nodeSel('video')} [data-testid="video-result-el"]`, { timeout: 8000 });
  assert(await node('video').locator('[data-testid="video-run-progress"]').count() === 0 && await node('video').locator('[data-testid="video-download"]').isVisible(), 'finished video should clear progress and expose original download');
  await page.waitForFunction(() => { const v = document.querySelector('.canvas-node[data-node-type="video"] [data-testid="video-result-el"]'); return Boolean(v && v.readyState >= 1 && v.videoWidth > 0); }, null, { timeout: 12000 });
  const vidMetric = await node('video').locator('[data-testid="video-result-el"]').evaluate((el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return { nw: el.videoWidth, nh: el.videoHeight, w: r.width, h: r.height, fit: s.objectFit }; });
  assert(vidMetric.fit === 'contain' && Math.abs(vidMetric.w / vidMetric.h - vidMetric.nw / vidMetric.nh) < 0.04, 'video result must not use object-fit:cover or distort ratio: ' + JSON.stringify(vidMetric));
  await page.waitForSelector(`${nodeSel('preview')} [data-testid="preview-video"]`, { timeout: 10000 });
  await page.waitForFunction(() => { const v = document.querySelector('[data-testid="preview-video"]'); return Boolean(v && v.readyState >= 1 && v.videoWidth > 0); }, null, { timeout: 12000 });
  const previewVidMetric = await page.evaluate(() => { const el = document.querySelector('[data-testid="preview-video"]'); const r = el.getBoundingClientRect(); const s = getComputedStyle(el); const block = el.closest('.c-preview-block')?.getBoundingClientRect(); return { nw: el.videoWidth, nh: el.videoHeight, w: r.width, h: r.height, fit: s.objectFit, within: block ? r.left >= block.left - 1 && r.right <= block.right + 1 && r.top >= block.top - 1 && r.bottom <= block.bottom + 1 : false }; });
  assert(previewVidMetric.fit === 'contain' && previewVidMetric.within && Math.abs(previewVidMetric.w / previewVidMetric.h - previewVidMetric.nw / previewVidMetric.nh) < 0.04, 'output-preview video should be complete and aspect-correct: ' + JSON.stringify(previewVidMetric));
  assert(await node('preview').locator('[data-testid="preview-download-video"]').isVisible(), 'preview video should expose download-original button');
  try { fs.rmSync(downloadVideoFile, { force: true }); } catch (_) {}
  await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, downloadVideoFile);
  await node('preview').locator('[data-testid="preview-download-video"]').click();
  for (let i = 0; i < 80 && !fs.existsSync(downloadVideoFile); i += 1) await sleep(100);
  assert(fs.existsSync(downloadVideoFile) && fs.readFileSync(downloadVideoFile).equals(fs.readFileSync(demoReel)), 'preview video download should write the original mp4 bytes unchanged');
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);
  await shot('canvas-26-multiref-live-preview-download-1440.png');
  console.log('PASS: 视频生成实时进度 → 观察到阶段 ' + JSON.stringify(videoSeen) + '，屏幕同步阶段文案/百分比/耗时；成片就绪即预览；图片结果/预览图/视频结果/预览视频 object-fit=contain 且宽高比与原始媒体一致、完整落在容器内；Canvas 原图下载字节=原始 PNG、预览视频下载字节=原始 MP4');

  /* ========== 10g. v3.0.2 video: three images from one 图片素材 orange wire must all reach /v1/videos ========== */
  await applyTemplate('blank', '未命名画布');
  await page.click('[data-testid="canvas-add-asset"]'); await sleep(600);
  await page.click('[data-testid="canvas-add-video"]'); await sleep(800);
  await page.click('[data-testid="canvas-fit"]'); await sleep(600);
  await node('asset').locator('[data-testid="asset-file-input"]').setInputFiles([fixtureImage, genResultPng, editResultPng]);
  await page.waitForFunction(() => document.querySelectorAll('.canvas-node[data-node-type="asset"] [data-testid^="asset-tile-"]').length === 3, null, { timeout: 20000 });
  await dragLocators(node('asset').locator('.c-port[data-port-dir="out"][data-port-id="image"]'), node('video').locator('.c-port[data-port-dir="in"][data-port-id="image"]'));
  const expectedTriple = [`data:image/png;base64,${refB64}`, `data:image/png;base64,${genB64}`, `data:image/png;base64,${editB64}`];
  // Default 图生视频 tab: a multi-image asset wire is detected and promoted to full-reference instead of silently taking only the first frame.
  await node('video').locator('[data-testid="video-mode-image"]').click(); await sleep(350);
  await page.waitForSelector(`${nodeSel('video')} [data-testid="video-multi-ref-auto"]`, { timeout: 5000 });
  assert((await node('video').locator('[data-testid="video-multi-ref-auto"]').innerText()).includes('3 张参考图') && (await node('video').locator('[data-testid="video-multi-ref-auto"]').innerText()).includes('全部一起送入'), 'multi-image video mode should explain all three images are submitted');
  await node('video').locator('[data-testid="draft-prompt"]').fill('三个参考图一起参与：主角站在夜晚拱桥前，按分镜生成完整视频'); await sleep(350);
  const beforeTriple = captured.videos.length;
  await node('video').locator('[data-testid="run-video"]').click(); await waitStatus('video', 'running', 3000);
  assert(await waitIdle('video') === 'success', 'multi-image 图生视频 promoted to full reference failed');
  assert(captured.videos.length === beforeTriple + 1, 'three-image video should POST /v1/videos once');
  const tripleReq = captured.videos[captured.videos.length - 1];
  assert(tripleReq.video_mode === 'reference', 'multi-image video must use video_mode=reference: ' + JSON.stringify({ mode: tripleReq.video_mode, videos: tripleReq.videos?.length }));
  assert(Array.isArray(tripleReq.images) && JSON.stringify(tripleReq.images) === JSON.stringify(expectedTriple), 'all three asset images must be submitted byte-exact in order, not only the first: got ' + (tripleReq.images || []).length);
  assert(typeof tripleReq.prompt === 'string' && !tripleReq.prompt.includes('__') && tripleReq.prompt.includes('三个参考图一起参与'), 'video prompt unexpectedly changed: ' + JSON.stringify(tripleReq.prompt));
  assert((await node('video').locator('.c-result-caption').innerText()).includes('全能参考'), 'auto-promoted request should render as 全能参考 result');
  await page.waitForSelector(`${nodeSel('video')} [data-testid="video-upload-probe"]`, { timeout: 8000 });
  const probeUi = await node('video').locator('[data-testid="video-upload-probe"]').evaluate((el) => ({ received: el.dataset.received, expected: el.dataset.expected, mounted: el.dataset.mounted, complete: el.dataset.complete, sent: el.dataset.sent, text: el.innerText, requests: el.querySelectorAll('[data-testid^="video-upload-probe-request-"]').length, uploaded: el.querySelectorAll('[data-testid^="video-upload-probe-uploaded-"]').length }));
  assert(probeUi.received === '3' && probeUi.expected === '3' && probeUi.mounted === '3' && probeUi.complete === 'true' && probeUi.sent === 'true', 'upload probe should prove 3 request images and 3 confirmed mounts: ' + JSON.stringify(probeUi));
  assert(probeUi.requests === 3 && probeUi.uploaded === 3 && probeUi.text.includes('上游输入框确认挂载 3/3') && probeUi.text.includes('上传后实测 1/1') && probeUi.text.includes('上传后实测 2/2') && probeUi.text.includes('上传后实测 3/3'), 'probe rows should show all received and sequentially mounted images: ' + probeUi.text);
  await page.click('[data-testid="canvas-fit"]'); await sleep(650);
  await shot('canvas-27-video-upload-probe-1440.png');
  await node('video').locator('[data-testid="video-mode-reference"]').click(); await sleep(350);
  assert((await node('video').locator('[data-testid="omni-ref-count"]').innerText()).includes('已选 3/10 · 图片 3 · 视频 0') && (await node('video').locator('[data-testid="omni-bound-image"]').innerText()).includes('@Image1…@Image3'), '全能参考 tray should account for all three port images: ' + await node('video').locator('[data-testid="omni-ref-count"]').innerText());
  console.log('PASS: 图片素材3图经一条橙线接视频 → 图生视频识别多图并自动升级为全能参考，/v1/videos 实收 images[3] 逐字节、video_mode=reference；全能参考托盘计数与编号 @Image1…@Image3 一致，不再只收到第一张');

  /* ========== 11. responsive: 1221 boundary, 1120 folded rail, docked expand ========== */
  await applyTemplate('pipeline', '灵感流水线');
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1221, 900); });
  await sleep(1100); await page.click('[data-testid="canvas-fit"]'); await sleep(600);
  const r1221 = await layoutReport();
  assertLayout('1221', r1221);
  const bar1221 = await page.evaluate(() => { const bar = document.querySelector('[data-testid="canvas-topbar"]'); const btns = [...bar.querySelectorAll('button')].filter((b) => b.offsetParent !== null).map((b) => b.getBoundingClientRect()); return { barScroll: bar.scrollWidth - bar.clientWidth, btnsInside: btns.every((b) => b.left >= 0 && b.right <= innerWidth) }; });
  assert(bar1221.barScroll <= 1 && bar1221.btnsInside, 'topbar overflows at 1221: ' + JSON.stringify(bar1221));
  await assertGeometry('1221'); await shot('canvas-06-narrow-1221.png');
  console.log('1221 layout:', JSON.stringify({ zoom: await zoomPct(), lib: r1221.lib, stage: r1221.stage }));
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1120, 720); });
  await sleep(1200); await page.click('[data-testid="canvas-fit"]'); await sleep(600);
  const r1120 = await layoutReport();
  assertLayout('1120 folded', r1120, { collapsed: true });
  const bar1120 = await page.evaluate(() => { const bar = document.querySelector('[data-testid="canvas-topbar"]'); const btns = [...bar.querySelectorAll('button')].filter((b) => b.offsetParent !== null).map((b) => b.getBoundingClientRect()); return { barScroll: bar.scrollWidth - bar.clientWidth, btnsInside: btns.every((b) => b.left >= 0 && b.right <= innerWidth && b.top >= 0) }; });
  assert(bar1120.barScroll <= 1 && bar1120.btnsInside, 'topbar overflows at 1120: ' + JSON.stringify(bar1120));
  await assertGeometry('1120 folded'); await shot('canvas-07-narrow-1120.png');
  console.log('1120 layout:', JSON.stringify({ zoom: await zoomPct(), lib: r1120.lib, stage: r1120.stage }));
  // User explicitly opens the docked library at the minimum width: it pushes the stage instead of overlaying it.
  await page.click('[data-testid="canvas-library-expand"]'); await sleep(1100); await page.click('[data-testid="canvas-fit"]'); await sleep(600);
  const r1120open = await layoutReport();
  assert(Math.abs(r1120open.lib.right - r1120open.stage.x) <= 1.5 && r1120open.lib.w >= 230, 'expanded node library at 1120 is not docked: ' + JSON.stringify(r1120open));
  assert(r1120open.stage.w < r1120.stage.w - 120, 'opening the library must shrink the stage rather than float above it');
  await assertGeometry('1120 library open'); await shot('canvas-08-docked-library-open-1120.png');
  await page.click('[data-testid="canvas-library-collapse"]'); await sleep(900);
  assert((await layoutReport()).lib.w <= 70, 'collapse button did not fold the library rail');
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 900); });
  await sleep(1000); await page.click('[data-testid="canvas-library-expand"]'); await sleep(1000); await page.click('[data-testid="canvas-fit"]'); await sleep(600);
  const r1440back = await layoutReport();
  assertLayout('1440 restored', r1440back);
  console.log('PASS: 1221 keeps docked library; 1120 auto-folds to a rail and expands into a real layout column without covering nodes');

  /* ========== 12. double-click blank → quick-add palette with search ========== */
  const stq = r1440back.stage; const qx = stq.x + 160; const qy = stq.bottom - 108;
  await page.mouse.dblclick(qx, qy); await sleep(350);
  await page.waitForSelector('[data-testid="canvas-quickadd"]');
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
  assert(focused === 'canvas-quickadd-search', 'quick-add search should auto-focus, got ' + focused);
  assert(await page.locator('.canvas-quickadd-item').count() === 7, 'quick-add should list all seven node types');
  assert(await page.locator('[data-testid="quickadd-preview"]').count() === 1, 'quick-add is missing the output preview node');
  await page.fill('[data-testid="canvas-quickadd-search"]', '对话'); await sleep(200);
  assert(await page.locator('[data-testid="quickadd-chat"]').count() === 1 && await page.locator('[data-testid="quickadd-prompt"]').count() === 0, 'quick-add search filtering wrong');
  await page.screenshot({ path: path.join(outDir, 'canvas-09-quick-add-1440.png') });
  console.log('captured canvas-09-quick-add-1440.png');
  await page.keyboard.press('Enter'); await sleep(520);
  assert(await page.locator(nodeSel('chat')).count() === 2 && await countNodes() === 5, 'quick-add Enter did not create the filtered node');
  assert((await page.locator('[data-testid="selection-label"]').innerText()).includes('对话模型'), 'new quick-added node should be selected');
  await assertGeometry('after quick add');
  await page.keyboard.press('Control+z'); await sleep(420);
  assert(await countNodes() === 4, 'undo should remove quick-added node');
  await page.mouse.dblclick(qx, qy); await sleep(300); await page.waitForSelector('[data-testid="canvas-quickadd"]');
  await page.keyboard.press('Escape'); await sleep(220);
  assert(await page.locator('[data-testid="canvas-quickadd"]').count() === 0, 'Escape should close quick-add');
  console.log('PASS: double-click blank opens focused searchable quick-add; Enter creates at cursor; Esc closes; undo removes it');

  /* ========== 13. marquee multi-select, group drag of selection, Ctrl+D / copy / paste / delete ========== */
  await page.click('[data-testid="canvas-fit"]'); await sleep(450);
  const pb = await node('prompt').boundingBox(); const cb = await node('chat').boundingBox();
  const ms = { x: pb.x - 12, y: pb.y - 10 }; const me = { x: Math.max(pb.x + pb.width, cb.x + cb.width) + 12, y: cb.y + cb.height + 10 };
  await page.mouse.move(ms.x, ms.y); await sleep(70); await page.mouse.down(); await sleep(80);
  for (let i = 1; i <= 14; i += 1) { await page.mouse.move(ms.x + (me.x - ms.x) * i / 14, ms.y + (me.y - ms.y) * i / 14); await sleep(20); }
  await page.mouse.move(me.x, me.y); await sleep(320);
  assert(await page.locator('[data-testid="canvas-marquee"]').count() === 1, 'marquee rectangle should be visible while dragging');
  await page.screenshot({ path: path.join(outDir, 'canvas-10-marquee-multiselect-1440.png') });
  console.log('captured canvas-10-marquee-multiselect-1440.png');
  await page.mouse.up(); await sleep(380);
  assert((await page.locator('[data-testid="selection-label"]').innerText()) === '已选 2 个节点', 'marquee should select exactly prompt + chat');
  assert(await page.locator('.canvas-node.is-selected').count() === 2, 'two nodes should carry the selected class');
  const selTypes = await page.evaluate(() => [...document.querySelectorAll('.canvas-node.is-selected')].map((e) => e.dataset.nodeType).sort());
  assert(selTypes.join(',') === 'chat,prompt', 'marquee selected wrong nodes: ' + selTypes);
  // Drag one selected node → the whole selection moves together.
  const p0 = await center(node('prompt').locator('.c-node-head')); const c0 = await center(node('chat').locator('.c-node-head')); const i0 = await center(node('image').locator('.c-node-head'));
  await dragPoints(p0, { x: p0.x + 26, y: p0.y + 18 });
  const p1 = await center(node('prompt').locator('.c-node-head')); const c1 = await center(node('chat').locator('.c-node-head')); const i1 = await center(node('image').locator('.c-node-head'));
  assert(Math.abs(p1.x - p0.x - 26) <= 2.5 && Math.abs(p1.y - p0.y - 18) <= 2.5, 'dragged selected prompt delta wrong');
  assert(Math.abs(c1.x - c0.x - 26) <= 2.5 && Math.abs(c1.y - c0.y - 18) <= 2.5, 'selected chat did not move with dragged prompt');
  assert(Math.abs(i1.x - i0.x) <= 1 && Math.abs(i1.y - i0.y) <= 1, 'unselected image node should not move');
  assert((await page.locator('[data-testid="selection-label"]').innerText()) === '已选 2 个节点', 'multi-selection should survive dragging');
  await page.keyboard.press('Control+z'); await sleep(420);
  const p2 = await center(node('prompt').locator('.c-node-head')); const c2 = await center(node('chat').locator('.c-node-head'));
  assert(Math.abs(p2.x - p0.x) <= 1.5 && Math.abs(c2.x - c0.x) <= 1.5, 'undo should restore both moved nodes');
  // Ctrl+D duplicates just the selection, keeping prompt text and chat draft; Delete then removes copies.
  await page.keyboard.press('Control+d'); await sleep(480);
  assert(await countNodes() === 6 && await countEdges() === 3, 'Ctrl+D on two selected nodes should add exactly two copies and keep original edges count');
  assert(await page.locator('.canvas-node.is-selected').count() === 2, 'duplicated nodes should become the selection');
  assert(await page.locator(`${nodeSel('prompt')} [data-testid="prompt-textarea"]`).last().inputValue() === DEFAULT_PROMPT, 'copied prompt node lost its text');
  assert(await page.locator(`${nodeSel('chat')} [data-testid="chat-input"]`).last().inputValue() === DEFAULT_DRAFT, 'copied chat node lost its draft');
  await page.keyboard.press('Delete'); await sleep(400);
  assert(await countNodes() === 4 && await countEdges() === 3, 'deleting duplicated nodes should leave originals intact');
  await page.keyboard.press('Control+z'); await sleep(400);
  assert(await countNodes() === 6, 'undo after deleting copies should restore them');
  await page.keyboard.press('Control+z'); await sleep(400);
  assert(await countNodes() === 4, 'second undo should remove the duplicates again');
  // Ctrl+A → Ctrl+C → Ctrl+V clones the whole graph including all internal links.
  const originalIds = await page.evaluate(() => [...document.querySelectorAll('.canvas-node')].map((e) => e.dataset.nodeId));
  await page.keyboard.press('Control+a'); await sleep(250);
  assert((await page.locator('[data-testid="selection-label"]').innerText()) === '已选 4 个节点', 'Ctrl+A should select all four nodes');
  await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v'); await sleep(550);
  assert(await countNodes() === 8 && await countEdges() === 6, `copy/paste of 4-node graph should yield 8 nodes / 6 edges, got ${await countNodes()} / ${await countEdges()}`);
  const pastedIds = await page.evaluate(() => [...document.querySelectorAll('.canvas-node.is-selected')].map((e) => e.dataset.nodeId));
  assert(pastedIds.length === 4 && pastedIds.every((id) => !originalIds.includes(id)), 'pasted nodes should be new selected copies');
  await assertGeometry('after pasting 4 nodes + 3 internal links');
  await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  await shot('canvas-11-multiselect-pasted-1440.png', 500);
  await page.keyboard.press('Delete'); await sleep(400);
  assert(await countNodes() === 4 && await countEdges() === 3, 'Delete on pasted selection should leave originals untouched');
  await page.keyboard.press('Control+z'); await sleep(420);
  assert(await countNodes() === 8 && await countEdges() === 6, 'undo should restore deleted pasted subgraph');
  await page.keyboard.press('Control+z'); await sleep(420);
  assert(await countNodes() === 4 && await countEdges() === 3, 'undo should revert the paste');
  await page.click('[data-testid="canvas-fit"]'); await sleep(450);
  console.log('PASS: marquee multi-select → group drag → undo; Ctrl+D copies selection; Ctrl+C/V clones nodes + internal links; Delete/undo/redo consistent');

  /* ========== 14. detach / reconnect / invalid-drop restore / disconnect-on-blank ========== */
  await applyTemplate('chat', '自由对话');
  await page.click('[data-testid="canvas-add-chat"]'); await sleep(450);
  await page.click('[data-testid="canvas-add-image"]'); await sleep(450);
  await page.click('[data-testid="canvas-fit"]'); await sleep(600);
  assert(await countNodes() === 4 && await countEdges() === 1, 'reconnect fixture should have prompt + 2 chats + image with one link');
  const chatA = page.locator(nodeSel('chat')).nth(0); const chatB = page.locator(nodeSel('chat')).nth(1);
  const idA = await chatA.getAttribute('data-node-id'); const idB = await chatB.getAttribute('data-node-id');
  const portA = chatA.locator('.c-port.in[data-port-id="text"]'); const portB = chatB.locator('.c-port.in[data-port-id="text"]');
  assert((await portA.getAttribute('class')).includes('is-connected') && !(await portB.getAttribute('class')).includes('is-connected'), 'initial chat link should feed chat A');
  // Drag the plugged INPUT of chat A to chat B's input: the same wire is re-routed, not duplicated.
  await dragLocators(portA, portB);
  assert(await countEdges() === 1, 'reconnect should keep exactly one link');
  assert(!(await portA.getAttribute('class')).includes('is-connected') && (await portB.getAttribute('class')).includes('is-connected'), 'link should move from chat A to chat B');
  let target = await page.locator('[data-testid="canvas-edge"]').first().getAttribute('data-to-node'); assert(target === idB, 'reconnected edge target is wrong');
  await assertGeometry('after reconnect to chat B');
  await page.keyboard.press('Control+z'); await sleep(420);
  target = await page.locator('[data-testid="canvas-edge"]').first().getAttribute('data-to-node'); assert(target === idA && (await portA.getAttribute('class')).includes('is-connected'), 'undo should restore original chat A link');
  await page.keyboard.press('Control+y'); await sleep(420);
  target = await page.locator('[data-testid="canvas-edge"]').first().getAttribute('data-to-node'); assert(target === idB, 'redo should reconnect to chat B');
  await page.keyboard.press('Control+z'); await sleep(420);
  // Invalid reconnect onto an orange image input: rejected, original link restored atomically.
  await dragLocators(portA, port('image', 'in', 'image'));
  assert(await countEdges() === 1 && (await portA.getAttribute('class')).includes('is-connected'), 'invalid reconnect must restore the original link');
  target = await page.locator('[data-testid="canvas-edge"]').first().getAttribute('data-to-node'); assert(target === idA, 'original link changed after invalid reconnect');
  const rToast = await page.locator('.fui-Toast').last().innerText().catch(() => ''); assert(rToast.includes('无法连接') && rToast.includes('类型不匹配'), 'invalid reconnect should explain the mismatch: ' + rToast);
  // Drag the connected input onto empty canvas: explicit disconnect, undoable.
  const cA = await center(portA); const stR = (await layoutReport()).stage;
  await dragPoints(cA, { x: stR.x + 80, y: stR.bottom - 90 });
  assert(await countEdges() === 0 && !(await portA.getAttribute('class')).includes('is-connected'), 'dropping a plugged input on empty canvas should disconnect it');
  await page.keyboard.press('Control+z'); await sleep(420);
  assert(await countEdges() === 1 && (await portA.getAttribute('class')).includes('is-connected'), 'undo should restore the detached link');
  await assertGeometry('after disconnect undo');
  console.log('PASS: drag plugged input → re-route to another compatible node; invalid drop restores original; drop on blank disconnects; all undo/redoable');

  /* ========== 15. groups: create, rename, colour, move members, resize, dissolve, undo ========== */
  await applyTemplate('pipeline', '灵感流水线'); await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  await page.keyboard.press('Control+a'); await sleep(220);
  assert((await page.locator('[data-testid="selection-label"]').innerText()) === '已选 4 个节点', 'Ctrl+A before grouping failed');
  await page.keyboard.press('Control+g'); await sleep(520);
  assert(await page.locator('[data-testid="canvas-group"]').count() === 1, 'Ctrl+G did not create a group');
  assert((await page.locator('[data-testid="selection-label"]').innerText()) === '分组 1', 'new group should become the selection');
  assert((await page.locator('[data-testid="canvas-selection-pill"]').innerText()).includes('4 个节点'), 'group toolbar should report 4 member nodes');
  const groupBox = async () => page.locator('[data-testid="canvas-group"]').boundingBox();
  let gb = await groupBox(); let nb = await Promise.all(['prompt', 'chat', 'image', 'video'].map((tp) => node(tp).boundingBox()));
  for (const b of nb) assert(b.x >= gb.x - 1 && b.y >= gb.y - 1 && b.x + b.width <= gb.x + gb.width + 1 && b.y + b.height <= gb.y + gb.height + 1, 'group frame does not enclose every selected node');
  // Rename via double-click on the group title.
  await page.locator('[data-testid="group-title"]').dblclick(); await sleep(200);
  await page.fill('[data-testid="group-title-input"]', '整条创作流水线'); await page.keyboard.press('Enter'); await sleep(350);
  assert(await page.locator('[data-testid="canvas-group"]').getAttribute('data-group-title') === '整条创作流水线', 'group rename failed');
  assert((await page.locator('[data-testid="selection-label"]').innerText()) === '整条创作流水线', 'group toolbar did not reflect new title');
  await page.click('[data-testid="group-color-#e0a458"]'); await sleep(320);
  assert((await page.locator('[data-testid="canvas-group"]').evaluate((el) => el.style.getPropertyValue('--group-color'))) === '#e0a458', 'group colour change failed');
  // Move the whole group by its title bar: all four nodes follow.
  gb = await groupBox(); const gHead = await center(page.locator('[data-testid="canvas-group-head"]'));
  const nBefore = await Promise.all(['prompt', 'chat', 'image', 'video'].map((tp) => node(tp).boundingBox()));
  await dragPoints(gHead, { x: gHead.x + 30, y: gHead.y + 20 });
  const gbMoved = await groupBox(); const nAfter = await Promise.all(['prompt', 'chat', 'image', 'video'].map((tp) => node(tp).boundingBox()));
  assert(Math.abs(gbMoved.x - gb.x - 30) <= 2.5 && Math.abs(gbMoved.y - gb.y - 20) <= 2.5, `group frame drag delta wrong: ${gbMoved.x - gb.x},${gbMoved.y - gb.y}`);
  nAfter.forEach((b, i) => assert(Math.abs(b.x - nBefore[i].x - 30) <= 2.5 && Math.abs(b.y - nBefore[i].y - 20) <= 2.5, `member ${i} did not move with group`));
  await assertGeometry('group moved');
  await page.keyboard.press('Control+z'); await sleep(420);
  const gbUndo = await groupBox(); const nUndo = await Promise.all(['prompt', 'chat', 'image', 'video'].map((tp) => node(tp).boundingBox()));
  assert(Math.abs(gbUndo.x - gb.x) <= 1.5 && nAfter.every((_, i) => Math.abs(nUndo[i].x - nBefore[i].x) <= 1.5 && Math.abs(nUndo[i].y - nBefore[i].y) <= 1.5), 'undo did not restore group + members');
  // Resize the group from its corner handle; nodes stay put; undo restores frame size.
  const handle = await center(page.locator('[data-testid="canvas-group-resize"]')); const gbR = await groupBox();
  const groupWorld = async () => page.locator('[data-testid="canvas-group"]').evaluate((el) => ({ width: parseFloat(el.style.width), height: parseFloat(el.style.height) }));
  const gwR = await groupWorld();
  const nR = await Promise.all(['prompt', 'chat', 'image', 'video'].map((tp) => node(tp).boundingBox()));
  await dragPoints(handle, { x: handle.x + 46, y: handle.y + 32 });
  const gbR2 = await groupBox(); const nR2 = await Promise.all(['prompt', 'chat', 'image', 'video'].map((tp) => node(tp).boundingBox()));
  assert(Math.abs(gbR2.width - gbR.width - 46) <= 3 && Math.abs(gbR2.height - gbR.height - 32) <= 3, `group resize delta wrong: +${gbR2.width - gbR.width},+${gbR2.height - gbR.height}`);
  nR2.forEach((b, i) => assert(Math.abs(b.x - nR[i].x) <= 1 && Math.abs(b.y - nR[i].y) <= 1, 'resizing group must not move nodes'));
  await page.click('[data-testid="canvas-fit"]'); await sleep(450);
  await shot('canvas-12-groups-1440.png', 450);
  await page.keyboard.press('Control+z'); await sleep(450);
  const gwAfterUndo = await groupWorld();
  assert(Math.abs(gwAfterUndo.width - gwR.width) <= 1.5 && Math.abs(gwAfterUndo.height - gwR.height) <= 1.5, `undo did not restore group world size: before=${JSON.stringify(gwR)} afterUndo=${JSON.stringify(gwAfterUndo)}`);
  // Dissolve the group: frame disappears, nodes and links remain; undo brings it back with title/colour.
  await page.click('[data-testid="selection-ungroup"]'); await sleep(420);
  assert(await page.locator('[data-testid="canvas-group"]').count() === 0 && await countNodes() === 4 && await countEdges() === 3, 'dissolving group must keep every node and link');
  await page.keyboard.press('Control+z'); await sleep(450);
  assert(await page.locator('[data-testid="canvas-group"]').count() === 1 && await page.locator('[data-testid="canvas-group"]').getAttribute('data-group-title') === '整条创作流水线', 'undo did not restore dissolved group');
  assert((await page.locator('[data-testid="canvas-group"]').evaluate((el) => el.style.getPropertyValue('--group-color'))) === '#e0a458', 'restored group lost its colour');
  await assertGeometry('after group undo');
  console.log('PASS: Ctrl+G group → rename → colour → drag title moves all members → corner resize → dissolve keeps nodes → undo/redo intact');

  /* ========== 16. export workflow file → invalid import rejected → valid import restores nodes/links/groups → undo/redo → autosave reload ========== */
  // Add a custom title + accent so the export round-trip proves user customisation survives.
  await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  await page.locator(`${nodeSel('prompt')} [data-testid="node-title"]`).dblclick(); await sleep(200);
  await page.fill(`${nodeSel('prompt')} [data-testid="node-title-input"]`, '雨夜主提示'); await page.keyboard.press('Enter'); await sleep(350);
  await page.click('[data-testid="node-color-#b39bff"]'); await sleep(320);
  // Native Save dialog: stub main-process dialog in this isolated E2E to a throw-away path, then click Export.
  await app.evaluate(({ dialog }, target) => { globalThis.__museExportSuggested = ''; dialog.showSaveDialog = async (_owner, opts) => { globalThis.__museExportSuggested = opts?.defaultPath || ''; return { canceled: false, filePath: target }; }; }, exportFile);
  try { fs.rmSync(exportFile, { force: true }); } catch (_) {}
  await page.click('[data-testid="canvas-export-btn"]');
  for (let i = 0; i < 40 && !fs.existsSync(exportFile); i += 1) await sleep(150);
  assert(fs.existsSync(exportFile), 'export did not write the workflow file through the native save bridge');
  const exportToast = await page.locator('.fui-Toast').last().innerText().catch(() => '');
  assert(exportToast.includes('工作流已导出'), 'export success feedback missing: ' + exportToast);
  const suggested = path.basename(await app.evaluate(() => globalThis.__museExportSuggested || ''));
  assert(suggested.endsWith('.muse2api-flow.json'), 'export filename should end with .muse2api-flow.json: ' + suggested);
  const exported = JSON.parse(fs.readFileSync(exportFile, 'utf8'));
  assert(exported.format === 'muse2api.flowcanvas' && exported.version === 2 && exported.name === '灵感流水线', 'export header wrong');
  assert(exported.nodes.length === 4 && exported.edges.length === 3 && exported.groups.length === 1, 'export graph shape wrong');
  assert(exported.nodes.every((n) => n.run.status === 'idle' && !('result' in n) && !('draftImage' in n)), 'export must strip runtime status/results');
  const exPrompt = exported.nodes.find((n) => n.type === 'prompt');
  assert(exPrompt.label === '雨夜主提示' && exPrompt.color === '#b39bff' && exPrompt.text === DEFAULT_PROMPT, 'export lost node title/colour/text');
  assert(exported.nodes.find((n) => n.type === 'chat').draft === DEFAULT_DRAFT, 'export lost chat draft widget');
  assert(exported.groups[0].title === '整条创作流水线' && exported.groups[0].color === '#e0a458', 'export lost group title/colour');
  console.log('export file:', JSON.stringify({ suggested, bytes: fs.statSync(exportFile).size, nodes: exported.nodes.length, edges: exported.edges.length, groups: exported.groups.length }));
  // Invalid file: clear error, no replacement dialog, canvas untouched.
  fs.writeFileSync(badFile, JSON.stringify({ format: 'some-other-app', version: 2, nodes: [], edges: [] }), 'utf8');
  await page.setInputFiles('[data-testid="canvas-import-input"]', badFile); await sleep(500);
  const badToast = await page.locator('.fui-Toast').last().innerText().catch(() => '');
  assert(badToast.includes('导入失败') && badToast.includes('格式不受支持'), 'invalid import should be rejected with a clear reason: ' + badToast);
  assert(await countNodes() === 4 && (await page.textContent('[data-testid="canvas-name"]')) === '灵感流水线', 'invalid import must not touch the canvas');
  await sleep(3300); // let the error toast fade before further screenshots
  // Start from a blank canvas, then import the exported file.
  await applyTemplate('blank', '未命名画布');
  assert(await countNodes() === 0 && await countEdges() === 0 && await page.locator('[data-testid="canvas-group"]').count() === 0, 'blank before import failed');
  await page.setInputFiles('[data-testid="canvas-import-input"]', exportFile); await sleep(420);
  await page.getByRole('button', { name: '导入并替换' }).click(); await sleep(1300);
  assert((await page.textContent('[data-testid="canvas-name"]')) === '灵感流水线', 'imported workflow name wrong');
  assert(await countNodes() === 4 && await countEdges() === 3 && await page.locator('[data-testid="canvas-group"]').count() === 1, 'import did not restore nodes/edges/groups');
  assert((await node('prompt').locator('[data-testid="node-title"]').innerText()) === '雨夜主提示', 'import lost custom node title');
  assert((await node('prompt').evaluate((el) => el.style.getPropertyValue('--node-accent'))) === '#b39bff', 'import lost custom node colour');
  assert(await page.locator('[data-testid="canvas-group"]').getAttribute('data-group-title') === '整条创作流水线', 'import lost group title');
  assert((await page.locator('[data-testid="canvas-group"]').evaluate((el) => el.style.getPropertyValue('--group-color'))) === '#e0a458', 'import lost group colour');
  await page.click('[data-testid="canvas-fit"]'); await sleep(500);
  await assertGeometry('after import');
  await shot('canvas-13-imported-workflow-1440.png', 3300);
  // Import is an undoable canvas replacement; redo brings it back.
  await page.keyboard.press('Control+z'); await sleep(480);
  assert(await countNodes() === 0 && await page.locator('[data-testid="canvas-group"]').count() === 0, 'undo after import should restore the blank canvas');
  await page.keyboard.press('Control+y'); await sleep(520);
  assert(await countNodes() === 4 && await page.locator('[data-testid="canvas-group"]').count() === 1, 'redo should restore imported workflow');
  await waitSaved();
  const savedAfterImport = JSON.parse(await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1')));
  assert(savedAfterImport.version === 2 && savedAfterImport.groups.length === 1 && savedAfterImport.nodes.find((n) => n.type === 'prompt').label === '雨夜主提示', 'imported workflow not persisted in autosave');
  await page.reload(); await page.waitForSelector('[data-testid="page-canvas"]', { timeout: 30000 }); await sleep(1500);
  assert(await countNodes() === 4 && await countEdges() === 3 && await page.locator('[data-testid="canvas-group"]').count() === 1, 'imported graph + group not restored after reload');
  assert((await node('prompt').locator('[data-testid="node-title"]').innerText()) === '雨夜主提示', 'custom title lost after reload');
  await assertGeometry('after import + reload');
  console.log('PASS: native Save-dialog export writes portable workflow; invalid file rejected cleanly; import restores nodes/links/groups/custom title+colour; undo/redo and v2 autosave reload verified');

  /* ========== 17. terminal output-preview node: text / image / video, live updates, persistence ========== */
  await applyTemplate('pipeline', '灵感流水线');
  await page.waitForSelector('[data-testid="canvas-add-preview"]', { timeout: 5000 });
  assert((await page.locator('[data-testid="canvas-add-preview"]').innerText()).includes('输出预览'), 'node library is missing the terminal output preview node');
  assert((await page.locator('[data-testid="canvas-library"]').innerText()).includes('输出'), 'node library should have its own 输出 group');
  await page.click('[data-testid="canvas-add-preview"]'); await sleep(650);
  assert(await countNodes() === 5 && await countEdges() === 3, 'adding preview node should keep the original 4 nodes + 3 links and add one preview');
  assert(await node('preview').getAttribute('data-node-status') === 'idle', 'preview node is terminal and must not run');
  assert(await node('preview').locator('[data-testid="preview-empty"]').count() === 1, 'fresh preview node should show its empty guidance');
  assert(await page.locator(`${nodeSel('preview')} [data-testid="run-preview"]`).count() === 0, 'preview node should not have a run button');
  // Text flows into the preview immediately (no run required).
  await dragLocators(port('prompt', 'out', 'text'), port('preview', 'in', 'text'));
  assert(await countEdges() === 4, 'prompt → preview text link was not created');
  await page.waitForSelector('[data-testid="preview-text"]', { timeout: 4000 });
  assert((await page.locator('[data-testid="preview-text"]').innerText()).trim() === DEFAULT_PROMPT, 'preview did not mirror the live upstream prompt text');
  // The video generator now exposes a typed video output; before running it preview shows a waiting state.
  await dragLocators(port('video', 'out', 'video'), port('preview', 'in', 'video'));
  assert(await countEdges() === 5, 'video generator → preview video link was not created');
  await page.waitForSelector('[data-testid="preview-video-wait"]', { timeout: 4000 });
  assert((await page.locator('[data-testid="preview-video-wait"]').innerText()).includes('等待'), 'idle video upstream should show waiting text in preview');
  await assertGeometry('preview text + video wired');
  // Run the whole pipeline: preview updates automatically to the delivered video.
  await page.click('[data-testid="canvas-run-all"]');
  await page.waitForFunction(() => ['chat', 'image', 'video'].every((t) => { const n = document.querySelector(`.canvas-node[data-node-type="${t}"]`); return n && (n.dataset.nodeStatus === 'success' || n.dataset.nodeStatus === 'error'); }), null, { timeout: 45000 });
  for (const type of ['chat', 'image', 'video']) assert(await attrOf(type, 'data-node-status') === 'success', `${type} failed during preview workflow run`);
  await page.waitForSelector('[data-testid="preview-video"]', { timeout: 6000 });
  const previewVideo = await page.evaluate(() => { const v = document.querySelector('[data-testid="preview-video"]'); return v ? { src: v.getAttribute('src'), ready: v.readyState, w: v.videoWidth, h: v.videoHeight } : null; });
  assert(previewVideo && previewVideo.src.includes('/v1/media/mock-video.mp4'), 'preview did not render the delivered video: ' + JSON.stringify(previewVideo));
  assert((await page.locator('[data-testid="preview-text"]').innerText()).trim() === DEFAULT_PROMPT, 'preview text disappeared after workflow completion');
  await page.click('[data-testid="canvas-fit"]'); await sleep(550);
  await assertGeometry('preview completed');
  await shot('canvas-14-output-preview-1440.png', 4500);
  console.log('captured preview video:', JSON.stringify(previewVideo));
  // Image result is mirrored live as well.
  await dragLocators(port('image', 'out', 'image'), port('preview', 'in', 'image'));
  assert(await countEdges() === 6, 'image generator → preview image link was not created');
  await page.waitForSelector('[data-testid="preview-image"]', { timeout: 6000 });
  const previewImage = await page.evaluate(() => { const i = document.querySelector('[data-testid="preview-image"]'); return i ? { src: i.getAttribute('src'), loaded: i.naturalWidth > 0 } : null; });
  assert(previewImage && previewImage.loaded && previewImage.src.includes('/v1/media/mock-image.png'), 'preview did not render the upstream generated image: ' + JSON.stringify(previewImage));
  await assertGeometry('preview text + image + video wired');
  // Preview nodes and their typed video links survive autosave + reload and keep showing restored outputs.
  await waitSaved();
  const savedPreview = JSON.parse(await page.evaluate(() => localStorage.getItem('muse2api_canvas_v1')));
  assert(savedPreview.nodes.length === 5 && savedPreview.nodes.some((n) => n.type === 'preview'), 'preview node was not autosaved');
  assert(savedPreview.edges.length === 6 && savedPreview.edges.filter((e) => e.type === 'video').length === 1 && savedPreview.edges.some((e) => e.to.port === 'text' && e.to.node === savedPreview.nodes.find((n) => n.type === 'preview').id), 'preview links were not autosaved with typed video/text');
  await page.reload(); await page.waitForSelector('[data-testid="page-canvas"]', { timeout: 30000 }); await sleep(1700);
  assert(await countNodes() === 5 && await countEdges() === 6, 'preview graph was not restored after reload');
  await page.waitForSelector('[data-testid="preview-image"]', { timeout: 6000 });
  await page.waitForSelector('[data-testid="preview-video"]', { timeout: 6000 });
  assert((await page.locator('[data-testid="preview-text"]').innerText()).trim() === DEFAULT_PROMPT, 'preview text not restored after reload');
  await assertGeometry('preview after reload');
  console.log('PASS: output-preview node in library → live text mirror → generated video and image appear automatically → typed video link, autosave/reload all intact');

  /* ========== 18. blank canvas + empty state ========== */
  await applyTemplate('blank', '未命名画布');
  await page.waitForSelector('[data-testid="canvas-empty"]', { timeout: 5000 });
  assert(await countNodes() === 0 && await countEdges() === 0, 'blank template should be empty');
  await page.click('[data-testid="canvas-empty-template"]');
  await page.getByRole('button', { name: '替换当前画布' }).click(); await sleep(1100);
  assert(await countNodes() === 4 && await countEdges() === 3, 'empty-state template shortcut did not load pipeline');
  console.log('PASS: blank template shows empty state; shortcut loads the starter workflow');

  /* ========== summary ========== */
  console.log('captured requests:', JSON.stringify({ chatStreams: captured.chat.map((b) => b.stream), imageTasks: captured.imageTasks.length, imageEdits: captured.imageEdits.length, videos: captured.videos.map((b) => ({ images: Array.isArray(b.images) ? b.images.length : 0, size: b.size || null, duration: b.duration })) }));
  console.log('renderer errors:', errors.length ? errors : 'none');
  assert(errors.length === 0, 'renderer errors: ' + errors.join(' | '));
  console.log('CANVAS E2E PASS');
  await app.close(); app = null;
} catch (e) {
  console.error('CANVAS E2E FAILED:', e.stack || e.message || e);
  process.exitCode = 1;
} finally {
  if (app) await app.close().catch(() => {});
  await new Promise((resolve) => { try { mock.close(resolve); } catch (_) { resolve(); } });
  await sleep(900);
  for (const f of [exportFile, badFile, profileDir]) { try { fs.rmSync(f, { recursive: true, force: true }); } catch (_) {} }
  process.exit(process.exitCode || 0);
}
