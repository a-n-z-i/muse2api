"""Offline regression tests for the fork-only update channel (PLFENG/muse2api)."""
import json
import asyncio
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
HOME = tempfile.TemporaryDirectory(prefix='muse-scheduler-test-')
os.environ.update(MUSE2API_HOME=HOME.name, MUSE2API_PROFILE_ROOT=HOME.name,
                  MUSE2API_KEY='scheduler-test', MUSE2API_AUTO_UPDATE='0')
import app


class VersionReportingTests(unittest.TestCase):
    def test_update_source_is_pinned_to_the_user_fork(self):
        self.assertEqual(app.REPO_SLUG, 'PLFENG/muse2api')
        self.assertEqual(app.REPO_URL, 'https://github.com/PLFENG/muse2api')
        with patch.dict(os.environ, {'MUSE2API_REPOSITORY': 'czg86389-hub/muse2api'}):
            self.assertEqual(app.REPO_SLUG, 'PLFENG/muse2api')

    def test_version_check_is_read_only_and_metadata_is_pinned_to_remote_commit(self):
        app._UPDATE_CACHE['ts']=0
        app._UPDATE_CACHE['data']=None
        commit='a'*40
        seen=[]
        def get(url,**kwargs):
            seen.append(url)
            return SimpleNamespace(raise_for_status=lambda:None,json=lambda:{'version':'1.6.10'})
        with patch.object(app,'_resolve_fork_head',return_value=commit), \
             patch.object(app,'_read_local_version',return_value={'version':'1.6.9'}), \
             patch.dict(os.environ,{'MUSE2API_BUILD_SHA':'1234567890'}), \
             patch.object(app,'_git',return_value=SimpleNamespace(returncode=0,stdout='',stderr='')), \
             patch('requests.get',side_effect=get), \
             patch.object(app,'_upgrade_from_github_sync') as upgrade:
            result=app._check_update_sync(force=True)
        self.assertEqual(result['repo_url'],'https://github.com/PLFENG/muse2api')
        self.assertEqual(result['local_version'],'1.6.9');self.assertEqual(result['remote_version'],'1.6.10')
        self.assertEqual(result['local_sha'],'1234567');self.assertEqual(result['remote_commit'],commit)
        self.assertTrue(result['has_update']);self.assertFalse(result['up_to_date'])
        self.assertTrue(all('/PLFENG/muse2api/' in u for u in seen),seen)
        self.assertTrue(all(commit in u for u in seen),seen)
        upgrade.assert_not_called()
        with patch.object(app,'_resolve_fork_head',side_effect=RuntimeError('offline')):
            result=app._check_update_sync(force=True)
        self.assertIsNone(result['up_to_date']);self.assertTrue(result['check_error'])

    def test_upstream_repository_and_token_push_surface_are_gone(self):
        source=Path(app.__file__).read_text(encoding='utf-8')
        self.assertNotIn('czg86389-hub/muse2api',source)
        self.assertNotIn('/admin/repo/push',source)
        routes={getattr(r,'path',None) for r in app.app.routes}
        self.assertNotIn('/admin/repo/push',routes)
        self.assertNotIn('GITHUB_TOKEN',source)

    def test_managed_upgrade_is_blocked(self):
        with patch.object(app,'MANAGED_DEPLOYMENT',True),patch.object(app,'_resolve_fork_head') as head:
            with self.assertRaises(app.HTTPException) as cm:app._upgrade_from_github_sync()
        self.assertEqual(cm.exception.status_code,409);head.assert_not_called()

    def test_failed_upgrade_does_not_record_remote_as_installed(self):
        target='a'*40
        marker=Path(HOME.name)/'failed-installed-sha'
        broken=SimpleNamespace(check_returncode=lambda:(_ for _ in ()).throw(RuntimeError('git failed')))
        app.store.tasks={}
        status={'remote_commit':target,'has_git':True,'local_dirty':False,'has_update':True,'local_version':'1.0.0'}
        with patch.object(app,'MANAGED_DEPLOYMENT',False),patch.object(app,'_check_update_sync',return_value=status), \
             patch.object(app,'_ensure_fork_origin'),patch.object(app,'_git',return_value=broken), \
             patch.object(app,'_installed_sha_file',return_value=str(marker)):
            with self.assertRaises(app.HTTPException) as cm:app._upgrade_from_github_sync()
        self.assertEqual(cm.exception.status_code,502)
        self.assertFalse(marker.exists())

    def test_dirty_worktree_blocks_upgrade_before_network(self):
        status={'remote_commit':'b'*40,'has_git':True,'local_dirty':True,'has_update':True}
        with patch.object(app,'MANAGED_DEPLOYMENT',False),patch.object(app.store,'tasks',{}), \
             patch.object(app,'_check_update_sync',return_value=status),patch.object(app,'_git') as git:
            with self.assertRaises(app.HTTPException) as cm:app._upgrade_from_github_sync()
        self.assertEqual(cm.exception.status_code,409);git.assert_not_called()

    def test_github_proxy_prefix_and_update_proxy_apply_only_to_fork_updates(self):
        seen=[]
        def get(url,**kwargs):
            seen.append((url,kwargs))
            return SimpleNamespace(status_code=200,raise_for_status=lambda:None,json=lambda:{'version':'1.6.24'})
        commit='b'*40
        with patch.dict(os.environ,{
            'GITHUB_PROXY_PREFIX':'https://gh-proxy.test/',
            'GITHUB_UPDATE_PROXY':'http://127.0.0.1:7890',
            'MUSE2API_BUILD_SHA':'1234567890',
        }),patch.object(app,'_read_local_version',return_value={'version':'1.6.18'}), \
          patch.object(app,'_resolve_fork_head',return_value=commit), \
          patch.object(app,'_git',return_value=SimpleNamespace(returncode=0,stdout='',stderr='')), \
          patch('requests.get',side_effect=get):
            result=app._check_update_sync(force=True)
            self.assertEqual(result['remote_version'],'1.6.24')
            self.assertTrue(any(u.startswith('https://gh-proxy.test/https://raw.githubusercontent.com/PLFENG/muse2api/') for u,_ in seen),seen)
            self.assertTrue(all(kw.get('proxies')=={'http':'http://127.0.0.1:7890','https':'http://127.0.0.1:7890'} for _,kw in seen))
            opts=app._git_update_opts(*app._github_update_transport()[:2])
            self.assertTrue(any('https://gh-proxy.test/https://github.com/.insteadOf=https://github.com/' in o for o in opts),opts)


if __name__=="__main__":unittest.main(verbosity=2)
