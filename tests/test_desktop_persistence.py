"""Offline regression: packaged desktop keeps accounts/settings outside the replaceable bundle.

Repacking win-unpacked replaces resources/backend. The Electron main process therefore points
packaged backends at Electron userData via MUSE2API_HOME and migrates legacy accounts once.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
main_src = (ROOT / 'desktop/electron/main.cjs').read_text(encoding='utf-8')

# Main-process wiring: one config home, passed to the backend, used for .env reads.
assert 'function resolveConfigHome()' in main_src
assert "return app.isPackaged ? app.getPath('userData') : projectRoot;" in main_src
assert 'const env = readDotEnv(resolveConfigHome());' in main_src
assert 'const dotEnv = readDotEnv(configHome);' in main_src
assert 'MUSE2API_HOME: configHome,' in main_src
assert 'migrateLegacyPackagedHome();' in main_src
assert "const dataDst = path.join(home, 'data');" in main_src
assert "COPYFILE_EXCL" in main_src and "if (fs.existsSync(dst)) return 0;" in main_src

# Backend behavior: MUSE2API_HOME moves .env, data, media, downloads and browser profile root.
with tempfile.TemporaryDirectory(prefix='muse-desktop-home-') as home:
    (Path(home) / '.env').write_text('MUSE2API_USER_PROXY=http://127.0.0.1:7897\nMUSE2API_CONCURRENCY=2\n', encoding='utf-8')
    env = os.environ.copy()
    env.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=str(Path(home) / 'profiles'))
    env.pop('MUSE2API_USER_PROXY', None)
    env.pop('MUSE2API_GLOBAL_PROXY', None)
    env.pop('MUSE2API_CONCURRENCY', None)
    env['PYTHONUTF8'] = '1'
    code = (
        'import json, os, config; config.CFG.ensure_dirs(); '
        'print(json.dumps({"base": config.CFG.base_dir, "data": config.CFG.data_dir, '
        '"media": config.CFG.media_dir, "accounts": config.CFG.accounts_file, '
        '"profile": config.CFG.profile_dir, "proxy": bool(config.CFG.user_proxy), '
        '"concurrency": config.CFG.max_concurrency}))'
    )
    out = subprocess.run([sys.executable, '-c', code], cwd=str(ROOT), env=env, capture_output=True, text=True, check=True)
    info = json.loads(out.stdout.strip().splitlines()[-1])
    assert Path(info['base']).resolve() == Path(home).resolve()
    assert Path(info['data']).resolve() == (Path(home) / 'data').resolve()
    assert Path(info['accounts']).resolve() == (Path(home) / 'data' / 'accounts.json').resolve()
    assert Path(info['profile']).resolve() == (Path(home) / 'profiles' / 'generate').resolve()
    assert info['proxy'] is True and info['concurrency'] == 2
    for key in ('data', 'media', 'profile'):
        assert Path(info[key]).is_dir(), key
    assert not (ROOT / 'data' / '__persistence_test__').exists()

print('PASS: packaged desktop keeps .env and account data in persistent userData; legacy migration is non-destructive')
