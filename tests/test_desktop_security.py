"""Offline regression for desktop/update secret hygiene and embedded incognito login rules.

- No GitHub token / PAT / x-access-token is embedded in the desktop bundle or updater source.
- Update source stays pinned to the public user fork; update HTTP helper sends no Authorization header.
- Embedded login uses a non-persistent random partition, captures cookies via Electron session.cookies,
  treats hatch_sess as the only required cookie, and forwards real cookie expirations to the backend.
"""
from __future__ import annotations

import inspect
import os
import re
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# Importing app is safe with a temporary home; it does not start a server.
import tempfile
_home = tempfile.TemporaryDirectory(prefix='muse-desktop-security-')
os.environ.update(MUSE2API_HOME=_home.name, MUSE2API_PROFILE_ROOT=_home.name, MUSE2API_KEY='fixture-only')
import app  # noqa: E402

TOKEN_PATTERNS = [
    r'ghp_[A-Za-z0-9]{20,}', r'github_pat_[A-Za-z0-9_]{20,}', r'gho_[A-Za-z0-9]{20,}',
    r'x-access-token', r'GITHUB_TOKEN',
]

def scan(paths: list[Path]):
    hits = []
    for p in paths:
        if not p.is_file():
            continue
        text = p.read_text(encoding='utf-8', errors='ignore')
        for pat in TOKEN_PATTERNS:
            for m in re.finditer(pat, text):
                line = text.count('\n', 0, m.start()) + 1
                hits.append(f'{p.relative_to(ROOT)}:{line}:{pat}')
    return hits

# Runtime source only; docs/tests intentionally describe the removed token surface.
runtime_files = [ROOT / 'app.py', ROOT / 'config.py']
runtime_files += [p for p in (ROOT / 'desktop' / 'electron').glob('*') if p.is_file()]
runtime_files += [p for p in (ROOT / 'desktop' / 'src').rglob('*') if p.is_file() and p.suffix in ('.ts', '.tsx', '.css')]
hits = scan(runtime_files)
assert not hits, 'GitHub token / token plumbing leaked into runtime source: ' + ', '.join(hits[:10])
assert not any('GITHUB_TOKEN' in p.read_text(encoding='utf-8', errors='ignore') for p in runtime_files if p.suffix in ('.py', '.cjs', '.js', '.ts', '.tsx'))

# Update source pinned, public and unauthenticated.
assert app.FORK_SLUG == app.REPO_SLUG == 'PLFENG/muse2api'
assert app.REPO_URL == 'https://github.com/PLFENG/muse2api'
assert app.REPO_CLONE_URL == 'https://github.com/PLFENG/muse2api.git'
get_src = inspect.getsource(app._github_update_get)
assert 'Authorization' not in get_src and 'token' not in get_src.lower(), get_src
assert 'token' not in inspect.getsource(app._resolve_fork_head).lower()
assert 'token' not in inspect.getsource(app._ensure_fork_origin).lower()
assert 'x-access-token' not in inspect.getsource(app._ensure_fork_origin).lower()
assert not hasattr(app, 'admin_repo_push')

# Embedded incognito login rules (reference: tools/get_muse_cookie.py + extension/popup.js + store.py).
main_src = (ROOT / 'desktop/electron/main.cjs').read_text(encoding='utf-8')
preload_src = (ROOT / 'desktop/electron/preload.cjs').read_text(encoding='utf-8')
assert "LOGIN_ESSENTIAL_COOKIE = 'hatch_sess'" in main_src
assert 'muse-login-${crypto.randomUUID()}' in main_src
assert 'persist:' not in re.search(r'const partition = `muse-login-\$\{crypto\.randomUUID\(\)\}`;(.{0,400})', main_src, re.S).group(1)
assert 'ses.cookies.get({ url: LOGIN_PROBE_URL })' in main_src
assert 'expires[c.name] = Math.floor(exp)' in main_src
assert 'cookies[LOGIN_ESSENTIAL_COOKIE]' in main_src
assert 'login-import:set-bounds' in main_src and 'setBounds({ x, y, width, height })' in main_src
assert 'contextIsolation: true, nodeIntegration: false, sandbox: true' in main_src
assert 'setPermissionRequestHandler((_wc, _permission, callback) => callback(false))' in main_src
for name in ('startLoginImport', 'retryLoginImport', 'cancelLoginImport', 'getLoginSnapshot', 'setLoginLabel', 'setLoginBounds', 'onLoginImportState'):
    assert name in preload_src, name

