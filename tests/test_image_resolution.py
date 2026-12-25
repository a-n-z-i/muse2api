"""Offline regression for explicit image output resolution (pixels, not file-size KB).

Run: python tests/test_image_resolution.py
Uses local fixtures + bundled ffmpeg and a fake generation callback. No account/network/paid call.
"""
from __future__ import annotations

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
REF = FIX / "playground-ref.png"       # 480 x 320
GENERATED = FIX / "canvas-edit-result.png"  # 960 x 600 native fixture


def load_app(home: str):
    os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="fixture-only")
    spec = importlib.util.spec_from_file_location("image_resolution_test_app", ROOT / "app.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def main():
    assert REF.is_file() and GENERATED.is_file()
    with tempfile.TemporaryDirectory(prefix="muse-image-resolution-") as home:
        app = load_app(home)
        ref_url = "data:image/png;base64," + base64.b64encode(REF.read_bytes()).decode()
        refs, kinds = [ref_url], ["image"]

        # 1. Exact pixel table: tier is the LONG EDGE; short edge follows the chosen aspect.
        expected = {
            "2k": {"1:1": (2048, 2048), "16:9": (2048, 1152), "9:16": (1152, 2048), "4:3": (2048, 1536), "3:4": (1536, 2048)},
            "3k": {"1:1": (3072, 3072), "16:9": (3072, 1728), "9:16": (1728, 3072), "4:3": (3072, 2304), "3:4": (2304, 3072)},
            "4k": {"1:1": (4096, 4096), "16:9": (4096, 2304), "9:16": (2304, 4096), "4:3": (4096, 3072), "3:4": (3072, 4096)},
        }
        for tier, ratios in expected.items():
            for ratio, want in ratios.items():
                req = app.ImageRequest(prompt="高分辨率", size=ratio, resolution=tier.upper())
                spec = app._image_output_spec(req, [], [])
                assert spec and spec["mode"] == "tier" and spec["tier"] == tier, (tier, ratio, spec)
                assert (spec["width"], spec["height"]) == want, (tier, ratio, spec, want)
                assert spec["requested"] == tier
        print("PASS: 2K/3K/4K × five aspect ratios resolve to exact even pixel targets (2048/3072/4096 long edge)")

        # 2. Image edit with "follow reference aspect" scales native 480x320 to a true 3K/4K pixel target.
        req_3k = app.ImageRequest(prompt="精修海报，3k画质", size="auto", resolution="3K", images=[ref_url])
        spec_3k = app._image_output_spec(req_3k, refs, kinds)
        assert spec_3k["mode"] == "tier_ref" and (spec_3k["width"], spec_3k["height"]) == (3072, 2048), spec_3k
        assert (spec_3k["reference_width"], spec_3k["reference_height"]) == (480, 320)
        prompt_3k = app.build_image_prompt(req_3k, kinds, spec_3k)
        assert "精修海报，3k画质" in prompt_3k and "原始宽高比" in prompt_3k and "3072×2048" in prompt_3k and "3K 高分辨率" in prompt_3k
        spec_4k = app._image_output_spec(app.ImageRequest(prompt="x", size="auto", resolution="4k", images=[ref_url]), refs, kinds)
        assert spec_4k["mode"] == "tier_ref" and (spec_4k["width"], spec_4k["height"]) == (4096, 2728), spec_4k  # 4096*320/480=2730.67 -> nearest multiple of 8
        print("PASS: edit auto + 3K follows reference aspect and requests real 3072x2048 pixels (not KB/file size)")

        # 3. Custom pixels, API shorthand and precedence over the ratio preset.
        exact = app._image_output_spec(app.ImageRequest(prompt="x", size="16:9", resolution="1600x2000"), [], [])
        assert exact["mode"] == "exact" and (exact["width"], exact["height"]) == (1600, 2000), exact
        shorthand = app._image_output_spec(app.ImageRequest(prompt="x", size="3K", aspect_ratio="9:16"), [], [])
        assert shorthand["mode"] == "tier" and (shorthand["width"], shorthand["height"]) == (1728, 3072), shorthand
        square = app._image_output_spec(app.ImageRequest(prompt="x", size="2K"), [], [])
        assert square["mode"] == "tier" and (square["width"], square["height"]) == (2048, 2048), square
        for bad in ("9K", "ultra", "10x10", "9000x1000"):
            try:
                app._image_output_spec(app.ImageRequest(prompt="x", resolution=bad), [], [])
                raise AssertionError("invalid explicit resolution must fail: " + bad)
            except app.HTTPException as exc:
                assert exc.status_code == 400 and ("分辨率" in exc.detail), exc.detail
        for reqbad, keyword in ((app.ImageRequest(prompt="x", resolution="original"), "参考图"),
                                (app.ImageRequest(prompt="x", resolution="original", size="16:9"), "固定画幅")):
            try:
                app._image_output_spec(reqbad, [], [])
                raise AssertionError("original without reference must fail")
            except app.HTTPException as exc:
                assert exc.status_code == 400 and keyword in exc.detail, exc.detail
        print("PASS: custom WxH, size=3K shorthand, bounds validation and original/tier error messages work")

        # 4. Backward compatibility: without the new `resolution` field, every legacy target is unchanged.
        legacy = {"1:1": (1024, 1024), "16:9": (1280, 720), "9:16": (720, 1280), "4:3": (1280, 960), "3:4": (960, 1280)}
        for ratio, want in legacy.items():
            spec = app._image_output_spec(app.ImageRequest(prompt="legacy", size=ratio), [], [])
            assert spec["mode"] == "ratio" and (spec["width"], spec["height"]) == want, (ratio, spec)
        keep = app._image_output_spec(app.ImageRequest(prompt="legacy", size="auto", images=[ref_url]), refs, kinds)
        assert keep["mode"] == "keep" and (keep["width"], keep["height"]) == (480, 320), keep
        assert app._image_output_spec(app.ImageRequest(prompt="legacy"), [], []) is None
        assert app._image_output_spec(app.ImageRequest(prompt="old api", size="640x480"), [], [])["width"] == 640
        print("PASS: legacy clients without resolution keep exact old ratio presets / keep-original behavior")

        # 5. Real ffmpeg output from the 960x600 native fixture: requested 3K pixels are actually on disk,
        #    and the receipt retains upstream dimensions so upscaling is never disguised as native detail.
        media_dir = Path(app.CFG.media_dir)
        media_dir.mkdir(parents=True, exist_ok=True)
        dst = media_dir / "native-960x600.webp"
        shutil.copy2(GENERATED, dst)
        native = {"path": str(dst), "filename": dst.name, "size": dst.stat().st_size, "kind": "image", "mime": "image/png", "ext": ".webp", "via": "blob"}
        fin = app._finalize_generated_image(native, app.ImageRequest(prompt="高分辨率海报", size="3:4", resolution="3K"), [])
        assert (fin["width"], fin["height"]) == (2304, 3072) and fin["size_applied"] == "exact", fin
        assert (fin["upstream_width"], fin["upstream_height"]) == (960, 600), fin
        assert fin["size_target"] == "2304x3072" and fin["filename"] == "native-960x600.png" and fin["mime"] == "image/png"
        assert app._image_dimensions(Path(fin["path"]).read_bytes()) == (2304, 3072)
        assert not dst.exists()
        print("PASS: real ffmpeg wrote a 2304x3072 PNG from the 960x600 fixture and preserved upstream 960x600 in metadata")

        # 6. Async task path stores resolution + actual/upstream pixels and returns them in the OpenAI-style receipt.
        calls = []
        lock = threading.Lock()
        original_run = app._run_generation

        def fake_generation(prompt, kind, timeout, **kwargs):
            with lock:
                calls.append({"prompt": prompt, "kind": kind, "refs": list(kwargs.get("reference_images") or [])})
                src = media_dir / f"native-async-{len(calls)}.png"
                shutil.copy2(GENERATED, src)
            return {"path": str(src), "filename": src.name, "size": src.stat().st_size, "kind": "image", "mime": "image/png", "ext": ".png", "via": "blob"}, "fixture-account"

        app._run_generation = fake_generation
        try:
            prepared = app._prepare_reference_images([ref_url])
            req = app.ImageRequest(prompt="生成a+亚马逊海报+精修加文案+保留商品细节。3k画质", model="muse-image-2.0", size="auto", resolution="3K", images=[ref_url], clean_output=False, **{"async": True})
            full_prompt = app.build_image_prompt(req, kinds, app._image_output_spec(req, prepared, kinds))
            accepted = app._queue_image(req, full_prompt, prepared)
            tid = json.loads(accepted.body)["id"]
            deadline = time.time() + 30
            task = None
            while time.time() < deadline:
                task = app.store.get_task(tid)
                if task and task.get("status") in ("completed", "failed"):
                    break
                time.sleep(0.05)
            assert task and task["status"] == "completed", task
            assert len(calls) == 1 and calls[0]["refs"] == prepared
            assert "生成a+亚马逊海报" in calls[0]["prompt"] and "3072×2048" in calls[0]["prompt"] and "3K 高分辨率" in calls[0]["prompt"]
            assert task["size"] == "auto" and task["resolution"] == "3K", task
            assert (task["width"], task["height"]) == (3072, 2048) and task["size_target"] == "3072x2048"
            assert (task["upstream_width"], task["upstream_height"]) == (960, 600)
            assert task["result"]["width"] == 3072 and task["result"]["height"] == 2048
            out = media_dir / task["result"]["filename"]
            assert out.name == "native-async-1.png" and app._image_dimensions(out.read_bytes()) == (3072, 2048)
            resp = app.get_image_task(tid, _=None)
            item = resp["data"][0]
            assert item["size"] == "3072x2048" and item["resolution"] == "3K" and (item["width"], item["height"]) == (3072, 2048)
            assert (item["upstream_width"], item["upstream_height"]) == (960, 600) and item["size_applied"] == "exact"
            assert item["bytes"] == out.stat().st_size and "b64_json" not in item
            print("PASS: async task stores resolution + exact 3072x2048 pixels/upstream 960x600, response size is actual WxH not KB")
        finally:
            app._run_generation = original_run

    print("IMAGE RESOLUTION PIXEL SETTINGS REGRESSION PASS")


if __name__ == "__main__":
    main()
