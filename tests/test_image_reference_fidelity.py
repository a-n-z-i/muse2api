"""Offline regression for reference-following stability in image edits/batches.

Real incident (2026-12-25, task_df585884c4314ba7a0b0): reference = jar with a printed label,
prompt = "生成a+亚马逊海报+精修加文案+保留商品细节。3k画质", clean_output default on, n=8.
3/8 outputs had the label wiped to a blank jar because the injected "remove ALL text, absolutely
wordless" clause contradicted the user's copy + product-detail request. This suite pins the fix:
copy intent disables absolute clean-up, scoped clean-up never erases product labels, and the
effective policy is reported back on async tasks and sync receipts.

Run: python tests/test_image_reference_fidelity.py  (fake _run_generation + local PNG only)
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
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
FIX = ROOT / "desktop" / "scripts" / "fixtures"
REF = FIX / "playground-ref.png"          # 480x320 reference
GENERATED = FIX / "canvas-edit-result.png"  # 960x600 upstream native fixture
REAL_PROMPT = "生成a+亚马逊海报+精修加文案+保留商品细节。3k画质"


def load_app(home: str):
    os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="fixture-only")
    spec = importlib.util.spec_from_file_location("image_fidelity_test_app", ROOT / "app.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def main():
    assert REF.is_file() and GENERATED.is_file()
    asgi_spec = importlib.util.spec_from_file_location("fidelity_asgi_fixture", ROOT / "tests" / "test_async_images.py")
    asgi = importlib.util.module_from_spec(asgi_spec)
    asgi_spec.loader.exec_module(asgi)
    Client = asgi.Client

    with tempfile.TemporaryDirectory(prefix="muse-image-fidelity-") as home:
        app = load_app(home)
        media = Path(app.CFG.media_dir)
        media.mkdir(parents=True, exist_ok=True)
        ref_url = "data:image/png;base64," + base64.b64encode(REF.read_bytes()).decode()

        # 1. Intent detection: explicit copy/typography requests vs pure watermark-removal requests.
        positives = [
            REAL_PROMPT, "海报上写促销文案", "加标题和卖点文字", "保留原图文案", "排版成杂志封面",
            "加上品牌Logo", "去掉旧水印并加新文案", "不加标题只加文案", "不要文案，但要标题",
            "add poster copy and keep the product label", "put a bold headline with typography",
        ]
        negatives = [
            "去掉参考图上的水印", "不要加任何文字，去掉水印", "彻底清除参考图中的所有文字，输出无字画面",
            "去掉水印，保留商品包装标签", "保留商品细节，提升质感", "改成纯色背景，无文字无水印",
            "不改商品标签上的文字", "不加文案", "不加文字只换背景", "remove watermark and text without adding any text",
            "no text, no logo, keep the product untouched",
        ]
        for prompt in positives:
            assert app.image_copy_intent(prompt) is True, f"copy intent missed: {prompt}"
        for prompt in negatives:
            assert app.image_copy_intent(prompt) is False, f"false copy intent: {prompt}"
        print("PASS: copy/typography intent detected; negated 'no text / remove text' and label-preservation prompts are not misread")

        # 2. The exact real incident prompt: default clean_output can no longer inject an overriding no-text clause.
        req = app.ImageRequest(prompt=REAL_PROMPT, model="muse-image-2.0", size="auto", resolution="3K",
                               images=[ref_url], clean_output=True)
        kinds = ["image"]
        policy = app.image_clean_policy(req, kinds)
        assert policy == {"clean_output": True, "clean_output_effective": False, "clean_output_copy_intent": True,
                          "clean_output_reason": "copy_requested_conflict"}, policy
        prompt = app.build_image_prompt(req, kinds, app._image_output_spec(req, [ref_url], kinds))
        assert prompt.startswith("基于我本次上传附带的参考图片") and REAL_PROMPT in prompt
        assert "【参考图保真要求】" in prompt and "标签文字与标识都属于必须保留的细节" in prompt
        assert "禁止把带标签或图案的表面改画成空白、纯色、变白或变形" in prompt
        assert "【文案保留要求】" in prompt and "不要执行无字净化" in prompt and "不得覆盖、替换或抹去包装标签" in prompt
        for banned in ("纯净画面要求", "彻底清除", "去除参考图中的所有文字", "绝对纯净无字", "clean image without any watermark"):
            assert banned not in prompt, f"conflicting absolute clean-up leaked into copy request: {banned}"
        assert "【目标输出尺寸】" in prompt and "3072×2048" in prompt
        print("PASS: real poster-copy prompt keeps its copy + product-detail request, adds fidelity/copy clauses and drops the contradictory no-text clause")

        # 3. Default clean_output for a watermark-only request still works, but is scoped to overlays and protects packaging labels.
        req_clean = app.ImageRequest(prompt="去掉参考图上的水印", size="auto", images=[ref_url], clean_output=True)
        pol_clean = app.image_clean_policy(req_clean, kinds)
        assert pol_clean["clean_output_effective"] is True and pol_clean["clean_output_reason"] == "clean_scoped_to_overlay" and pol_clean["clean_output_copy_intent"] is False, pol_clean
        prompt_clean = app.build_image_prompt(req_clean, kinds)
        assert "去掉参考图上的水印" in prompt_clean and "【纯净画面要求】" in prompt_clean and "【参考图保真要求】" in prompt_clean
        assert "只清除参考图中叠加在画面上的水印" in prompt_clean
        assert "标签、条码等印刷信息属于商品细节，必须完整保留" in prompt_clean
        for banned in ("去除参考图中的所有文字", "绝对纯净无字", "clean image without any watermark"):
            assert banned not in prompt_clean, f"legacy blanket wipe wording still present: {banned}"
        assert "【文案保留要求】" not in prompt_clean
        print("PASS: watermark-only clean_output stays effective but removes overlays only and explicitly preserves printed product labels")

        # 4. Explicit clean_output=false is honoured; copy intent alone still guides typography. No-reference requests get no clean clause.
        req_off = app.ImageRequest(prompt=REAL_PROMPT, size="auto", images=[ref_url], clean_output=False)
        pol_off = app.image_clean_policy(req_off, kinds)
        assert pol_off["clean_output"] is False and pol_off["clean_output_effective"] is False and pol_off["clean_output_reason"] == "clean_output_off", pol_off
        prompt_off = app.build_image_prompt(req_off, kinds)
        assert "【纯净画面要求】" not in prompt_off and "【文案保留要求】" in prompt_off
        req_t2i = app.ImageRequest(prompt="一张带文案的促销海报", size="16:9", resolution="3K")
        pol_t2i = app.image_clean_policy(req_t2i, [])
        assert pol_t2i["clean_output_effective"] is False and pol_t2i["clean_output_reason"] == "no_image_reference", pol_t2i
        prompt_t2i = app.build_image_prompt(req_t2i, [])
        assert "【纯净画面要求】" not in prompt_t2i and "【参考图保真要求】" not in prompt_t2i and "【文案保留要求】" in prompt_t2i
        assert "【直出要求】" in prompt_off and "【直出要求】" in prompt_t2i
        print("PASS: explicit clean_output=false and text-to-image requests never receive a reference clean-up clause; copy requests still carry typography guidance")

        original_run = app._run_generation
        calls = []

        def fake(prompt, kind, timeout, **kwargs):
            calls.append({"prompt": prompt, "kind": kind, "refs": list(kwargs.get("reference_images") or []), "timeout": timeout})
            dst = media / f"native-fidelity-{len(calls)}.png"
            shutil.copy2(GENERATED, dst)
            return {"path": str(dst), "filename": dst.name, "size": dst.stat().st_size, "kind": "image", "mime": "image/png", "ext": ".png", "via": "blob"}, f"acc-{len(calls)}"

        async def wait_task(client, task_id, timeout=30):
            deadline = time.time() + timeout
            while time.time() < deadline:
                r = await client.get("/v1/images/tasks/" + task_id)
                assert r.status_code == 200, r.body
                d = r.json()
                if d["status"] in ("completed", "failed"):
                    return d
                await asyncio.sleep(0.025)
            raise AssertionError("fidelity batch task never finished")

        async def run_http():
            headers = {"Authorization": "Bearer fixture-only"}
            async with Client(app.app, headers) as client:
                # 5. Async batch n=2 through the real handlers with clean_output left at the default true.
                app._run_generation = fake
                calls.clear()
                r = await client.post("/v1/images/edits", json={
                    "prompt": REAL_PROMPT, "model": "muse-image-2.0", "images": [ref_url],
                    "size": "auto", "resolution": "3K", "n": 2, "async": True, "clean_output": True,
                })
                assert r.status_code == 202, r.body
                accepted = r.json()
                assert accepted["n"] == 2
                done = await wait_task(client, accepted["id"])
                assert done["status"] == "completed" and done["completed_count"] == 2 and len(done["data"]) == 2, done
                assert done["clean_output"] is True and done["clean_output_effective"] is False
                assert done["clean_output_copy_intent"] is True and done["clean_output_reason"] == "copy_requested_conflict"
                assert len(calls) == 2 and all(c["refs"] == [ref_url] for c in calls)
                for call in calls:
                    p = call["prompt"]
                    assert REAL_PROMPT in p and "【参考图保真要求】" in p and "【文案保留要求】" in p
                    assert "纯净画面要求" not in p and "绝对纯净无字画面" not in p and "彻底清除并去除参考图中的所有文字" not in p
                    assert "3072×2048" in p
                assert [(x["width"], x["height"]) for x in done["data"]] == [(3072, 2048), (3072, 2048)]
                print("PASS: async edit batch n=2 with clean_output=true → both items get fidelity/copy prompt, no no-text clause; completed task receipt reports effective=false/copy_requested_conflict")

                # 6. Synchronous request returns the same policy receipt at top level.
                app._run_generation = fake
                calls.clear()
                r = await client.post("/v1/images/generations", json={
                    "prompt": REAL_PROMPT, "model": "muse-image-2.0", "images": [ref_url],
                    "size": "auto", "resolution": "3K", "clean_output": True,
                })
                assert r.status_code == 200, r.body
                payload = r.json()
                assert len(payload["data"]) == 1 and len(calls) == 1
                assert payload["clean_output"] is True and payload["clean_output_effective"] is False
                assert payload["clean_output_copy_intent"] is True and payload["clean_output_reason"] == "copy_requested_conflict"
                assert "【文案保留要求】" in calls[0]["prompt"] and "纯净画面要求" not in calls[0]["prompt"]
                print("PASS: synchronous generation receipt exposes clean_output_effective=false and the actual submitted prompt follows the same policy")

                # 7. A watermark-only edit n=2 keeps effective clean scoped to overlays and reports it.
                app._run_generation = fake
                calls.clear()
                r = await client.post("/v1/images/tasks", json={
                    "prompt": "去掉参考图上的水印", "model": "muse-image-2.0", "images": [ref_url],
                    "size": "auto", "resolution": "3K", "n": 2, "clean_output": True,
                })
                assert r.status_code == 202, r.body
                done = await wait_task(client, r.json()["id"])
                assert done["status"] == "completed" and done["completed_count"] == 2
                assert done["clean_output"] is True and done["clean_output_effective"] is True
                assert done["clean_output_copy_intent"] is False and done["clean_output_reason"] == "clean_scoped_to_overlay"
                assert len(calls) == 2 and all("只清除参考图中叠加在画面上的水印" in c["prompt"] and "标签、条码等印刷信息属于商品细节" in c["prompt"] for c in calls)
                print("PASS: async watermark-only batch keeps scoped clean-up active on every item and reports effective=true")

        try:
            asyncio.run(run_http())
        finally:
            app._run_generation = original_run
    print("IMAGE REFERENCE FIDELITY / CLEAN-OUTPUT POLICY REGRESSION PASS")


if __name__ == "__main__":
    main()
