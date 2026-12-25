"""Offline regression for real batch image generation (n>1), text-to-image + image accent edit.

Run: python tests/test_image_batch.py
Fake _run_generation + local PNG fixture + bundled ffmpeg only. No real account/network/paid call.
"""
from __future__ import annotations

import asyncio
import base64
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
FIX = ROOT / "desktop" / "scripts" / "fixtures"
REF = FIX / "playground-ref.png"       # 480x320 reference
GENERATED = FIX / "canvas-edit-result.png"  # 960x600 upstream native fixture


def load_app(home: str):
    os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="fixture-only")
    spec = importlib.util.spec_from_file_location("image_batch_test_app", ROOT / "app.py")
    module = importlib.util.module_from_spec(spec); sys.modules[spec.name] = module; spec.loader.exec_module(module)
    return module


def main():
    assert REF.is_file() and GENERATED.is_file()
    asgi_spec = importlib.util.spec_from_file_location("batch_asgi_fixture", ROOT / "tests" / "test_async_images.py")
    asgi = importlib.util.module_from_spec(asgi_spec); asgi_spec.loader.exec_module(asgi)
    Client = asgi.Client
    with tempfile.TemporaryDirectory(prefix="muse-image-batch-") as home:
        app = load_app(home); media = Path(app.CFG.media_dir); media.mkdir(parents=True, exist_ok=True)
        ref_bytes = REF.read_bytes(); ref_url = "data:image/png;base64," + base64.b64encode(ref_bytes).decode()
        original_run = app._run_generation

        def fake_factory(fail_on: int | None = None, delay: float = 0.0):
            calls = []
            def fake(prompt, kind, timeout, **kwargs):
                i = len(calls) + 1
                calls.append({"prompt": prompt, "kind": kind, "refs": list(kwargs.get("reference_images") or []), "timeout": timeout})
                if fail_on == i:
                    raise app.MuseGenerationError(f"fixture failure on image {i}")
                if delay: time.sleep(delay)
                dst = media / f"native-batch-{len(calls)}.png"
                shutil.copy2(GENERATED, dst)
                return {"path": str(dst), "filename": dst.name, "size": dst.stat().st_size, "kind": "image", "mime": "image/png", "ext": ".png", "via": "blob"}, f"acc-{i}"
            return fake, calls

        async def wait_task(client, task_id, timeout=25):
            deadline = time.time() + timeout
            while time.time() < deadline:
                r = await client.get("/v1/images/tasks/" + task_id); assert r.status_code == 200, r.body
                d = r.json()
                if d["status"] in ("completed", "failed"): return d
                await asyncio.sleep(0.025)
            raise AssertionError("batch task never finished")

        async def run():
            headers = {"Authorization": "Bearer fixture-only"}
            async with Client(app.app, headers) as client:
                # 1. Text-to-image n=3 via the public async HTTP endpoint.
                fake, calls = fake_factory(delay=0.04); app._run_generation = fake
                r = await client.post("/v1/images/tasks", json={"prompt": "三张不同构图的极简香水海报", "size": "16:9", "resolution": "3K", "n": 3})
                assert r.status_code == 202, r.body
                accepted = r.json(); assert accepted["n"] == 3 and accepted["status"] == "queued" and accepted["id"] == accepted["task_id"]
                done = await wait_task(client, accepted["id"])
                assert done["status"] == "completed" and done["n"] == 3 and done["completed_count"] == 3 and done["failed_count"] == 0 and done["partial"] is False, done
                assert done["progress"] == 100 and len(done["images"]) == 3 and len(done["data"]) == 3
                assert "errors" not in done or done.get("errors") == []
                assert [m["index"] for m in done["images"]] == [0, 1, 2]
                assert [m["account"] for m in done["images"]] == ["acc-1", "acc-2", "acc-3"]
                assert len(calls) == 3 and [c["kind"] for c in calls] == ["image"] * 3
                assert all("极简香水海报" in c["prompt"] and "3072×1728" in c["prompt"] for c in calls), [c["prompt"] for c in calls]
                for i, item in enumerate(done["data"]):
                    assert item["width"] == 3072 and item["height"] == 1728 and item["size"] == "3072x1728" and item["upstream_width"] == 960 and item["upstream_height"] == 600, item
                    assert item["url"].endswith(f"native-batch-{i + 1}.png")
                    assert app._image_dimensions((media / done["images"][i]["filename"]).read_bytes()) == (3072, 1728)
                    assert done["images"][i]["width"] == 3072 and done["images"][i]["upstream_height"] == 600
                print("PASS: text-to-image n=3 → one parent task, 3 sequential generations, 3 distinct 3072x1728 files + receipts, progress100/count3")

                # 2. Image-to-image n=2 through public edits JSON; same reference + prompt sent each time.
                fake, calls = fake_factory(); app._run_generation = fake
                r = await client.post("/v1/images/edits", json={"prompt": "保留商品，改成两张不同节日氛围的海报", "images": [ref_url], "size": "auto", "resolution": "3K", "n": 2, "clean_output": False, "async": True})
                assert r.status_code == 202, r.body
                accepted = r.json(); assert accepted["n"] == 2
                done = await wait_task(client, accepted["id"])
                assert done["status"] == "completed" and done["completed_count"] == 2 and len(done["data"]) == 2, done
                assert len(calls) == 2 and all(c["refs"] == [ref_url] for c in calls), "each edit variant must receive the same uploaded reference"
                assert all("两张不同节日氛围" in c["prompt"] and "3072×2048" in c["prompt"] for c in calls), [c["prompt"] for c in calls]
                assert [(x["width"], x["height"]) for x in done["data"]] == [(3072, 2048), (3072, 2048)]
                assert all(x["upstream_width"] == 960 and x["upstream_height"] == 600 for x in done["data"])
                print("PASS: image edit n=2 → same reference sent to each variant, both delivered at 3072x2048 with upstream metadata")

                # 3. Partial failure: first paid image survives, second error recorded, no third wasted call.
                fake, calls = fake_factory(fail_on=2); app._run_generation = fake
                r = await client.post("/v1/images/tasks", json={"prompt": "partial fixture", "size": "640x480", "n": 3})
                done = await wait_task(client, r.json()["id"])
                assert done["status"] == "completed" and done["partial"] is True and done["completed_count"] == 1 and done["failed_count"] == 1 and done["skipped_count"] == 1, done
                assert len(calls) == 2 and len(done["images"]) == 1 and len(done["data"]) == 1, (len(calls), done)
                assert done["images"][0]["index"] == 0 and done["failures"] == [{"index": 1, "error": "fixture failure on image 2"}]
                assert done["errors"] == [{"index": 1, "message": "fixture failure on image 2"}]
                assert done["data"][0]["width"] == 640 and done["data"][0]["height"] == 480
                assert (media / done["images"][0]["filename"]).is_file()
                print("PASS: partial batch keeps completed image, reports failed index/message, stops remaining items (2 calls for n=3)")

                # 4. Nothing succeeded → failed task with no fake data.
                fake, calls = fake_factory(fail_on=1); app._run_generation = fake
                r = await client.post("/v1/images/tasks", json={"prompt": "all fail fixture", "size": "64x64", "n": 2})
                done = await wait_task(client, r.json()["id"])
                assert done["status"] == "failed" and done["completed_count"] == 0 and done["failed_count"] == 1 and done["skipped_count"] == 1 and len(calls) == 1, done
                assert "data" not in done and "fixture failure on image 1" in done["error"]
                print("PASS: all-failed batch terminates as failed with clear error and no image receipt")

                # 5. OpenAI-compatible synchronous generation n=2 returns data[] length2 in one response.
                fake, calls = fake_factory(); app._run_generation = fake
                r = await client.post("/v1/images/generations", json={"prompt": "sync batch fixture", "size": "320x240", "n": 2})
                assert r.status_code == 200, r.body
                payload = r.json(); assert len(payload["data"]) == 2 and payload["n"] == 2 and payload["completed_count"] == 2 and payload["partial"] is False
                assert all(x["width"] == 320 and x["height"] == 240 and x["size"] == "320x240" for x in payload["data"])
                assert len(calls) == 2 and len({x["url"] for x in payload["data"]}) == 2
                print("PASS: synchronous /v1/images/generations n=2 returns two distinct data[] items")

                # 6. Validation: 0, 9, non-integer are rejected before any generation call.
                fake, calls = fake_factory(); app._run_generation = fake
                for bad in (0, 9, -1, "three"):
                    r = await client.post("/v1/images/tasks", json={"prompt": "bad n", "n": bad})
                    assert r.status_code == 422, (bad, r.status_code, r.body)
                r = await client.post("/v1/images/edits", json={"prompt": "bad edit n", "images": [ref_url], "n": 9, "async": True})
                err = r.json(); assert r.status_code == 400 and "1–8" in (err.get("detail") or err.get("error", {}).get("message", "")), r.body
                assert len(calls) == 0
                print("PASS: n outside 1..8 / non-integer rejected at validation (async tasks 422, manual edits 400) with zero generation calls")

        try:
            asyncio.run(run())
        finally:
            app._run_generation = original_run
    print("IMAGE BATCH GENERATION REGRESSION PASS")


if __name__ == "__main__":
    main()