# Playground streaming bridge: loopback-only, endpoint/method allowlist, per-call stream ids,
# API key stays in the main process (preload forwards raw text chunks only).
stream_match = re.search(r"ipcMain\.handle\('api:stream'.*?\n\}\);\n", main_src, re.S)
assert stream_match, 'api:stream handler missing'
stream_src = stream_match.group(0)
assert "method !== 'POST'" in stream_src
assert r"/^\/v1\/(chat\/completions|responses|messages)(\?|$)/.test(String(apiPath || ''))" in stream_src
assert 'url.origin !== new URL(backendBase).origin' in stream_src
assert "redirect: 'error'" in stream_src
assert "headers.Authorization = `Bearer ${apiKey}`" in stream_src
assert "type: 'chunk', text" in stream_src and "if (apiKey)" in stream_src
assert 'streamId' in stream_src and 'event.sender.send(\'api:stream:event\'' in stream_src
assert 'streamApi:' in preload_src and 'ev.streamId === streamId' in preload_src
bridge_src = (ROOT / 'desktop/src/lib/bridge.ts').read_text(encoding='utf-8')
sse_src = (ROOT / 'desktop/src/lib/sse.ts').read_text(encoding='utf-8')
assert 'export async function apiStream' in bridge_src and 'desktop.streamApi' in bridge_src
assert 'export function createSseParser' in sse_src

# Canvas uploader limits mirror engine constants; files are inlined as data URLs only.
app_limits = __import__('engine')
asset_src = (ROOT / 'desktop/src/canvas/assets.ts').read_text(encoding='utf-8')
def ts_const(src: str, name: str) -> int:
    m = re.search(rf'export const {name} = ([0-9* ]+);', src)
    assert m, f'{name} missing from canvas/assets.ts'
    return int(eval(m.group(1), {'__builtins__': {}}))
assert ts_const(asset_src, 'MAX_REFERENCE_IMAGES') == app_limits.MAX_REFERENCE_IMAGES
assert ts_const(asset_src, 'MAX_REFERENCE_FILE_BYTES') == app_limits.MAX_REFERENCE_IMAGE_BYTES
assert ts_const(asset_src, 'MAX_REFERENCE_TOTAL_BYTES') == app_limits.MAX_REFERENCE_TOTAL_BYTES
assert 'readAsDataURL' in asset_src

# Old form-style Playground is fully replaced by the node canvas.
assert not (ROOT / 'desktop/src/pages/PlaygroundPage.tsx').exists()
assert not (ROOT / 'desktop/src/components/ReferenceImagePicker.tsx').exists()
canvas_src = (ROOT / 'desktop/src/pages/CanvasPage.tsx').read_text(encoding='utf-8')
for endpoint in ("apiStream('/v1/chat/completions'", "'/v1/images/edits'", "'/v1/images/tasks'", "'/v1/videos'"):
    assert endpoint in canvas_src, endpoint
assert 'createSseParser' in canvas_src and 'apiStream' in canvas_src

