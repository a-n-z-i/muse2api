"""Offline regression: old cached quota snapshots are re-parsed into real display fields.

Run: python tests/test_quota_display.py
No browser, network, account or paid generation is used.
"""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def main():
    with tempfile.TemporaryDirectory(prefix="muse-quota-view-") as home:
        os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="fixture-only")
        spec = importlib.util.spec_from_file_location("quota_view_target", ROOT / "app.py")
        app = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = app
        spec.loader.exec_module(app)
        raw = ("设置\n通用\n浏览器\n连接器\n钱包\n安全存储\n权限\n消息渠道\n设备\n数据控制\n声音和虚拟形象\n帮助与支持\n法律信息\n退出\n"
               "通用\nMeta 账户\n密码、安全、个人详情\n使用情况\n免费版\n周限额重置时间:12月29日\n已使用 0%\n"
               "额外的使用额度\n从不过期\n已使用 0%(剩余 10 亿个词元)\n升级")
        acc = app.store.add_account({"hatch_sess": "fixture-only"}, "fixture")
        # Exactly what the old build persisted: raw text + only weekly_used_pct/found.
        app.store.update_account(acc["id"], quota={"raw": raw, "weekly_used_pct": 0, "checked_at": 1798164066})
        listed = app._accounts_with_parsed_quota()
        q = listed[0]["quota"]
        assert q["found"] is True and q["plan"] == "免费版" and q["weekly_reset"] == "12月29日", q
        assert q["weekly_used_pct"] == 0 and q["weekly_remaining_pct"] == 100, q
        assert q["extra_used_pct"] == 0 and q["extra_left"] == "剩余 10 亿个词元" and q["extra_expires"] == "never", q
        assert q["checked_at"] == 1798164066, "display enrichment must not pretend the data was freshly fetched"
        # Public API response carries the parsed fields; raw text still excludes the unrelated menu prefix.
        response = app.list_accounts(_=None)
        rq = response["accounts"][0]["quota"]
        assert rq["plan"] == "免费版" and rq["weekly_remaining_pct"] == 100 and rq["extra_left"] == "剩余 10 亿个词元"
        assert "安全存储" not in rq["raw"] and "使用情况" not in rq["raw"]
        # Non-zero values parse just as well; stale/non-found cache must never be promoted to success.
        changed = raw.replace("已使用 0%\n", "已使用 42.5%\n").replace("已使用 0%(剩余 10 亿个词元)", "已使用 30%(剩余 7 亿个词元)")
        app.store.update_account(acc["id"], quota={"raw": changed, "weekly_used_pct": 0, "found": True})
        q2 = app._accounts_with_parsed_quota()[0]["quota"]
        assert q2["weekly_used_pct"] == 42.5 and q2["weekly_remaining_pct"] == 57.5
        assert q2["extra_used_pct"] == 30 and q2["extra_left"] == "剩余 7 亿个词元"
        app.store.update_account(acc["id"], quota={"raw": "设置\n通用\n浏览器\n升级", "found": False})
        q3 = app._accounts_with_parsed_quota()[0]["quota"]
        assert q3["found"] is False and "plan" not in q3 and "weekly_used_pct" not in q3
        print("PASS: legacy cached quota raw re-parses to 免费版 / used 0% / remaining 100% / reset 12月29日 / extra 剩余 10 亿个词元 从不过期; freshness timestamp and failures preserved")


if __name__ == "__main__":
    main()
