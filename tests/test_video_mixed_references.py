"""Offline regression: video-to-video must carry both the reference video and any attached reference image.

No account, network, Chromium or real quota: the generation worker is a local fake, and reference data URLs are
kept as lightweight MIME fixtures (only kind/order/prompt are under test).
"""
import asyncio
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[1]
TESTS = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(TESTS))
from test_async_images import Client  # noqa: E402  (stdlib ASGI fixture)

IMG = "data:image/png;base64,ZmFrZS1pbWFnZQ=="
VID = "data:video/mp4;base64,ZmFrZS12aWRlbw=="


async def exercise(app, client):
    async def submit_and_capture(body):
        before = len(app._test_calls)
        response = await client.post("/v1/videos", json=body)
        assert response.status_code == 200, response.body
        task_id = response.json()["id"]
        for _ in range(400):
            detail = (await client.get("/v1/videos/" + task_id)).json()
            if detail["status"] in ("completed", "failed"):
                break
            await asyncio.sleep(0.01)
        assert detail["status"] == "completed", detail
        assert len(app._test_calls) == before + 1
        return app._test_calls[-1], detail

    for mode, instruction in (("extend", "Continue seamlessly from the end of @Video1"),
                              ("edit", "Edit @Video1, do not continue it")):
        call, detail = await submit_and_capture({
            "model": "muse-video-2.0", "prompt": "让 @Image1 里的人物入镜，并按参考视频的镜头继续",
            "duration": 10, "video_mode": mode, "videos": [VID], "images": [IMG],
        })
        # Route normalized the payload into one ordered reference list for the engine.
        assert call["reference_images"] == [VID, IMG], (mode, call["reference_images"])
        prompt = detail["api_prompt"]
        assert "[视频1] / @Video1 是第 1 个附件（视频）" in prompt, prompt
        assert "[图1] / @Image1 是第 2 个附件（图片）" in prompt, prompt
        assert instruction in prompt and "混合参考要求" in prompt and "必须同时纳入本次生成" in prompt, prompt
        assert "1 张图片、1 段视频" in prompt, prompt
        print(f"PASS: {mode} with image+video → request keeps both, video is attachment 1, image is attachment 2, prompt demands both")

    # Video-only edit/extend remain unchanged: no image is invented and no mixed-reference clause is added.
    call, detail = await submit_and_capture({
        "model": "muse-video-2.0", "prompt": "只续拍", "duration": 5, "video_mode": "extend", "videos": [VID],
    })
    assert call["reference_images"] == [VID], call["reference_images"]
    assert "混合参考要求" not in detail["api_prompt"] and "Continue seamlessly from the end of @Video1" in detail["api_prompt"]
    # Text-to-video (no reference) stays untouched.
    call, detail = await submit_and_capture({"model": "muse-video-2.0", "prompt": "一段纯文本视频", "duration": 5})
    assert call["reference_images"] == [] and "本次上传的参考素材" not in detail["api_prompt"]
    print("PASS: video-only and text-to-video requests are unchanged")


def main():
    with tempfile.TemporaryDirectory() as home:
        os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="test-only", MUSE2API_PUBLIC_BASE="")
        spec = importlib.util.spec_from_file_location("video_mixed_refs_candidate", ROOT / "app.py")
        app = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = app
        spec.loader.exec_module(app)

        # Reference bytes are intentionally fake; do not let the media normalizer reject them in this pure routing test.
        app._prepare_reference_images = lambda refs: list(refs)
        lock = threading.Lock()
        app._test_calls = []

        def generation(prompt, kind, timeout, **kwargs):
            assert kind == "video"
            with lock:
                app._test_calls.append({"prompt": prompt, "timeout": timeout, "reference_images": list(kwargs.get("reference_images") or [])})
            return {"filename": "fixture.mp4", "size": 5, "kind": "video"}, "fixture-account"

        app._run_generation = generation
        asyncio.run(exercise(app, Client(app.app, {"Authorization": "Bearer test-only"})))
        print("PASS: mixed video+image references verified end-to-end through /v1/videos without real generation")


if __name__ == "__main__":
    main()