# Canvas may read back its own generated images for downstream nodes through a loopback-only IPC.
data_url_match = re.search(r"ipcMain\.handle\('media:data-url'.*?\n\}\);\n", main_src, re.S)
assert data_url_match, 'media:data-url handler missing'
data_url_src = data_url_match.group(0)
assert "apiPath.startsWith('/v1/media/')" in data_url_src and "apiPath.includes('..')" in data_url_src
assert "/[?#\\r\\n]/.test(apiPath)" in data_url_src or "[?#\\r\\n]" in data_url_src
assert "redirect: 'error'" in data_url_src and 'backendBase' in data_url_src
assert "image\\/(png|jpeg|webp|gif|avif|bmp)" in data_url_src
assert '42 * 1024 * 1024' in data_url_src and 'readMediaDataUrl' in preload_src
assert 'fetch(' in data_url_src and 'https://' not in data_url_src

# Canvas video-to-video read-back uses its own loopback-only IPC: video MIME only, 40 MiB attachment cap, no arbitrary paths.
video_url_match = re.search(r"ipcMain\.handle\('media:video-data-url'.*?\n\}\);\n", main_src, re.S)
assert video_url_match, 'media:video-data-url handler missing'
video_url_src = video_url_match.group(0)
assert "apiPath.startsWith('/v1/media/')" in video_url_src and "apiPath.includes('..')" in video_url_src
assert "[?#\\r\\n]" in video_url_src and "redirect: 'error'" in video_url_src and 'backendBase' in video_url_src
assert "video\\/(mp4|quicktime|webm|3gpp)" in video_url_src
assert '40 * 1024 * 1024' in video_url_src and 'readMediaVideoDataUrl' in preload_src and 'readMediaVideoDataUrl' in bridge_src
assert 'payload.filePath' not in video_url_src and 'fs.' not in video_url_src
assert 'readVideoAsset' in asset_src and 'ACCEPTED_VIDEO_TYPES' in asset_src and "video/quicktime" in asset_src
assert 'indexedDB' in asset_src and 'data:video\\/' in asset_src

# Canvas workflow export: renderer may only hand over a sanitised basename + UTF-8 text; the main process owns
# the native Save dialog and the destination path, so a compromised renderer cannot pick an arbitrary file.
export_match = re.search(r"ipcMain\.handle\('workflow:export'.*?\n\}\);\n", main_src, re.S)
assert export_match, 'workflow:export handler missing'
export_src = export_match.group(0)
assert "typeof payload.content === 'string'" in export_src and "!content.trim()" in export_src
assert '180 * 1024 * 1024' in export_src and 'Buffer.byteLength(content' in export_src
assert "path.basename(String(payload.suggestedName" in export_src and "app.getPath('documents')" in export_src
assert "path.join(app.getPath('documents'), suggested)" in export_src
assert 'dialog.showSaveDialog(owner' in export_src and 'BrowserWindow.fromWebContents(event.sender)' in export_src
assert "await fs.promises.writeFile(filePath, content, 'utf8')" in export_src
assert 'payload.filePath' not in export_src and 'payload.path' not in export_src and 'payload.dir' not in export_src
assert "exportWorkflowFile: (payload = {}) => ipcRenderer.invoke('workflow:export', {" in preload_src
assert "typeof payload.suggestedName === 'string' ? payload.suggestedName : ''" in preload_src
assert "typeof payload.content === 'string' ? payload.content : ''" in preload_src
assert 'exportWorkflowFile?: (payload: { suggestedName: string; content: string })' in bridge_src

# Reference helper / extension / store keep the same single required cookie.
helper = (ROOT / 'tools/get_muse_cookie.py').read_text(encoding='utf-8')
popup = (ROOT / 'extension/popup.js').read_text(encoding='utf-8')
assert 'ESSENTIAL = ("hatch_sess",)' in helper
assert "const ESSENTIAL = ['hatch_sess'];" in popup
print('PASS: no GitHub token embedded; fork-only anonymous update; embedded incognito login follows hatch_sess-only rule; canvas stream bridge, media read-back allowlist, upload limits and main-process-only workflow export enforced')
_home.cleanup()
