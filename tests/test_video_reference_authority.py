"""v3.0.4 reference appearance authority + readable attachment names (offline).

Real task task_d420baed0c1e456e9416 had 3/3 attachments mounted and sent, yet the video showed a brand-new
black-haired man / brown otter from the written brief while only the bridge (@Image3) matched its reference.
Root cause: the brief described a different appearance (and said "原创角色") than 灭霸.png / 小浣熊.png, and the
wrapper dropped the readable file names when turning @灭霸.png into @Image1. Video generation must treat the
reference picture as the only authority for appearance, keep the readable names in the legend/probe, and never
let the model silently redesign referenced characters from conflicting text.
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
IMG3 = "data:image/jpeg;base64,ZmFrZS1pbWFnZS0z"
VID1 = "data:video/mp4;base64,ZmFrZS12aWRlby0x"
NAMES = ["灭霸.png", "小浣熊.png", "Gemini_Generated_Image_a97a2d6947fa7283.jpeg"]
BRIEF = ("第一主角@Image1 阿川，原创成年男性角色，身高两米，黑色短发略带银丝，穿象牙白色风衣。"
         "第二主角@Image2 阿栗，原创拟人化水獭角色，栗棕色毛发，穿深蓝色牛仔背心。"
         "@Image3 作为唯一环境参考图，保持梅江桥结构。")


async def wait_task(client, task_id):
    detail = {}
    for _ in range(500):
        detail = (await client.get("/v1/videos/" + task_id)).json()
        if detail["status"] in ("completed", "failed"):
            break
        await asyncio.sleep(0.01)
    assert detail["status"] == "completed", detail
    return detail


async def exercise(app, client):
    app._test_calls = []
    lock = threading.Lock()

    def generation(prompt, kind, timeout, **kwargs):
        assert kind == "video"
        with lock:
            app._test_calls.append({"prompt": prompt, "reference_images": list(kwargs.get("reference_images") or [])})
        return {"filename": "fixture.mp4", "size": 5, "kind": "video"}, "fixture-account"

    app._run_generation = generation

    # 1) Omni reference: names stay attached to the real pictures; conflicting text is explicitly overruled.
    response = await client.post("/v1/videos", json={
        "model": "muse-video-2.0", "prompt": BRIEF, "duration": 30, "size": "16:9",
        "video_mode": "reference", "images": [IMG1, IMG2, IMG3], "reference_labels": NAMES,
    })
    assert response.status_code == 200, response.body
    created = response.json()
    assert created["attachment_probe"]["inputs"][0]["name"] == "灭霸.png"
    detail = await wait_task(client, created["id"])
    call = app._test_calls[-1]
    prompt = detail["api_prompt"]
    assert call["reference_images"] == [IMG1, IMG2, IMG3]
    legend = ("附件对照：[图1] / @Image1（用户原文引用名：灭霸.png） 是第 1 个附件（图片），"
              "[图2] / @Image2（用户原文引用名：小浣熊.png） 是第 2 个附件（图片），"
              "[图3] / @Image3（用户原文引用名：Gemini_Generated_Image_a97a2d6947fa7283.jpeg） 是第 3 个附件（图片）")
    assert legend in prompt, prompt[:600]
    assert "【参考图外观最高优先级】" in prompt
    assert "全部素材都要实际参与" in prompt or "所有素材都要实际参与" in prompt or "都要实际参与" in prompt
    assert "一律以参考图画面的外观为准，忽略那些冲突的文字外貌描写" in prompt
    assert "不得照文字另造新人物或替换角色" in prompt
    assert "只有用户明确点名要修改 @ImageN 的某一处特征时才改该处" in prompt
    # Authority rule must come BEFORE the user's conflicting brief, so the model reads it first.
    assert prompt.index("【参考图外观最高优先级】") < prompt.index("第一主角@Image1")
    probe = detail["attachment_probe"]
    assert probe["received"] == 3 and [i["name"] for i in probe["inputs"]] == NAMES
    assert probe["inputs"][0]["sha256_16"] and "base64" not in str(probe).lower()
    print("PASS: omni reference keeps real names (@Image1=灭霸.png …), probe shows them, appearance authority precedes brief")

    # 2) Edit mode with a video: names follow the actual attachment order (video moved first, then images).
    response = await client.post("/v1/videos", json={
        "model": "muse-video-2.0", "prompt": "@Video1 续接，保持 @Image1 与 @Image2 的角色外观", "duration": 8,
        "video_mode": "edit", "images": [IMG1, IMG2], "videos": [VID1],
        "reference_labels": ["灭霸.png", "小浣熊.png", "原片.mp4"],
    })
    assert response.status_code == 200, response.body
    created = response.json()
    detail = await wait_task(client, created["id"])
    call = app._test_calls[-1]
    assert call["reference_images"] == [VID1, IMG1, IMG2], call["reference_images"]
    prompt = detail["api_prompt"]
    edit_legend = ("附件对照：[视频1] / @Video1（用户原文引用名：原片.mp4） 是第 1 个附件（视频），"
                   "[图1] / @Image1（用户原文引用名：灭霸.png） 是第 2 个附件（图片），"
                   "[图2] / @Image2（用户原文引用名：小浣熊.png） 是第 3 个附件（图片）")
    assert edit_legend in prompt, prompt[:700]
    assert [i["name"] for i in detail["attachment_probe"]["inputs"]] == ["原片.mp4", "灭霸.png", "小浣熊.png"]
    assert "【参考图外观最高优先级】" in prompt
    print("PASS: edit/extend video-first ordering keeps labels aligned with actual attachments")

    # 3) External callers without labels: legacy legend text is byte-identical, no alias fragments.
    response = await client.post("/v1/videos", json={
        "model": "muse-video-2.0", "prompt": "@Image1 在 @Image2 的场景里跳舞", "duration": 10,
        "video_mode": "reference", "images": [IMG1, IMG2],
    })
    assert response.status_code == 200, response.body
    detail = await wait_task(client, response.json()["id"])
    legacy = "附件对照：[图1] / @Image1 是第 1 个附件（图片），[图2] / @Image2 是第 2 个附件（图片）"
    assert legacy in detail["api_prompt"]
    assert "用户原文引用名" not in detail["api_prompt"]
    assert all(i.get("name") == "" for i in detail["attachment_probe"]["inputs"])
    assert "【参考图外观最高优先级】" in detail["api_prompt"]
    print("PASS: callers without reference_labels keep the original legend; authority rule still applies")


def main():
    with tempfile.TemporaryDirectory() as home:
        os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="test-only", MUSE2API_PUBLIC_BASE="")
        spec = importlib.util.spec_from_file_location("video_ref_authority_candidate", ROOT / "app.py")
        app = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = app
        spec.loader.exec_module(app)

        # Label sanitising: no control chars/newlines, leading @ stripped, truncated, never raises on junk.
        clean = app._clean_reference_labels(["  @evil\nname\t" + "长" * 100, 123, None], 3)
        assert clean[0].startswith("evil name") and "\n" not in clean[0] and len(clean[0]) == 80
        assert clean[1] == "" and clean[2] == ""
        assert app._clean_reference_labels(None, 4) == ["", "", "", ""]
        assert app._clean_reference_labels("not-a-list", 2) == ["", ""]
        # Alias numbering follows each media kind; aliases follow the absolute attachment order.
        built = app.build_video_prompt(
            app.VideoRequest(prompt="@Image1 的主角走进 @Image2 的场景，运镜参考 @Video1", images=["i1", "i2"], videos=["v1"],
                             video_mode="reference", duration=10),
            ["image", "image", "video"], NAMES[:2] + ["运镜.mp4"])
        assert "[图1] / @Image1（用户原文引用名：灭霸.png） 是第 1 个附件（图片）" in built
        assert "[图2] / @Image2（用户原文引用名：小浣熊.png） 是第 2 个附件（图片）" in built
        assert "[视频1] / @Video1（用户原文引用名：运镜.mp4） 是第 3 个附件（视频）" in built
        # Video-only omni reference has no image: no appearance-override clause for nonexistent images.
        vids = app.build_video_prompt(app.VideoRequest(prompt="@Video1 的运镜", videos=["v1"], video_mode="reference"), ["video"], ["运镜.mp4"])
        assert "【参考图外观最高优先级】" not in vids
        # Request model accepts reference_labels and ignores/omits it cleanly when absent.
        assert app.VideoRequest(prompt="x").reference_labels is None
        assert app.VideoRequest(prompt="x", reference_labels=["a.png"]).reference_labels == ["a.png"]
        print("PASS: label sanitising, mixed-kind numbering and model field validation")

        app._prepare_reference_images = lambda refs: list(refs)
        asyncio.run(exercise(app, Client(app.app, {"Authorization": "Bearer test-only"})))
        print("ALL PASS: video reference authority")


if __name__ == "__main__":
    main()
