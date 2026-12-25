"""Offline regression for real image-edit sizing and clean-output control.

Run: python tests/test_image_edit_size.py
Uses only local fixtures + bundled ffmpeg. No account, no network, no paid generation.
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
REF = FIX / "playground-ref.png"        # 480 x 320, 3:2 landscape
GENERATED = FIX / "canvas-edit-result.png"  # 960 x 600, intentionally not the reference aspect/size


def load_app(home: str):
    os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="fixture-only")
    spec = importlib.util.spec_from_file_location("image_size_test_app", ROOT / "app.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def main():
    assert REF.is_file() and GENERATED.is_file(), "canvas fixtures missing"
    with tempfile.TemporaryDirectory(prefix="muse-image-size-") as home:
        app = load_app(home)
        ref_bytes = REF.read_bytes()
        ref_url = "data:image/png;base64," + base64.b64encode(ref_bytes).decode()
        assert app._image_dimensions(ref_bytes) == (480, 320)
        assert app._image_dimensions(GENERATED.read_bytes()) == (960, 600)

        # 1. "auto"/keep-original is resolved to the reference's exact pixel size, not a silent no-op.
        req_keep = app.ImageRequest(prompt="生成a+亚马逊海报", model="muse-image-2.0", size="auto",
                                    images=[ref_url], clean_output=False)
        spec = app._image_output_spec(req_keep, [ref_url], ["image"])
        assert spec and spec["mode"] == "keep" and (spec["width"], spec["height"]) == (480, 320), spec
        prompt_keep = app.build_image_prompt(req_keep, ["image"], spec)
        assert prompt_keep.startswith("基于我本次上传附带的参考图片") and "生成a+亚马逊海报" in prompt_keep
        assert "480×320 像素" in prompt_keep and "同方向、同宽高比" in prompt_keep and "禁止改成横屏" in prompt_keep
        assert "纯净画面要求" not in prompt_keep and "去除参考图中的所有文字" not in prompt_keep, "clean_output=false must not hide an overriding cleanup clause"
        print("PASS: keep-original resolves to real reference dimensions and the explicit output-size instruction reaches the prompt")

        # 2. Default keeps the fork's clean-output behaviour; explicit false removes only that clause.
        req_default = app.ImageRequest(prompt="去掉参考图上的水印", size="auto", images=[ref_url])
        prompt_default = app.build_image_prompt(req_default, ["image"])
        assert "去掉参考图上的水印" in prompt_default and "纯净画面要求" in prompt_default
        assert "纯净画面要求" not in prompt_keep and "【直出要求】" in prompt_keep
        assert app._as_bool("false", True) is False and app._as_bool("0", True) is False and app._as_bool("off", True) is False
        assert app._as_bool("true", False) is True and app._as_bool(None, True) is True
        print("PASS: clean_output defaults on for legacy clients, explicit false is honoured, user prompt is always preserved")

        # 3. Real ffmpeg post-processing produces exact pixels for auto and every supported fixed ratio.
        media_dir = Path(app.CFG.media_dir)
        media_dir.mkdir(parents=True, exist_ok=True)

        def fresh_result(name: str) -> dict:
            dst = media_dir / name
            shutil.copy2(GENERATED, dst)
            return {"path": str(dst), "filename": name, "size": dst.stat().st_size, "kind": "image",
                    "mime": "image/png", "ext": ".png", "via": "blob"}

        out_keep = app._finalize_generated_image(fresh_result("keep.webp"), req_keep, [ref_url])
        assert out_keep["size_applied"] == "exact" and out_keep["size_target"] == "480x320"
        assert (out_keep["width"], out_keep["height"]) == (480, 320) and out_keep["filename"] == "keep.png"
        assert app._image_dimensions(Path(out_keep["path"]).read_bytes()) == (480, 320)
        assert not (media_dir / "keep.webp").exists(), "old upstream file should be replaced by the sized PNG"
        for ratio, want in {"1:1": (1024, 1024), "16:9": (1280, 720), "9:16": (720, 1280),
                            "4:3": (1280, 960), "3:4": (960, 1280)}.items():
            req = app.ImageRequest(prompt="固定画幅", size=ratio)
            fin = app._finalize_generated_image(fresh_result(f"ratio-{ratio.replace(':', '-')}.png"), req, [])
            assert (fin["width"], fin["height"]) == want and fin["size_applied"] in ("exact", "matched"), (ratio, fin)
            assert app._image_dimensions(Path(fin["path"]).read_bytes()) == want
        req_exact = app.ImageRequest(prompt="精确像素", size="640x480")
        fin_exact = app._finalize_generated_image(fresh_result("exact.png"), req_exact, [])
        assert (fin_exact["width"], fin_exact["height"]) == (640, 480)
        # Output already equal to target is left untouched.
        already = fresh_result("already.png")
        original_hash = app.hashlib.sha256(Path(already["path"]).read_bytes()).hexdigest()
        fin_same = app._finalize_generated_image(already, app.ImageRequest(prompt="x", size="960x600"), [])
        assert fin_same["size_applied"] == "matched" and (fin_same["width"], fin_same["height"]) == (960, 600)
        assert app.hashlib.sha256(Path(already["path"]).read_bytes()).hexdigest() == original_hash
        print("PASS: ffmpeg output is exactly 480x320 for keep-original, every ratio preset and explicit WxH; matching output untouched")

        # 4. End-to-end through the async task queue: prompt + reference are submitted together, the
        #    completed task carries actual dimensions and the media file on disk has the target size.
        calls = []
        lock = threading.Lock()

        def generation(prompt, kind, timeout, **kwargs):
            refs = kwargs.get("reference_images") or ([kwargs["reference_image"]] if kwargs.get("reference_image") else [])
            with lock:
                calls.append({"prompt": prompt, "kind": kind, "refs": list(refs)})
                dst = media_dir / f"paid-once-{len(calls)}.png"
                shutil.copy2(GENERATED, dst)
            return {"path": str(dst), "filename": dst.name, "size": dst.stat().st_size, "kind": "image",
                    "mime": "image/png", "ext": ".png", "via": "blob"}, "fixture-account"

        original_run = app._run_generation
        app._run_generation = generation
        try:
            prepared = app._prepare_reference_images([ref_url])
            kinds = app._reference_kinds(prepared)
            req_task = app.ImageRequest(prompt="生成a+亚马逊海报", model="muse-image-2.0", size="auto",
                                        images=[ref_url], clean_output=False, **{"async": True})
            full_prompt = app.build_image_prompt(req_task, kinds, app._image_output_spec(req_task, prepared, kinds))
            accepted = app._queue_image(req_task, full_prompt, prepared)
            tid = json.loads(accepted.body)["id"]
            deadline = time.time() + 20
            task = None
            while time.time() < deadline:
                task = app.store.get_task(tid)
                if task and task.get("status") in ("completed", "failed"):
                    break
                time.sleep(0.05)
            assert task and task["status"] == "completed", task
            assert len(calls) == 1
            assert calls[0]["kind"] == "image" and calls[0]["refs"] == prepared, "reference was not handed to the engine"
            assert "生成a+亚马逊海报" in calls[0]["prompt"] and "480×320 像素" in calls[0]["prompt"], calls[0]["prompt"]
            assert "纯净画面要求" not in calls[0]["prompt"]
            assert task["width"] == 480 and task["height"] == 320 and task["size_applied"] == "exact", task
            assert task["result"]["width"] == 480 and task["result"]["height"] == 320
            output_file = media_dir / task["result"]["filename"]
            assert output_file.name == "paid-once-1.png" and app._image_dimensions(output_file.read_bytes()) == (480, 320)
            # Completed-task response exposes actual dimensions for the canvas caption.
            resp = app.get_image_task(tid, _=None)
            assert resp["data"][0]["width"] == 480 and resp["data"][0]["height"] == 320 and resp["data"][0]["size_applied"] == "exact"
            print("PASS: async task forwards original prompt + reference together, returns 480x320 actual receipt and saves a 480x320 PNG")
        finally:
            app._run_generation = original_run

        # 5. Early, explicit failure: unreadable reference dimensions for auto must not silently generate wrong size.
        bad = app.ImageRequest(prompt="x", size="auto", images=["data:image/png;base64,YQ=="])
        try:
            app._image_output_spec(bad, ["data:image/png;base64,YQ=="], ["image"])
            raise AssertionError("unreadable reference dimensions must fail")
        except app.HTTPException as exc:
            assert exc.status_code == 400 and "无法读取参考图尺寸" in exc.detail
        print("PASS: keep-original with unreadable reference fails early with a clear 400 instead of silently ignoring the option")
    print("IMAGE EDIT SIZE / PROMPT / REFERENCE REGRESSION PASS")


if __name__ == "__main__":
    main()
