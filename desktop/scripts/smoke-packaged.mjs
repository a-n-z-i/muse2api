/* Launch the packaged win-unpacked executable and verify it self-hosts the bundled backend. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const exe = path.join(desktopDir, 'release', 'win-unpacked', 'Muse2API Studio.exe');
const packagedFixtureImage = path.join(desktopDir, 'scripts', 'fixtures', 'playground-ref.png');
if (!fs.existsSync(exe)) { console.error('packaged exe not found:', exe); process.exit(1); }
// Throw-away Electron profile: never touches the user's saved theme/page, canvas autosave or window state.
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-packaged-smoke-'));
const env = { ...process.env, MUSE_DESKTOP_CLOSE_TO_TRAY: '0', MUSE_DESKTOP_USER_DATA: profileDir };
delete env.MUSE_DESKTOP_DEMO; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath: exe, args: [], env, timeout: 120000 });
let code = 0;
try {
  const page = await app.firstWindow({ timeout: 60000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 90000 });
  if (!(await page.locator('[data-testid="page-overview"]').count())) await page.click('[data-testid="nav-overview"]');
  await page.waitForSelector('[data-testid="page-overview"]', { timeout: 30000 });
  await page.waitForTimeout(1000);
  const info = await page.evaluate(() => window.museDesktop.getInfo());
  console.log('packaged info:', JSON.stringify({ isPackaged: info.isPackaged, backendState: info.backendState, owned: info.backendOwned, base: info.backendBase, root: info.projectRoot, appVersion: info.appVersion }));
  if (!info.isPackaged || info.backendState !== 'running' || !info.backendOwned) throw new Error('packaged app backend not running/owned');
  const h = await page.evaluate(() => window.museDesktop.apiRequest('/healthz'));
  console.log('health:', JSON.stringify(h.data));
  const st = await page.evaluate(() => window.museDesktop.apiRequest('/admin/status'));
  console.log('status HTTP', st.status, 'accounts', st.data?.stats?.total, 'browser_running', st.data?.browser_running);
  const media = await page.evaluate(() => window.museDesktop.apiRequest('/admin/media'));
  console.log('media HTTP', media.status, 'count', media.data?.count);
  const pill = (await page.textContent('[data-testid="backend-pill"]'))?.trim();
  console.log('backend pill:', pill);
  const outDir = path.resolve(desktopDir, '..', 'docs', 'design', 'screenshots');
  const out = path.join(outDir, 'packaged-01-overview-1440.png');
  await page.screenshot({ path: out });
  console.log('captured', out);

  // Account validity display: primary badge must follow the ~30-day hatch_sess login clock,
  // while the ~48h auto-renewed hatch_vml workspace lease is shown separately (never faked to 30 days).
  await page.evaluate(() => { localStorage.setItem('muse2api_studio_theme', 'dark'); localStorage.setItem('muse2api_studio_page', 'accounts'); });
  await page.reload();
  await page.waitForSelector('[data-testid="page-accounts"] [data-testid="account-row"]', { timeout: 30000 });
  await page.waitForTimeout(1200);
  const expiryView = await page.evaluate(async () => {
    const res = await window.museDesktop.apiRequest('/admin/accounts');
    const now = Date.now() / 1000;
    const expected = (res.data?.accounts || []).map((a) => ({
      id: a.id, sessDaysLeft: a.sess_expires_at ? +((a.sess_expires_at - now) / 86400).toFixed(2) : null,
      leaseDaysLeft: a.vml_expires_at ? +((a.vml_expires_at - now) / 86400).toFixed(2) : null,
      expectedSessionBadge: a.sess_expires_at && (a.sess_expires_at - now) / 86400 >= 10 ? `剩 ${Math.ceil((a.sess_expires_at - now) / 86400 - 1e-6)} 天` : null,
      quota: a.quota || null,
    }));
    const rows = [...document.querySelectorAll('[data-testid="account-row"]')].map((row) => ({
      session: row.querySelector('[data-testid="account-session-expiry"]')?.textContent?.trim(),
      detail: row.querySelector('[data-testid="account-session-detail"]')?.textContent?.trim(),
      lease: row.querySelector('[data-testid="account-lease-expiry"]')?.textContent?.trim(),
      quotaPlan: row.querySelector('[data-testid="quota-plan"]')?.textContent?.trim(),
      quotaUsed: row.querySelector('[data-testid="quota-weekly-used"]')?.textContent?.trim(),
      quotaRemaining: row.querySelector('[data-testid="quota-weekly-remaining"]')?.textContent?.trim(),
      quotaExtra: row.querySelector('[data-testid="quota-extra"]')?.textContent?.trim(),
      quotaChecked: row.querySelector('[data-testid="quota-checked-at"]')?.textContent?.trim(),
      quotaCell: row.querySelector('[data-testid="quota-cell"]')?.textContent?.trim(),
    }));
    return { expected, rows };
  });
  console.log('packaged accounts expiry:', JSON.stringify(expiryView));
  if (!expiryView.rows.length || expiryView.rows.length !== expiryView.expected.length) throw new Error('account expiry rows missing');
  for (const exp of expiryView.expected) {
    const row = expiryView.rows[expiryView.expected.indexOf(exp)];
    if (exp.expectedSessionBadge) {
      if (row.session !== exp.expectedSessionBadge) throw new Error(`session badge mismatch for ${exp.id}: got ${row.session}, want ${exp.expectedSessionBadge} (sess left ${exp.sessDaysLeft}d)`);
      if (!String(row.detail || '').includes('登录会话至')) throw new Error('login-session detail missing: ' + JSON.stringify(row));
      if (!String(row.lease || '').includes('工作区租约') || !String(row.lease || '').includes('自动续租')) throw new Error('workspace lease line missing: ' + JSON.stringify(row));
    }
    const q = exp.quota;
    if (!q || !q.found) throw new Error('real upstream quota missing for ' + exp.id);
    if (row.quotaPlan !== q.plan || !q.plan) throw new Error(`quota plan not real/parsed for ${exp.id}: got ${row.quotaPlan}, want ${q.plan}`);
    if (row.quotaUsed !== `已用 ${q.weekly_used_pct}%`) throw new Error(`quota used mismatch for ${exp.id}: ${row.quotaUsed} ${JSON.stringify(q)}`);
    if (row.quotaRemaining !== `周剩余 ${q.weekly_remaining_pct}%${q.weekly_reset ? ` · ${q.weekly_reset}重置` : ''}`) throw new Error(`quota remaining/reset mismatch for ${exp.id}: ${row.quotaRemaining}`);
    if (!q.extra_left || !String(row.quotaExtra || '').includes(q.extra_left)) throw new Error(`real extra quota missing for ${exp.id}: ${row.quotaExtra}`);
    if (q.extra_used_pct != null && !String(row.quotaExtra || '').includes(`已用 ${q.extra_used_pct}%`)) throw new Error(`extra used percent missing for ${exp.id}: ${row.quotaExtra}`);
    if (q.extra_expires === 'never' && !String(row.quotaExtra || '').includes('从不过期')) throw new Error(`extra expiry missing for ${exp.id}: ${row.quotaExtra}`);
    if (!String(row.quotaChecked || '').includes('实时读取于')) throw new Error(`real quota freshness missing for ${exp.id}: ${row.quotaChecked}`);
    if (!String(row.quotaCell || '').includes('本地24h视频') || row.quotaCell.includes('当前计划')) throw new Error(`local video count not labelled as local, or placeholder plan still shown: ${row.quotaCell}`);
  }
  const shotAccounts = path.join(outDir, 'packaged-03-accounts-expiry-1440.png');
  await page.screenshot({ path: shotAccounts });
  console.log('captured', shotAccounts);

  // Verify the packaged asar was rebuilt with the node-based Flow Canvas (old Playground is gone).
  await page.evaluate(() => {
    localStorage.setItem('muse2api_studio_theme', 'dark');
    localStorage.setItem('muse2api_studio_page', 'canvas');
    localStorage.setItem('muse2api_studio_sidebar', 'expanded');
    localStorage.removeItem('muse2api_canvas_v1');
  });
  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"]', { timeout: 30000 });
  await page.waitForSelector('.canvas-node[data-node-type="video"]', { timeout: 15000 });
  await page.waitForTimeout(1400);
  const canvasInfo = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="page-canvas"]');
    const text = root?.innerText || '';
    return {
      name: document.querySelector('[data-testid="canvas-name"]')?.textContent,
      navLabel: document.querySelector('[data-testid="nav-canvas"]')?.innerText?.trim(),
      oldNav: Boolean(document.querySelector('[data-testid="nav-playground"]')),
      nodes: [...document.querySelectorAll('.canvas-node')].map((el) => el.dataset.nodeType),
      edges: document.querySelectorAll('[data-testid="canvas-edge"]').length,
      zoom: document.querySelector('[data-testid="canvas-zoom-value"]')?.textContent,
      libraryItems: [...document.querySelectorAll('.canvas-library-item')].map((el) => el.querySelector('.canvas-library-name')?.textContent),
      labels: ['创作画布', '节点库', '文本提示', '对话模型', '图像生成', '视频生成', '运行工作流'].filter((s) => !text.includes(s)),
      bridge: typeof window.museDesktop.readMediaDataUrl,
      videoBridge: typeof window.museDesktop.readMediaVideoDataUrl,
      promptMentionReady: document.querySelector('[data-testid="prompt-textarea"]')?.getAttribute('aria-autocomplete') || '',
      videoModes: [...document.querySelectorAll('[data-testid^="video-mode-"]')].map((el) => el.dataset.testid),
      videoInPorts: [...document.querySelectorAll('.canvas-node[data-node-type="video"] .c-port[data-port-dir="in"]')].map((el) => el.dataset.portId),
      exportBridge: typeof window.museDesktop.exportWorkflowFile,
      hasExport: Boolean(document.querySelector('[data-testid="canvas-export-btn"]')),
      hasUndo: Boolean(document.querySelector('[data-testid="canvas-undo"]')),
      hasRedo: Boolean(document.querySelector('[data-testid="canvas-redo"]')),
      undoDisabled: document.querySelector('[data-testid="canvas-undo"]')?.disabled,
      library: (() => { const r = document.querySelector('[data-testid="canvas-library"]')?.getBoundingClientRect(); return r ? { x: r.x, right: r.right, y: r.y } : null; })(),
      stage: (() => { const r = document.querySelector('[data-testid="canvas-stage"]')?.getBoundingClientRect(); return r ? { x: r.x, right: r.right, y: r.y } : null; })(),
      runDisabled: document.querySelector('[data-testid="canvas-run-all"]')?.disabled,
      imageResolution: document.querySelector('[data-testid="image-resolution"]')?.value,
      imageTarget: document.querySelector('[data-testid="image-target-size"]')?.textContent?.trim(),
      imageResolutionOptions: [...document.querySelectorAll('[data-testid="image-resolution"] option')].map((o) => o.textContent),
      imageBatch: document.querySelector('[data-testid="image-batch-count"]')?.value,
      imageBatchSummary: document.querySelector('[data-testid="image-batch-summary"]')?.textContent?.trim(),
      imageBatchOptions: [...document.querySelectorAll('[data-testid="image-batch-count"] option')].map((o) => o.textContent),
      worldWillChange: getComputedStyle(document.querySelector('.canvas-world')).willChange,
    };
  });
  console.log('packaged canvas:', JSON.stringify(canvasInfo));
  if (canvasInfo.name !== '灵感流水线' || canvasInfo.oldNav || canvasInfo.navLabel !== '创作画布') throw new Error('packaged navigation/canvas name wrong');
  if (canvasInfo.nodes.join(',') !== 'chat,prompt,image,video') throw new Error('packaged canvas is not the new four-node workflow: ' + canvasInfo.nodes);
  if (canvasInfo.edges !== 3 || canvasInfo.libraryItems.length !== 7 || !canvasInfo.libraryItems.includes('视频素材') || !canvasInfo.libraryItems.includes('输出预览') || canvasInfo.labels.length) throw new Error('packaged canvas controls incomplete (seven node types incl. 视频素材): ' + JSON.stringify(canvasInfo));
  if (canvasInfo.bridge !== 'function' || canvasInfo.exportBridge !== 'function' || canvasInfo.runDisabled) throw new Error('packaged canvas bridge/run button not ready');
  if (canvasInfo.videoBridge !== 'function' || canvasInfo.videoModes.join(',') !== 'video-mode-text,video-mode-image,video-mode-video,video-mode-reference' || canvasInfo.videoInPorts.join(',') !== 'text,image,video') throw new Error('packaged video controls/bridge missing (four tabs incl. 全能参考): ' + JSON.stringify({ bridge: canvasInfo.videoBridge, modes: canvasInfo.videoModes, ports: canvasInfo.videoInPorts }));
  if (canvasInfo.promptMentionReady !== 'list') throw new Error('packaged text prompt feeding video should enable the @ mention picker: ' + canvasInfo.promptMentionReady);
  if (!canvasInfo.hasExport || !canvasInfo.hasUndo || !canvasInfo.hasRedo || !canvasInfo.undoDisabled) throw new Error('packaged canvas is missing the new undo/redo/export toolbar: ' + JSON.stringify(canvasInfo));
  if (!canvasInfo.library || !canvasInfo.stage || !(canvasInfo.library.right <= canvasInfo.stage.x + 1) || Math.abs(canvasInfo.library.y - canvasInfo.stage.y) > 1) throw new Error('packaged library is not docked beside the stage: ' + JSON.stringify({ lib: canvasInfo.library, stage: canvasInfo.stage }));
  if (canvasInfo.imageResolution !== '3k' || canvasInfo.imageTarget !== '3072×1728 px' || canvasInfo.imageResolutionOptions.join('|') !== '2K · 高清|3K · 超清（推荐）|4K · 超高清|自定义像素…') throw new Error('packaged image resolution selector/default target wrong: ' + JSON.stringify({ res: canvasInfo.imageResolution, target: canvasInfo.imageTarget, options: canvasInfo.imageResolutionOptions }));
  if (canvasInfo.imageBatch !== '1' || canvasInfo.imageBatchSummary !== '单张 · 1 次生成' || canvasInfo.imageBatchOptions.join('|') !== '1 张 · 单张|2 张 · 批量|3 张 · 批量|4 张 · 批量|6 张 · 批量|8 张 · 批量') throw new Error('packaged batch image controls missing/wrong: ' + JSON.stringify({ batch: canvasInfo.imageBatch, summary: canvasInfo.imageBatchSummary, options: canvasInfo.imageBatchOptions }));
  if (canvasInfo.worldWillChange !== 'auto') throw new Error('packaged canvas still pins the world layer as a pre-rasterised compositor layer: ' + canvasInfo.worldWillChange);
  console.log('packaged canvas: zoom world layer will-change=' + canvasInfo.worldWillChange + ', batch selector default=' + canvasInfo.imageBatch + ' (' + canvasInfo.imageBatchSummary + ') — PASS');
  // v2.4.4: 视频生视频 keeps BOTH modes and the optional reference-image section. Enter that mode in the packaged renderer.
  await page.locator('.canvas-node[data-node-type="video"] [data-testid="video-mode-video"]').click();
  await page.waitForTimeout(420);
  const readV2V = () => page.evaluate(() => {
    const node = document.querySelector('.canvas-node[data-node-type="video"]');
    return {
      actionControls: [...(node?.querySelectorAll('[data-testid^="video-action-"]') || [])].map((el) => ({ id: el.dataset.testid, pressed: el.getAttribute('aria-pressed') })),
      actionSegments: node?.querySelectorAll('.c-video-action').length ?? -1,
      note: node?.querySelector('[data-testid="video-v2v-note"]')?.textContent?.trim() || '',
      runLabel: node?.querySelector('[data-testid="run-video"]')?.textContent?.trim() || '',
      status: node?.querySelector('[data-testid="node-status"]')?.textContent?.trim() || '',
      refInput: Boolean(node?.querySelector('[data-testid="video-ref-file-input"]')),
      imageSection: Boolean(node?.querySelector('[data-testid="video-image-ref-section"]')),
      imageNote: node?.querySelector('[data-testid="video-image-note"]')?.textContent?.trim() || '',
      imageWaiting: node?.querySelector('[data-testid="video-image-ref-section"] .c-ref-waiting')?.textContent?.trim() || '',
      imageLocalInput: Boolean(node?.querySelector('[data-testid="video-image-ref-section"] [data-testid="ref-file-input"]')),
    };
  });
  const editInfo = await readV2V();
  if (editInfo.actionControls.length !== 2 || editInfo.actionControls[0].id !== 'video-action-edit' || editInfo.actionControls[0].pressed !== 'true' || editInfo.actionControls[1].id !== 'video-action-extend' || editInfo.actionControls[1].pressed !== 'false' || editInfo.actionSegments !== 1 || !editInfo.refInput || !editInfo.note.includes('不续拍') || !editInfo.note.includes('最终成片时长') || !editInfo.runLabel.includes('编辑视频') || !editInfo.status.includes('视频编辑')) throw new Error('packaged 视频生视频 edit mode missing/wrong: ' + JSON.stringify(editInfo));
  // Default 灵感流水线 wires 图像生成 → 视频节点的橙色参考图输入, but that upstream image has not been generated in this smoke.
  // The restored mixed-reference UI must show the optional section and a waiting state (instead of hiding/dropping it).
  if (!editInfo.imageSection || !editInfo.imageNote.includes('一起送入') || !editInfo.imageLocalInput || !editInfo.imageWaiting.includes('等待') || !editInfo.imageWaiting.includes('输出参考图')) throw new Error('packaged 视频生视频 optional reference-image section missing/wrong: ' + JSON.stringify(editInfo));
  await page.locator('.canvas-node[data-node-type="video"] [data-testid="video-action-extend"]').click();
  await page.waitForTimeout(360);
  const extendInfo = await readV2V();
  if (extendInfo.actionControls.length !== 2 || extendInfo.actionControls[0].pressed !== 'false' || extendInfo.actionControls[1].pressed !== 'true' || !extendInfo.note.includes('新增的续拍时长') || !extendInfo.note.includes('最终成片 = 原片 + 续拍') || !extendInfo.runLabel.includes('续拍视频') || !extendInfo.status.includes('视频续拍') || !extendInfo.imageSection || !extendInfo.imageNote.includes('一起送入')) throw new Error('packaged 视频生视频 extend mode missing/wrong: ' + JSON.stringify(extendInfo));
  console.log('packaged canvas: 视频生视频 dual-mode + optional reference image PASS — 编辑原片 is default, 结尾续拍 switches to run=续拍视频 with 成片=原片+续拍 explanation, and the orange reference-image section is visible with waiting state for the ungenerated upstream image');
  await page.locator('[data-testid="canvas-fit"]').click();
  await page.waitForTimeout(700);
  // v2.5.0: 全能参考 tab — four modes, multi-reference tray, bound orange image becomes @Image1, local multi-upload buttons present.
  await page.locator('.canvas-node[data-node-type="video"] [data-testid="video-mode-reference"]').click();
  await page.waitForTimeout(500);
  const omniInfo = await page.evaluate(() => {
    const node = document.querySelector('.canvas-node[data-node-type="video"]');
    return {
      tabs: [...(node?.querySelectorAll('[data-testid^="video-mode-"]') || [])].map((el) => ({ id: el.dataset.testid, selected: el.getAttribute('aria-selected') })),
      tray: Boolean(node?.querySelector('[data-testid="omni-reference-tray"]')),
      count: node?.querySelector('[data-testid="omni-ref-count"]')?.textContent?.trim() || '',
      boundImage: node?.querySelector('[data-testid="omni-bound-image"]')?.textContent?.trim() || '',
      note: node?.querySelector('[data-testid="video-omni-note"]')?.textContent?.trim() || '',
      addImages: Boolean(node?.querySelector('[data-testid="omni-add-images"]')),
      addVideos: Boolean(node?.querySelector('[data-testid="omni-add-videos"]')),
      multiImage: node?.querySelector('[data-testid="omni-image-file-input"]')?.hasAttribute('multiple'),
      multiVideo: node?.querySelector('[data-testid="omni-video-file-input"]')?.hasAttribute('multiple'),
      runLabel: node?.querySelector('[data-testid="run-video"]')?.textContent?.trim() || '',
      status: node?.querySelector('[data-testid="node-status"]')?.textContent?.trim() || '',
    };
  });
  if (omniInfo.tabs.length !== 4 || omniInfo.tabs[3].id !== 'video-mode-reference' || omniInfo.tabs[3].selected !== 'true' || !omniInfo.tray || !omniInfo.count.includes('已选 1/10 · 图片 1 · 视频 0') || !omniInfo.boundImage.includes('@Image1') || !omniInfo.boundImage.includes('等待上游输出图像') || !omniInfo.addImages || !omniInfo.addVideos || !omniInfo.multiImage || !omniInfo.multiVideo || !omniInfo.note.includes('多张参考图 + 多段参考视频') || !omniInfo.runLabel.includes('全能参考生成') || !omniInfo.status.includes('全能参考')) throw new Error('packaged 全能参考 tab/tray missing or wrong: ' + JSON.stringify(omniInfo));
  await page.locator('[data-testid="canvas-fit"]').click();
  await page.waitForTimeout(700);
  const shotOmni = path.join(outDir, 'packaged-04-canvas-omni-1440.png');
  await page.mouse.move(760, 820); await page.waitForTimeout(450);
  await page.screenshot({ path: shotOmni });
  console.log('captured', shotOmni);
  console.log('packaged canvas: 全能参考 PASS — fourth tab selected, multi-reference tray visible, bound upstream image shown as @Image1 waiting, multi-select add buttons for images/videos present, run=全能参考生成');
  // v2.6.0 in the real packaged exe: uploaded image card has visible 替换/移除 and typing @ in the upstream text prompt lists it.
  const packagedPrompt = page.locator('[data-testid="prompt-textarea"]');
  const originalPackagedPrompt = await packagedPrompt.inputValue();
  await page.locator('[data-testid="canvas-add-asset"]').click();
  await page.waitForSelector('.canvas-node[data-node-type="asset"]', { timeout: 8000 });
  await page.setInputFiles('[data-testid="asset-file-input"]', packagedFixtureImage);
  await page.waitForFunction(() => { const img = document.querySelector('[data-testid="asset-preview"] img'); return Boolean(img && img.complete && img.naturalWidth > 0); }, { timeout: 12000 });
  const packagedAssetProbe = await page.evaluate(() => {
    const node = document.querySelector('.canvas-node[data-node-type="asset"]');
    const probe = (sel) => { const el = node?.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { text: el.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height), hit: Boolean(hit && (hit === el || el.contains(hit))) }; };
    return { replace: probe('[data-testid="asset-replace"]'), remove: probe('[data-testid="asset-remove"]') };
  });
  if (!packagedAssetProbe.replace || !packagedAssetProbe.replace.hit || packagedAssetProbe.replace.w < 30 || packagedAssetProbe.replace.h < 15 || !packagedAssetProbe.replace.text.includes('替换') || !packagedAssetProbe.remove || !packagedAssetProbe.remove.hit || packagedAssetProbe.remove.w < 30 || packagedAssetProbe.remove.h < 15 || !packagedAssetProbe.remove.text.includes('移除')) throw new Error('packaged 图片素材 replace/remove not visible/clickable: ' + JSON.stringify(packagedAssetProbe));
  await page.locator('[data-testid="canvas-fit"]').click(); await page.waitForTimeout(650);
  await packagedPrompt.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' @');
  await page.waitForSelector('[data-testid="mention-menu"]', { timeout: 6000 });
  const packagedMentions = await page.evaluate(() => ({ rows: [...document.querySelectorAll('[data-testid^="mention-option-"]')].map((el) => ({ kind: el.dataset.assetKind, name: el.dataset.assetName })), footer: document.querySelector('[data-testid="mention-menu"] .c-mention-foot')?.textContent?.trim() || '', picker: document.querySelector('[data-testid="mention-menu"]')?.textContent || '' }));
  if (packagedMentions.rows.length !== 1 || packagedMentions.rows[0].kind !== 'image' || packagedMentions.rows[0].name !== 'playground-ref.png' || !packagedMentions.footer.includes('@ImageN / @VideoN') || !packagedMentions.picker.includes('图片')) throw new Error('packaged @ mention picker did not list uploaded image: ' + JSON.stringify(packagedMentions));
  const shotMention = path.join(outDir, 'packaged-05-mention-picker-1440.png');
  await page.screenshot({ path: shotMention });
  console.log('captured', shotMention);
  console.log('packaged canvas: 图片素材 + @ mention picker PASS — visible/hit-testable 替换/移除 below uploaded preview; typing @ lists playground-ref.png as 图片 with conversion hint');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await packagedPrompt.fill(originalPackagedPrompt); await page.waitForTimeout(350);
  await page.locator('.canvas-node[data-node-type="asset"] [data-testid="node-delete-asset"]').click(); await page.waitForTimeout(600);
  if (await page.locator('.canvas-node[data-node-type="asset"]').count() !== 0 || await packagedPrompt.inputValue() !== originalPackagedPrompt) throw new Error('packaged temporary mention probe was not cleaned up');
  // Restore the video-to-video extend state used by the existing packaged-02 screenshot below.
  await page.locator('.canvas-node[data-node-type="video"] [data-testid="video-mode-video"]').click();
  await page.waitForTimeout(450);
  await page.locator('[data-testid="canvas-fit"]').click();
  await page.waitForTimeout(650);
  const blocked = await page.evaluate(() => window.museDesktop.readMediaDataUrl('/admin/status'));
  if (blocked?.ok !== false) throw new Error('media:data-url allowlist did not reject non-media path');
  console.log('packaged canvas bridge: media:data-url rejects non-media path ->', JSON.stringify(blocked));
  const blockedVideo = await page.evaluate(() => window.museDesktop.readMediaVideoDataUrl('/admin/status'));
  if (blockedVideo?.ok !== false) throw new Error('media:video-data-url allowlist did not reject non-media path');
  console.log('packaged canvas bridge: media:video-data-url rejects non-media path ->', JSON.stringify(blockedVideo));
  const exportRejected = await page.evaluate(() => window.museDesktop.exportWorkflowFile({ suggestedName: '../escape.json', content: '   ' }));
  if (exportRejected?.ok !== false || !String(exportRejected?.error || '').includes('没有可导出')) throw new Error('workflow:export preload bridge did not reject empty content: ' + JSON.stringify(exportRejected));
  console.log('packaged canvas bridge: workflow:export rejects empty content before any dialog ->', JSON.stringify(exportRejected));
  // The packaged backend must contain the image-edit sizing fix. This probe is rejected locally before any task/account work.
  const sizeRejected = await page.evaluate(() => window.museDesktop.apiRequest('/v1/images/edits', { method: 'POST', timeoutMs: 8000, body: { prompt: 'size probe', size: 'auto', async: true, clean_output: false, reference_image: 'data:image/png;base64,YQ==' } }));
  const sizeDetail = String(sizeRejected?.data?.error?.message || sizeRejected?.data?.detail || sizeRejected?.error || '');
  if (sizeRejected?.status !== 400 || !sizeDetail.includes('无法读取参考图尺寸')) throw new Error('packaged backend does not enforce keep-original size policy: ' + JSON.stringify(sizeRejected));
  console.log('packaged backend: image edit size=auto validates reference dimensions before any task ->', JSON.stringify({ status: sizeRejected.status, detail: sizeDetail }));
  // Explicit output pixels are validated before any browser/task work; bad values never reach Muse or consume quota.
  const resolutionRejected = await page.evaluate(() => window.museDesktop.apiRequest('/v1/images/generations', { method: 'POST', timeoutMs: 8000, body: { prompt: 'resolution probe', size: '16:9', resolution: '9K', async: true } }));
  const resolutionDetail = String(resolutionRejected?.data?.error?.message || resolutionRejected?.data?.detail || resolutionRejected?.error || '');
  if (resolutionRejected?.status !== 400 || !resolutionDetail.includes('无法识别的输出分辨率')) throw new Error('packaged backend does not validate explicit resolution: ' + JSON.stringify(resolutionRejected));
  console.log('packaged backend: explicit image resolution validates before any task ->', JSON.stringify({ status: resolutionRejected.status, detail: resolutionDetail }));
  // Batch bounds are enforced before any account/browser work: n=9 must not create a task or consume quota.
  const batchRejected = await page.evaluate(() => window.museDesktop.apiRequest('/v1/images/generations', { method: 'POST', timeoutMs: 8000, body: { prompt: 'batch probe', n: 9 } }));
  const batchDetail = String(batchRejected?.data?.error?.message || batchRejected?.data?.detail || batchRejected?.error || '');
  if (![400, 422].includes(batchRejected?.status) || !/1.?8|less than or equal to 8|valid integer/i.test(batchDetail)) throw new Error('packaged backend does not bound image batch n: ' + JSON.stringify(batchRejected));
  console.log('packaged backend: image batch n=9 rejected before any task ->', JSON.stringify({ status: batchRejected.status, detail: batchDetail.slice(0, 180) }));
  const shotCanvas = path.join(outDir, 'packaged-02-canvas-1440.png');
  await page.mouse.move(760, 820);
  await page.waitForTimeout(500);
  await page.screenshot({ path: shotCanvas });
  console.log('captured', shotCanvas);
  console.log('packaged canvas: docked library, v2 toolbar (undo/redo/import/export), four-node workflow and both new IPC bridges — PASS');
  console.log('packaged renderer errors:', errors.length ? errors : 'none');
  if (errors.length) code = 2;
} catch (e) {
  console.error('PACKAGED SMOKE FAILED:', e.message || e);
  code = 1;
} finally {
  await app.close().catch(() => {});
}
await new Promise((r) => setTimeout(r, 1800));
const net = await import('node:net');
const free = await new Promise((resolve) => { const s = net.connect({ host: '127.0.0.1', port: 18610 }); s.once('connect', () => { s.destroy(); resolve(false); }); s.once('error', () => resolve(true)); setTimeout(() => { s.destroy(); resolve(true); }, 1200); });
console.log('packaged backend stopped after exit:', free);
try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
process.exit(free ? code : 1);
