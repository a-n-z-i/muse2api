"""Offline regression for 全能参考 (video_mode=reference): many images + many videos → one creative video task.

No account, network, Chromium or real quota: references are lightweight MIME fixtures, media normalization and the
generation worker are local fakes. Routing, ordering, mode semantics, prompt legends and limits are the real code.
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
from test_async_images import Client  # noqa: E402

IMG1 = "data:image/png;base64,ZmFrZS1pbWFnZS0x"
IMG2 = "data:image/jpeg;base64,ZmFrZS1pbWFnZS0y"
VID1 = "data:video/mp4;base64,ZmFrZS12aWRlby0x"
VID2 = "data:video/webm;base64,ZmFrZS12aWRlby0y"
AUD = "data:audio/mpeg;base64,ZmFrZS1hdWRpbw=="


async def submit_and_capture(app, client, body):
    before = len(app._test_calls)
    response = await client.post("/v1/videos", json=body)
    if response.status_code != 200:
        return response, None
    task_id = response.json()["id"]
    detail = {}
    for _ in range(500):
        detail = (await client.get("/v1/videos/" + task_id)).json()
        if detail["status"] in ("completed", "failed"):
            break
        await asyncio.sleep(0.01)
    assert detail["status"] == "completed", detail
    assert len(app._test_calls) == before + 1
    return response, (app._test_calls[-1], detail)


async def exercise(app, client):
    # 1) Canonical reference mode: 2 images + 2 videos become one ordered batch; neither edit nor extend magic is added.
    response, result = await submit_and_capture(app, client, {
        "model": "muse-video-2.0", "prompt": "@Image1 的主角走进 @Image2 的场景，动作和运镜参考 @Video1 与 @Video2",
        "duration": 12, "aspect_ratio": "16:9", "video_mode": "reference",
        "images": [IMG1, IMG2], "videos": [VID1, VID2],
    })
    assert response.status_code == 200 and result, response.body
    call, detail = result
    assert call["reference_images"] == [IMG1, IMG2, VID1, VID2], call["reference_images"]
    prompt = detail["api_prompt"]
    assert "全能参考" in prompt and "2 张图片、2 段视频" in prompt
    legend = "附件对照：[图1] / @Image1 是第 1 个附件（图片），[图2] / @Image2 是第 2 个附件（图片），[视频1] / @Video1 是第 3 个附件（视频），[视频2] / @Video2 是第 4 个附件（视频）"
    assert legend in prompt, prompt
    assert "按用户提示分别调用 @Image1 / @Video1 / @Audio1" in prompt
    assert "不是必须直接编辑或续拍的底片" in prompt and "所有素材都要实际参与" in prompt
    assert "混合参考要求" not in prompt and "do not continue it" not in prompt and "Continue seamlessly" not in prompt
    assert "do not continue it" not in prompt and "16:9" in prompt and "时长严格为 12 秒" in prompt
    print("PASS: reference mode sends ordered images+videos together with full omni-reference prompt, no edit/extend assumption")

    # 2) Alias + extra media kinds (audio already supported by backend) with image-only and video-only combinations.
    response, result = await submit_and_capture(app, client, {
        "model": "muse-video-2.0", "prompt": "@Image1 与 @Image2 同框，配乐参考 @Audio1", "duration": 8,
        "video_mode": "全能参考", "images": [IMG1, IMG2], "audios": [AUD],
    })
    assert response.status_code == 200 and result, response.body
    call, detail = result
    assert call["reference_images"] == [IMG1, IMG2, AUD]
    prompt = detail["api_prompt"]
    assert "全能参考" in prompt and "2 张图片、1 段音频" in prompt
    assert "[音频1] / @Audio1 是第 3 个附件（音频）" in prompt
    assert "第一帧参考图" not in prompt and "以第一张作为主要起始画面" not in prompt and "图生视频" not in prompt
    print("PASS: 全能参考 alias works; image-only/audio omni does not force first-frame 图生视频 wording")

    response, result = await submit_and_capture(app, client, {
        "model": "muse-video-2.0", "prompt": "参考 @Video1 的运镜和 @Video2 的节奏，生成一段全新的城市夜景",
        "duration": 7, "size": "9:16", "video_mode": "omni", "videos": [VID1, VID2],
    })
    assert response.status_code == 200 and result, response.body
    call, detail = result
    assert call["reference_images"] == [VID1, VID2]
    prompt = detail["api_prompt"]
    assert "全能参考" in prompt and "2 段视频" in prompt and "@Video2 是第 2 个附件（视频）" in prompt
    assert "do not continue it" not in prompt and "Continue seamlessly" not in prompt and "混合参考要求" not in prompt
    print("PASS: omni alias with multiple videos only is a creative reference task, not edit/extend")

    # 3) Empty reference set must fail before creating a task or consuming quota.
    response, _ = await submit_and_capture(app, client, {"prompt": "只有文字", "duration": 6, "video_mode": "reference"})
    error_body = response.json()
    error_text = str(error_body.get("detail") or (error_body.get("error") or {}).get("message") or error_body)
    assert response.status_code == 400 and "全能参考至少需要上传一个参考素材" in error_text, response.body
    print("PASS: 全能参考 with zero references is rejected with 400 before any task")


def main():
    with tempfile.TemporaryDirectory() as home:
        os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="test-only", MUSE2API_PUBLIC_BASE="")
        spec = importlib.util.spec_from_file_location("video_omni_refs_candidate", ROOT / "app.py")
        app = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = app
        spec.loader.exec_module(app)

        V = app.VideoRequest
        for alias in ("reference", "omni", "universal", "全能参考", "参考生成", " Reference "):
            assert app.is_video_omni_reference_mode(alias), alias
            assert "全能参考视频创作任务" in app.video_mode_instruction(alias, ["image", "video"]), alias
        for ordinary in (None, "", "edit", "extend", "text"):
            assert not app.is_video_omni_reference_mode(ordinary), ordinary
        # Omni deliberately keeps caller order (images first as received, then videos); edit/extend still move video first.
        assert app.video_reference_order("reference", ["i1", "i2", "v1"], ["image", "image", "video"]) == (["i1", "i2", "v1"], ["image", "image", "video"])
        assert app.video_reference_order("edit", ["i1", "i2", "v1"], ["image", "image", "video"])[1] == ["video", "image", "image"]
        assert app.video_reference_order("extend", ["i1", "v1"], ["image", "video"])[1] == ["video", "image"]
        pure = app.build_video_prompt(V(prompt="@Image1 在 @Image2 的场景里跳舞", images=["i1", "i2"], video_mode="reference", duration=10), ["image", "image"])
        assert "全能参考" in pure and "[图2] / @Image2 是第 2 个附件（图片）" in pure
        assert "第一帧参考图" not in pure and "以第一张作为主要起始画面" not in pure
        mixed = app.build_video_prompt(V(prompt="@Image1 的主角按 @Video1 的运镜奔跑", images=["i1"], videos=["v1"], video_mode="reference", duration=10), ["image", "video"])
        assert "全能参考" in mixed and "1 张图片、1 段视频" in mixed
        assert "混合参考要求" not in mixed and "不是必须直接编辑或续拍的底片" in mixed
        # Existing modes are untouched.
        assert "混合参考要求" in app.build_video_prompt(V(prompt="x", images=["i"], videos=["v"], video_mode="edit"), ["video", "image"])
        assert app.video_mode_instruction("edit", ["image"]) == ""
        assert not app.is_video_omni_reference_mode(None)
        print("PASS: omni aliases, ordering, prompt wording and non-regression of edit/extend")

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
        print("PASS: 全能参考 verified through real /v1/videos routing with mixed images and videos, zero real quota")


if __name__ == "__main__":
    main()
