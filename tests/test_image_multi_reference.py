"""v3.0 multi-image reference prompt + observed task phase regression (offline, no generation)."""
import importlib.util
import os
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

with tempfile.TemporaryDirectory() as home:
    os.environ.update(MUSE2API_HOME=home, MUSE2API_PROFILE_ROOT=home, MUSE2API_KEY="test-only")
    spec = importlib.util.spec_from_file_location("image_multi_ref_candidate", ROOT / "app.py")
    app = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = app
    spec.loader.exec_module(app)

    # One reference: original single-subject fidelity wording is unchanged.
    single = app.build_image_prompt(app.ImageRequest(prompt="精修海报", images=["a"]), ["image"])
    assert "【参考图保真要求】" in single and "参考图1中的主体为唯一依据" in single
    assert "多图参考要求" not in single

    # Two or more images without @ tokens: explicit legend + all images must participate; never “only image 1”.
    req = app.ImageRequest(prompt="把两张图的角色和场景融合成新广告", images=["a", "b", "c"])
    prompt = app.build_image_prompt(req, ["image", "image", "image"])
    assert "【多图参考要求】" in prompt and "本次上传了 3 张参考图" in prompt
    assert "共 3 张图片" in prompt and "附件对照：[图1] / @Image1 是第 1 个附件（图片），[图2] / @Image2 是第 2 个附件（图片），[图3] / @Image3 是第 3 个附件（图片）" in prompt
    assert "必须把每一张都当作实际创作素材" in prompt and "不得忽略、丢弃、只采用第一张" in prompt
    assert "参考图1中的主体为唯一依据" not in prompt and "【参考图保真要求】" not in prompt
    assert prompt.endswith("【直出要求】：请直接按上述要求一次生成并交付成品图片，严禁在生图前停下来反问定版或只输出版式选项等我确认")
    assert "融合成新广告" in prompt

    # Explicit @ style with 2 images: attachment legend present and still multi-image safe.
    tok = app.build_image_prompt(app.ImageRequest(prompt="@Image1 的主角走进 @Image2 的场景", images=["a", "b"]), ["image", "image"])
    assert "基于我本次上传附带的参考图片（附件对照：" in tok and "@Image2 是第 2 个附件（图片）" in tok
    assert "【多图参考要求】" in tok and "两张都" not in tok
    # Mixed media keeps existing branch.
    mixed = app.build_image_prompt(app.ImageRequest(prompt="x @Image1 @Video1", images=["a"], videos=["v"]), ["image", "video"])
    assert "1 张图片、1 段视频" in mixed and "【多图参考要求】" not in mixed

    # Video omni already supports 2+ images; backend remains intact.
    assert app.is_video_omni_reference_mode("reference") and app.is_video_omni_reference_mode("omni")
    vp = app.build_video_prompt(app.VideoRequest(prompt="@Image1 在 @Image2 场景里", images=["a", "b"], video_mode="reference"), ["image", "image"])
    assert "2 张图片" in vp and "@Image2 是第 2 个附件（图片）" in vp and "全能参考" in vp

    # Observed phases are monotonic and labeled honestly (no invented upstream percent beyond reported milestone).
    stages = [(12, "preparing"), (18, "prompt_sent"), (25, "accepted"), (40, "generating"), (55, "rendering"), (66, "extracting"), (78, "extracting"), (88, "saved_raw"), (92, "finalizing"), (100, "completed")]
    for progress, code in stages:
        got, label = app._task_stage("video", "processing", progress)
        assert got == code and label, (progress, got, label)
    view = app._task_view({"id": "t", "kind": "image", "status": "processing", "progress": 62, "started_at": 100.0, "updated_at": 110})
    assert view["stage"] == "rendering" and view["progress_mode"] == "observed_phases" and view["progress_at"] == 110
    done = app._task_view({"id": "t", "kind": "image", "status": "completed", "progress": 100})
    assert done["stage"] == "completed" and "已生成并保存" in done["stage_label"]
    failed = app._task_view({"id": "t", "kind": "video", "status": "failed", "progress": 40})
    assert failed["stage"] == "failed" and failed["stage_label"] == "生成失败"
    print("PASS: multi-image image prompt legend/fidelity/all-participate, single-image wording unchanged, video omni multi-image intact")
    print("PASS: observed task stages/labels monotonic mapping and _task_view metadata (no real generation)")
