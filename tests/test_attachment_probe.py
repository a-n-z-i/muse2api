"""v3.0.3 upload probe regression (offline): request counts/hashes and per-file composer mount confirmation."""
import base64
import hashlib
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
PNG = [b"\x89PNG\r\n\x1a\n" + bytes([i]) * (100 + i) for i in range(1, 4)]
REFS = ["data:image/png;base64," + base64.b64encode(b).decode() for b in PNG]

with tempfile.TemporaryDirectory() as home:
    os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="test-only")
    spec = importlib.util.spec_from_file_location("attach_probe_candidate", ROOT / "app.py")
    app = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = app
    spec.loader.exec_module(app)

    probe = app._request_attach_probe("POST /v1/videos", "muse-video-2.0", "reference", REFS, ["image"] * 3)
    assert probe["schema"] == "muse.attach-probe.v1" and probe["received"] == 3 and probe["effective_video_mode"] == "reference"
    assert len(probe["inputs"]) == 3 and probe["mounted"] == 0 and probe["status"] == "queued"
    for item, raw in zip(probe["inputs"], PNG):
        assert item["kind"] == "image" and item["mime"] == "image/png" and item["bytes"] == len(raw)
        assert item["sha256_16"] == hashlib.sha256(raw).hexdigest()[:16]
    assert "base64" not in str(probe).lower() and REFS[0] not in str(probe)
    print("PASS: request probe records received=3 with ordered MIME/bytes/hash, no raw payload")

    engine_module = sys.modules[app.MuseEngine.__module__]
    engine = engine_module.MuseEngine(SimpleNamespace(profile_dir=home))
    state = {"mounted": 0}
    events = []

    def fake_set(paths):
        state["mounted"] += len(paths)  # real Muse appends each chosen file to composer; verified in browser probe

    engine._set_input_files = fake_set
    engine.page = SimpleNamespace(js=lambda script: state["mounted"])
    engine._read_composer_alert = lambda: ""
    result = engine._attach_images(REFS, on_probe=events.append)
    assert result and len(result["hashes"]) == 3
    final = events[-1]
    assert final["status"] == "mounted" and final["complete"] is True and final["sent"] is False
    assert final["expected"] == 3 and final["mounted"] == 3
    assert [f["bytes"] for f in final["files"]] == [len(b) for b in PNG]
    assert [e["confirmed_mounted"] for e in final["events"]] == [1, 2, 3]
    assert [e["needed"] for e in final["events"]] == [1, 2, 3]
    assert any(e["status"] == "uploading" and e["mounted"] == 1 for e in events)
    assert any(e["status"] == "uploading" and e["mounted"] == 2 for e in events)
    print("PASS: engine probe records real composer count after each upload: mounted 1 -> 2 -> 3, final complete 3/3")

    # A rejected attachment must be reported as such, never as successfully mounted.
    state["mounted"] = 0
    events.clear()
    original_js = engine.page.js

    def reject_on_second(script):
        return state["mounted"]

    def fake_set_reject(paths):
        state["mounted"] += len(paths)
        if state["mounted"] == 2:
            state["mounted"] = 1  # second file rejected/not retained

    engine._set_input_files = fake_set_reject
    engine.page = SimpleNamespace(js=lambda script: state["mounted"])
    engine._read_composer_alert = lambda: "File type is not supported"
    try:
        engine._attach_images(REFS, on_probe=events.append)
    except engine_module.MuseAttachmentRejectedError:
        pass
    else:
        raise AssertionError("rejected second attachment must stop upload")
    assert events[-1]["status"] == "rejected" and events[-1]["complete"] is False and events[-1]["mounted"] == 1
    assert "File type is not supported" in events[-1]["error"]
    print("PASS: rejected second upload leaves probe status=rejected, complete=false, mounted=1 (never falsely 3/3)")
