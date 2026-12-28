"""v3.1.0 regression: send only after every attachment preview is ready, then verify the persisted user bubble.

Real browser probe on Muse with the user's three images: the remove-button count reached 3 while only two previews were
decoded and loaded; the third preview appeared ~0.3-0.7s later. Counting buttons alone and sleeping a fixed 0.5s could
send a message carrying fewer references than requested. These offline tests pin the new readiness + post-send gates.
"""
import base64
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import time
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
PNG = [b"\x89PNG\r\n\x1a\n" + bytes([i]) * (100 + i) for i in range(1, 4)]
REFS = ["data:image/png;base64," + base64.b64encode(b).decode() for b in PNG]


def main():
    with tempfile.TemporaryDirectory() as home:
        os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="test-only")
        spec = importlib.util.spec_from_file_location("attach_readiness_candidate", ROOT / "app.py")
        app = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = app
        spec.loader.exec_module(app)
        engine_module = sys.modules[app.MuseEngine.__module__]
        Engine = engine_module.MuseEngine
        cfg = SimpleNamespace(profile_dir=home, media_dir=os.path.join(home, "media"), data_dir=home)
        os.makedirs(cfg.media_dir, exist_ok=True)

        # --- 1) button count alone is not ready: previews lag one file behind and must be awaited ---
        engine = Engine(cfg)
        state = {"mounted": 0, "ready": 0, "lag": 0, "calls": 0}

        def fake_set(paths):
            state["mounted"] += len(paths)
            state["lag"] = 0

        def fake_js(script):
            if script == engine._ATTACHMENT_STATE_JS:
                state["calls"] += 1
                if state["ready"] < state["mounted"]:
                    if state["lag"] >= 2:  # two polls with buttons already counted but the preview still pending
                        state["ready"] += 1
                        state["lag"] = 0
                    else:
                        state["lag"] += 1
                return json.dumps({"mounted": state["mounted"], "ready_images": state["ready"], "ready_videos": 0, "tiles": state["mounted"]})
            if script == engine._COMPOSER_ALERT_JS:
                return ""
            return 0

        engine._set_input_files = fake_set
        engine.page = SimpleNamespace(js=fake_js)
        events = []
        clock = [100.0]

        def fake_monotonic():
            return clock[0]

        def fake_sleep(sec):
            clock[0] += max(0.05, float(sec))

        with patch.object(engine_module.time, "monotonic", fake_monotonic), patch.object(engine_module.time, "sleep", fake_sleep):
            upload = engine._attach_images(REFS, on_probe=events.append)
        assert upload["expected"] == 3 and upload["expected_images"] == 3 and upload["expected_visual"] == 3
        final = events[-1]
        assert final["status"] == "mounted" and final["complete"] is True and final["sent"] is False
        assert final["mounted"] == 3 and final["previews_ready"] == 3
        assert [e["confirmed_mounted"] for e in final["events"]] == [1, 2, 3]
        assert [e["confirmed_previews"] for e in final["events"]] == [1, 2, 3]
        assert state["calls"] >= 9, "must poll multiple times while previews lag"
        import shutil
        shutil.rmtree(upload["dir"], ignore_errors=True)
        print("PASS: buttons=3/previews=2 is not accepted; waits until each decoded image preview is loaded (1->2->3)")

        # --- 2) preview never arrives: fail before send, clean temp files ---
        state.update({"mounted": 0, "ready": 0, "lag": 0, "calls": 0})

        def stuck_js(script):
            if script == engine._ATTACHMENT_STATE_JS:
                state["calls"] += 1
                # Buttons appear instantly for all files, but previews only ever for the first one.
                return json.dumps({"mounted": 3, "ready_images": 1, "ready_videos": 0, "tiles": 3})
            if script == engine._COMPOSER_ALERT_JS:
                return ""
            return 0

        engine._set_input_files = lambda paths: None
        engine.page = SimpleNamespace(js=stuck_js)
        clock[0] = 100.0
        before = set(Path(home).iterdir())
        with patch.object(engine_module.time, "monotonic", fake_monotonic), patch.object(engine_module.time, "sleep", fake_sleep):
            try:
                engine._attach_images(REFS)
            except engine_module.MuseGenerationError as exc:
                assert "预览就绪 1/3" in str(exc) or "上传未确认" in str(exc), str(exc)
            else:
                raise AssertionError("must not report ready when only 1 of 3 previews loaded")
        assert set(Path(home).iterdir()) == before, "failed upload must clean its temp directory"
        print("PASS: if previews never become ready, upload fails before send and cleans temp files")

        # --- 3) post-send: bubble persisted only 2 of 3 media attachments => fail fast, mark probe incomplete ---
        engine2 = Engine(cfg)
        engine2._SENT_VERIFY_TIMEOUT = 0.25
        engine2.attachments = lambda: []
        engine2._agent_count = lambda: 0
        engine2._send = lambda prompt: "clicked"
        engine2._wait_attachment = lambda *a, **k: (_ for _ in ()).throw(AssertionError("must not wait for media after a short send"))
        state2 = {"mode": "short"}

        def sent_js(script):
            if script == engine2._SENT_USER_ATTACHMENTS_JS:
                n = 2 if state2["mode"] == "short" else 3
                return json.dumps({"found": True, "images": n, "videos": 0, "visual": n})
            return 0

        engine2.page = SimpleNamespace(js=sent_js)
        seen = []
        probe = {"status": "mounted", "mounted": 3, "expected": 3, "complete": True, "sent": False, "previews_ready": 3}
        with patch.object(engine_module.time, "sleep", lambda s: None):
            try:
                engine2._generate_attached("x", "video", time.monotonic() + 30, None, None, set(), on_probe=seen.append,
                                           probe=probe, upload_expected=3, upload_expected_images=3,
                                           upload_expected_videos=0, upload_expected_visual=3)
            except engine_module.MuseSentAttachmentMismatch as exc:
                assert "只带 2/3" in str(exc) and "图片 2/3" in str(exc), str(exc)
            else:
                raise AssertionError("short sent user bubble must raise MuseSentAttachmentMismatch")
        bad = seen[-1]
        assert bad["status"] == "incomplete" and bad["sent_verified"] is False and bad["message_attachments"] == 2
        assert bad["message_images"] == 2 and "2/3" in bad["error"]
        print("PASS: persisted bubble with 2/3 media attachments fails immediately as incomplete (never marked sent)")

        # --- 4) post-send: bubble persisted all 3 => probe sent_verified, then proceeds to normal media wait ---
        state2["mode"] = "full"
        seen.clear()
        class ReachedWait(Exception):
            pass
        engine2._wait_attachment = lambda *a, **k: (_ for _ in ()).throw(ReachedWait())
        try:
            engine2._generate_attached("x", "video", time.monotonic() + 30, None, None, set(), on_probe=seen.append,
                                       probe=probe, upload_expected=3, upload_expected_images=3,
                                       upload_expected_videos=0, upload_expected_visual=3)
        except ReachedWait:
            pass
        else:
            raise AssertionError("expected to reach media wait after verified send")
        good = seen[-1]
        assert good["status"] == "sent" and good["sent"] is True and good["sent_verified"] is True
        assert good["message_attachments"] == 3 and good["message_images"] == 3 and good["message_videos"] == 0
        print("PASS: persisted bubble with 3/3 media attachments records sent_verified=true and proceeds")

        # --- 5) undefined expectations (legacy image tests / no uploads) skip new gate entirely ---
        engine3 = Engine(cfg)
        engine3.attachments = lambda: []
        engine3._agent_count = lambda: 0
        engine3._send = lambda prompt: "clicked"
        seen3 = []
        class ReachedWait2(Exception):
            pass
        engine3._wait_attachment = lambda *a, **k: (_ for _ in ()).throw(ReachedWait2())
        try:
            engine3._generate_attached("x", "image", time.monotonic() + 30, None, None, set(), on_probe=seen3.append, probe=dict(probe))
        except ReachedWait2:
            pass
        assert seen3[-1]["status"] == "sent" and "sent_verified" not in seen3[-1]
        print("PASS: direct _generate_attached callers without upload expectations keep legacy sent probe")
        print("ALL PASS: attachment readiness + sent-bubble verification")


if __name__ == "__main__":
    main()
