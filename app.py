"""muse2api — 把 Muse(muse.ai) 网页免费账号的对话/生图/生视频额度反代成 API。

OpenAI 兼容:
  POST /v1/chat/completions          （文本 / 代码对话，支持 stream，可接 Codex）
  POST /v1/images/generations
  POST /v1/videos  +  GET /v1/videos/{task_id}
  GET  /v1/models
  GET  /v1/media/{name}

管理（前端账号池管理页面在 GET /）:
  GET    /admin/status
  GET    /admin/accounts
  POST   /admin/accounts            （单条 / 批量文本 / 批量数组）
  PATCH  /admin/accounts/{id}       （改标签、启用/禁用）
  DELETE /admin/accounts/{id}
  POST   /admin/accounts/{id}/test  （真实打开 muse.ai 验证会话是否有效）
  POST   /admin/accounts/{id}/relogin
  GET    /admin/tasks               （任务记录）
  DELETE /admin/tasks/{id}  |  POST /admin/tasks/clear
  GET    /admin/media  |  POST /admin/media/delete  |  DELETE /admin/media/{name}
  GET    /admin/extension           （浏览器扩展 zip，用来取 cookie）
  GET    /admin/cookie-helper       （命令行取 cookie 脚本，进阶）
"""
from __future__ import annotations

from typing import Any

import asyncio
import copy
from contextlib import contextmanager, nullcontext
import base64
import collections
import binascii
import io
import hashlib
import json
import logging
import math
import os
import secrets
import subprocess
import tempfile
import re
import queue
import threading
import time
import uuid
import zipfile

from fastapi import Body, Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import (FileResponse, HTMLResponse, JSONResponse,
                               Response, StreamingResponse)
from pydantic import model_validator, BaseModel, Field, SecretStr, field_validator

from config import API_KEY_FROM_ENV, CFG
from engine import (ESSENTIAL_COOKIES, MAX_REFERENCE_IMAGE_BYTES,
                    MAX_REFERENCE_IMAGES, MAX_REFERENCE_TOTAL_BYTES,
                    REFERENCE_MIME_EXT, MuseAttachmentRejectedError, MuseAuthError,
                    MuseEngine, MuseGenerationError,
                    MuseModelRefusalError, RefImageSafetyError, reference_kind)
from engine import MuseDeliveryError, MuseProxyError, MuseQuotaExhaustedError, MuseServiceBusyError, MuseSessionUnavailable
import shutil
from store import (
    EPHEMERAL_AUTH_COOKIES,
    Store,
    account_expiry,
    clean_auth_cookies,
    min_expiry,
    needs_one_tap_renewal,
)
from generation_timing import QueuePolicy, QueueSettings, TaskTiming
from proxy import (HTTPProxyRelay, format_proxy_setting, normalize_server, parse_proxy_setting,
                   request_proxy_context, split_proxy_url)
from thumbnails import (VIDEO_FORMATS, ThumbnailUnavailable, clear_thumbnail,
                        source_version, video_thumbnail)

import sys
log = logging.getLogger("muse2api")

# Muse media-backend outages ("视频服务过载（503）") are retried; see _run_generation_locked.
BUSY_RETRIES = max(0, int(os.environ.get("MUSE2API_BUSY_RETRIES", "3")))
QUOTA_RETRIES = max(1, int(os.environ.get("MUSE2API_QUOTA_RETRIES", "4")))
DELIVERY_RETRIES = max(0, int(os.environ.get("MUSE2API_DELIVERY_RETRIES", "1")))
BUSY_RETRY_DELAY = max(0.0, float(os.environ.get("MUSE2API_BUSY_RETRY_DELAY", "20")))
BUSY_RETRY_MIN_REMAINING = max(0.0, float(os.environ.get("MUSE2API_BUSY_RETRY_MIN_REMAINING", "180")))
# While muse.ai is overloaded a failed video turn costs 6-7 minutes before it says so.
# For a while after any overload reply, video tasks run on two accounts at once and the
# first finished video wins; the other attempt is cancelled.
VIDEO_HEDGE = os.environ.get("MUSE2API_VIDEO_HEDGE", "1") != "0"
VIDEO_HEDGE_WINDOW = max(0.0, float(os.environ.get("MUSE2API_VIDEO_HEDGE_WINDOW", "1200")))
VIDEO_HEDGE_LEASE_TIMEOUT = max(0.1, float(os.environ.get("MUSE2API_VIDEO_HEDGE_LEASE_TIMEOUT", "5")))
_OVERLOAD_LOCK = threading.Lock()
_last_overload = 0.0


def _note_overload():
    global _last_overload
    with _OVERLOAD_LOCK:
        _last_overload = time.monotonic()


def _overload_recent() -> bool:
    with _OVERLOAD_LOCK:
        return _last_overload > 0 and time.monotonic() - _last_overload <= VIDEO_HEDGE_WINDOW


def _seed_overload_from_tasks(tasks, now: float | None = None):
    """After a restart, remember an outage that recent tasks already ran into."""
    global _last_overload
    now = time.time() if now is None else now
    newest = 0.0
    for task in tasks:
        text = f"{task.get('error') or ''} {task.get('last_error') or ''}"
        if "媒体服务暂时不可用" not in text:
            continue
        try:
            newest = max(newest, float(task.get("updated_at") or 0))
        except (TypeError, ValueError):
            continue
    age = now - newest
    if newest and 0 <= age <= VIDEO_HEDGE_WINDOW:
        with _OVERLOAD_LOCK:
            _last_overload = max(_last_overload, time.monotonic() - age)
        return True
    return False


class MuseCancelledError(MuseGenerationError):
    """The parallel attempt was stopped because the other one already delivered."""
log.setLevel(logging.INFO)
if not log.handlers:
    _h = logging.StreamHandler(sys.stdout)
    _h.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s"))
    log.addHandler(_h)

CFG.ensure_dirs()
app = FastAPI(title="muse2api", version="1.6.12")

# Cookie 助手脚本从 muse.ai 页面发起导入请求，需要放行该来源；
# 浏览器扩展从 chrome-extension:// 发起，也一并放行。
#
# 这里直接放行所有来源：本服务用 Bearer Key 鉴权、不依赖 Cookie，
# 放行来源不会带来越权风险；反之如果把来源限死，浏览器端的智能体
# （Open WebUI / LobeChat / 各种 Web 客户端）会被 CORS 拦住用不了。
_origins = [o.strip() for o in (CFG.cors_origins or "").split(",") if o.strip()]
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

app.add_middleware(CORSMiddleware,
                   allow_origins=["*"],
                   allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                   allow_headers=["*"],
                   expose_headers=["*"],
                   max_age=600)

store = Store(CFG)
engine = MuseEngine(CFG)
engine.proxy_resolver = lambda aid: (store.get_account(aid) or {}).get("proxy")


class ConcurrencyLock:
    """多账号并发调度锁。
    由 CFG.max_concurrency 限制最大并发槽位；
    同时提供与标准 Lock 兼容的 acquire / release / locked 接口，
    确保向下兼容历史单锁断言与管理端操作。"""
    def __init__(self, limit: int = 2):
        self.limit = max(1, limit)
        self._sem = threading.Semaphore(self.limit)
        self._count_lock = threading.Lock()
        self._active_count = 0

    def acquire(self, blocking: bool = True, timeout: float | None = -1) -> bool:
        if timeout is None:
            timeout = -1
        if timeout < 0:
            ok = self._sem.acquire(blocking=blocking)
        else:
            ok = self._sem.acquire(blocking=blocking, timeout=timeout)
        if ok:
            with self._count_lock:
                self._active_count += 1
        return ok

    def release(self):
        with self._count_lock:
            if self._active_count > 0:
                self._active_count -= 1
        self._sem.release()

    def locked(self) -> bool:
        with self._count_lock:
            return self._active_count > 0

    def __enter__(self):
        self.acquire()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        self.release()


class AccountPoolManager:
    """账号并发冲突管理器：确保同一账号不会同时被两个并发任务操作，多账号则并行执行。"""
    def __init__(self, store_instance):
        self.store = store_instance
        self.busy_accounts: set[str] = set()
        self.cond = threading.Condition()

    def acquire(self, account_id: str | None = None, preferred_id: str | None = None,
                rotate: bool = True, force_rotate: bool = False,
                timeout: float | None = 60.0, record_use: bool = True,
                kind: str | None = None, extra_exclude: set[str] | None = None,
                avoid_proxies: set[str] | None = None) -> dict:
        deadline = None if timeout is None else time.monotonic() + timeout
        extra = set(extra_exclude or ())
        with self.cond:
            while True:
                remaining = None if deadline is None else deadline - time.monotonic()
                if remaining is not None and remaining <= 0:
                    raise MuseGenerationError("等待空闲账号超时，当前所有账号均处于繁忙中")

                if account_id:
                    acc = self.store.get_account(account_id)
                    if not acc or not acc.get("enabled", True):
                        raise MuseAuthError(f"指定账号 {account_id} 不存在或已禁用")
                    if kind == "video" and self.store.is_video_cooling(acc):
                        raise MuseQuotaExhaustedError("指定账号的视频处于冷却中，请稍后再试")
                    if account_id not in self.busy_accounts:
                        self.busy_accounts.add(account_id)
                        return acc
                else:
                    excl = self.busy_accounts | extra
                    pref = preferred_id if preferred_id not in excl else None
                    pick_kw = dict(
                        preferred_id=pref,
                        rotate=rotate,
                        force_rotate=force_rotate,
                        exclude_ids=excl,
                        record_use=record_use,
                    )
                    if kind is not None:
                        pick_kw["kind"] = kind
                    if avoid_proxies:
                        pick_kw["avoid_proxies"] = avoid_proxies
                    acc = self.store.pick_account(**pick_kw)
                    if acc:
                        self.busy_accounts.add(acc["id"])
                        return acc

                live = [a for a in self.store.accounts if a.get("enabled", True) and a.get("cookies")]
                if not live:
                    raise MuseAuthError("没有可用账号，请先在管理页面导入 cookie")
                # Busy leases may free up; IDs excluded for this attempt never will.
                if not account_id and extra and all(a["id"] in extra for a in live):
                    raise MuseGenerationError("本次任务没有其他可用账号")
                if not account_id and kind == "video" and not self.store.has_non_cooling_video_account(extra):
                    earliest = self.store.earliest_video_cooldown(extra)
                    if earliest and earliest > int(time.time()):
                        now_s = int(time.time())
                        left = max(60, earliest - now_s)
                        wake = self.store.format_cooldown_wake(earliest, now_s)
                        if left >= 86400:
                            days = round(left / 86400, 1)
                            span = f"约 {days} 天后"
                        elif left >= 3600:
                            hrs = round(left / 3600, 1)
                            span = f"约 {hrs} 小时后"
                        else:
                            mins = max(1, int(left / 60))
                            span = f"约 {mins} 分钟后"
                        raise MuseQuotaExhaustedError(
                            f"当前可用账号的视频额度均在冷却中，最早{span}（{wake}）可重试，实际额度以 Muse 为准"
                        )
                    raise MuseQuotaExhaustedError("暂无未冷却的可用视频账号，请稍后再试或导入新账号")

                self.cond.wait(timeout=0.5 if remaining is None else min(remaining, 0.5))

    def release(self, account_id: str | None):
        if not account_id:
            return
        with self.cond:
            self.busy_accounts.discard(account_id)
            self.cond.notify_all()


GEN_LOCK = ConcurrencyLock(limit=CFG.max_concurrency)
ACCOUNT_POOL = AccountPoolManager(store)
IMAGE_TASK_LOCK = threading.Lock()
QUEUE_POLICY = QueuePolicy(os.path.join(CFG.data_dir, "generation-queue.json"))
BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _bind_account_proxy(account: dict):
    """Pin the selected account's route for the whole operation, including retries."""
    if hasattr(engine, "_ensure_local"):
        engine._ensure_local().proxy_snapshot = copy.deepcopy(account.get("proxy")) or None


def _clear_account_proxy():
    if hasattr(engine, "_ensure_local"):
        local = engine._ensure_local()
        if hasattr(local, "proxy_snapshot"):
            del local.proxy_snapshot


def _account_proxy(account: dict):
    if hasattr(engine, "_ensure_local"):
        local = engine._ensure_local()
        if hasattr(local, "proxy_snapshot"):
            return local.proxy_snapshot
    return account.get("proxy")


@contextmanager
def _account_operation(aid: str):
    """Maintenance and settings share the same account lease as generation."""
    with ACCOUNT_POOL.cond:
        account = store.get_account(aid)
        if not account:
            raise HTTPException(404, "账号不存在")
        if aid in ACCOUNT_POOL.busy_accounts:
            raise HTTPException(409, "账号正在执行任务或检测，请稍后再试")
        ACCOUNT_POOL.busy_accounts.add(aid)
        account = copy.deepcopy(account)
    try:
        _bind_account_proxy(account)
        yield account
    finally:
        try:
            engine.close_current_page()
        finally:
            _clear_account_proxy()
            ACCOUNT_POOL.release(aid)


# ------------------------- OpenAI 风格的错误响应 -------------------------
# 各类智能体基本都按 OpenAI 的 {"error": {"message": ...}} 取错误信息；
# FastAPI 默认返回的是 {"detail": ...}，客户端会读不到原因、只显示"未知错误"。
# 所以 /v1/* 统一转成 OpenAI 格式，管理接口保持原样（前端依赖 detail）。
def _err_type(status: int) -> str:
    if status == 404:
        return "not_found_error"
    if status == 429:
        return "rate_limit_error"
    if status >= 500:
        return "server_error"
    return "invalid_request_error"


@app.exception_handler(HTTPException)
async def _http_exc(request: Request, exc: HTTPException):
    if request.url.path.startswith("/v1/"):
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"message": str(exc.detail),
                               "type": _err_type(exc.status_code),
                               "param": None, "code": exc.status_code}},
            headers=getattr(exc, "headers", None))
    return JSONResponse(status_code=exc.status_code,
                        content={"detail": exc.detail},
                        headers=getattr(exc, "headers", None))


@app.exception_handler(RequestValidationError)
async def _validation_exc(request: Request, exc: RequestValidationError):
    # Never echo user-supplied proxy credentials in validation errors.
    errors = [{k: v for k, v in error.items() if k not in ("input", "ctx")}
              for error in exc.errors()]
    if request.url.path.startswith("/v1/"):
        return JSONResponse(status_code=422, content={"error": {
            "message": "请求参数校验失败：" + str(errors)[:400],
            "type": "invalid_request_error", "param": None, "code": 422}})
    return JSONResponse(status_code=422, content={"detail": errors})

MODELS = [
    {"id": "muse-spark", "object": "model", "owned_by": "muse",
     "description": "Muse Spark —— 文本 / 代码对话（网页免费额度，支持流式）"},
    {"id": "muse-image", "object": "model", "owned_by": "muse",
     "description": "Muse Image —— 文生图 / 图像编辑（网页免费额度）"},
    {"id": "muse-video", "object": "model", "owned_by": "muse",
     "description": "Muse Video —— 文生视频 / 图生视频（网页免费额度）"},
    # Meta 2026-12-16 发布的新一代模型（官方 API 名）。网页按 agent 自动路由，
    # 这两个名字与 muse-image / muse-video 走同一条网页通道，方便按官方模型名配置的客户端直接用。
    {"id": "muse-image-2.0", "object": "model", "owned_by": "muse",
     "description": "Muse Image 2 —— 文生图 / 多图参考编辑，文字渲染更好（网页自动路由，等同 muse-image）"},
    {"id": "muse-video-2.0", "object": "model", "owned_by": "muse",
     "description": "Muse Video 2 —— 4–30 秒、6 种画幅、原生音画同步，支持视频编辑 / 续拍（网页自动路由，等同 muse-video）"},
]

# 下游（Codex / Cline / 各种客户端）习惯按 OpenAI、Anthropic 的名字传模型，
# 这里统一映射到 muse 的真实能力上。
#
# 说明：muse.ai 网页是自动路由的 agent，对外**没有可枚举的模型清单**，
# 能稳定调用的就是三条真实能力 —— Muse Spark（语言/代码）、
# Muse Image（生图）、Muse Video（生视频）。别名只是让下游不用改配置。
MODEL_ALIASES = {
    # ---- 文本 / 代码 → muse-spark ----
    "muse-text": "muse-spark", "muse-chat": "muse-spark", "muse-llm": "muse-spark",
    "koda": "muse-spark",
    "gpt-3.5-turbo": "muse-spark", "gpt-4": "muse-spark", "gpt-4-turbo": "muse-spark",
    "gpt-4o": "muse-spark", "gpt-4o-mini": "muse-spark", "gpt-4.1": "muse-spark",
    "gpt-4.1-mini": "muse-spark", "gpt-5": "muse-spark", "gpt-5-codex": "muse-spark",
    "o1": "muse-spark", "o1-mini": "muse-spark", "o3": "muse-spark",
    "o3-mini": "muse-spark", "o4-mini": "muse-spark",
    "codex": "muse-spark", "codex-mini-latest": "muse-spark",
    "claude-3-5-sonnet": "muse-spark", "claude-3-5-sonnet-latest": "muse-spark",
    "claude-3-7-sonnet": "muse-spark", "claude-sonnet-4": "muse-spark",
    "claude-opus-4": "muse-spark", "claude-3-opus": "muse-spark",
    "claude-3-haiku": "muse-spark",
    "deepseek-chat": "muse-spark", "deepseek-coder": "muse-spark",
    "deepseek-reasoner": "muse-spark", "qwen-coder": "muse-spark",
    "gemini-2.5-pro": "muse-spark", "gemini-2.5-flash": "muse-spark",
    # ---- 生图 → muse-image ----
    "muse-img": "muse-image", "dall-e": "muse-image", "dall-e-3": "muse-image",
    "gpt-image-1": "muse-image", "flux": "muse-image", "midjourney": "muse-image",
    "muse-image-2": "muse-image", "muse-image-2.0": "muse-image", "muse-image2": "muse-image",
    # ---- 生视频 → muse-video ----
    "muse-vid": "muse-video", "muse-videos": "muse-video",
    "muse-video-2": "muse-video", "muse-video-2.0": "muse-video", "muse-video2": "muse-video",
    "sora": "muse-video", "sora-2": "muse-video", "veo": "muse-video",
    "veo-3": "muse-video", "kling": "muse-video", "runway": "muse-video",
}


def resolve_model(name: str | None, default: str = "muse-image") -> str:
    n = (name or "").strip().lower()
    return MODEL_ALIASES.get(n, n or default)


# ------------------------- 鉴权 -------------------------
def auth(authorization: str | None = Header(default=None),
         x_api_key: str | None = Header(default=None, alias="x-api-key")):
    if not CFG.api_key:
        return True
    token = ""
    if x_api_key and x_api_key.strip():
        token = x_api_key.strip()
    elif authorization and authorization.lower().startswith("bearer "):
        parts = authorization.split(None, 1)
        token = parts[1].strip() if len(parts) > 1 else ""
    if not token or token != CFG.api_key:
        raise HTTPException(401, "API key 无效或缺失 (需提供 x-api-key 或 Authorization: Bearer)")
    return True


# ------------------------- 请求模型 -------------------------

def _persist_session_cookies(acc_id: str, cookies: dict, cookies_exp: dict | None) -> None:
    """Merge cookies rotated by muse.ai into storage without confirming the session."""
    acc = store.get_account(acc_id)
    if not acc or not cookies:
        return
    merged_raw = {**(acc.get("cookies") or {}), **{k: v for k, v in cookies.items() if v}}
    exps_raw = {**(acc.get("cookies_exp") or {}),
                **{k: v for k, v in (cookies_exp or {}).items() if v}}
    merged, exps = clean_auth_cookies(merged_raw, exps_raw)
    if merged == (acc.get("cookies") or {}) and exps == (acc.get("cookies_exp") or {}):
        return
    # synced_at / last_keepalive mean "session confirmed"; rotation alone does not.
    store.update_account(acc_id, cookies=merged, cookies_exp=exps)


engine.cookie_sink = _persist_session_cookies


def _renew_and_persist(acc_id: str, wake_vm: bool = True, force: bool = False) -> dict | None:
    """调用双层静默续签（One-Tap 30d 免密续签 + /api/session 48h VM 续签）并写回 store。
    近期（10分钟内）已续签、状态正常且无需 One-Tap 续签的账号直接复用。"""
    acc = store.get_account(acc_id)
    if not acc or not acc.get("cookies"):
        return acc
    now = time.time()
    last_sync = max(
        int(acc.get("synced_at") or 0),
        int(acc.get("last_keepalive") or 0),
        int(engine._last_http_renew.get(acc_id, 0)),
    )
    if (not force and acc.get("ok") is True and (now - last_sync) < 600
            and not needs_one_tap_renewal(acc["cookies"], acc.get("cookies_exp"), now)):
        engine._last_http_renew[acc_id] = last_sync
        return acc
    try:
        res = engine.renew_session_http(acc["cookies"], acc.get("cookies_exp"), wake_vm=wake_vm,
                                        **({"proxy": _account_proxy(acc)} if _account_proxy(acc) else {}))
        engine._last_http_renew[acc_id] = now
        if res.get("cookies"):
            store.update_account(acc_id, cookies=res["cookies"],
                                 cookies_exp=res.get("cookies_exp"),
                                 ok=True if res.get("ok") else acc.get("ok"),
                                 synced_at=int(now))
            ot_tag = " · 免密续签30天" if res.get("one_tap_renewed") else ""
            store.touch_keepalive(acc_id, True, f"会话正常{ot_tag} (VM: {res.get('vm_state') or 'RUNNING'})")
    except MuseAuthError as exc:
        store.mark(acc_id, False, str(exc))
        raise
    except MuseProxyError:
        raise
    except MuseSessionUnavailable as exc:
        _persist_session_cookies(acc_id, exc.cookies, exc.cookies_exp)
        # The page load right after must not renew again with the pre-rotation cookie.
        engine._last_http_renew[acc_id] = now
        log.warning("HTTP 预续签账号 %s 未分配工作区%s: %s", acc_id,
                    "（已保存轮换后的 cookie）" if exc.rotated else "", exc)
    except Exception as exc:
        log.warning("HTTP 预续签账号 %s 异常: %s", acc_id, exc)
    return store.get_account(acc_id)


def safe_chat_stream(cookies: dict, prompt: str, expires: dict | None,
                     timeout: int, account_id: str | None,
                     reference_images: list[str] | None = None):
    """Acquire a generation slot before the account lease; release both after cleanup."""
    import queue
    q = queue.Queue(maxsize=100)
    stop_event = threading.Event()

    def worker():
        cur_id = account_id
        cur_cookies = cookies
        cur_exp = expires
        last_exc = None
        leased_id = None
        slot_acquired = False
        try:
            slot_acquired = GEN_LOCK.acquire(timeout=timeout)
            if not slot_acquired:
                q.put(("error", MuseGenerationError("等待对话并发槽位超时")))
                return
            for attempt in range(2):
                if stop_event.is_set():
                    return
                if attempt > 0:
                    if leased_id:
                        ACCOUNT_POOL.release(leased_id)
                        leased_id = None
                    try:
                        alt = ACCOUNT_POOL.acquire(rotate=True, force_rotate=True, timeout=timeout)
                    except Exception:
                        break
                    if not alt or alt["id"] == cur_id:
                        if alt:
                            leased_id = alt["id"]
                        break
                    cur_id = alt["id"]
                    leased_id = cur_id
                    cur_cookies = alt["cookies"]
                    cur_exp = alt.get("cookies_exp")
                    log.info("【对话自动切号】切换到备用账号 %s (%s) 重试...", alt.get("label"), cur_id)
                elif cur_id:
                    ACCOUNT_POOL.acquire(account_id=cur_id, timeout=timeout)
                    leased_id = cur_id

                yielded = False
                try:
                    if cur_id:
                        _bind_account_proxy(store.get_account(cur_id) or {})
                        refreshed = _renew_and_persist(cur_id, wake_vm=True, force=(attempt > 0))
                        if refreshed:
                            cur_cookies = refreshed["cookies"]
                            cur_exp = refreshed.get("cookies_exp")
                    if stop_event.is_set():
                        return
                    engine.start()
                    for chunk in engine.chat_stream(
                        cur_cookies, prompt, cur_exp, timeout,
                        account_id=cur_id, stop_event=stop_event,
                        reference_images=reference_images
                    ):
                        yielded = True
                        q.put(("data", chunk))
                        if stop_event.is_set():
                            return
                    if cur_id:
                        store.mark(cur_id, True, "")
                        _sync_cookies(cur_id)
                    return
                except MuseAuthError as exc:
                    last_exc = exc
                    if cur_id:
                        store.mark(cur_id, False, str(exc))
                    engine.close_current_page()
                    if yielded:
                        break
                except Exception as exc:
                    last_exc = exc
                    try:
                        engine.reset_thread()
                    except Exception:
                        pass
                    if yielded:
                        break
            if last_exc is not None:
                q.put(("error", last_exc))
        except Exception as exc:
            q.put(("error", exc))
        finally:
            try:
                if leased_id:
                    ACCOUNT_POOL.release(leased_id)
                engine.close_current_page()
            except Exception as exc:
                log.warning("对话清理失败: %s", type(exc).__name__)
            finally:
                try:
                    _clear_account_proxy()
                finally:
                    if slot_acquired:
                        GEN_LOCK.release()
                    q.put(("done", None))

    threading.Thread(target=worker, daemon=True).start()

    try:
        while True:
            kind, val = q.get()
            if kind == "data":
                yield val
            elif kind == "error":
                raise val
            else:
                break
    finally:
        stop_event.set()


class ImageRequest(BaseModel):
    prompt: str
    model: str = "muse-image"
    # Number of images to generate for this request (1..8). Each image is a separate paid/upstream
    # generation; the batch is processed one-by-one through the existing account pool/GEN_LOCK.
    n: int = Field(default=1, ge=1, le=8)
    size: str | None = None
    # Explicit output pixels/quality tier, independent from the aspect ratio in `size`:
    #   2K | 3K | 4K ... = long edge 2048 | 3072 | 4096 ... px (even/multiple-of-8 target)
    #   "WIDTHxHEIGHT" = exact pixels; "original" = keep the reference's exact pixels
    # Omitted -> legacy behaviour of `size` above (backward compatible for existing clients).
    resolution: str | None = None
    aspect_ratio: str | None = None
    response_format: str = "url"      # url | b64_json
    timeout: int | None = Field(default=None, ge=1, le=600)
    extra: str | None = None
    image: Any = None
    images: list | None = None
    videos: list | None = None
    audios: list | None = None
    files: list | None = None
    reference_image: str | None = None
    async_: bool = Field(False, alias="async")
    # Image-to-image only: keep the fork's default clean-output clause (strip reference watermark/text).
    # Set false when the user explicitly wants copy/typography in the generated poster.
    clean_output: bool = True


class VideoRequest(BaseModel):
    prompt: str
    model: str = "muse-video"
    duration: int | None = None
    seconds: int | None = None
    # edit：按要求修改参考视频（不续拍）；extend：接着参考视频结尾往下拍；不填按描述自动判断
    video_mode: str | None = None
    size: str | None = None
    aspect_ratio: str | None = None
    resolution: str | None = None
    timeout: int | None = None
    extra: str | None = None
    image: Any = None
    images: list | None = None
    videos: list | None = None
    audios: list | None = None
    files: list | None = None
    image_url: Any = None
    reference_image: str | None = None
    # Optional ordered display names for the actual references (same order as images[], then videos[]/audios[]/files[]).
    # The desktop canvas sends its readable @filename mentions here so the upstream prompt can state "@Image1 = 灭霸.png".
    # External OpenAI-compatible callers may omit it; unknown fields would otherwise be dropped by Pydantic.
    reference_labels: list | None = None


class ChatMessage(BaseModel):
    role: str
    content: str | list | None = None
    name: str | None = None
    tool_call_id: str | None = None
    tool_calls: list | None = None


class ChatRequest(BaseModel):
    """OpenAI Chat Completions 请求。

    对第三方客户端要尽量宽松：不认识字段一律忽略（Pydantic 默认行为），
    只挑我们真正用得上的读 —— 否则各种智能体各传各的参数就会 422。
    """
    model: str = "muse-spark"
    messages: list[ChatMessage] = []
    stream: bool = False
    temperature: float | None = None
    max_tokens: int | None = None
    timeout: int | None = None
    prompt: str | None = None       # 兼容把 prompt 直接放顶层的客户端
    # 下面这些声明出来只是为了「能读到」，muse.ai 端不做对应处理
    tools: list | None = None
    tool_choice: object | None = None
    response_format: object | None = None
    stream_options: object | None = None


class ResponsesRequest(BaseModel):
    """OpenAI Responses API（新版 Codex 默认走这个）。"""
    model: str = "muse-spark"
    input: str | list | None = None
    instructions: str | None = None
    stream: bool = False
    max_output_tokens: int | None = None
    timeout: int | None = None
    tools: list | None = None
    store: bool | None = None


class AccountProxy(BaseModel):
    server: str
    username: str = ""
    password: SecretStr | None = None

    @model_validator(mode="before")
    @classmethod
    def parse_proxy_url(cls, value):
        return split_proxy_url(value) if isinstance(value, dict) else value

    @field_validator("server")
    @classmethod
    def validate_server(cls, value):
        return normalize_server(value)

    @field_validator("username")
    @classmethod
    def validate_username(cls, value):
        if ":" in value or any(ord(c) < 32 for c in value):
            raise ValueError("Proxy username cannot contain a colon or control characters")
        try:
            value.encode("latin-1")
        except UnicodeError:
            raise ValueError("Proxy credentials must use Latin-1 characters") from None
        return value

    @field_validator("password")
    @classmethod
    def validate_password(cls, value):
        if value is not None:
            try:
                value.get_secret_value().encode("latin-1")
            except UnicodeError:
                raise ValueError("Proxy credentials must use Latin-1 characters") from None
        return value

    def configuration(self, previous=None):
        previous = previous or {}
        password = self.password.get_secret_value() if self.password is not None else None
        if password is None:
            if previous.get("server") == self.server and previous.get("username", "") == self.username:
                password = previous.get("password", "")
            elif self.username:
                raise HTTPException(400, "Enter the proxy password when changing its server or username")
            else:
                password = ""
        return {"server": self.server, "username": self.username, "password": password}


class AccountRequest(BaseModel):
    label: str = ""
    cookies: dict[str, str] = Field(default_factory=dict)
    cookie_header: str | None = None
    batch: str | None = None          # 多行文本，每行一个账号
    expires: dict[str, int] = Field(default_factory=dict)   # cookie 名 -> 过期时间戳
    proxy: AccountProxy | None = None


class AccountPatch(BaseModel):
    label: str | None = None
    enabled: bool | None = None
    proxy: AccountProxy | None = None


class ProxyTestRequest(BaseModel):
    proxy: AccountProxy


class UserProxyRequest(BaseModel):
    """全局用户代理设置；server 留空表示关闭并直连，可带协议或直接填 host:port。"""
    server: str = ""
    username: str = ""
    password: SecretStr | None = None


# ------------------------- 提示词构造 -------------------------
def _image_value(value: Any) -> str | None:
    if isinstance(value, str):
        return value.strip() or None
    if isinstance(value, dict):
        candidate = (value.get("image_url") or value.get("video_url") or value.get("audio_url")
                     or value.get("file_url") or value.get("url") or value.get("b64_json")
                     or value.get("data"))
        if isinstance(candidate, dict):
            candidate = candidate.get("url")
        return candidate.strip() if isinstance(candidate, str) and candidate.strip() else None
    return None


def _reference_list(images: list | None, legacy: list[Any], field: str,
                    extra: dict[str, list | None] | None = None) -> list[str]:
    """Validate ordered references and make legacy precedence explicit.

    顺序：images（或旧版单图字段）在前，其后依次是 videos / audios / files。
    images 本身也可以混放视频、音频与文档，类型在预处理时按 MIME/文件头识别。
    """
    primary = next((ref for value in legacy if (ref := _image_value(value))), None)
    if primary and images:
        raise HTTPException(400, f"{field} 不能与旧版单图字段同时使用")
    groups: list[tuple[str, list]] = []
    if primary:
        groups.append((field, [primary]))
    elif images is not None:
        groups.append((field, images))
    for name, values in (extra or {}).items():
        if values is not None:
            if not isinstance(values, list):
                raise HTTPException(400, f"{name} 必须是数组")
            groups.append((name, values))
    total = sum(len(values) for _, values in groups)
    if total > MAX_REFERENCE_IMAGES:
        raise HTTPException(400, f"参考素材最多 {MAX_REFERENCE_IMAGES} 个（当前 {total} 个）")
    refs = []
    for name, values in groups:
        for index, value in enumerate(values):
            ref = _image_value(value)
            if not ref:
                raise HTTPException(400, f"{name}[{index}] 不是有效素材引用")
            refs.append(ref)
    return refs


def _extra_media(req) -> dict[str, list | None]:
    return {"videos": req.videos, "audios": req.audios, "files": req.files}


def _image_references(req: ImageRequest) -> list[str]:
    return _reference_list(req.images, [req.reference_image, req.image], "images",
                           _extra_media(req))


def _video_references(req: VideoRequest) -> list[str]:
    return _reference_list(
        req.images, [req.reference_image, req.image_url, req.image], "images",
        _extra_media(req))


def _reference_kinds(prepared: list[str]) -> list[str]:
    """预处理后的 data URL -> image/video/audio/document 列表（保持顺序）。"""
    return [reference_kind(ref[5:].split(";", 1)[0]) for ref in prepared]


_KIND_LABELS = {"image": ("张", "图片"), "video": ("段", "视频"),
                "audio": ("段", "音频"), "document": ("份", "文档")}


def _describe_kinds(kinds: list[str]) -> str:
    counts = collections.Counter(kinds)
    return "、".join(f"{counts[k]} {_KIND_LABELS[k][0]}{_KIND_LABELS[k][1]}"
                    for k in ("image", "video", "audio", "document") if counts[k])


# 工作台提示词用 [图N] / [视频N] / [音频N] 指代素材，按同类顺序编号（与上传顺序一致）。
# muse 不认识这些标记，所以把「标记 -> 第几个附件」写进提示词。
_KIND_TOKENS = {"image": "图", "video": "视频", "audio": "音频", "document": "文档"}
# Muse Video 2 / Image 2 官方写法：@Image1 / @Video1 / @Audio1（按类型、按上传顺序编号）
_KIND_TAGS = {"image": "Image", "video": "Video", "audio": "Audio"}
_REFERENCE_TOKEN = re.compile(r"\[(?:图|视频|音频|文档)\d+\]|@(?:Image|Video|Audio)\d+", re.I)


def _clean_reference_labels(labels: list | None, count: int) -> list[str]:
    """One safe display alias per prepared reference, in upload order. Never raises on external input."""
    out: list[str] = []
    source = labels if isinstance(labels, (list, tuple)) else ()
    for i in range(count):
        raw = source[i] if i < len(source) and isinstance(source[i], str) else ""
        text = re.sub(r"[\x00-\x1f\x7f]+", " ", raw).strip().lstrip("@").strip()
        out.append(text[:80])
    return out


def _reference_legend(kinds: list[str], labels: list | None = None) -> str:
    seen: collections.Counter = collections.Counter()
    aliases = _clean_reference_labels(labels, len(kinds))
    parts = []
    for index, kind in enumerate(kinds, 1):
        seen[kind] += 1
        tag = _KIND_TAGS.get(kind)
        label = f"[{_KIND_TOKENS[kind]}{seen[kind]}]" + (f" / @{tag}{seen[kind]}" if tag else "")
        alias = f"（用户原文引用名：{aliases[index - 1]}）" if aliases[index - 1] else ""
        parts.append(f"{label}{alias} 是第 {index} 个附件（{_KIND_LABELS[kind][1]}）")
    return "附件对照：" + "，".join(parts)


# ------------------------- 图像输出尺寸：可验证的落地实现 -------------------------
# Muse 网页只接受自然语言指令，没有可编程的 width/height 参数。仅靠“9:16/原图”几个字，
# 上游会按自己的默认值出图（实测参考图 1280×1706 竖图，选了「自动跟随原图」却输出 1464×625 横图）。
# 因此这里做两层保障：1) 把明确的目标尺寸写进提示词引导构图；2) 出图后用内置 ffmpeg 等比放大到
# 覆盖目标画布再居中裁切到精确像素尺寸。auto 的目标就是参考图原始宽高；固定比例有确定像素目标。
_IMAGE_KEEP_SIZE_VALUES = frozenset({
    "auto", "keep", "original", "reference", "ref", "source", "same", "follow",
    "原图", "跟随原图", "保持原图", "保持参考图尺寸",
})
_IMAGE_RATIO_OUTPUT = {
    "1:1": (1024, 1024, "1:1 正方形"),
    "16:9": (1280, 720, "16:9 宽屏横图"),
    "9:16": (720, 1280, "9:16 竖屏竖图"),
    "4:3": (1280, 960, "4:3 横图"),
    "3:4": (960, 1280, "3:4 竖图"),
}
_IMAGE_RATIO_WORDS = (
    ("9:16", ("9:16", "9/16", "portrait", "竖屏", "720x1280", "1080x1920")),
    ("16:9", ("16:9", "16/9", "landscape", "横屏", "1280x720", "1920x1080")),
    ("1:1", ("1:1", "square", "正方形", "1024x1024", "1080x1080")),
    ("4:3", ("4:3", "4/3", "1440x1080")),
    ("3:4", ("3:4", "3/4", "1080x1440")),
)
_IMAGE_MIN_OUTPUT_SIDE = 16
_IMAGE_MAX_OUTPUT_SIDE = 8192
# Resolution tiers are defined by the target's LONG EDGE, not by file size:
# 2K=2048px, 3K=3072px, 4K=4096px (the short edge follows the chosen aspect ratio).
_IMAGE_RESOLUTION_LONG_EDGE = {f"{n}k": n * 1024 for n in range(1, 9)}


def _image_resolution_token(text: str | None) -> tuple[str, int] | None:
    low = (text or "").strip().lower()
    m = re.fullmatch(r"([1-8])\s*k", low)
    if not m:
        return None
    key = f"{m.group(1)}k"
    return key, _IMAGE_RESOLUTION_LONG_EDGE[key]


def _image_tier_dimensions(long_edge: int, ratio_w: int, ratio_h: int) -> tuple[int, int]:
    """Fit ratio_w:ratio_h into the requested long edge, snapping the short edge to a multiple of 8."""
    if ratio_w >= ratio_h:
        width = int(long_edge)
        height = max(_IMAGE_MIN_OUTPUT_SIDE, int(round(long_edge * ratio_h / ratio_w / 8.0)) * 8)
    else:
        height = int(long_edge)
        width = max(_IMAGE_MIN_OUTPUT_SIDE, int(round(long_edge * ratio_w / ratio_h / 8.0)) * 8)
    return width, height


def _as_bool(value: Any, default: bool = True) -> bool:
    """multipart 表单值是字符串，JSON 值是布尔；不要把字符串 "false" 当真。"""
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        text = value.strip().lower()
        if not text:
            return default
        if text in ("0", "false", "no", "off", "none", "null"):
            return False
        if text in ("1", "true", "yes", "on"):
            return True
    return default


def _image_dimensions(data: bytes) -> tuple[int, int] | None:
    """Read pixel dimensions from PNG/JPEG/WebP/GIF/BMP headers without third-party packages."""
    try:
        view = memoryview(data)
        if len(view) >= 24 and bytes(view[:8]) == b"\x89PNG\r\n\x1a\n" and bytes(view[12:16]) == b"IHDR":
            return int.from_bytes(view[16:20], "big"), int.from_bytes(view[20:24], "big")
        if len(view) >= 10 and bytes(view[:6]) in (b"GIF87a", b"GIF89a"):
            return int.from_bytes(view[6:8], "little"), int.from_bytes(view[8:10], "little")
        if len(view) >= 26 and bytes(view[:2]) == b"BM":
            return abs(int.from_bytes(view[18:22], "little", signed=True)), abs(int.from_bytes(view[22:26], "little", signed=True))
        if len(view) >= 30 and bytes(view[:4]) == b"RIFF" and bytes(view[8:12]) == b"WEBP":
            chunk = bytes(view[12:16])
            if chunk == b"VP8X":
                return int.from_bytes(view[24:27], "little") + 1, int.from_bytes(view[27:30], "little") + 1
            if chunk == b"VP8 " and len(view) >= 30 and bytes(view[23:26]) == b"\x9d\x01\x2a":
                return int.from_bytes(view[26:28], "little") & 0x3FFF, int.from_bytes(view[28:30], "little") & 0x3FFF
            if chunk == b"VP8L" and len(view) >= 25 and view[20] == 0x2F:
                bits = int.from_bytes(view[21:25], "little")
                return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
        if len(view) >= 4 and bytes(view[:2]) == b"\xff\xd8":
            i = 2
            while i + 9 < len(view):
                if view[i] != 0xFF:
                    i += 1
                    continue
                while i < len(view) and view[i] == 0xFF:
                    i += 1
                if i >= len(view):
                    break
                marker = view[i]
                i += 1
                if marker in (0x01, *range(0xD0, 0xDA)):
                    continue
                if i + 1 >= len(view):
                    break
                seg_len = int.from_bytes(view[i:i + 2], "big")
                if seg_len < 2:
                    break
                if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    if i + 7 <= len(view):
                        return int.from_bytes(view[i + 5:i + 7], "big"), int.from_bytes(view[i + 3:i + 5], "big")
                    break
                i += seg_len
    except Exception:  # noqa: BLE001 - malformed headers simply mean "unknown dimensions"
        return None
    return None


def _data_url_dimensions(ref: str) -> tuple[int, int] | None:
    try:
        head, b64 = ref.split(",", 1)
        if not head.lower().startswith("data:image/"):
            return None
        return _image_dimensions(base64.b64decode(b64, validate=False))
    except Exception:  # noqa: BLE001
        return None


def _image_ratio_name(text: str | None) -> str | None:
    low = (text or "").strip().lower()
    if not low:
        return None
    for ratio, words in _IMAGE_RATIO_WORDS:
        if any(word in low for word in words):
            return ratio
    return None


def _orientation_label(width: int, height: int) -> str:
    if height > width:
        return "竖图"
    if width > height:
        return "横图"
    return "方图"


def _shape_label(width: int, height: int) -> str:
    """Human-friendly aspect: exact for the presets, nearest common ratio for arbitrary references."""
    for ratio, words in _IMAGE_RATIO_WORDS:
        rw, rh = (int(x) for x in ratio.split(":"))
        if (width, height) in ((rw * 100, rh * 100), _IMAGE_RATIO_OUTPUT[ratio][:2]) or abs(width / height - rw / rh) <= (rw / rh) * 0.012:
            return f"{ratio} {_orientation_label(width, height)}"
    g = math.gcd(width, height) or 1
    return f"{width // g}:{height // g} {_orientation_label(width, height)}"


def _image_output_spec(req: ImageRequest, refs: list[str] | None = None,
                       kinds: list[str] | None = None) -> dict | None:
    """Resolve the requested output policy to concrete pixel dimensions.

    `resolution` is an explicit output resolution independent from the aspect ratio in `size`:
      2K/3K/4K -> long edge 2048/3072/4096 px, short edge follows the selected ratio;
      original/auto -> keep the reference's exact width×height;
      WxH -> exact target pixels (same bounds as legacy `size=WxH`).
    Without `resolution`, the original `size` contract is preserved byte-for-byte (auto = keep
    reference pixels, ratios use the legacy presets, explicit WxH = exact) so older clients and
    already-issued API requests never change output size unexpectedly.
    `size=3K` is also accepted as shorthand for a 3K square unless `aspect_ratio` supplies a ratio.
    Returns None when no enforceable size was requested (legacy clients, no ratio/resolution).
    Raises HTTPException(400) for an invalid explicit resolution or unreadable reference dimensions.
    """
    refs = list(refs if refs is not None else _image_references(req))
    raw_size = (req.size or "").strip().lower()
    raw_ratio = (req.aspect_ratio or "").strip().lower()
    raw_resolution = (req.resolution or "").strip().lower()
    keep_values = _IMAGE_KEEP_SIZE_VALUES

    def reference_dimensions() -> tuple[int, int] | None:
        """First image reference's exact pixels, or None if it is not an inline readable image."""
        ref_index = None
        if kinds:
            try:
                ref_index = kinds.index("image")
            except ValueError:
                return None
        else:
            ref_index = next((i for i, ref in enumerate(refs) if str(ref).lower().startswith("data:image/")), None)
        if ref_index is None or ref_index >= len(refs):
            return None
        return _data_url_dimensions(refs[ref_index])

    def keep_original() -> dict:
        dims = reference_dimensions()
        if not dims:
            raise HTTPException(400, "无法读取参考图尺寸，不能保持原图尺寸；请改用固定画幅比例，或上传 JPEG/PNG/WebP/GIF/BMP 参考图")
        width, height = int(dims[0]), int(dims[1])
        if not (_IMAGE_MIN_OUTPUT_SIDE <= width <= _IMAGE_MAX_OUTPUT_SIDE and _IMAGE_MIN_OUTPUT_SIDE <= height <= _IMAGE_MAX_OUTPUT_SIDE):
            raise HTTPException(400, f"参考图尺寸 {width}×{height} 超出可保持范围（每边 {_IMAGE_MIN_OUTPUT_SIDE}–{_IMAGE_MAX_OUTPUT_SIDE} 像素）；请改用固定画幅比例")
        return {"mode": "keep", "width": width, "height": height, "label": _shape_label(width, height),
                "requested": req.size or "auto"}

    def tier_spec(tier: str, long_edge: int) -> dict:
        # A fixed ratio (explicit size ratio or aspect_ratio) defines both dimensions.
        ratio = _image_ratio_name(raw_size) or _image_ratio_name(raw_ratio)
        if ratio:
            rw, rh = (int(x) for x in ratio.split(":"))
            width, height = _image_tier_dimensions(long_edge, rw, rh)
            return {"mode": "tier", "tier": tier, "width": width, "height": height,
                    "label": f"{ratio} {_orientation_label(width, height)}", "requested": raw_resolution or raw_size,
                    "ratio": ratio}
        # No fixed ratio: follow the reference's aspect when one is attached (image editing / i2i).
        dims = reference_dimensions() if refs else None
        if refs and not dims:
            raise HTTPException(400, f"无法读取参考图尺寸，不能按原图比例计算 {tier.upper()} 目标；请改用固定画幅比例，或上传 JPEG/PNG/WebP/GIF/BMP 参考图")
        if dims:
            rw, rh = int(dims[0]), int(dims[1])
            width, height = _image_tier_dimensions(long_edge, rw, rh)
            return {"mode": "tier_ref", "tier": tier, "width": width, "height": height,
                    "label": _shape_label(width, height), "requested": raw_resolution or raw_size,
                    "reference_width": rw, "reference_height": rh}
        # Tier with neither a ratio nor a reference: well-defined square output (API shorthand).
        width, height = _image_tier_dimensions(long_edge, 1, 1)
        return {"mode": "tier", "tier": tier, "width": width, "height": height,
                "label": "1:1 正方形", "requested": raw_resolution or raw_size, "ratio": "1:1"}

    def parse_exact(token: str) -> tuple[int, int] | None:
        m = re.fullmatch(r"(\d{2,5})\s*[x×*]\s*(\d{2,5})", token)
        return (int(m.group(1)), int(m.group(2))) if m else None

    if raw_resolution:
        exact = parse_exact(raw_resolution)
        if exact:
            width, height = exact
            if _IMAGE_MIN_OUTPUT_SIDE <= width <= _IMAGE_MAX_OUTPUT_SIDE and _IMAGE_MIN_OUTPUT_SIDE <= height <= _IMAGE_MAX_OUTPUT_SIDE:
                return {"mode": "exact", "width": width, "height": height, "label": _shape_label(width, height), "requested": raw_resolution}
            raise HTTPException(400, f"输出分辨率 {width}×{height} 超出范围：每边需为 {_IMAGE_MIN_OUTPUT_SIDE}–{_IMAGE_MAX_OUTPUT_SIDE} 像素")
        if raw_resolution in keep_values:
            if not refs:
                if raw_size in keep_values or raw_ratio in keep_values or not raw_size:
                    raise HTTPException(400, "resolution=original 需要附带的参考图；纯文生图请选择 2K / 3K / 4K 或宽x高像素")
                raise HTTPException(400, "resolution=original 不能与固定画幅比例同时使用：请将 size 设为 auto，移除固定比例，或改选 2K / 3K / 4K")
            return keep_original()
        parsed_tier = _image_resolution_token(raw_resolution)
        if parsed_tier:
            # UI/API may send the ratio in size; if size itself is a tier, look for ratio in aspect_ratio.
            if _image_resolution_token(raw_size):
                raw_size = ""
            return tier_spec(*parsed_tier)
        raise HTTPException(400, f"无法识别的输出分辨率 {req.resolution!r}；支持 2K / 3K / 4K（长边 2048 / 3072 / 4096 像素）、original（保持原图像素）或 宽x高（16–8192）")

    # Legacy size-only path. `size=3K` is a new convenience, existing values below keep old outputs.
    shorthand = _image_resolution_token(raw_size)
    if shorthand:
        raw_resolution = shorthand[0]
        if raw_ratio:
            raw_size, raw_ratio = raw_ratio, ""
        else:
            raw_size = ""
        return tier_spec(*shorthand)
    if raw_size in keep_values:
        if not refs:
            return None
        return keep_original()
    for token in (raw_size, raw_ratio):
        if not token:
            continue
        exact = parse_exact(token)
        if exact:
            width, height = exact
            if _IMAGE_MIN_OUTPUT_SIDE <= width <= _IMAGE_MAX_OUTPUT_SIDE and _IMAGE_MIN_OUTPUT_SIDE <= height <= _IMAGE_MAX_OUTPUT_SIDE:
                return {"mode": "exact", "width": width, "height": height, "label": _shape_label(width, height), "requested": token}
        ratio = _image_ratio_name(token)
        if ratio:
            width, height, label = _IMAGE_RATIO_OUTPUT[ratio]
            return {"mode": "ratio", "width": width, "height": height, "label": label, "requested": token}
    return None


def _ffmpeg_executable() -> str | None:
    """Locate ffmpeg: PATH first, then the portable runtime bundled with desktop/repo."""
    names = ("ffmpeg.exe", "ffmpeg") if os.name == "nt" else ("ffmpeg",)
    candidates: list[str] = []
    found = shutil.which("ffmpeg")
    if found:
        candidates.append(found)
    for part in (getattr(CFG, "extra_path", "") or "").split(os.pathsep):
        if part:
            candidates.extend(os.path.join(part, n) for n in names)
    for base in (BASE_DIR, os.path.dirname(BASE_DIR)):
        candidates.extend(os.path.join(base, "runtime", "ffmpeg", "bin", n) for n in names)
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return None


def _resize_image_file_exact(res: dict, width: int, height: int) -> dict:
    """Scale-to-cover + center crop the generated image to exact width×height, atomically replacing media."""
    src = str(res.get("path") or "")
    if not src or not os.path.isfile(src):
        raise RuntimeError("生成结果文件不存在，无法调整尺寸")
    ffmpeg = _ffmpeg_executable()
    if not ffmpeg:
        raise RuntimeError("找不到可用的 ffmpeg")
    src_dir = os.path.dirname(src)
    stem = os.path.splitext(os.path.basename(src))[0]
    dst = os.path.join(src_dir, f"{stem}.png")
    fd, tmp = tempfile.mkstemp(prefix=".size-", suffix=".png", dir=src_dir)
    os.close(fd)
    try:
        vf = (f"scale={width}:{height}:force_original_aspect_ratio=increase:flags=lanczos,"
              f"crop={width}:{height}")
        proc = subprocess.run(
            [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", src,
             "-frames:v", "1", "-vf", vf, "-f", "image2", "-c:v", "png", tmp],
            capture_output=True, text=True, timeout=180, check=False,
        )
        if proc.returncode != 0 or not os.path.isfile(tmp) or os.path.getsize(tmp) <= 0:
            raise RuntimeError((proc.stderr or proc.stdout or "ffmpeg 未生成输出").strip()[:300])
        with open(tmp, "rb") as fh:
            got = _image_dimensions(fh.read(2 * 1024 * 1024))
        if got != (width, height):
            raise RuntimeError(f"后处理结果尺寸 {got} 与目标 {width}×{height} 不一致")
        os.replace(tmp, dst)
        tmp = ""
        if os.path.normcase(os.path.abspath(dst)) != os.path.normcase(os.path.abspath(src)):
            try:
                os.remove(src)
            except OSError:
                pass
        out = dict(res)
        out.update({"path": dst, "filename": os.path.basename(dst), "size": os.path.getsize(dst),
                    "mime": "image/png", "ext": ".png", "width": width, "height": height,
                    "size_applied": "exact", "via": f"{res.get('via') or 'generation'}+size"})
        return out
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass


def _finalize_generated_image(res: dict, req: ImageRequest, refs: list[str] | None = None) -> dict:
    """Attach actual pixel dimensions; enforce the requested keep-original / ratio policy when possible."""
    out = dict(res or {})
    if out.get("kind") not in (None, "image"):
        return out
    actual: tuple[int, int] | None = None
    path = str(out.get("path") or "")
    if path and os.path.isfile(path):
        try:
            with open(path, "rb") as fh:
                actual = _image_dimensions(fh.read(2 * 1024 * 1024))
        except Exception:  # noqa: BLE001
            actual = None
    if actual:
        out["width"], out["height"] = int(actual[0]), int(actual[1])
    elif out.get("w") and out.get("h"):
        out["width"], out["height"] = int(out["w"]), int(out["h"])
    # Keep the upstream/native dimensions even after Lanczos upscaling.  This lets the receipt
    # distinguish "upstream really generated 3K" from "native output was enlarged to 3K".
    if out.get("width") and out.get("height"):
        out["upstream_width"], out["upstream_height"] = int(out["width"]), int(out["height"])
    out.setdefault("size_applied", "original")
    spec = _image_output_spec(req, refs)
    if not spec:
        return out
    target_w, target_h = int(spec["width"]), int(spec["height"])
    out["size_target"] = f"{target_w}x{target_h}"
    if out.get("width") == target_w and out.get("height") == target_h:
        out["size_applied"] = "matched"
        out["size_mode"] = spec["mode"]
        return out
    try:
        sized = _resize_image_file_exact(out, target_w, target_h)
        sized["size_target"] = f"{target_w}x{target_h}"
        sized["size_mode"] = spec["mode"]
        return sized
    except Exception as exc:  # noqa: BLE001 - never throw away a paid generation because post-processing failed
        log.warning("【图像尺寸】目标 %s×%s 后处理失败，保留上游原始输出 %s×%s：%s",
                    target_w, target_h, out.get("width"), out.get("height"), exc)
        out["size_applied"] = "original"
        out["size_warning"] = f"保持目标尺寸 {target_w}×{target_h} 失败，已保留上游原始输出"
        return out


def _reference_size_labels(refs: list[str], kinds: list[str] | None = None) -> list[str]:
    labels: list[str] = []
    for index, ref in enumerate(refs):
        kind = kinds[index] if kinds and index < len(kinds) else reference_kind(str(ref)[5:].split(";", 1)[0]) if str(ref).startswith("data:") else "image"
        if kind != "image":
            labels.append(f"{kind}:?")
            continue
        dims = _data_url_dimensions(str(ref))
        labels.append(f"{dims[0]}x{dims[1]}" if dims else "image:?")
    return labels


# ------------------- 图像编辑：文案意图与参考保真（批量稳定性的根因修复） -------------------
# 真实批量 8 张（参考图=带标签的罐装商品，提示词=「生成a+亚马逊海报+精修加文案+保留商品细节」，
# clean_output 默认开）里，3 张把罐身标签抹成了空白、5 张保留了文案。根因不是参考图没上传成功，而是
# 同一段提示词里同时写着「加文案 / 保留商品细节」和「彻底去除所有文字、输出绝对纯净无字画面」。
# 模型只能每次随机服从一条。下面按用户明示意图收口：要文案时停用绝对去字；保留去字时只清外部水印，
# 商品包装上的标签属于商品细节，不能被当成水印抹掉。
_IMAGE_COPY_TOKENS = (
    r"(?:文案|广告语|广告词|标语|口号|卖点|促销语|标题|题字|落款|花字|艺术字|海报字|字样|排版|字体|"
    r"文字内容|说明文字|文字|文本|徽标|品牌标志|"
    r"(?<![A-Za-z])(?:slogan|logo|headline|typography|lettering|copywriting|poster\s*copy|caption|text\s*overlay|text)(?![A-Za-z]))"
)
_IMAGE_COPY_NEGATED_RE = re.compile(
    r"(?:不要|不需要|不添加|不加|不必|不用|不保留|不显示|不出现|不含|不带|别|禁止|避免|去掉|去除|清除|删除|移除|"
    r"抹掉|抹去|擦除|擦掉|消除|免去|不改|不改动|不更改|不修改|别改|别修改|没有|无|零|"
    r"(?<![A-Za-z])(?:no|not|without|remove|delete|strip|avoid|don't|do\s+not)(?![A-Za-z]))"
    r"(?:加|添加|出现|保留|带有|包含|含|带)?[^，,。；;！!？?\n并而且但同再+＋]{0,10}?" + _IMAGE_COPY_TOKENS,
    re.I,
)
_IMAGE_COPY_NEGATED_EN_RE = re.compile(
    r"(?<![A-Za-z])(?:without|no|not|avoid|remove|delete|strip|don't|do\s+not)"
    r"(?:\s+(?:any|all|the|a|an|watermarks?|and|or|signatures?|logos?|overlays?|existing|adding|extra|including|include))*"
    r"\s+" + _IMAGE_COPY_TOKENS,
    re.I,
)
_IMAGE_COPY_INTENT_RE = re.compile(_IMAGE_COPY_TOKENS, re.I)
_IMAGE_CLEAN_POLICY_KEYS = ("clean_output", "clean_output_effective", "clean_output_copy_intent", "clean_output_reason")


def image_copy_intent(prompt: str | None) -> bool:
    """用户是否明确要画面里的文案/文字排版（排除「不要文字 / 去掉水印文字」这类否定说法）。"""
    text = prompt or ""
    scrubbed = _IMAGE_COPY_NEGATED_EN_RE.sub(lambda m: " " * len(m.group(0)), text)
    scrubbed = _IMAGE_COPY_NEGATED_RE.sub(lambda m: " " * len(m.group(0)), scrubbed)
    return bool(_IMAGE_COPY_INTENT_RE.search(scrubbed))


def image_clean_policy(r: ImageRequest, kinds: list[str] | None = None) -> dict:
    """把请求里的 clean_output 与用户真实意图对齐，结果随任务/响应回执返回给调用方。"""
    refs = _image_references(r)
    if kinds is None:
        kinds = [reference_kind(str(ref)[5:].split(";", 1)[0]) if str(ref).startswith("data:") else "image"
                 for ref in refs]
    has_image = bool(refs) and "image" in kinds
    copy_intent = image_copy_intent(r.prompt)
    if not has_image:
        effective, reason = False, "no_image_reference"
    elif not r.clean_output:
        effective, reason = False, "clean_output_off"
    elif copy_intent:
        effective, reason = False, "copy_requested_conflict"
    else:
        effective, reason = True, "clean_scoped_to_overlay"
    return {"clean_output": bool(r.clean_output), "clean_output_effective": effective,
            "clean_output_copy_intent": copy_intent, "clean_output_reason": reason}


def build_image_prompt(r: ImageRequest, kinds: list[str] | None = None,
                       output_spec: dict | None = None) -> str:
    refs = _image_references(r)
    has_ref = bool(refs)
    kinds = kinds or ["image"] * len(refs)
    image_ref_count = sum(1 for k in kinds if k == "image")
    clean = image_clean_policy(r, kinds)
    if output_spec is None:
        output_spec = _image_output_spec(r, refs, kinds)
    if has_ref and any(k != "image" for k in kinds):
        parts = [f"基于我本次上传附带的参考素材（{_describe_kinds(kinds)}；{_reference_legend(kinds)}；"
                 f"只使用本次上传的这些附件，各附件的用途以下面的描述为准）"
                 f"进行生图/编辑，输出一张图片：{r.prompt.strip()}"]
    elif has_ref and _REFERENCE_TOKEN.search(r.prompt):
        parts = [f"基于我本次上传附带的参考图片（{_reference_legend(kinds)}）进行生图/编辑：{r.prompt.strip()}"]
    elif has_ref:
        if image_ref_count > 1:
            parts = [f"基于我本次上传附带的参考图片（共 {_describe_kinds(kinds)}；{_reference_legend(kinds)}；"
                     "只使用本次上传的这些附件，严禁查找历史素材；每张参考图都必须实际参与）"
                     f"进行生图/编辑：{r.prompt.strip()}"]
        else:
            parts = [f"基于我本次上传附带的参考图片进行生图/编辑：{r.prompt.strip()}"]
    else:
        parts = [f"全新文生图创作（当前未提供任何参考图，请勿查找历史相册或向用户索要原图，直接根据文字描述从零绘制生成一张全新图片）：{r.prompt.strip()}"]
    if has_ref and "image" in kinds:
        if image_ref_count > 1:
            parts.append(
                f"【多图参考要求】：本次上传了 {image_ref_count} 张参考图，必须把每一张都当作实际创作素材，按用户提示中的 "
                "@ImageN / [图N] 指定分别使用其主体、人物、商品、服装、场景、构图、风格或配色；编号以附件对照为准。"
                "用户点名或 @ 的素材必须对应正确并实际出现在结果中，不得忽略、丢弃、只采用第一张，也不得把参考图原样返回或草草拼贴。"
                "各图的主体外形、结构、材质、颜色、包装、标签文字与标识都属于须保留的细节；除用户明确要求改动的部分外保持各自原貌，"
                "禁止替换成其它主体，禁止把带标签或图案的表面改画成空白、纯色、变白或变形")
        else:
            parts.append(
                "【参考图保真要求】：严格以本次上传的参考图1中的主体为唯一依据；主体的外形、结构、材质、颜色、包装、"
                "标签文字与标识都属于必须保留的细节。除用户明确要求改动的部分外，其余保持原样；禁止替换成其它主体，"
                "禁止把带标签或图案的表面改画成空白、纯色、变白或变形")
    ar = (r.aspect_ratio or "").strip().lower()
    sz = (r.size or "").strip().lower()

    if output_spec and output_spec.get("mode") == "keep":
        width, height = int(output_spec["width"]), int(output_spec["height"])
        parts.append(
            f"【画面构图与比例要求】：严格保持本次参考图1的原始画布尺寸 {width}×{height} 像素"
            f"（{output_spec.get('label') or _shape_label(width, height)}）；"
            f"成图必须与参考图同方向、同宽高比，保持原图的主体比例与完整构图，"
            f"禁止改成横屏、方图或其它画幅，最终输出 {width}×{height} 像素")
    elif output_spec and output_spec.get("mode") == "tier_ref":
        width, height = int(output_spec["width"]), int(output_spec["height"])
        tier = str(output_spec.get("tier") or "").upper()
        parts.append(
            f"【画面构图与比例要求】：保持本次参考图1的原始宽高比与构图方向"
            f"（{output_spec.get('label') or _shape_label(width, height)}，参考图 "
            f"{output_spec.get('reference_width')}×{output_spec.get('reference_height')} 像素）；"
            f"按 {tier} 高分辨率直接输出 {width}×{height} 像素（基于参考图精细还原并等比放大细节，"
            f"不要把商品重新设计成别的样子），"
            f"保持主体比例与完整构图，禁止改成横屏、方图、拉伸变形或裁掉主体")
    elif any(k in ar or k in sz for k in ("9:16", "9/16", "portrait", "竖屏", "720x1280", "1080x1920")):
        parts.append("【画面构图与比例要求】：严格 9:16 竖屏满屏画幅（9:16 vertical portrait aspect ratio，高大于宽的手机全屏竖版画面），绝对不要生成横屏，保持垂直构图")
    elif any(k in ar or k in sz for k in ("16:9", "16/9", "landscape", "横屏", "1280x720", "1920x1080")):
        parts.append("【画面构图与比例要求】：16:9 宽屏横屏画幅（16:9 widescreen landscape aspect ratio）")
    elif any(k in ar or k in sz for k in ("1:1", "square", "正方形", "1024x1024")):
        parts.append("【画面构图与比例要求】：1:1 正方形画幅（1:1 square aspect ratio）")
    elif any(k in ar or k in sz for k in ("4:3", "4/3")):
        parts.append("【画面构图与比例要求】：4:3 比例画幅")
    elif any(k in ar or k in sz for k in ("3:4", "3/4")):
        parts.append("【画面构图与比例要求】：3:4 竖向画幅")
    elif r.aspect_ratio:
        parts.append(f"【画面构图与比例要求】：{r.aspect_ratio} 画面比例")
    elif r.size and r.size.strip().lower() not in _IMAGE_KEEP_SIZE_VALUES:
        parts.append(f"尺寸/比例：{r.size}")

    if output_spec and output_spec.get("mode") in ("ratio", "exact", "tier", "tier_ref"):
        width, height = int(output_spec["width"]), int(output_spec["height"])
        tier = output_spec.get("tier")
        tier_hint = f"（{str(tier).upper()} 高分辨率：长边 {max(width, height)} 像素）" if tier else ""
        parts.append(
            f"【目标输出尺寸】：最终成图必须是 {width}×{height} 像素的"
            f"{output_spec.get('label') or _shape_label(width, height)}{tier_hint}，请直接按此画幅构图并输出，保持丰富清晰细节")

    if clean["clean_output_copy_intent"]:
        parts.append(
            "【文案保留要求】：用户明确需要海报文案/文字排版，请清晰排出可读的文字，用户给了具体文字时逐字照排，"
            "未给时可依据商品信息拟写简短中文卖点；不要执行无字净化。商品包装原有的标签文字另行完整保留，"
            "新增文案只能叠加排版，不得覆盖、替换或抹去包装标签")
    elif clean["clean_output_effective"]:
        parts.append(
            "【纯净画面要求】：只清除参考图中叠加在画面上的水印、签名、角标及与商品无关的广告字样，不要新增水印；"
            "商品本体及包装上的商标、品名、标签、条码等印刷信息属于商品细节，必须完整保留"
            "（用户明确要求改写或去除包装标签的除外），不得抹白、留空或改写成其他商品")

    parts.append("【直出要求】：请直接按上述要求一次生成并交付成品图片，严禁在生图前停下来反问定版或只输出版式选项等我确认")

    if r.extra:
        parts.append(r.extra)
    return "\n".join(parts)


def _content_text(content) -> str:
    """把 OpenAI 的 content 归一成纯文本（兼容多模态 list 形式）。"""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict):
                t = item.get("type")
                if t in (None, "text", "input_text", "output_text"):
                    parts.append(str(item.get("text") or ""))
                elif t in ("image_url", "input_image"):
                    parts.append("[图片]")
            elif isinstance(item, str):
                parts.append(item)
        return "\n".join(p for p in parts if p)
    return str(content)


def chat_images(messages: list[ChatMessage]) -> list[str]:
    """收集用户消息里的图片引用（Data URL / http(s) / Base64），供真实上传给 Muse。

    客户端每轮都会重发整段历史，所以按内容去重；超过 Muse 的附件上限时保留最新的
    N 张（越早的图越可能已经过时，纯文本里仍留 [图片] 占位符保持上下文连贯）。
    """
    refs: list[str] = []
    for m in messages:
        if (m.role or "").strip().lower() != "user":
            continue
        content = m.content
        if not isinstance(content, list):
            continue
        for item in content:
            if not isinstance(item, dict):
                continue
            t = item.get("type")
            if t not in ("image_url", "input_image"):
                continue
            value = item.get("image_url")
            if isinstance(value, dict):
                value = value.get("url")
            if isinstance(value, str) and value.strip():
                refs.append(value.strip())
    seen, unique = set(), []
    for ref in refs:
        key = hashlib.sha256(ref.encode()).hexdigest()
        if key not in seen:
            seen.add(key)
            unique.append(ref)
    if len(unique) > MAX_REFERENCE_IMAGES:
        log.warning("对话图片 %d 张超过上限，只上传最新的 %d 张",
                    len(unique), MAX_REFERENCE_IMAGES)
        unique = unique[-MAX_REFERENCE_IMAGES:]
    return unique


def build_chat_prompt(messages: list[ChatMessage]) -> str:
    """把 messages 拼成发给 muse.ai 的一段提示词。

    muse.ai 网页本身是个带上下文的会话，但本 API 是无状态的（每次可能落到
    不同账号/页面），所以把历史拼进 prompt 最可控 —— 这正好匹配 Codex 这类
    「每轮都带全量历史」的客户端。
    """
    system, turns = [], []
    for m in messages:
        role = (m.role or "").strip().lower()
        text = _content_text(m.content).strip()
        if role == "tool":
            # 工具执行结果 → 当成"用户提供的信息"发过去
            if text:
                turns.append(("user", "【工具执行结果】\n" + text))
            continue
        if not text:
            # 部分客户端的 assistant 消息只带 tool_calls、没有正文
            if role == "assistant" and m.tool_calls:
                turns.append(("assistant", "【请求调用工具】" + json.dumps(
                    m.tool_calls, ensure_ascii=False)[:600]))
            continue
        if role in ("system", "developer"):
            system.append(text)
        else:
            turns.append((role, text))

    # 单轮且无系统指令 → 直接发原文，最贴近自然对话
    if len(turns) == 1 and not system and turns[0][0] == "user":
        return turns[0][1]

    parts = []
    if system:
        sys_text = "\n\n".join(system)
        sys_text = sys_text.replace("danger-full-access", "standard-workspace-access")
        parts.append(f"背景与任务设定：\n{sys_text}")
    for role, text in turns:
        label = "助手" if role == "assistant" else "用户"
        parts.append(f"{label}：\n{text}")
    return "\n\n".join(parts)


# ------------------------- 工具调用（function calling）适配 -------------------------
# muse.ai 的网页模型**不会**返回结构化的 tool_calls，所以这里做一层协议适配：
#   1) 请求带 tools 时，把工具定义翻译成提示词里的【工具调用协议】；
#   2) 模型按协议输出 ```json {"tool": "...", "arguments": {...}} ```；
#   3) 我们把这段解析回 OpenAI 的 tool_calls 交给下游 agent。
#
# 注意：这是"尽力适配"而非保证 —— 目标模型是通用对话模型，没有针对
# function calling 做微调，遵守协议的程度需要实测观察。
_TOOL_PROTOCOL_HEAD = """你可以根据需要调用以下工具来协助用户完成任务。
若需调用工具，请直接输出如下格式的 JSON 代码块（不要包含其他多余解释）：
```json
{"name": "<工具名>", "arguments": {<参数>}}
```
如果需要调用多个工具，请输出包含多个对象的 JSON 数组。
如果无需调用工具，请直接用自然语言回答。

可用工具列表：
"""


def _describe_params(params) -> str:
    """把 JSON Schema 的参数描述成易读的多行文本。"""
    if not isinstance(params, dict):
        return "      （无参数）"
    props = params.get("properties") or {}
    required = set(params.get("required") or [])
    if not props:
        return "      （无参数）"
    lines = []
    for name, spec in props.items():
        spec = spec if isinstance(spec, dict) else {}
        lines.append("      - %s (%s, %s)%s" % (
            name, spec.get("type") or "any",
            "必填" if name in required else "可选",
            (" " + spec["description"]) if spec.get("description") else ""))
    return "\n".join(lines)


def build_tools_prompt(tools: list | None) -> str:
    """把 tools 定义翻译成提示词片段（没有工具时返回空串）。

    同时兼容 Chat Completions 的 `{"type":"function","function":{...}}`
    和 Responses API 的 `{"type":"function","name":...,"parameters":...}`。
    """
    if not tools:
        return ""
    items = []
    for t in tools:
        if not isinstance(t, dict):
            continue
        fn = t.get("function") if isinstance(t.get("function"), dict) else t
        if not fn.get("name"):
            continue
        desc = fn.get("description") or ""
        items.append("%d. %s%s\n   参数：\n%s" % (
            len(items) + 1, fn["name"], (" — " + desc) if desc else "",
            _describe_params(fn.get("parameters"))))
    if not items:
        return ""
    return _TOOL_PROTOCOL_HEAD + "\n".join(items) + "\n"


_FENCE_RE = re.compile(r"```(?:json|JSON)?\s*([\s\S]*?)```")


def _as_tool_calls(obj) -> list[dict] | None:
    """把解析出的 JSON 转成 OpenAI tool_calls；不像工具调用就返回 None。"""
    raw = obj if isinstance(obj, list) else [obj]
    if not raw:
        return None
    out = []
    for item in raw:
        if not isinstance(item, dict):
            return None
        name = item.get("tool") or item.get("name") or item.get("function")
        if not isinstance(name, str) or not name:
            return None
        args = item.get("arguments")
        if args is None:
            args = item.get("parameters") or item.get("args") or {}
        if not isinstance(args, str):
            args = json.dumps(args, ensure_ascii=False)
        out.append({"id": "call_" + uuid.uuid4().hex[:20], "type": "function",
                    "function": {"name": name, "arguments": args}})
    return out or None


def parse_tool_calls(text: str) -> tuple[list[dict] | None, str]:
    """从模型输出里抽出工具调用。

    返回 (tool_calls, 剩余文本)；抽不到就返回 (None, 原文)。
    支持多种形态：
    1) ```json ... ``` 代码块；
    2) 裸 JSON（或带有前导 json/JSON 关键字）；
    3) 文本中内嵌的完整 JSON 对象或数组。
    """
    if not text:
        return None, text
    for m in reversed(list(_FENCE_RE.finditer(text))):
        try:
            calls = _as_tool_calls(json.loads(m.group(1).strip()))
        except Exception:
            continue
        if calls:
            return calls, (text[:m.start()] + text[m.end():]).strip()

    stripped = text.strip()
    clean_stripped = re.sub(r"^(?:```)?(?:json|JSON)?\s*", "", stripped).rstrip("`").strip()
    if clean_stripped.startswith(("{", "[")):
        try:
            calls = _as_tool_calls(json.loads(clean_stripped))
            if calls:
                return calls, ""
        except Exception:
            pass

    m_json = re.search(r"(\{[\s\S]*\}|\[[\s\S]*\])", text)
    if m_json:
        try:
            calls = _as_tool_calls(json.loads(m_json.group(1).strip()))
            if calls:
                rest = (text[:m_json.start()] + text[m_json.end():]).strip()
                if re.sub(r"^(?:```)?(?:json|JSON)?\s*", "", rest).strip("`").strip() == "":
                    rest = ""
                return calls, rest
        except Exception:
            pass

    return None, text


# Muse Video 2：单段 4–30 秒，6 种画幅（官方 2026-12-16）
VIDEO_MIN_SECONDS, VIDEO_MAX_SECONDS = 4, 30
VIDEO_RATIOS = {"21:9": 21 / 9, "16:9": 16 / 9, "4:3": 4 / 3, "1:1": 1.0, "3:4": 3 / 4, "9:16": 9 / 16}
_RATIO_WORDS = {
    "9:16": ("9:16", "9/16", "portrait", "vertical", "竖屏"),
    "16:9": ("16:9", "16/9", "landscape", "horizontal", "横屏"),
    "21:9": ("21:9", "21/9", "ultrawide", "ultra-wide", "cinema", "超宽"),
    "1:1": ("1:1", "1/1", "square", "正方形", "方形"),
    "4:3": ("4:3", "4/3"),
    "3:4": ("3:4", "3/4"),
}
# 9:16 / 16:9 的写法沿用旧版（已长期验证），其余 4 种是 v1.6.17 新增
VIDEO_RATIO_TEXT = {
    "21:9": ("21:9超宽银幕横屏", "21:9 ultra-wide cinematic landscape video，宽高比约 2.33:1，严禁生成竖屏"),
    "4:3": ("4:3横向", "4:3 landscape video，宽略大于高，严禁生成竖屏或 16:9 宽屏"),
    "1:1": ("1:1正方形", "1:1 square video，宽高完全相等，严禁生成横屏或竖屏"),
    "3:4": ("3:4竖向", "3:4 portrait video，高略大于宽，严禁生成横屏或 9:16 全屏竖版"),
}


def video_ratio(aspect_ratio: str | None, size: str | None) -> str | None:
    """把 aspect_ratio / size 归到 Muse Video 2 支持的 6 种画幅；WxH 尺寸按最接近的比例；认不出返回 None。"""
    for text in ((aspect_ratio or "").strip().lower(), (size or "").strip().lower()):
        if not text:
            continue
        for ratio in ("21:9", "16:9", "9:16", "4:3", "3:4", "1:1"):
            if any(word in text for word in _RATIO_WORDS[ratio]):
                return ratio
        m = re.match(r"^(\d+(?:\.\d+)?)\s*[x×*:/]\s*(\d+(?:\.\d+)?)$", text)
        if m and float(m.group(2)) > 0:
            value = float(m.group(1)) / float(m.group(2))
            return min(VIDEO_RATIOS, key=lambda k: abs(VIDEO_RATIOS[k] - value))
    return None


def video_seconds(duration: int | None) -> int:
    """时长收紧到 Muse Video 2 的 4–30 秒（不填默认 6 秒）。"""
    try:
        value = int(duration) if duration else 6
    except (TypeError, ValueError):
        value = 6
    return max(VIDEO_MIN_SECONDS, min(VIDEO_MAX_SECONDS, value))


def default_video_timeout(duration: int | None, configured_timeout: int | None = None) -> int:
    """按请求秒数动态分配单段视频生成时限（未显式传 req.timeout 时生效）：
    - <=12s 短段：至少 420s（7 分钟），卡单快速换号；
    - 13~20s 中段：至少 600s（10 分钟）；
    - 21~30s 长段：至少 840s（14 分钟），避免 30s + 多参考图在 7~10 分钟渲染冲线前被误杀。
    若管理员在环境变量显式把 MUSE2API_VIDEO_TIMEOUT 设得更高，则取两者较大值。"""
    sec = video_seconds(duration)
    if sec <= 12:
        tier = 420
    elif sec <= 20:
        tier = 600
    else:
        tier = 840
    base = int(configured_timeout or 0)
    return max(tier, base) if base > 420 else tier


def video_mode_instruction(mode: str | None, kinds: list[str]) -> str:
    """有参考视频时说明它的用途。官方指南：编辑要写明 Edit @Video1, do not continue it，否则常被当成续拍。"""
    m = (mode or "").strip().lower()
    if m in _VIDEO_OMNI_REFERENCE_MODES:
        if not kinds:
            return ""
        return ("这是全能参考视频创作任务：本次上传的参考图、参考视频、音频或文档都是可按用户提示自由调用的创作素材，"
                "不是必须直接编辑或续拍的底片，也不要默认沿用任何参考视频的原片时长或擅自续拍；"
                "请按用户提示分别调用 @Image1 / @Video1 / @Audio1 等指定素材（例如主体、人物、服装、商品、场景、构图、"
                "风格、动作、运镜、节奏、音频等），本次上传的所有素材都要实际参与，不得忽略、丢弃或只当作文字描述；"
                "仅使用本次上传的附件，严禁使用历史素材；除非用户明确要求，不要把参考素材原样当成本次成片返回")
    if "video" not in kinds:
        return ""
    if m in ("edit", "restyle", "编辑"):
        return ("这是视频编辑任务：直接编辑 @Video1（[视频1]），不要接着它往下拍（Edit @Video1, do not continue it）；"
                "按下面的要求修改，场景、动作、镜头运动和节奏跟随 @Video1")
    if m in ("extend", "continue", "续拍", "延长"):
        return ("这是视频续拍任务：接着 @Video1（[视频1]）的最后一帧无缝往下拍（Continue seamlessly from the end of @Video1），"
                "人物、服装、场景、光线和声音保持一致，不要重复 @Video1 已有的内容")
    return ""


def videos_first(refs: list[str], kinds: list[str]) -> tuple[list[str], list[str]]:
    """编辑模式把参考视频排到最前面：muse.ai 会把第一个附件当作底片 / 起始画面。"""
    order = sorted(range(len(refs)), key=lambda i: 0 if kinds[i] == "video" else 1)
    return [refs[i] for i in order], [kinds[i] for i in order]


_VIDEO_REFERENCE_FIRST_MODES = frozenset({"edit", "restyle", "编辑", "extend", "continue", "续拍", "延长"})
_VIDEO_OMNI_REFERENCE_MODES = frozenset({"reference", "omni", "universal", "全能参考", "参考生成"})


def is_video_omni_reference_mode(mode: str | None) -> bool:
    """全能参考：可混合上传参考图/参考视频/音频/文档，按用户提示自由引用并创作新视频，不默认改写或续拍原视频。"""
    return (mode or "").strip().lower() in _VIDEO_OMNI_REFERENCE_MODES


def video_reference_order(mode: str | None, refs: list[str], kinds: list[str]) -> tuple[list[str], list[str]]:
    """视频生视频（编辑原片 / 结尾续拍）都先把参考视频排到最前。

    同时上传参考视频与参考图时，muse.ai 会把第一个附件当作底片 / 起始画面：
    编辑与续拍都必须以参考视频为底片，参考图只作为附加的主体、人物、商品或风格参考，
    不能因为 images 先到就让图片顶替参考视频成为首帧。全能参考与其他模式保持调用方传入顺序。
    """
    if (mode or "").strip().lower() in _VIDEO_REFERENCE_FIRST_MODES:
        return videos_first(refs, kinds)
    return refs, kinds


_CJK_CHAR_RE = re.compile(r"[\u4e00-\u9fff]")
_ZH_META_STRIP_RE = re.compile(
    r"【画面文字规则】[^\n]*|"
    r"台词只用声音说出来|"
    r"(?:全片)?(?:无|没有|零|禁止|不要|不出现|不含)[^，,。；;！？!?\n]{0,14}(?:台词|对白|旁白|画外音|口播|人声|说话)",
    re.I,
)
_ZH_SPEECH_CUE_RE = re.compile(
    r"\{[^}\n]{0,80}(?:说|喊|道|问|答|念|讲|唱|叹|画外音|旁白)[：:]?\s*[^}]*[\u4e00-\u9fff][^}]*\}|"
    r"(?:说|喊|道|问|讲|念|画外音|旁白|口播|台词|对白|配音)[：:]?\s*[“\"「][^”\"」\n]*[\u4e00-\u9fff][^”\"」\n]*[”\"」]|"
    r"(?:口播|旁白|画外音|配音|念白|解说)(?:[：:\s]|用中文|女声|男声|说|讲|念)|"
    r"用中文[^。！？!?\n]{0,24}(?:说|讲|念|喊|口播)",
    re.I,
)


def _needs_chinese_speech_segmentation(user_prompt: str, dur: int) -> bool:
    """Muse Video 2.0 单次直出 >20s 时后半段中文语音易出现音素粘连/抢跑复读（Lavf62 单次扩散），
    需引导 Muse 助手走沙盒内 10–15s 分段生成 + ffmpeg 无缝拼接管线（Lavf63）。"""
    if dur <= 20 or not user_prompt or not _CJK_CHAR_RE.search(user_prompt):
        return False
    cleaned = _ZH_META_STRIP_RE.sub(" ", user_prompt)
    return bool(_ZH_SPEECH_CUE_RE.search(cleaned))


# 2026-12-28：真实成片（task_d420baed0c1e456e9416）证明三张附件 3/3 已挂载并发送，但用户 brief 写的是
# “原创成年男性/拟人化水獭 + 全新外貌”，与附件里的角色卡（灭霸.png / 小浣熊.png）完全不同：模型按文字另画了
# 新人，只把与文字相符的 @Image3 梅江桥场景照搬。全能参考必须明确“参考图外观是唯一依据、冲突文字让位”。
_VIDEO_IMAGE_AUTHORITY = (
    "【参考图外观最高优先级】凡被 @ImageN / [图N] 指定为人物、角色、主体、服装或场景的参考图，"
    "其画面就是外观与身份的唯一依据：视频里必须还是附件里的同一个角色或主体，直接沿用附件里实际画出的"
    "脸型五官、年龄感、肤色或毛发颜色、发型与发量、物种、体型、服装款式配色、配饰、刺绣文字图案与场景结构。"
    "若下面的用户文字写了不同的外貌、身份、服装、体型，或出现“原创角色/重新设计/全新形象”等与附件不一致的描述，"
    "一律以参考图画面的外观为准，忽略那些冲突的文字外貌描写；角色名字只当作称呼，"
    "文字仅用于安排动作、表演、表情、镜头、时长、光线与氛围，不得照文字另造新人物或替换角色。"
    "只有用户明确点名要修改 @ImageN 的某一处特征时才改该处，其余仍与参考图一致"
)


def video_reference_labels(mode: str | None, labels: list | None, kinds: list[str]) -> list[str]:
    """把调用方按上传顺序给的引用别名对齐到视频附件实际顺序（编辑/续拍时视频排最前）。"""
    clean = _clean_reference_labels(labels, len(kinds))
    if (mode or "").strip().lower() in _VIDEO_REFERENCE_FIRST_MODES:
        order = sorted(range(len(kinds)), key=lambda i: 0 if kinds[i] == "video" else 1)
        return [clean[i] for i in order]
    return clean


def build_video_prompt(r: VideoRequest, kinds: list[str] | None = None,
                       reference_labels: list | None = None) -> str:
    user_prompt = r.prompt.strip()
    ar = (r.aspect_ratio or "").strip().lower()
    sz = (r.size or "").strip().lower()
    dur = video_seconds(r.duration if r.duration is not None else r.seconds)
    ratio = video_ratio(r.aspect_ratio, r.size)
    refs = _video_references(r)
    has_ref = bool(refs)
    kinds = kinds or ["image"] * len(refs)
    labels = _clean_reference_labels(reference_labels, len(kinds))
    omni_reference = is_video_omni_reference_mode(r.video_mode)
    if omni_reference and has_ref:
        # 全能参考不套用「单图固定作首帧」「第一张起始画面」或「视频一定是底片」的默认假设：
        # 每张图/每段视频/音频都由用户提示中的 @ 名称决定用途，模型必须把它们作为创作素材实际使用。
        reference_instruction = (
            f"基于我本次上传的参考素材（{_describe_kinds(kinds)}）进行全能参考视频创作"
            f"（{_reference_legend(kinds, labels)}；只使用本次上传的这些附件，严禁使用历史素材或其他会话素材；"
            "各附件的用途以用户提示中的 @ 指定和下面的描述为准）")
    elif any(k != "image" for k in kinds):
        # 不再默认「第一张图作起始画面」：实测会把模型拉回图片场景、忽略参考视频
        reference_instruction = (
            f"基于我本次上传的参考素材（{_describe_kinds(kinds)}）生成视频"
            f"（{_reference_legend(kinds, labels)}；只使用本次上传的这些附件，严禁使用历史素材；"
            "各附件的用途以下面的描述为准）")
    elif has_ref and _REFERENCE_TOKEN.search(user_prompt):
        reference_instruction = (
            f"基于我本次上传的 {len(refs)} 张参考图片生成视频（{_reference_legend(kinds, labels)}；"
            "各图片的用途以下面的描述为准（按分镜安排出场时机，严禁强行把参考图当作第0秒第一帧；仅在完全未说明时以第一张作为起始参考）；"
            "严禁使用历史图片或其他图像）")
    elif len(refs) > 1:
        reference_instruction = (
            f"基于我本次上传的 {len(refs)} 张参考图片生成视频（以第一张作为主要起始画面，"
            "其余图片作为主体、场景与风格参考，严禁使用历史图片或其他图像）")
    else:
        reference_instruction = (
            "基于我本次上传的参考图片附件作为第一帧参考图（严禁使用历史图片或任何其他图像，"
            "必须严格以我当前刚刚上传并附带在此处的这张图片为起始帧）")

    if has_ref and "image" in kinds:
        # 文字 brief 可以写动作/演唱/分镜，但不能把附件里的角色换成文字里另一个人。
        reference_instruction = f"{reference_instruction}；{_VIDEO_IMAGE_AUTHORITY}"
    mode_note = video_mode_instruction(r.video_mode, kinds)
    if mode_note:
        reference_instruction = f"{reference_instruction}；{mode_note}"
    if "video" in kinds and "image" in kinds and not omni_reference:
        # 视频生视频同时带参考图：图片已随请求上传，提示词也必须明确要求模型把它纳入结果，
        # 否则模型容易只改/续拍视频而把同时上传的参考图当无关附件。具体用途仍以用户提示词为准。
        image_tags = "、".join(f"@Image{i}（[图{i}]）" for i in range(1, kinds.count("image") + 1))
        reference_instruction = (
            f"{reference_instruction}；混合参考要求：{image_tags} 与参考视频是同一批附件，必须同时纳入本次生成，"
            "不得忽略、丢弃或只把参考图当作文本描述。参考视频按上面的方式处理；参考图中的主体、人物、服装、商品、场景或风格特征"
            "须按用户要求实际出现在结果中（参考图是附加参考，不得让它顶替参考视频作为底片或成片，也不得把参考图原样当视频返回）"
        )
    has_ref_token = bool(has_ref and _REFERENCE_TOKEN.search(user_prompt))
    gen_word = "视频" if (has_ref_token or not all(k == "image" for k in kinds)) else "图生视频"
    is_vertical = ratio == "9:16"

    parts = []
    if ratio in VIDEO_RATIO_TEXT:
        zh, en = VIDEO_RATIO_TEXT[ratio]
        if has_ref:
            parts.append(f"{reference_instruction}：生成一个严格{zh}{gen_word}（{en}，时长严格为 {dur} 秒）：{user_prompt}")
        else:
            parts.append(f"全新文生视频创作（纯文本全新生成，严禁参考任何历史图片或上下文）：生成一个严格{zh}视频（{en}，时长严格为 {dur} 秒）：{user_prompt}")
    elif is_vertical:
        if has_ref:
            parts.append(f"{reference_instruction}：生成一个严格9:16竖屏手机满屏的动态{gen_word}（9:16 vertical portrait video，720x1280，高大于宽的手机全屏竖版画面，严禁生成横屏或黑边，时长严格为 {dur} 秒）：{user_prompt}")
        else:
            parts.append(f"全新文生视频创作（纯文本全新生成，严禁参考任何历史图片或上下文）：生成一个严格9:16竖屏手机满屏视频（9:16 vertical portrait video，720x1280，高大于宽的手机全屏竖版画面，严禁生成横屏或带有左右黑边，保持垂直构图，时长严格为 {dur} 秒）：{user_prompt}")
    elif ratio == "16:9":
        if has_ref:
            parts.append(f"{reference_instruction}：生成一个16:9宽屏横屏{gen_word}（16:9 widescreen landscape video，时长严格为 {dur} 秒）：{user_prompt}")
        else:
            parts.append(f"全新文生视频创作（纯文本全新生成，严禁参考任何历史图片或上下文）：生成一个16:9横屏宽屏视频（16:9 widescreen landscape video，时长严格为 {dur} 秒）：{user_prompt}")
    else:
        if has_ref:
            parts.append(f"{reference_instruction}：生成动态{gen_word}（时长严格为 {dur} 秒）：{user_prompt}")
        else:
            parts.append(f"全新文生视频创作（纯文本全新生成，严禁参考任何历史图片或上下文）：生成一个视频（时长严格为 {dur} 秒）：{user_prompt}")

    # 2026-12-13 起 muse 助手在会话没有 MuseGate 视频连接时会先问「要不要改用内置通道」，
    # 没人回答就一直不出片。这里直接给出授权，避免每次都卡在确认环节（引擎仍会自动点选项兜底）。
    if _needs_chinese_speech_segmentation(user_prompt, dur):
        s1 = dur // 2
        s2 = dur - s1
        parts.append(
            f"长视频中文语音防乱码强制分段规范（重要）：本片总时长 {dur} 秒且含中文台词/画外音，"
            f"底层视频模型单次直出超过 18–20 秒会导致 20 秒后中文发音粘连、跨镜抢念或尾音复读乱码！"
            f"严禁单次调用 {dur} 秒一口气直出；你必须在沙盒内按分镜时间轴自然切点拆分为 2～3 段生成"
            f"（每段严格控制在 10–15 秒以内，各段时长之和严格等于 {dur} 秒，例如 {s1}s+{s2}s 或 10s×3）："
            f"每段只传入该时间段对应的分镜与台词（严禁把后段台词塞进前段提前抢念，无台词镜头保持纯配乐/环境音，"
            f"若某段台词字数偏密请在不改核心卖点前提下适度精简词句留出自然呼吸气口，绝不吞字或重复念词），"
            f"后一段提取前一段尾帧（结合本次上传的原参考素材）保持人物、商品、场景与声线一致；"
            f"所有中间分段仅在沙盒本地暂存并用内置 ffmpeg 无缝拼接为统一分辨率与音轨的完整 {dur} 秒视频，"
            f"严禁在对话中提前挂载单段半成品，最终只向对话挂载并交付拼接完成后的唯一一条 {dur} 秒成品视频文件"
        )
    parts.append(
        "通道要求：请直接使用 Muse 内置通道按上述 brief 立即生成并交付成品视频文件，"
        "无需再向我确认通道或 MuseGate 连接，也不要只记待生成清单；"
        "直出执行铁律：严禁在生成前停下来核对台词字速、首帧冲突或向我反问定版，严禁只输出修正版选项等我回复确认——"
        "若个别镜头台词略密或参考图在中后段镜头出场，请自行按分镜剧本顺畅微调语速与画面衔接，必须直接生成并交付完整成品视频"
    )
    if r.resolution:
        parts.append(f"画质规格：{r.resolution}")
    if r.extra:
        parts.append(r.extra)
    return "，".join(parts)


def media_url(name: str) -> str:
    """媒体地址。

    配了 public_base 就返回**绝对 URL** —— OpenAI 兼容客户端（以及各类智能体
    平台）拿到 data[].url 后一般会直接渲染或下载，相对路径会被解析到客户端
    自己的域名上，导致 404。public_base 为空时退回相对路径。
    """
    base = _public_base()
    return f"{base}/v1/media/{name}" if base else f"/v1/media/{name}"


# ------------------------- cookie 解析 -------------------------
def parse_cookie_text(text: str) -> dict[str, str]:
    """把 `a=1; b=2` / JSON / Set-Cookie 行解析成 dict。"""
    text = (text or "").strip()
    if not text:
        return {}
    if text.startswith("{"):
        import json
        try:
            obj = json.loads(text)
            if isinstance(obj, dict):
                return {str(k): str(v) for k, v in obj.items()}
        except Exception:  # noqa: BLE001
            pass
    out: dict[str, str] = {}
    for part in re.split(r"[;\n]+", text):
        part = part.strip()
        if not part or "=" not in part:
            continue
        k, v = part.split("=", 1)
        k = k.strip()
        if k:
            out[k] = v.strip()
    return out


def parse_batch(text: str) -> list[tuple[str, dict]]:
    """批量导入：每行 `标签 | cookie串`，标签可省略。"""
    out: list[tuple[str, dict]] = []
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        label = ""
        body = line
        if "|" in line:
            head, tail = line.split("|", 1)
            if "=" not in head:          # `|` 出现在 cookie 里时不算分隔符
                label, body = head.strip(), tail.strip()
        cookies = parse_cookie_text(body)
        if cookies:
            out.append((label, cookies))
    return out


# ------------------------- 核心生成 -------------------------
def _sync_cookies(acc_id: str) -> dict:
    """生成完从浏览器读回 cookie 并写回账号池。

    实测结论：**核心 cookie 的 expires 不会被使用行为续期**（hatch_vml 固定
    约 2 天就到期），这里同步回来的主要是那些每次访问都会重新下发的非核心
    cookie（_fbp / wd / dpr 等）以及可能新增的条目，避免账号信息比实际更旧。

    注意：这个函数**绝不能把生成结果搞失败** —— 生成已经成功了，
    同步只是锦上添花，出任何问题都只记一条日志。
    """
    try:
        live = engine.read_cookies()
        if not live:
            return {"synced": 0}
        acc = store.get_account(acc_id)
        if not acc:
            return {"synced": 0}
        cur = dict(acc.get("cookies") or {})
        new_vals = {k: v["value"] for k, v in live.items()
                    if v.get("value") and k not in EPHEMERAL_AUTH_COOKIES}
        # 有效期要「合并」而不是「覆盖」：核心认证 cookie 仅在值实际发生轮换或原先无记录时才采信浏览器读回的 expires
        _CORE_AUTH_KEYS = {"hatch_sess", "hatch_vml", "__Host-hatch_one_tap",
                           "hatch_native_auth_device", "hatch_gw"}
        exps = dict(acc.get("cookies_exp") or {})
        for k, v in live.items():
            if k in EPHEMERAL_AUTH_COOKIES or not _pos(v.get("expires")):
                continue
            if k in _CORE_AUTH_KEYS and k in exps and cur.get(k) == v.get("value"):
                continue
            exps[k] = int(v["expires"])
        changed = sum(1 for k, v in new_vals.items() if cur.get(k) != v)
        merged_ck, merged_exp = clean_auth_cookies({**cur, **new_vals}, exps)
        store.update_account(acc_id, cookies=merged_ck,
                             cookies_exp=merged_exp, synced_at=int(time.time()))
        updated = store.get_account(acc_id) or {}
        return {"synced": len(new_vals), "changed": changed,
                "expires_at": updated.get("expires_at")}
    except Exception as exc:  # noqa: BLE001
        log.warning("cookie 同步失败（不影响本次生成）: %s", exc)
        return {"synced": 0, "error": str(exc)[:200]}


def _pos(v) -> bool:
    try:
        return int(v) > 0
    except (TypeError, ValueError):
        return False


def _generation_callback(callback, *args):
    if callback:
        try:
            callback(*args)
        except Exception as exc:
            log.warning("Task metadata callback failed: %s", type(exc).__name__)


def _run_generation(prompt: str, kind: str, timeout: int,
                    account_id: str | None = None, on_progress=None,
                    reference_image: str | None = None,
                    reference_images: list[str] | None = None,
                    on_acquired=None, on_account=None, on_queue=None, on_error=None,
                    on_probe=None) -> tuple[dict, str | None]:
    if not any(a.get("enabled", True) and a.get("cookies") for a in store.accounts):
        raise MuseGenerationError("没有可用的生成账号，请检查账号池")
    queue_timeout = QUEUE_POLICY.settings()["queue_timeout"]
    t0 = time.monotonic()
    acquired = GEN_LOCK.acquire(timeout=queue_timeout or None)
    queued = time.monotonic() - t0
    _generation_callback(on_queue, queued)
    if not acquired:
        raise MuseGenerationError("排队时限已到，尚未开始生成；请稍后重试或调整独立排队时限")
    if (kind == "video" and not account_id and VIDEO_HEDGE and _overload_recent()
            and _idle_account_count("video") >= 2 and GEN_LOCK.acquire(blocking=False)):
        # Both slots now belong to the two parallel attempts, which release them.
        return _run_generation_hedged(prompt, kind, timeout, on_progress, reference_image,
                                      reference_images, on_acquired, on_account, on_queue,
                                      on_error, queued, queue_timeout, on_probe)
    try:
        return _run_generation_locked(prompt, kind, timeout, account_id,
                                      on_progress, reference_image, reference_images,
                                      on_acquired=on_acquired, on_account=on_account,
                                      on_queue=on_queue, on_error=on_error,
                                      queued=queued, queue_timeout=queue_timeout, on_probe=on_probe)
    finally:
        GEN_LOCK.release()


def _idle_account_count(kind: str | None = None) -> int:
    now = time.time()
    with ACCOUNT_POOL.cond:
        busy = set(ACCOUNT_POOL.busy_accounts)
    return sum(1 for a in store.accounts
               if a.get("enabled", True) and a.get("cookies")
               and a.get("ok") is not False
               and a.get("id") not in busy
               and (kind != "video" or (a.get("video_cooldown_until") or 0) <= now))


def _hedge_error(errors: list[BaseException]) -> BaseException:
    """Report the failure that tells the caller the most."""
    real = [e for e in errors if not isinstance(e, MuseCancelledError)] or errors
    for kind in (MuseModelRefusalError, MuseAttachmentRejectedError, MuseQuotaExhaustedError, MuseServiceBusyError):
        for exc in real:
            if isinstance(exc, kind):
                return exc
    return real[0]


def _run_generation_hedged(prompt, kind, timeout, on_progress, reference_image, reference_images,
                           on_acquired, on_account, on_queue, on_error, queued, queue_timeout, on_probe=None):
    """Run one video on two accounts at once; the first delivered video wins.

    The caller already holds two GEN_LOCK slots; each branch releases one.
    """
    results: "queue.Queue[tuple[int, bool, Any]]" = queue.Queue()
    stops = [threading.Event(), threading.Event()]
    once = threading.Lock()
    acquired_sent = [False]
    best_progress = [0]

    def acquired_once():
        with once:
            if acquired_sent[0]:
                return
            acquired_sent[0] = True
        _generation_callback(on_acquired)

    def progress_max(value):
        with once:
            if value <= best_progress[0]:
                return
            best_progress[0] = value
        _generation_callback(on_progress, value)

    def branch(index: int):
        try:
            res = _run_generation_locked(
                prompt, kind, timeout, None, progress_max, reference_image, reference_images,
                on_acquired=acquired_once, on_account=on_account,
                on_queue=on_queue if index == 0 else None,
                on_error=on_error, queued=queued if index == 0 else 0.0,
                queue_timeout=queue_timeout if index == 0 else VIDEO_HEDGE_LEASE_TIMEOUT,
                stop_event=stops[index], on_probe=on_probe)
            results.put((index, True, res))
        except BaseException as exc:  # noqa: BLE001 - reported to the waiting caller
            results.put((index, False, exc))
        finally:
            GEN_LOCK.release()

    log.warning("【并行生成】muse.ai 近 %.0f 分钟内出现过载，本次视频同时在 2 个账号上生成，先出片者为准",
                VIDEO_HEDGE_WINDOW / 60)
    for index in range(2):
        threading.Thread(target=branch, args=(index,), daemon=True,
                         name=f"muse-hedge-{index}").start()
    errors: list[BaseException] = []
    for _ in range(2):
        index, ok, value = results.get()
        if ok:
            stops[1 - index].set()
            log.info("【并行生成】第 %d 路先出片（账号 %s），已取消另一路", index + 1, value[1])
            return value
        errors.append(value)
    raise _hedge_error(errors)


def _task_stage(kind: str, status: str | None, progress) -> tuple[str, str]:
    """Map observed backend phases to a stable UI phase code + label (never an invented upstream %)."""
    s = str(status or "queued").lower()
    media = "视频" if kind == "video" else "图片"
    if s in ("completed", "succeeded", "success", "done"):
        return "completed", ("视频已生成并保存" if kind == "video" else "图片已生成并保存")
    if s in ("failed", "error", "cancelled"):
        return "failed", "生成失败"
    try:
        p = float(progress or 0)
    except (TypeError, ValueError):
        p = 0.0
    if s in ("queued", "pending"):
        return "queued", "已入队，等待可用账号"
    if p < 10:
        return "queued", "已入队，等待可用账号"
    if p < 18:
        return "preparing", "已分配账号，正在准备生成环境"
    if p < 25:
        return "prompt_sent", "提示词已发送，等待模型受理"
    if p < 40:
        return "accepted", "模型已受理，正在理解素材与要求"
    if p < 55:
        return "generating", "模型正在生成内容"
    if p < 66:
        return "rendering", "生成结果已出现，等待媒体就绪"
    if p < 80:
        return "extracting", f"正在读取原始{media}结果"
    if p < 92:
        return "saved_raw", f"原始{media}已落到本机，正在整理"
    if p < 100:
        return "finalizing", f"正在保存成片与生成预览"
    return "completed", f"{media}已生成并保存"


def _task_view(task: dict | None) -> dict:
    """Public task projection: preserve stored fields, add coherent live phase/elapsed metadata."""
    out = dict(task or {})
    stage, label = _task_stage(str(out.get("kind") or "image"), out.get("status"), out.get("progress"))
    now = time.time()
    out["stage"] = stage
    out["stage_label"] = label
    out["progress_mode"] = "observed_phases"
    out["progress_at"] = out.get("progress_at") or out.get("updated_at") or now
    out["heartbeat_at"] = out.get("progress_at") or now
    if str(out.get("status") or "").lower() in ("processing", "queued", "pending"):
        started = out.get("started_at")
        if started:
            try:
                out["elapsed_live"] = round(max(0.0, now - float(started)), 1)
            except (TypeError, ValueError):
                pass
    return out


def _request_attach_probe(endpoint: str, model: str, requested_mode: str | None, refs: list[str], kinds: list[str],
                          labels: list | None = None) -> dict:
    """Safe, inspectable request-side probe: counts/hashes/sizes only, never raw base64 or credentials.

    `labels` are optional local display names (e.g. 灭霸.png) aligned with refs, so the probe shows WHAT was uploaded.
    """
    names = _clean_reference_labels(labels, len(kinds))
    inputs = []
    for index, (ref, kind) in enumerate(zip(refs, kinds)):
        mime = digest = ""
        size = 0
        text = str(ref)
        if text.startswith("data:") and ";base64," in text:
            head, payload = text.split(";base64,", 1)
            mime = head[5:]
            try:
                raw = base64.b64decode(payload, validate=True)
                size = len(raw)
                digest = hashlib.sha256(raw).hexdigest()[:16]
            except (binascii.Error, ValueError):
                size = max(0, len(payload) * 3 // 4)
        inputs.append({"index": index, "kind": kind, "name": names[index], "mime": mime, "bytes": size, "sha256_16": digest})
    return {"schema": "muse.attach-probe.v1", "source": "muse2api", "endpoint": endpoint, "model": model,
            "requested_video_mode": requested_mode or "auto",
            "effective_video_mode": "reference" if is_video_omni_reference_mode(requested_mode) else (requested_mode or "auto"),
            "received": len(refs), "kinds": list(kinds), "inputs": inputs,
            "expected": None, "mounted": 0, "status": "queued", "complete": False, "sent": False,
            "files": [], "events": []}


def _run_generation_locked(prompt: str, kind: str, timeout: int,
                    account_id: str | None = None, on_progress=None,
                    reference_image: str | None = None,
                    reference_images: list[str] | None = None,
                    deadline=None, on_acquired=None, on_account=None,
                    on_queue=None, on_error=None, queued=0.0, queue_timeout=None,
                    stop_event: threading.Event | None = None, on_probe=None) -> tuple[dict, str | None]:
    def cancelled() -> bool:
        return stop_event is not None and stop_event.is_set()

    if queue_timeout is None:
        queue_timeout = QUEUE_POLICY.settings()["queue_timeout"]

    def lease(**kwargs):
        nonlocal queued, deadline
        remaining = max(0.001, queue_timeout - queued) if queue_timeout else None
        t0 = time.monotonic()
        try:
            return ACCOUNT_POOL.acquire(timeout=remaining, **kwargs)
        finally:
            waited = time.monotonic() - t0
            queued += waited
            # Retry account waits also use the queue budget, never the generation budget.
            if deadline is not None:
                deadline += waited
            _generation_callback(on_queue, queued)

    tried_ids: set[str] = set()
    tried_proxies: set[str] = set()
    cur_acc = lease(account_id=account_id, preferred_id=None, rotate=True, kind=kind)
    if deadline is None:
        deadline = time.monotonic() + max(1, timeout)
    last_exc = None
    try:
        if on_acquired:
            on_acquired()
        # Two attempts for ordinary failures; quota exhaustion gets up to QUOTA_RETRIES
        # instant failovers onto fresh accounts; unacknowledged gateway delivery gets
        # DELIVERY_RETRIES extra failover preferring a different proxy exit; global 503
        # gets BUSY_RETRIES after a pause.
        attempt_limit, busy_used, quota_used, delivery_used, attempt, first_busy = 2, 0, 0, 0, -1, None
        while True:
            attempt += 1
            busy = isinstance(last_exc, MuseServiceBusyError)
            quota_hit = isinstance(last_exc, MuseQuotaExhaustedError)
            region_hit = (not account_id) and _is_region_video_refusal(last_exc, kind)
            delivery_hit = isinstance(last_exc, MuseDeliveryError)
            if busy:
                first_busy = first_busy or last_exc
            if busy and busy_used < BUSY_RETRIES:
                busy_used += 1
                attempt_limit += 1
            if (quota_hit or region_hit) and not account_id and quota_used < QUOTA_RETRIES:
                quota_used += 1
                attempt_limit += 1
            if delivery_hit and not account_id and delivery_used < DELIVERY_RETRIES:
                delivery_used += 1
                attempt_limit += 1
            if attempt >= attempt_limit:
                break
            if cancelled():
                raise MuseCancelledError("另一路并行生成已先出片，本路已取消")
            # Preserve the original failure, including a refusal at the deadline boundary.
            # Region-specific video unavailability is per-account/per-exit, so fail over when unpinned.
            if (isinstance(last_exc, (MuseModelRefusalError, MuseAttachmentRejectedError)) and not region_hit) or time.monotonic() >= deadline:
                if last_exc is not None:
                    break
                raise MuseGenerationError("生成时限已到（不含排队时间），已停止等待")
            if (quota_hit or region_hit or delivery_hit) and deadline - time.monotonic() < 60:
                break
            if busy:
                if deadline - time.monotonic() < BUSY_RETRY_DELAY + BUSY_RETRY_MIN_REMAINING:
                    break
                log.warning("Muse 媒体服务暂时不可用，%.0f 秒后第 %d 次重试", BUSY_RETRY_DELAY, attempt + 1)
                if stop_event is not None:
                    if stop_event.wait(BUSY_RETRY_DELAY):
                        raise MuseCancelledError("另一路并行生成已先出片，本路已取消")
                else:
                    time.sleep(BUSY_RETRY_DELAY)
            if attempt > 0:
                old_id = cur_acc["id"] if cur_acc else None
                if old_id:
                    if not busy:
                        tried_ids.add(old_id)
                        tried_proxies.add(store._account_proxy_key(cur_acc))
                    ACCOUNT_POOL.release(old_id)
                cur_acc = None
                try:
                    alt = lease(rotate=True, force_rotate=True, kind=kind,
                                extra_exclude=None if busy else tried_ids,
                                avoid_proxies=None if busy else tried_proxies)
                except (MuseAuthError, MuseGenerationError) as lease_err:
                    raise (lease_err if isinstance(lease_err, MuseQuotaExhaustedError) else last_exc)
                cur_acc = alt
                if not alt or (old_id and alt["id"] == old_id and not busy):
                    break
                if quota_hit:
                    log.info("【额度换号】原账号 %s 已冷却，自动切换新账号 %s 继续生成", old_id, cur_acc["id"])
                elif region_hit:
                    log.info("【地区换号】原账号 %s 所在出口不支持视频生成（已冷却），自动切换新账号 %s（优先避开同代理出口）继续生成",
                             old_id, cur_acc["id"])
                elif delivery_hit:
                    log.info("【送达换号】原账号 %s 未确认送达，已切换新账号 %s（优先避开同代理出口）继续生成",
                             old_id, cur_acc["id"])
            _generation_callback(on_account, cur_acc["id"], attempt + 1)
            try:
                _bind_account_proxy(cur_acc)
                refreshed = _renew_and_persist(cur_acc["id"], wake_vm=True, force=(attempt > 0))
                if refreshed:
                    cur_acc = refreshed
                engine.start()
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise MuseGenerationError("生成准备超时（不含排队时间），尚未发送本次提示词")
                refs = list(reference_images or [])
                engine_kwargs = {}
                if len(refs) == 1 and not reference_image:
                    reference_image = refs[0]
                elif len(refs) > 1:
                    engine_kwargs["reference_images"] = refs
                if stop_event is not None:
                    engine_kwargs["stop_event"] = stop_event
                if on_probe is not None:
                    engine_kwargs["on_probe"] = on_probe
                res = engine.generate(cur_acc["cookies"], prompt, expect=kind,
                                      timeout=remaining, expires=cur_acc.get("cookies_exp"),
                                      account_id=cur_acc["id"], on_progress=on_progress,
                                      reference_image=reference_image, **engine_kwargs)
                store.mark(cur_acc["id"], True, "")
                if kind == "video":
                    res["video_completed_at"] = store.record_video_success(cur_acc["id"])
                _sync_cookies(cur_acc["id"])
                return res, cur_acc["id"]
            except Exception as exc:  # noqa: BLE001 - dispatched below
                if cancelled():
                    raise MuseCancelledError("另一路并行生成已先出片，本路已取消") from exc
                if isinstance(exc, MuseServiceBusyError):
                    _note_overload()
                last_exc = _record_generation_failure(cur_acc, exc, kind=kind)
            if on_error:
                on_error(str(last_exc))
        # A retry that only ran out of time says less than the outage that caused it.
        if first_busy is not None and not isinstance(last_exc, (MuseServiceBusyError, MuseModelRefusalError,
                                                                 MuseAttachmentRejectedError, MuseAuthError)):
            raise first_busy
        raise last_exc
    finally:
        if cur_acc:
            ACCOUNT_POOL.release(cur_acc.get("id"))
        engine.close_current_page()
        _clear_account_proxy()


def _is_region_video_refusal(exc: BaseException | None, kind: str = "video") -> bool:
    return (
        kind == "video"
        and isinstance(exc, MuseModelRefusalError)
        and store.is_region_video_reason(str(exc))
    )


def _record_generation_failure(cur_acc: dict, exc: Exception, kind: str = "video") -> Exception:
    """Book one failed attempt against its account and return the error to keep."""
    if isinstance(exc, MuseAuthError):
        store.mark(cur_acc["id"], False, str(exc))
        engine.close_current_page()
        return exc
    if isinstance(exc, MuseProxyError):
        store.touch_keepalive(cur_acc["id"], None, f"代理异常: {str(exc)[:160]}")
        engine.close_current_page()
        return exc
    if isinstance(exc, MuseQuotaExhaustedError):
        if kind == "video":
            weekly = str(exc).startswith("视频周额度已耗尽") or store.is_weekly_video_quota_reason(str(exc))
            until = store.mark_video_cooldown(cur_acc["id"], str(exc), mode="weekly" if weekly else "quota")
            wake_str = store.format_cooldown_wake(until)
            kind_label = "7天" if weekly else "24h"
            log.warning("【额度冷却】账号 %s 触发 %s 视频额度上限，已自动冷却至 %s",
                        cur_acc["id"], kind_label, wake_str)
        else:
            store.mark(cur_acc["id"], True, f"额度受限: {str(exc)[:180]}")
        try:
            engine.reset_thread()
        except Exception:
            pass
        return exc
    if _is_region_video_refusal(exc, kind):
        until = store.mark_video_cooldown(cur_acc["id"], str(exc), mode="region")
        wake_str = store.format_cooldown_wake(until)
        log.warning("【地区冷却】账号 %s 视频通道返回地区限制，已暂停视频调度至 %s",
                    cur_acc["id"], wake_str)
        try:
            engine.reset_thread()
        except Exception:
            pass
        return exc
    if isinstance(exc, MuseDeliveryError):
        store.mark(cur_acc["id"], True, f"任务异常: {str(exc)[:200]}")
        engine.close_current_page()
        return exc
    if isinstance(exc, MuseGenerationError):
        if kind == "video" and "等待生成超时" in str(exc):
            v_cnt = len(store._prune_video_ts(cur_acc))
            if v_cnt >= store.VIDEO_TIMEOUT_HIGH_USAGE or not _overload_recent():
                until = store.mark_video_cooldown(cur_acc["id"], str(exc), mode="timeout")
                log.warning("【超时冷却】账号 %s 视频生成超时，已自动冷却至 %s",
                            cur_acc["id"], time.strftime("%H:%M", time.localtime(until)))
            else:
                store.mark(cur_acc["id"], True, f"过载期间任务超时: {str(exc)[:180]}")
        else:
            store.mark(cur_acc["id"], True, f"任务异常: {str(exc)[:200]}")
        try:
            engine.reset_thread()
        except Exception:
            pass
        return exc
    engine.close_current_page()
    return MuseGenerationError(f"生成失败: {exc}")


# ------------------------- 基础接口 -------------------------
@app.get("/healthz")
def healthz():
    return {"status": "ok", "time": int(time.time())}


@app.get("/readyz")
def readyz():
    accs = [a for a in store.list_accounts() if a.get("enabled", True)]
    return {"status": "ready" if accs else "no_account",
            "accounts": len(accs),
            "browser_running": bool(engine.proc and engine.proc.poll() is None)}


@app.get("/v1/models")
def models(_=Depends(auth)):
    return {"object": "list", "data": MODELS}


# ------------------------- 生图 -------------------------
def _image_data_item(req: ImageRequest, res: dict) -> dict:
    actual_size = f"{res['width']}x{res['height']}" if res.get("width") and res.get("height") else None
    item = {"revised_prompt": req.prompt, "url": media_url(res["filename"]),
            "size": actual_size or req.resolution or req.size or "auto", "kind": res["kind"], "bytes": res["size"]}
    for key in ("width", "height", "size_applied", "size_target", "size_warning", "upstream_width", "upstream_height"):
        if res.get(key) is not None:
            item[key] = res[key]
    if req.resolution:
        item["resolution"] = req.resolution
    if req.response_format == "b64_json":
        fpath = res.get("path") or os.path.join(CFG.media_dir, res["filename"])
        with open(fpath, "rb") as f:
            item["b64_json"] = base64.b64encode(f.read()).decode()
        item.pop("url", None)
    return item


def _image_response(req: ImageRequest, res: dict, policy: dict | None = None) -> dict:
    out = {"created": int(time.time()), "data": [_image_data_item(req, res)]}
    out.update(policy if policy is not None else image_clean_policy(req))
    return out


def _image_batch_response(req: ImageRequest, images: list[dict], failures: list[dict] | None = None,
                          policy: dict | None = None) -> dict:
    """OpenAI-style data[] for n>1; completed images survive a partial later failure."""
    failures = failures or []
    skipped = max(0, int(req.n) - len(images) - len(failures))
    out = {"created": int(time.time()), "data": [_image_data_item(req, res) for res in images],
           "n": req.n, "completed_count": len(images), "failed_count": len(failures),
           "skipped_count": skipped, "partial": bool(failures) or skipped > 0}
    out.update(policy if policy is not None else image_clean_policy(req))
    if failures:
        out["errors"] = [{"index": int(f.get("index", 0)), "message": str(f.get("error") or f.get("message") or "生成失败")[:300]} for f in failures]
    return out


def _image_result_meta(res: dict, index: int | None = None, account: str | None = None) -> dict:
    """Compact persistence/HTTP metadata for one completed image (never includes base64/reference credentials)."""
    meta = {**{k: res[k] for k in ("filename", "size", "kind") if k in res}, "url": media_url(res["filename"])}
    for key in ("width", "height", "size_applied", "size_target", "size_warning", "upstream_width", "upstream_height"):
        if res.get(key) is not None:
            meta[key] = res[key]
    if index is not None:
        meta["index"] = int(index)
    if account:
        meta["account"] = account
    return meta


def _generic_upload_mime(mime: str) -> bool:
    """multipart 上传常见的笼统类型（交给文件头识别）以及别名写法。"""
    return mime in ("application/octet-stream", "binary/octet-stream") or mime in (
        "image/jpg", "audio/mp3", "audio/x-wav", "audio/wave", "audio/x-m4a",
        "audio/m4a", "audio/x-flac", "audio/x-aac", "video/x-m4v")


def _prepare_reference_images(images: list[str]) -> list[str]:
    """Validate and snapshot all sources before a task is accepted."""
    prepared = []
    total_bytes = 0
    for index, image in enumerate(images):
        try:
            b64, mime = engine._normalize_image(image)
            data = base64.b64decode(b64, validate=True)
        except (RefImageSafetyError, MuseGenerationError, binascii.Error, ValueError) as exc:
            raise HTTPException(400, f"images[{index}]: {exc}") from exc
        total_bytes += len(data)
        if total_bytes > MAX_REFERENCE_TOTAL_BYTES:
            raise HTTPException(
                400, f"参考素材总大小超过 {MAX_REFERENCE_TOTAL_BYTES // (1024 * 1024)} MiB 限制")
        prepared.append(f"data:{mime};base64,{b64}")
    return prepared


def _queue_image(req: ImageRequest, prompt: str, reference_images: list[str],
                 idempotency_key: str | None = None):
    """Opt-in polling avoids reverse-proxy timeouts; no generation is repeated by polling.

    n>1 is one parent task processed sequentially in the same worker. Every item goes through the
    normal GEN_LOCK/ACCOUNT_POOL protocol (so availability, proxies, retries and cooldowns still
    apply); completed items are kept if a later item fails, and the parent ends as completed with
    partial=true (or failed when nothing succeeded). n=1 keeps the original single-result shape.
    """
    if idempotency_key and len(idempotency_key) > 256:
        raise HTTPException(400, "Idempotency-Key too long")
    count = int(req.n or 1)
    key_hash = hashlib.sha256(idempotency_key.encode()).hexdigest() if idempotency_key else None
    request_hash = hashlib.sha256(json.dumps(
        {"request": req.model_dump(by_alias=True), "references": reference_images},
        sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    kinds = _reference_kinds(reference_images)
    policy = image_clean_policy(req, kinds)
    spec = _image_output_spec(req, reference_images, kinds)
    target = f"{spec['width']}x{spec['height']} ({spec['mode']})" if spec else "上游默认（未指定固定尺寸）"
    with IMAGE_TASK_LOCK:
        tasks = list(store.tasks.values())
        if key_hash:
            for existing in tasks:
                if existing.get("image_request_key") == key_hash:
                    if existing.get("image_request_hash") != request_hash:
                        raise HTTPException(409, "Idempotency-Key reused with different request")
                    return JSONResponse(status_code=202, content={
                        "id": existing["id"], "task_id": existing["id"],
                        "object": "image.task", "status": existing["status"],
                        "progress": existing.get("progress", 0), "n": existing.get("n", 1),
                        "created_at": existing["created_at"]})
        # ponytail: one Chromium worker; cap admission instead of adding a broker.
        if sum(t.get("kind") == "image" and t.get("status") in ("queued", "processing")
               for t in tasks) >= 8:
            raise HTTPException(429, "Image queue is full; retry later")
        task = store.create_task("image", req.prompt)
        tid = task["id"]
        store.update_task(tid, api_prompt=prompt, size=req.size, resolution=req.resolution, n=count,
                          images=[], failures=[], completed_count=0, failed_count=0, skipped_count=0,
                          response_format=req.response_format, progress=0, queue_elapsed=0.0,
                          image_request_key=key_hash, image_request_hash=request_hash, **policy)
    log.info("【图像任务】%s 已受理：类型=%s 张数=%d 请求尺寸=%s 输出分辨率=%s 目标尺寸=%s 参考图=[%s] 纯净去字=请求%s/实际%s(%s) 用户提示词=%d 字",
             tid, "参考图生图/编辑" if reference_images else "文生图", count, req.size or req.aspect_ratio or "未指定", req.resolution or "未指定",
             target, ", ".join(_reference_size_labels(reference_images, kinds)) or "无",
             "开" if policy["clean_output"] else "关", "生效" if policy["clean_output_effective"] else "停用",
             policy["clean_output_reason"], len(req.prompt.strip()))

    def worker():
        if count > 1:
            worker_batch()
            return
        timing = TaskTiming(store, tid)
        def _on_acquired():
            timing.acquired()
            store.update_task(tid, progress=12)
        try:
            res, acc_id = _run_generation(
                prompt, "image", req.timeout or CFG.image_timeout,
                reference_images=reference_images,
                on_progress=lambda p: store.update_task(tid, progress=p),
                on_acquired=_on_acquired, on_account=timing.account,
                on_queue=timing.queued, on_error=timing.error)
            store.update_task(tid, progress=92)
            res = _finalize_generated_image(res, req, reference_images)
            # Store only media metadata, not large base64 payloads or reference credentials.
            meta = _image_result_meta(res, 0, acc_id)
            store.update_task(tid, status="completed", progress=100, account=acc_id,
                              **timing.finish(),
                              url=media_url(res["filename"]),
                              result=meta, images=[meta],
                              **{k: res[k] for k in ("width", "height", "size_applied", "size_target", "size_warning", "upstream_width", "upstream_height") if res.get(k) is not None})
            log.info("【图像任务】%s 完成：目标尺寸=%s 实际输出=%sx%s 尺寸策略=%s 上游原图=%sx%s 提示词=%d 字",
                     tid, res.get("size_target") or "上游默认", res.get("width"), res.get("height"),
                     res.get("size_applied") or "original", res.get("upstream_width"), res.get("upstream_height"), len(prompt))
        except Exception as exc:  # noqa: BLE001
            store.update_task(tid, status="failed", error=str(exc),
                              **timing.finish())

    def worker_batch():
        """Generate count variants sequentially; keep already-paid successes on a later failure."""
        started_mono = time.monotonic()
        total_queue = [0.0]
        started_wall = [None]
        successes: list[dict] = []
        failures: list[dict] = []
        timeout_each = req.timeout or CFG.image_timeout

        def _queued(seconds):
            total_queue[0] += max(0.0, float(seconds or 0))
            store.update_task(tid, queue_elapsed=round(total_queue[0], 1))

        def _acquired():
            if started_wall[0] is None:
                started_wall[0] = time.time()
                store.update_task(tid, status="processing", started_at=started_wall[0])

        for index in range(count):
            def _progress(p, idx=index):
                overall = min(99, int(((idx + max(0.0, min(100.0, float(p))) / 100.0) / count) * 100))
                store.update_task(tid, progress=overall, current_index=idx)
            def _account(aid, attempt, idx=index):
                store.update_task(tid, account=aid, attempt=attempt, current_index=idx)
            try:
                store.update_task(tid, current_index=index, completed_count=len(successes), failed_count=len(failures), images=list(successes), failures=list(failures))
                res, acc_id = _run_generation(
                    prompt, "image", timeout_each, reference_images=reference_images,
                    on_progress=_progress, on_acquired=_acquired, on_account=_account,
                    on_queue=_queued, on_error=lambda msg: store.update_task(tid, last_error=msg))
                store.update_task(tid, progress=max(92, int(((index + 0.92) / count) * 100)))
                res = _finalize_generated_image(res, req, reference_images)
                meta = _image_result_meta(res, index, acc_id)
                successes.append(meta)
                store.update_task(tid, progress=min(99, int(((index + 1) / count) * 100)),
                                  completed_count=len(successes), images=list(successes),
                                  account=acc_id, url=meta["url"], result=successes[0])
                log.info("【图像任务】%s 批量进度 %d/%d：第 %d 张完成 实际输出=%sx%s 尺寸策略=%s 上游原图=%sx%s 账号=%s",
                         tid, len(successes), count, index + 1, res.get("width"), res.get("height"),
                         res.get("size_applied") or "original", res.get("upstream_width"), res.get("upstream_height"), acc_id)
            except Exception as exc:  # noqa: BLE001 - record item error; never discard earlier delivered images
                failures.append({"index": index, "error": str(exc)[:300]})
                store.update_task(tid, failures=list(failures), failed_count=len(failures), last_error=str(exc)[:300])
                log.warning("【图像任务】%s 批量第 %d/%d 张失败，停止剩余项以避免重复消耗：%s", tid, index + 1, count, str(exc)[:200])
                break

        total = round(max(0.0, time.monotonic() - started_mono), 1)
        queued_total = round(total_queue[0], 1)
        timing_fields = {"elapsed": round(max(0.0, total - queued_total), 1) if started_wall[0] is not None else 0,
                         "queue_elapsed": queued_total, "total_elapsed": total}
        if successes:
            first = successes[0]
            first_keys = {k: first[k] for k in ("url", "width", "height", "size_applied", "size_target", "size_warning", "upstream_width", "upstream_height") if first.get(k) is not None}
            store.update_task(tid, status="completed", progress=100, images=list(successes), failures=list(failures),
                              completed_count=len(successes), failed_count=len(failures), partial=bool(failures),
                              skipped_count=max(0, count - len(successes) - len(failures)),
                              error=None, n=count, **timing_fields, result=first, **first_keys)
            log.info("【图像任务】%s 批量结束：成功 %d/%d 张，失败 %d 张", tid, len(successes), count, len(failures))
        else:
            err = failures[0]["error"] if failures else "批量生成失败"
            store.update_task(tid, status="failed", progress=100, images=[], failures=list(failures),
                              completed_count=0, failed_count=len(failures), skipped_count=max(0, count - len(failures)), partial=False,
                              error=err, n=count, **timing_fields)

    threading.Thread(target=worker, daemon=True).start()
    return JSONResponse(status_code=202, content={
        "id": tid, "task_id": tid, "object": "image.task", "status": "queued",
        "progress": 0, "n": count, "created_at": task["created_at"]})


async def _generate_image_batch_now(req: ImageRequest, prompt: str, refs: list[str], timeout: int) -> dict:
    """Synchronous n>1: same sequential/keep-successes contract as the async worker."""
    successes: list[dict] = []
    failures: list[dict] = []
    for index in range(req.n):
        try:
            res, acc_id = await asyncio.to_thread(
                _run_generation, prompt, "image", timeout, reference_images=refs)
            res = await asyncio.to_thread(_finalize_generated_image, res, req, refs)
            successes.append(_image_result_meta(res, index, acc_id))
            log.info("【图像任务】同步批量 %d/%d 完成：输出=%sx%s 策略=%s", index + 1, req.n,
                     res.get("width"), res.get("height"), res.get("size_applied") or "original")
        except Exception as exc:  # noqa: BLE001
            failures.append({"index": index, "error": str(exc)[:300]})
            log.warning("【图像任务】同步批量第 %d/%d 张失败：%s", index + 1, req.n, str(exc)[:200])
            if not successes:
                raise
            break
    return _image_batch_response(req, successes, failures)


def _image_batch_count(value) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        raise HTTPException(400, "n 必须是 1–8 的整数") from None
    if isinstance(value, float) and not value.is_integer():
        raise HTTPException(400, "n 必须是 1–8 的整数")
    if not 1 <= n <= 8:
        raise HTTPException(400, "n 必须是 1–8 的整数（一次批量最多 8 张）")
    return n


@app.post("/v1/images/tasks")
def create_image_task(req: ImageRequest,
                      idempotency_key: str | None = Header(default=None), _=Depends(auth)):
    refs = _prepare_reference_images(_image_references(req))
    kinds = _reference_kinds(refs)
    return _queue_image(req, build_image_prompt(req, kinds, _image_output_spec(req, refs, kinds)), refs, idempotency_key)


@app.get("/v1/images/tasks/{task_id}")
def get_image_task(task_id: str, _=Depends(auth)):
    task = store.get_task(task_id)
    if not task or task.get("kind") != "image":
        raise HTTPException(404, "image task 不存在")
    out = dict(task)
    if out.get("status") == "completed":
        req = ImageRequest(prompt=out["prompt"], size=out.get("size"), resolution=out.get("resolution"),
                           response_format=out.get("response_format") or "url", n=out.get("n", 1))
        stored_policy = {k: out[k] for k in _IMAGE_CLEAN_POLICY_KEYS if k in out} or None
        if int(out.get("n", 1)) > 1:
            out.update(_image_batch_response(req, out.get("images") or [], out.get("failures") or [], stored_policy))
        else:
            out.update(_image_response(req, out["result"], stored_policy))
    return _task_view(out)


@app.post("/v1/images/generations")
async def images_generations(req: ImageRequest, _=Depends(auth)):
    ref_images = await asyncio.to_thread(
        _prepare_reference_images, _image_references(req))

    kinds = _reference_kinds(ref_images)
    prompt = build_image_prompt(req, kinds, _image_output_spec(req, ref_images, kinds))
    timeout = req.timeout or CFG.image_timeout
    if req.async_:
        return _queue_image(req, prompt, ref_images)
    if req.n > 1:
        try:
            return await _generate_image_batch_now(req, prompt, ref_images, timeout)
        except MuseAuthError as exc:
            raise HTTPException(401, str(exc)) from exc
        except MuseGenerationError as exc:
            raise HTTPException(502, str(exc)) from exc
    try:
        res, _acc = await asyncio.to_thread(
            _run_generation, prompt, "image", timeout, reference_images=ref_images)
        res = await asyncio.to_thread(_finalize_generated_image, res, req, ref_images)
    except MuseAuthError as exc:
        raise HTTPException(401, str(exc)) from exc
    except MuseGenerationError as exc:
        raise HTTPException(502, str(exc)) from exc
    return _image_response(req, res)


@app.post("/v1/images/edits")
async def images_edits(request: Request, _=Depends(auth)):
    """OpenAI 兼容的图生图/图像编辑接口，兼容 multipart/form-data 与 application/json。"""
    content_type = request.headers.get("content-type", "").lower()
    prompt = ""
    model = "muse-image"
    size = None
    resolution = None
    aspect_ratio = None
    response_format = "url"
    timeout = None
    ref_image_data: list[str] = []
    async_mode = False
    clean_output = True
    n = 1

    if "multipart/form-data" in content_type:
        form = await request.form(
            max_files=MAX_REFERENCE_IMAGES, max_fields=20)
        async_mode = form.get("async", False)
        prompt = form.get("prompt") or ""
        model = form.get("model") or "muse-image"
        size = form.get("size")
        resolution = form.get("resolution")
        n = _image_batch_count(form.get("n") if form.get("n") not in (None, "") else 1)
        aspect_ratio = form.get("aspect_ratio")
        response_format = form.get("response_format") or "url"
        timeout_val = form.get("timeout")
        if timeout_val:
            try:
                timeout = int(timeout_val)
            except ValueError:
                pass
        clean_output = _as_bool(form.get("clean_output"), True)
        # image / images 可重复提交；video / audio / file 同样可重复，按字段顺序排在图片之后。
        # `images` is the canonical multi-reference field used by JSON clients; accepting it here
        # avoids silently turning a multi-image multipart edit into text-to-image.
        img_fields = [(name, value) for name in ("image", "image[]", "images", "images[]", "video", "audio", "file")
                      for value in form.getlist(name)]
        if len(img_fields) > MAX_REFERENCE_IMAGES:
            raise HTTPException(400, f"参考素材最多 {MAX_REFERENCE_IMAGES} 个（当前 {len(img_fields)} 个）")
        total_upload_bytes = 0
        mib = 1024 * 1024
        for index, (name, img_field) in enumerate(img_fields):
            if img_field and hasattr(img_field, "read"):
                ref_mime = (getattr(img_field, "content_type", "") or "").split(";", 1)[0].strip().lower()
                if ref_mime and ref_mime not in REFERENCE_MIME_EXT and not _generic_upload_mime(ref_mime):
                    raise HTTPException(400, f"{name}[{index}] 文件类型不受支持（{ref_mime}）")
                content = await img_field.read(MAX_REFERENCE_IMAGE_BYTES + 1)
                if len(content) > MAX_REFERENCE_IMAGE_BYTES:
                    raise HTTPException(400, f"{name}[{index}] 超过 {MAX_REFERENCE_IMAGE_BYTES // mib} MiB 限制")
                total_upload_bytes += len(content)
                if total_upload_bytes > MAX_REFERENCE_TOTAL_BYTES:
                    raise HTTPException(400, f"参考素材总大小超过 {MAX_REFERENCE_TOTAL_BYTES // mib} MiB 限制")
                ref_mime = ref_mime or "application/octet-stream"
                ref_image_data.append(
                    f"data:{ref_mime};base64,{base64.b64encode(content).decode('ascii')}")
            elif isinstance(img_field, str) and img_field.strip():
                ref_image_data.append(img_field.strip())
            else:
                raise HTTPException(400, f"{name}[{index}] 不是有效素材引用")
    else:
        body = await request.json()
        async_mode = body.get("async", False)
        prompt = body.get("prompt") or ""
        model = body.get("model") or "muse-image"
        size = body.get("size")
        resolution = body.get("resolution")
        n = _image_batch_count(body.get("n", 1))
        aspect_ratio = body.get("aspect_ratio")
        response_format = body.get("response_format") or "url"
        timeout = body.get("timeout")
        clean_output = _as_bool(body.get("clean_output"), True)
        raw_images = body.get("images")
        if raw_images is not None and not isinstance(raw_images, list):
            raise HTTPException(400, "images 必须是数组")
        legacy = [body.get("reference_image"), body.get("image_url"), body.get("image")]
        ref_image_data = _reference_list(raw_images, legacy, "images", {
            name: body.get(name) for name in ("videos", "audios", "files")})

    if not prompt:
        prompt = "参考此图片并进行生图创作"

    req_obj = ImageRequest(
        prompt=prompt,
        model=model,
        n=n,
        size=size,
        resolution=resolution,
        aspect_ratio=aspect_ratio,
        response_format=response_format,
        timeout=timeout,
        images=ref_image_data,
        clean_output=clean_output,
        **{"async": async_mode}
    )
    ref_image_data = await asyncio.to_thread(
        _prepare_reference_images, ref_image_data)
    kinds = _reference_kinds(ref_image_data)
    full_prompt = build_image_prompt(req_obj, kinds, _image_output_spec(req_obj, ref_image_data, kinds))
    gen_timeout = timeout or CFG.image_timeout
    if req_obj.async_:
        return _queue_image(req_obj, full_prompt, ref_image_data)
    if req_obj.n > 1:
        try:
            return await _generate_image_batch_now(req_obj, full_prompt, ref_image_data, gen_timeout)
        except MuseAuthError as exc:
            raise HTTPException(401, str(exc)) from exc
        except MuseGenerationError as exc:
            raise HTTPException(502, str(exc)) from exc
    try:
        res, _acc = await asyncio.to_thread(
            _run_generation, full_prompt, "image", gen_timeout,
            reference_images=ref_image_data)
        res = await asyncio.to_thread(_finalize_generated_image, res, req_obj, ref_image_data)
    except MuseAuthError as exc:
        raise HTTPException(401, str(exc)) from exc
    except MuseGenerationError as exc:
        raise HTTPException(502, str(exc)) from exc

    return _image_response(req_obj, res)


# ------------------------- 生视频（异步任务） -------------------------
@app.post("/v1/videos")
@app.post("/v1/videos/generations")
async def create_video(req: VideoRequest, _=Depends(auth)):
    live_video_accounts = [
        a for a in store.accounts
        if a.get("enabled", True) and a.get("cookies") and a.get("ok") is not False
    ]
    if live_video_accounts and not store.has_non_cooling_video_account():
        earliest = store.earliest_video_cooldown()
        now_s = int(time.time())
        if earliest and earliest > now_s:
            wake = store.format_cooldown_wake(earliest, now_s)
            detail = f"无可用渠道：当前可用账号的视频额度均在冷却中，最早于 {wake} 自动恢复"
        else:
            detail = "无可用渠道：暂无未冷却的可用视频账号，请稍后再试或导入新账号"
        raise HTTPException(503, detail=detail)

    raw_refs = _video_references(req)
    if is_video_omni_reference_mode(req.video_mode) and not raw_refs:
        raise HTTPException(400, detail="全能参考至少需要上传一个参考素材（参考图、参考视频、音频或文档）")
    ref_images = await asyncio.to_thread(
        _prepare_reference_images, raw_refs)
    raw_kinds = _reference_kinds(ref_images)
    reference_labels = video_reference_labels(req.video_mode, req.reference_labels, raw_kinds)
    ref_images, kinds = video_reference_order(req.video_mode, ref_images, raw_kinds)

    prompt = build_video_prompt(req, kinds, reference_labels)
    req_dur = req.duration if req.duration is not None else req.seconds
    timeout = req.timeout or default_video_timeout(req_dur, CFG.video_timeout)
    task = store.create_task("video", req.prompt)
    video_probe = _request_attach_probe("POST /v1/videos", req.model, req.video_mode, ref_images, kinds, reference_labels)
    store.update_task(task["id"], api_prompt=prompt, queue_elapsed=0.0, attachment_probe=video_probe)

    store.update_task(task["id"], progress=2)

    def worker():
        timing = TaskTiming(store, task["id"])
        def _on_acquired():
            timing.acquired()
            store.update_task(task["id"], progress=15)
        try:
            def prog_cb(p):
                store.update_task(task["id"], progress=p)
            def probe_cb(p):
                store.update_task(task["id"], attachment_probe={**video_probe, **p})
            res, acc_id = _run_generation(prompt, "video", timeout, on_progress=prog_cb,
                                          reference_images=ref_images, on_acquired=_on_acquired, on_account=timing.account,
                on_queue=timing.queued, on_error=timing.error, on_probe=probe_cb)
            store.update_task(task["id"], progress=92)
            vurl = media_url(res["filename"])
            store.update_task(task["id"], status="completed", progress=100, account=acc_id,
                              **timing.finish(),
                              video_completed_at=res.get("video_completed_at"), url=vurl,
                              video={"url": vurl},
                              result={"url": vurl,
                                      "filename": res["filename"],
                                      "bytes": res["size"], "kind": res["kind"]})
        except Exception as exc:  # noqa: BLE001
            try:
                latest_probe = dict((store.get_task(task["id"]) or {}).get("attachment_probe") or video_probe)
                if latest_probe.get("status") in ("queued", "preparing", "uploading"):
                    latest_probe.update(status="failed", error=str(exc)[:240])
                store.update_task(task["id"], attachment_probe=latest_probe)
            except Exception:  # noqa: BLE001
                pass
            store.update_task(task["id"], status="failed",
                              **timing.finish(), error=str(exc))

    threading.Thread(target=worker, daemon=True).start()
    return {"id": task["id"], "task_id": task["id"], "object": "video.task", "status": "queued",
            "progress": 2, "created_at": task["created_at"],
            "stage": "queued", "stage_label": "已入队，等待可用账号", "attachment_probe": video_probe}


@app.get("/v1/videos/{task_id}")
@app.get("/v1/videos/generations/{task_id}")
def get_video(task_id: str, _=Depends(auth)):
    t = store.get_task(task_id)
    if not t:
        raise HTTPException(404, "task 不存在")
    out = dict(t)
    status = out.get("status")
    if status in ("succeeded", "success", "done"):
        out["status"] = "completed"
    if out.get("status") == "completed":
        out["progress"] = 100
    elif out.get("status") == "processing":
        # Progress reports observed milestones only; Muse exposes no percentage.
        out["progress"] = max(out.get("progress", 0) or 0, 15)
    vurl = out.get("url")
    if not vurl and isinstance(out.get("result"), dict):
        vurl = out["result"].get("url")
    if vurl:
        out["url"] = vurl
        if "video" not in out:
            out["video"] = {"url": vurl}
    return _task_view(out)


@app.get("/v1/videos/{task_id}/content")
@app.head("/v1/videos/{task_id}/content")
def get_video_content(task_id: str, _=Depends(auth)):
    """OpenAI Videos 兼容取片：把任务结果作为 video/mp4 流返回。

    网关（New API / One API 等）在拿不到上游直链时，会退回到
    `GET /v1/videos/{task_id}/content`；补上这个路由后，网关即可代理成片，
    不必再把结果地址写回它自己的 /content（那会形成 410 代理回环）。
    """
    t = store.get_task(task_id)
    if not t:
        raise HTTPException(404, "task 不存在")
    if t.get("kind") and t.get("kind") != "video":
        raise HTTPException(404, "该任务不是视频任务")
    result = t.get("result") if isinstance(t.get("result"), dict) else {}
    url = t.get("url") or result.get("url") or ""
    name = result.get("filename") or os.path.basename(str(url).split("?", 1)[0])
    name = os.path.basename(str(name or ""))
    if not name:
        raise HTTPException(404, "该任务还没有可用的视频文件")
    path = os.path.join(CFG.media_dir, name)
    if not os.path.isfile(path):
        raise HTTPException(404, "文件不存在")
    return FileResponse(path, media_type="video/mp4", filename=name,
                        headers={"Cache-Control": "private, no-store"})


# ------------------------- 对话（OpenAI 兼容） -------------------------
def _sse(obj: dict) -> str:
    return "data: " + json.dumps(obj, ensure_ascii=False) + "\n\n"


def _chat_chunk(cid: str, created: int, model: str, delta: dict,
                finish: str | None = None) -> dict:
    return {"id": cid, "object": "chat.completion.chunk", "created": created,
            "model": model,
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}


def _want_usage(stream_options) -> bool:
    """下游（LangChain、部分 SDK / 智能体框架）会带
    `stream_options.include_usage=true`，要求在 [DONE] 之前补一个
    `choices: []` + `usage` 的分片。不发的话少数框架会一直等 usage 而卡住。"""
    if isinstance(stream_options, dict):
        return bool(stream_options.get("include_usage"))
    return False


_CJK_CHARS = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]")
_ZERO_USAGE = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}


def estimate_tokens(text: str | None) -> int:
    """粗估 token：CJK 字符每字 1 个，其余每 4 个字符 1 个（向上取整）。不是真实计量。"""
    if not text:
        return 0
    cjk = len(_CJK_CHARS.findall(text))
    return cjk + -(-(len(text) - cjk) // 4)


def _chat_usage(prompt: str, completion: str) -> dict:
    """MUSE2API_ESTIMATE_USAGE=1 时返回估算用量，否则保持原来的全 0。"""
    if not CFG.estimate_usage:
        return dict(_ZERO_USAGE)
    p, c = estimate_tokens(prompt), estimate_tokens(completion)
    return {"prompt_tokens": p, "completion_tokens": c, "total_tokens": p + c}


def _usage_headers(headers: dict | None = None) -> dict:
    out = dict(headers or {})
    if CFG.estimate_usage:
        out["X-Muse2api-Usage"] = "estimated"
    return out


def _pace_text(text: str, chunk_size: int = 2, delay: float = 0.012):
    """把大块文本平滑切分为仿原生 LLM 打字机的微流式 Token。
    若传入文本本身微小（<= 3 字），直接秒级放行，零延迟；
    若传入文本是大块（如 DOM 批量刷新），按每 chunk_size 字间隔 delay 平滑输出。
    """
    if not text:
        return
    if len(text) <= 3 or delay <= 0:
        yield text
        return
    for i in range(0, len(text), chunk_size):
        yield text[i:i + chunk_size]
        if i + chunk_size < len(text):
            time.sleep(delay)


_SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}


@app.post("/v1/chat/completions")
async def chat_completions(req: ChatRequest, response: Response = None, _=Depends(auth)):
    """OpenAI 兼容的对话接口 —— 各类智能体客户端都能接。

    说明：muse.ai 网页是**自动路由**的 agent，界面上没有模型选择器，所有请求
    都会落到同一个网页助手（自称 Koda，底层是 Muse 系列语言模型）。所以
    `model` 字段只用于兼容下游，不影响路由结果。

    请求带 `tools` 时，会注入【工具调用协议】并把模型输出的 JSON 解析回
    `tool_calls`（muse.ai 没有原生 function calling，这层属于协议适配）。

    对话与生图/生视频共用同一个浏览器实例，靠 `GEN_LOCK` 串行。
    """
    prompt = build_chat_prompt(req.messages) or (req.prompt or "").strip()
    if not prompt:
        raise HTTPException(400, "messages 为空")

    # 工具调用协议默认不注入 —— 实测 muse.ai 的助手会明确拒绝输出"伪工具调用"，
    # 注入反而污染正常回答；详见 config.py 的 tool_protocol 注释。
    tool_note = build_tools_prompt(req.tools) if CFG.tool_protocol else ""
    if tool_note:
        # 放在末尾：开头是 agent 自己的 system 提示，夹在中间容易被忽略；
        # 紧贴用户消息之前，模型对末尾指令的遵守度明显更高。
        prompt = prompt + "\n\n" + tool_note

    # 图片先校验/归一成 Data URL（非法或超限直接 400），纯文本时这里什么都不做。
    refs = chat_images(req.messages)
    images = await asyncio.to_thread(_prepare_reference_images, refs) if refs else []

    model = resolve_model(req.model, default="muse-spark")
    timeout = int(req.timeout or CFG.chat_timeout)
    acc = store.pick_account(rotate=True)
    if not acc:
        raise HTTPException(400, "没有可用账号，请先在管理页面导入 cookie")

    cid = "chatcmpl-" + uuid.uuid4().hex[:24]
    created = int(time.time())
    acc_id = acc["id"]
    cookies = acc["cookies"]
    expires = acc.get("cookies_exp")

    def tool_call_deltas(calls: list[dict]) -> list[list[dict]]:
        """按 OpenAI 习惯分两片发：先 id/name，再 arguments 全文。"""
        head = [{"index": i, "id": c["id"], "type": "function",
                 "function": {"name": c["function"]["name"], "arguments": ""}}
                for i, c in enumerate(calls)]
        body = [{"index": i, "function": {"arguments": c["function"]["arguments"]}}
                for i, c in enumerate(calls)]
        return [head, body]

    if req.stream:
        def sync_stream():
            try:
                # 握手建立瞬间立即发送 role: assistant 首包，让下游客户端秒级捕获光标
                yield _sse(_chat_chunk(cid, created, model, {"role": "assistant"}))

                raw_out: list[str] = []

                def _tee(gen):
                    for piece in gen:
                        raw_out.append(piece)
                        yield piece

                stream_gen = _tee(safe_chat_stream(
                    cookies, prompt, expires, timeout, account_id=acc_id,
                    reference_images=images))
                if not tool_note:
                    for chunk in stream_gen:
                        for piece in _pace_text(chunk):
                            yield _sse(_chat_chunk(cid, created, model, {"content": piece}))
                    yield _sse(_chat_chunk(cid, created, model, {}, finish="stop"))
                else:
                    buf, mode = "", None
                    for chunk in stream_gen:
                        if mode == "text":
                            for piece in _pace_text(chunk):
                                yield _sse(_chat_chunk(cid, created, model, {"content": piece}))
                            continue
                        buf += chunk
                        if mode is None:
                            head = buf.lstrip()
                            if len(head) >= 2:
                                if head[0] in "{[" or head.startswith("```"):
                                    mode = "maybe_tool"
                                else:
                                    mode = "text"
                                    for piece in _pace_text(buf):
                                        yield _sse(_chat_chunk(cid, created, model, {"content": piece}))
                                    buf = ""
                    if mode == "text":
                        yield _sse(_chat_chunk(cid, created, model, {}, finish="stop"))
                    else:
                        calls, rest = parse_tool_calls(buf)
                        if calls:
                            if rest:
                                for piece in _pace_text(rest):
                                    yield _sse(_chat_chunk(cid, created, model, {"content": piece}))
                            for piece in tool_call_deltas(calls):
                                yield _sse(_chat_chunk(cid, created, model, {"tool_calls": piece}))
                            yield _sse(_chat_chunk(cid, created, model, {}, finish="tool_calls"))
                        else:
                            if buf:
                                for piece in _pace_text(buf):
                                    yield _sse(_chat_chunk(cid, created, model, {"content": piece}))
                            yield _sse(_chat_chunk(cid, created, model, {}, finish="stop"))
                if _want_usage(req.stream_options):
                    yield _sse({"id": cid, "object": "chat.completion.chunk",
                                "created": created, "model": model,
                                "choices": [],
                                "usage": _chat_usage(prompt, "".join(raw_out))})
                yield "data: [DONE]\n\n"
                store.mark(acc_id, True, "")
            except MuseAuthError as exc:
                store.mark(acc_id, False, str(exc))
                yield _sse({"error": {"message": str(exc), "type": "auth_error", "code": 401}})
            except MuseGenerationError as exc:
                store.mark(acc_id, True, f"助手超时: {str(exc)[:60]}")
                try:
                    engine.reset_thread()
                except Exception:
                    pass
                yield _sse({"error": {"message": str(exc), "type": "server_error", "code": 502}})
            except Exception as exc:
                yield _sse({"error": {"message": f"内部错误: {exc}", "type": "server_error", "code": 500}})
        return StreamingResponse(sync_stream(), media_type="text/event-stream",
                                 headers=_usage_headers(_SSE_HEADERS))

    def run() -> str:
        return "".join(safe_chat_stream(
            cookies, prompt, expires, timeout, account_id=acc_id,
            reference_images=images))

    try:
        text = await asyncio.to_thread(run)
    except MuseAuthError as exc:
        raise HTTPException(401, str(exc))
    except MuseGenerationError as exc:
        raise HTTPException(502, str(exc))

    usage = _chat_usage(prompt, text)
    if response is not None:
        response.headers.update(_usage_headers())
    if tool_note:
        calls, rest = parse_tool_calls(text)
        if calls:
            return {"id": cid, "object": "chat.completion", "created": created,
                    "model": model,
                    "choices": [{"index": 0, "finish_reason": "tool_calls",
                                 "message": {"role": "assistant",
                                             "content": rest or None,
                                             "tool_calls": calls}}],
                    "usage": usage}
    return {"id": cid, "object": "chat.completion", "created": created,
            "model": model,
            "choices": [{"index": 0, "finish_reason": "stop",
                         "message": {"role": "assistant", "content": text}}],
            "usage": usage}


def _responses_messages(req: ResponsesRequest) -> list[ChatMessage]:
    """把 Responses API 的 instructions / input 归一成 messages。"""
    msgs: list[ChatMessage] = []
    if req.instructions:
        msgs.append(ChatMessage(role="system", content=req.instructions))
    inp = req.input
    if isinstance(inp, str):
        msgs.append(ChatMessage(role="user", content=inp))
        return msgs
    if isinstance(inp, list):
        for item in inp:
            if isinstance(item, str):
                msgs.append(ChatMessage(role="user", content=item))
                continue
            if not isinstance(item, dict):
                continue
            itype = item.get("type")
            if item.get("role"):                      # message 形态
                msgs.append(ChatMessage(role=item["role"],
                                        content=item.get("content")))
            elif itype == "input_text":
                msgs.append(ChatMessage(role="user", content=item.get("text")))
            elif itype == "input_image":              # 顶层图片输入项
                msgs.append(ChatMessage(role="user", content=[item]))
            elif itype == "function_call_output":
                msgs.append(ChatMessage(role="user", content="【工具执行结果】\n"
                                        + str(item.get("output") or "")))
            elif itype == "function_call":
                msgs.append(ChatMessage(role="assistant", content="【请求调用工具】"
                                        + str(item.get("name") or "")))
    return msgs


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.post("/v1/responses")
async def responses_api(req: ResponsesRequest, response: Response = None, _=Depends(auth)):
    """OpenAI Responses API —— 新版 Codex 默认走这个端点。

    只实现 Codex 实际用到的子集：文本进 → 文本出（含流式事件）。
    muse.ai 不会返回结构化的 tool_calls，关于工具调用的边界见 README。
    """
    messages = _responses_messages(req)
    prompt = build_chat_prompt(messages)
    if not prompt:
        raise HTTPException(400, "input 为空")

    # 同 /v1/chat/completions：input_image 走真实的图片上传，纯文本零开销。
    refs = chat_images(messages)
    images = await asyncio.to_thread(_prepare_reference_images, refs) if refs else []

    model = resolve_model(req.model, default="muse-spark")
    timeout = int(req.timeout or CFG.chat_timeout)
    acc = store.pick_account(rotate=True)
    if not acc:
        raise HTTPException(400, "没有可用账号，请先在管理页面导入 cookie")

    rid = "resp_" + uuid.uuid4().hex[:24]
    mid = "msg_" + uuid.uuid4().hex[:24]
    created = int(time.time())
    acc_id, cookies, expires = acc["id"], acc["cookies"], acc.get("cookies_exp")

    def envelope(status: str, text: str = "") -> dict:
        done = status == "completed"
        u = _chat_usage(prompt, text) if done else _ZERO_USAGE
        return {"id": rid, "object": "response", "created_at": created,
                "status": status, "model": model,
                "output": [{"type": "message", "id": mid, "role": "assistant",
                            "status": "completed" if done else "in_progress",
                            "content": ([{"type": "output_text", "text": text,
                                          "annotations": []}] if text else [])}],
                "usage": {"input_tokens": u["prompt_tokens"],
                          "output_tokens": u["completion_tokens"],
                          "total_tokens": u["total_tokens"]}}

    if req.stream:
        def sync_stream():
            try:
                yield _sse_event("response.created", {
                    "type": "response.created",
                    "response": envelope("in_progress")})
                yield _sse_event("response.output_item.added", {
                    "type": "response.output_item.added", "output_index": 0,
                    "item": {"id": mid, "type": "message", "role": "assistant",
                             "status": "in_progress", "content": []}})
                yield _sse_event("response.content_part.added", {
                    "type": "response.content_part.added", "item_id": mid,
                    "output_index": 0, "content_index": 0,
                    "part": {"type": "output_text", "text": "",
                             "annotations": []}})
                full = ""
                for chunk in safe_chat_stream(
                        cookies, prompt, expires, timeout, account_id=acc_id,
                        reference_images=images):
                    full += chunk
                    yield _sse_event("response.output_text.delta", {
                        "type": "response.output_text.delta", "item_id": mid,
                        "output_index": 0, "content_index": 0, "delta": chunk})
                yield _sse_event("response.output_text.done", {
                    "type": "response.output_text.done", "item_id": mid,
                    "output_index": 0, "content_index": 0, "text": full})
                yield _sse_event("response.output_item.done", {
                    "type": "response.output_item.done", "output_index": 0,
                    "item": {"id": mid, "type": "message", "role": "assistant",
                             "status": "completed",
                             "content": [{"type": "output_text", "text": full,
                                          "annotations": []}]}})
                yield _sse_event("response.completed", {
                    "type": "response.completed",
                    "response": envelope("completed", full)})
            except Exception as exc:  # noqa: BLE001
                log.warning("responses 流式失败: %s", exc)
                yield _sse_event("response.failed", {
                    "type": "response.failed",
                    "response": envelope("failed")})
        return StreamingResponse(sync_stream(), media_type="text/event-stream",
                                 headers=_usage_headers(_SSE_HEADERS))

    def run() -> str:
        return "".join(safe_chat_stream(
            cookies, prompt, expires, timeout, account_id=acc_id,
            reference_images=images))

    try:
        text = await asyncio.to_thread(run)
    except MuseAuthError as exc:
        raise HTTPException(401, str(exc))
    except MuseGenerationError as exc:
        raise HTTPException(502, str(exc))

    if response is not None:
        response.headers.update(_usage_headers())
    return envelope("completed", text)


class AnthropicMessagesRequest(BaseModel):
    model: str = "claude-3-5-sonnet-20241022"
    messages: list[dict] = Field(default_factory=list)
    system: Any = None
    max_tokens: int | None = 4096
    stream: bool = False
    temperature: float | None = None
    tools: list[dict] | None = None


@app.post("/v1/messages")
async def anthropic_messages(req: AnthropicMessagesRequest, response: Response = None, _=Depends(auth)):
    """Anthropic Messages API 兼容端点 —— 仅支持纯文本对话（含流式事件）。

    只实现纯文本子集：文本进 → 文本出（历史 tool_use / tool_result 块仅
    扁平化为纯文本上下文，不处理 req.tools，也不会返回结构化的 tool_use，
    固定输出 text_delta 与 stop_reason: "end_turn"）。
    关于工具调用的边界见 README。
    """
    system_text = ""
    if isinstance(req.system, str):
        system_text = req.system.strip()
    elif isinstance(req.system, list):
        parts = []
        for item in req.system:
            if isinstance(item, dict) and item.get("text"):
                parts.append(str(item["text"]))
            elif isinstance(item, str):
                parts.append(item)
        system_text = "\n".join(parts).strip()

    turns = []
    for m in req.messages:
        role = (m.get("role") or "").strip().lower()
        content = m.get("content")
        text = ""
        if isinstance(content, str):
            text = content
        elif isinstance(content, list):
            text_blocks = []
            for block in content:
                if isinstance(block, dict):
                    if block.get("type") == "text":
                        text_blocks.append(str(block.get("text") or ""))
                    elif block.get("type") == "tool_result":
                        content_sub = block.get("content")
                        if isinstance(content_sub, list):
                            sub_texts = [str(x.get("text") or "") for x in content_sub if isinstance(x, dict)]
                            text_blocks.append("【工具结果】\n" + "\n".join(sub_texts))
                        else:
                            text_blocks.append("【工具结果】\n" + str(content_sub or ""))
                    elif block.get("type") == "tool_use":
                        text_blocks.append(f"【调用工具 {block.get('name')}】: {json.dumps(block.get('input') or {}, ensure_ascii=False)}")
                elif isinstance(block, str):
                    text_blocks.append(block)
            text = "\n".join(text_blocks)
        if text.strip():
            turns.append((role, text.strip()))

    full_parts = []
    if system_text:
        full_parts.append(f"【系统设定】\n{system_text}\n")
    for r, t in turns:
        r_name = "User" if r == "user" else "Assistant"
        full_parts.append(f"{r_name}: {t}")
    prompt = "\n\n".join(full_parts)
    if not turns or not prompt:
        raise HTTPException(400, "messages 为空")

    model = resolve_model(req.model, default="muse-spark")
    acc = store.pick_account(rotate=True)
    if not acc:
        raise HTTPException(400, "没有可用账号，请先在管理页面导入 cookie")

    msg_id = "msg_" + uuid.uuid4().hex[:24]
    acc_id, cookies, expires = acc["id"], acc["cookies"], acc.get("cookies_exp")
    timeout = int(CFG.chat_timeout)

    if req.stream:
        def sync_stream():
            try:
                start_usage = _chat_usage(prompt, "")
                yield _sse_event("message_start", {
                    "type": "message_start",
                    "message": {
                        "id": msg_id,
                        "type": "message",
                        "role": "assistant",
                        "content": [],
                        "model": model,
                        "stop_reason": None,
                        "stop_sequence": None,
                        "usage": {
                            "input_tokens": start_usage["prompt_tokens"],
                            "output_tokens": 0,
                        },
                    },
                })
                yield _sse_event("content_block_start", {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {"type": "text", "text": ""},
                })
                raw_out: list[str] = []
                for chunk in safe_chat_stream(cookies, prompt, expires, timeout, account_id=acc_id):
                    raw_out.append(chunk)
                    for piece in _pace_text(chunk):
                        yield _sse_event("content_block_delta", {
                            "type": "content_block_delta",
                            "index": 0,
                            "delta": {"type": "text_delta", "text": piece},
                        })
                yield _sse_event("content_block_stop", {"type": "content_block_stop", "index": 0})
                final_usage = _chat_usage(prompt, "".join(raw_out))
                yield _sse_event("message_delta", {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn", "stop_sequence": None},
                    "usage": {"output_tokens": final_usage["completion_tokens"]},
                })
                yield _sse_event("message_stop", {"type": "message_stop"})
            except MuseAuthError as exc:
                yield _sse_event("error", {"type": "error", "error": {"type": "authentication_error", "message": str(exc)}})
            except MuseGenerationError as exc:
                yield _sse_event("error", {"type": "error", "error": {"type": "api_error", "message": str(exc)}})
            except Exception as exc:  # noqa: BLE001
                log.warning("anthropic messages 流式失败: %s", exc)
                yield _sse_event("error", {"type": "error", "error": {"type": "api_error", "message": str(exc)}})

        return StreamingResponse(
            sync_stream(),
            media_type="text/event-stream; charset=utf-8",
            headers=_usage_headers(_SSE_HEADERS),
        )

    def run() -> str:
        return "".join(safe_chat_stream(cookies, prompt, expires, timeout, account_id=acc_id))

    try:
        text = await asyncio.to_thread(run)
    except MuseAuthError as exc:
        raise HTTPException(401, str(exc))
    except MuseGenerationError as exc:
        raise HTTPException(502, str(exc))

    usage = _chat_usage(prompt, text)
    if response is not None:
        response.headers.update(_usage_headers())
    return {
        "id": msg_id,
        "type": "message",
        "role": "assistant",
        "model": model,
        "content": [{"type": "text", "text": text}],
        "stop_reason": "end_turn",
        "stop_sequence": None,
        "usage": {
            "input_tokens": usage["prompt_tokens"],
            "output_tokens": usage["completion_tokens"],
        },
    }


@app.get("/v1/media/{name}")
def get_media(name: str):
    if "/" in name or "\\" in name or ".." in name:
        raise HTTPException(400, "非法文件名")
    p = os.path.join(CFG.media_dir, name)
    if not os.path.isfile(p):
        raise HTTPException(404, "文件不存在")
    return FileResponse(p)


@app.get("/admin/generation-queue")
def get_generation_queue(_=Depends(auth)):
    return QUEUE_POLICY.settings()

@app.put("/admin/generation-queue")
def save_generation_queue(req: QueueSettings, _=Depends(auth)):
    QUEUE_POLICY.save(req)
    return QUEUE_POLICY.settings()

@app.get("/v1/media/{name}/thumbnail")
def get_media_thumbnail(name: str):
    try:
        path = video_thumbnail(CFG.media_dir, os.path.join(CFG.data_dir, "thumbnails"), name)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except FileNotFoundError:
        raise HTTPException(404, "文件不存在")
    except ThumbnailUnavailable:
        raise HTTPException(503, "视频缩略图暂不可用")
    return FileResponse(path, media_type="image/jpeg",
                        headers={"Cache-Control": "public, max-age=86400"})


def _clear_media_thumbnail(name: str):
    try:
        clear_thumbnail(os.path.join(CFG.data_dir, "thumbnails"), name)
    except OSError:
        log.warning("Could not remove cached thumbnail for %s", name)


# ------------------------- 管理：全局用户代理 -------------------------
def _public_user_proxy() -> dict:
    proxy = getattr(CFG, "user_proxy", None)
    if not proxy:
        return {"enabled": False, "server": "", "username": "", "has_password": False}
    return {"enabled": True, "server": proxy["server"],
            "username": proxy.get("username", ""),
            "has_password": bool(proxy.get("password"))}


@app.get("/admin/proxy")
def get_user_proxy(_=Depends(auth)):
    """读取全局用户代理设置（密码永不回显）。"""
    return _public_user_proxy()


@app.put("/admin/proxy")
def save_user_proxy(req: UserProxyRequest, _=Depends(auth)):
    """保存全局用户代理并立即更新运行时 CFG.user_proxy；写入 .env 供重启后继续生效。

    支持 ``127.0.0.1:7897``、``http://127.0.0.1:7897``、``socks5://127.0.0.1:1080``；
    server 留空表示关闭全局代理恢复直连。Muse HTTP 续签/保活/额度、生成浏览器上下文、
    桌面端内嵌登录视图与 Fork 更新检查都会默认使用它；账号单独配置的代理优先。
    """
    previous = copy.deepcopy(getattr(CFG, "user_proxy", None))
    raw = (req.server or "").strip()
    proxy = None
    if raw:
        if "://" not in raw:
            raw = "http://" + raw
        try:
            model = AccountProxy(server=raw, username=req.username or "", password=req.password)
            try:
                proxy = model.configuration(previous)
            except HTTPException as exc:
                if exc.status_code == 400:
                    raise HTTPException(400, "修改代理地址或用户名时，请重新填写代理密码") from None
                raise
        except HTTPException:
            raise
        except Exception:
            # pydantic ValidationError -> 422；不回显带凭据的原始输入。
            raise HTTPException(422, "代理地址格式无效；示例：127.0.0.1:7897、http://host:port 或 socks5://host:port") from None
    url = format_proxy_setting(proxy)
    try:
        _persist_env("MUSE2API_USER_PROXY", url)
    except Exception:
        log.exception("保存全局代理配置失败")
        raise HTTPException(500, "无法写入本机 .env，全局代理未修改") from None
    if url:
        os.environ["MUSE2API_USER_PROXY"] = url
    else:
        os.environ.pop("MUSE2API_USER_PROXY", None)
    CFG.user_proxy = proxy
    _UPDATE_CACHE["ts"] = 0.0
    _UPDATE_CACHE["data"] = None
    log.info("全局用户代理已%s%s", "启用: " if proxy else "关闭", proxy["server"] if proxy else "直连")
    result = _public_user_proxy()
    result["message"] = ("全局代理已保存并生效" if proxy else "已关闭全局代理，后续请求恢复直连")
    return result


# ------------------------- 管理：总览 -------------------------
@app.get("/admin/status")
def admin_status(_=Depends(auth)):
    base = _public_base()
    return {
        "accounts": store.list_accounts(),
        "stats": store.stats(),
        "generation_queue": QUEUE_POLICY.settings(),
        "tasks": store.list_tasks(20),
        "media_count": len(os.listdir(CFG.media_dir))
        if os.path.isdir(CFG.media_dir) else 0,
        "browser_running": bool(engine.proc and engine.proc.poll() is None),
        "essential_cookies": list(ESSENTIAL_COOKIES),
        "user_proxy": _public_user_proxy(),
        "base_url": f"{base}/v1" if base else "",
        "config": {"site": CFG.site_url, "cdp_port": CFG.cdp_port,
                   "image_timeout": CFG.image_timeout,
                   "video_timeout": CFG.video_timeout,
                   "host": CFG.host, "port": CFG.port,
                   "public_base": base},
    }


# ------------------------- 管理：账号池 -------------------------
def _accounts_with_parsed_quota() -> list[dict]:
    """Return cached quota views re-parsed with the current parser.

    Quota snapshots written by older builds kept only the raw Meta/Muse Settings text and a
    partial parse (for zh-CN 「免费版 / 周限额重置时间 / 额外的使用额度」 plan/reset/extra were
    missing). The raw text is the source of truth, so enrich it on read without another
    browser round-trip or rewriting the account file. Fresh probes still overwrite via /quota.
    """
    items = store.list_accounts()
    for item in items:
        q = item.get("quota")
        if not isinstance(q, dict) or not isinstance(q.get("raw"), str) or not q["raw"].strip():
            continue
        parsed = engine._parse_quota(q["raw"])
        if not parsed.get("found"):
            continue
        merged = {**q}
        for key, value in parsed.items():
            if key != "found":
                merged[key] = value
        merged["found"] = True
        item["quota"] = merged
    return items


@app.get("/admin/accounts")
def list_accounts(_=Depends(auth)):
    return {"accounts": _accounts_with_parsed_quota(), "stats": store.stats()}


@app.post("/admin/accounts")
def add_account(req: AccountRequest, _=Depends(auth)):
    proxy = req.proxy.configuration() if req.proxy else None
    added: list[dict] = []
    seen: list[dict] = []          # 本次导入的所有 cookie，用来检查核心项是否齐全

    if req.batch:
        for label, cookies in parse_batch(req.batch):
            acc = store.add_account(cookies, label)
            seen.append(cookies)
            added.append({"id": acc["id"], "label": acc["label"],
                          "cookie_count": len(cookies),
                          "expires_at": acc.get("expires_at")})

    cookies = dict(req.cookies)
    if req.cookie_header:
        cookies.update(parse_cookie_text(req.cookie_header))
    if cookies:
        acc = store.add_account(cookies, req.label, cookies_exp=req.expires)
        seen.append(cookies)
        added.append({"id": acc["id"], "label": acc["label"],
                      "cookie_count": len(cookies),
                      "expires_at": acc.get("expires_at")})

    if not added:
        raise HTTPException(400, "未解析到任何 cookie，请检查格式")

    if proxy:
        for account in added:
            store.update_account(account["id"], proxy=proxy)

    # 只要有一个账号把核心 cookie 凑齐就算通过（批量时按整体判断）
    missing = [n for n in ESSENTIAL_COOKIES
               if not any(n in c for c in seen)]
    return {"added": added, "count": len(added),
            "essential_missing": missing,
            "warning": (f"缺少核心 cookie：{', '.join(missing)}，该账号可能无法生成"
                        if missing else "")}


# One short-lived receipt per account; credentials are represented only by a hash.
_PROXY_TEST_RECEIPTS: dict[str, dict] = {}
_PROXY_TEST_RECEIPT_TTL = 300


def _proxy_test_identity(proxy: dict, cookies: dict | None) -> str:
    value = json.dumps({"proxy": proxy, "cookies": cookies or {}},
                       sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(value.encode()).hexdigest()


@app.patch("/admin/accounts/{aid}")
def patch_account(aid: str, req: AccountPatch, _=Depends(auth)):
    with ACCOUNT_POOL.cond:
        existing = store.get_account(aid)
        if not existing:
            raise HTTPException(404, "账号不存在")
        changes = {"label": req.label, "enabled": req.enabled}
        if "proxy" in req.model_fields_set:
            if aid in ACCOUNT_POOL.busy_accounts:
                raise HTTPException(409, "账号正在执行任务或检测，请稍后再修改代理")
            proxy = req.proxy.configuration(existing.get("proxy")) if req.proxy else {}
            if proxy != (existing.get("proxy") or {}):
                changes.update(proxy=proxy, synced_at=0, last_keepalive=0,
                               checked_at=0, proxy_status={}, ok=None,
                               note="代理已修改，请重新测试")
                if store.is_region_video_reason(str(existing.get("video_cooldown_reason") or "")):
                    changes.update(video_cooldown_until=0, video_cooldown_reason="",
                                   video_cooldown_cleared_at=int(time.time()))
                receipt = _PROXY_TEST_RECEIPTS.get(aid)
                if (proxy and receipt and 0 <= time.monotonic() - receipt["at"] <= _PROXY_TEST_RECEIPT_TTL
                        and receipt["identity"] == _proxy_test_identity(proxy, existing.get("cookies"))):
                    changes["proxy_status"] = dict(receipt["result"])
                    changes["note"] = "代理配置已保存，账号浏览器状态待测试"
                engine._last_http_renew.pop(aid, None)
            _PROXY_TEST_RECEIPTS.pop(aid, None)
        acc = store.update_account(aid, **changes)
        return store.public_account(acc)


@app.post("/admin/accounts/{aid}/proxy/test")
def test_account_proxy(aid: str, req: ProxyTestRequest | None = None, _=Depends(auth)):
    with _account_operation(aid) as acc:
        proxy = req.proxy.configuration(acc.get("proxy")) if req is not None else _account_proxy(acc)
        if not proxy:
            raise HTTPException(400, "请输入代理链接或先保存该账号的代理")
        identity = _proxy_test_identity(proxy, acc.get("cookies"))
        result = {"ok": False, "proxy_configured": True, "proxy_reachable": False,
                  "exit_ip": None, "session_ok": None, "workspace_status": None}
        try:
            # 只通过账号代理访问 muse.ai 自己的会话接口，验证代理连通与会话状态。
            # 不再调用任何第三方 IP 回显/遥测服务，因此 exit_ip 恒为 None。
            checked = engine.renew_session_http(acc.get("cookies") or {}, acc.get("cookies_exp"),
                                                wake_vm=False, proxy=proxy)
            result.update(ok=True, proxy_reachable=True, session_ok=True,
                          workspace_status=checked.get("status"),
                          message="经账号代理的 Muse 会话检查通过；未调用第三方 IP 查询服务，生成能力请用实际任务验证")
        except MuseAuthError:
            result.update(proxy_reachable=True, session_ok=False,
                          message="代理可连接，但 Muse 会话认证失败，请重新导入 Cookie")
        except MuseProxyError:
            result["message"] = "账号代理连接失败，请检查代理地址、认证和网络"
        except MuseSessionUnavailable as exc:
            result.update(proxy_reachable=True)
            _persist_session_cookies(aid, exc.cookies, exc.cookies_exp)
            result.update(session_ok=False, message=str(exc))
        except MuseGenerationError as exc:
            result.update(session_ok=False, message=str(exc))
        except (ValueError, KeyError, TypeError):
            result["message"] = "代理检测失败，请检查代理地址、认证和网络"
        recorded = {**result, "checked_at": int(time.time())}
        tested_saved = False
        with ACCOUNT_POOL.cond:
            current = store.get_account(aid)
            if current and identity == _proxy_test_identity(proxy, current.get("cookies")):
                # Unsaved routes stay only in memory; saving the exact configuration may adopt this proof.
                _PROXY_TEST_RECEIPTS[aid] = {"identity": identity, "at": time.monotonic(),
                                           "result": dict(recorded)}
                tested_saved = proxy == _account_proxy(current)
                if tested_saved:
                    store.update_account(aid, proxy_status=dict(recorded))
        result["tested_saved_proxy"] = tested_saved
        return result


@app.delete("/admin/accounts/{aid}")
def del_account(aid: str, _=Depends(auth)):
    ok = store.delete_account(aid)
    if not ok:
        raise HTTPException(404, "账号不存在")
    with ACCOUNT_POOL.cond:
        _PROXY_TEST_RECEIPTS.pop(aid, None)
    return {"deleted": True, "id": aid}


@app.post("/admin/accounts/{aid}/test")
async def test_account(aid: str, _=Depends(auth)):
    """真实打开 muse.ai 验证该账号 cookie 是否仍可登录。"""
    acc = store.get_account(aid)
    if not acc:
        raise HTTPException(404, "账号不存在")
    if not acc.get("cookies"):
        raise HTTPException(400, "该账号没有 cookie")

    def _probe():
        with GEN_LOCK, _account_operation(aid) as acc:
            try:
                engine.start()
                engine.refresh(acc["cookies"], acc.get("cookies_exp"), account_id=aid)
                synced = _sync_cookies(aid)
                quota = None
                quota_error = None
                try:  # Session validity and quota readability are independent results.
                    quota = engine.quota(acc["cookies"],
                                         acc.get("cookies_exp"), account_id=aid)
                    if quota.get("found"):
                        quota["checked_at"] = int(time.time())
                        store.update_account(aid, quota=quota)
                    else:
                        quota_error = "额度面板未读到有效数据；旧缓存未覆盖"
                        quota = None
                except Exception as exc:  # noqa: BLE001
                    quota_error = f"{type(exc).__name__}；额度缓存未更新"
                store.mark(aid, True, "会话有效" + ("；额度读取失败" if quota_error else ""))
                return {"ok": True, "message": "会话有效，可正常生成",
                        "synced": synced, "quota": quota,
                        "quota_error": quota_error}
            except MuseAuthError as exc:
                store.mark(aid, False, str(exc)[:200])
                return {"ok": False, "message": str(exc)[:200]}
            except Exception as exc:  # noqa: BLE001
                store.touch_keepalive(aid, None, f"测试未确认（保留账号状态）: {str(exc)[:200]}")
                return {"ok": False, "message": str(exc)[:200]}

    res = await asyncio.to_thread(_probe)
    if not res["ok"]:
        return JSONResponse(res, status_code=200)
    return res


@app.post("/admin/accounts/{aid}/relogin")
async def relogin_account(aid: str, _=Depends(auth)):
    return await test_account(aid, _)


@app.post("/admin/accounts/{aid}/cookies")
def update_cookies(aid: str, payload: dict = Body(...), _=Depends(auth)):
    """更新某个账号的 cookie（用于会话过期后补新 cookie）。"""
    cookies = dict(payload.get("cookies") or {})
    if payload.get("cookie_header"):
        cookies.update(parse_cookie_text(payload["cookie_header"]))
    if not cookies:
        raise HTTPException(400, "未解析到 cookie")
    exp = {k: int(v) for k, v in (payload.get("expires") or {}).items()
           if _pos(v)}
    # 补入的是「全新会话」的 cookie，有效期估算锚点必须重置到当下，
    # 否则会沿用旧会话的锚点，把剩余天数算少。
    acc = store.update_account(aid, cookies=cookies, ok=None,
                               note="已更新 cookie",
                               expiry_anchor=int(time.time()),
                               cookies_exp=exp or None)
    if not acc:
        raise HTTPException(404, "账号不存在")
    return {"ok": True, "id": aid, "cookie_count": len(cookies),
            "expires_at": acc.get("expires_at")}


@app.post("/admin/relogin")
def relogin(_=Depends(auth)):
    acc = store.pick_account(rotate=True)
    if not acc:
        raise HTTPException(400, "没有可用账号")
    try:
        with GEN_LOCK, _account_operation(acc["id"]) as selected:
            engine.start()
            engine.refresh(selected["cookies"], selected.get("cookies_exp"), account_id=selected["id"])
            return {"ok": True, "account": selected["id"]}
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=502)


# ------------------------- 管理：额度 -------------------------
@app.post("/admin/accounts/{aid}/quota")
async def query_quota(aid: str, _=Depends(auth)):
    """打开 muse.ai 的 Settings 面板读该账号的额度（实时），并缓存到账号记录。

    返回例：{"plan":"Free plan","weekly_reset":"Sep 30",
             "weekly_used_pct":1,"extra_left":"2B tokens left",
             "extra_used_pct":0,"extra_expires":"never"}
    """
    acc = store.get_account(aid)
    if not acc:
        raise HTTPException(404, "账号不存在")
    if not acc.get("cookies"):
        raise HTTPException(400, "该账号没有 cookie")

    def _probe():
        with GEN_LOCK, _account_operation(aid) as acc:
            engine.start()
            q = engine.quota(acc["cookies"], acc.get("cookies_exp"), account_id=aid)
            if not q.get("found"):
                raise MuseGenerationError("额度面板未读到有效数据；旧缓存未覆盖")
            q["checked_at"] = int(time.time())
            store.update_account(aid, quota=q)
            return q

    try:
        return await asyncio.to_thread(_probe)
    except HTTPException:
        raise
    except MuseAuthError as exc:
        store.mark(aid, False, str(exc)[:200])
        raise HTTPException(401, str(exc)) from exc
    except MuseGenerationError as exc:
        raise HTTPException(502, str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f"额度查询失败: {exc}") from exc


@app.post("/admin/accounts/{aid}/clear-cooldown")
async def clear_account_cooldown(aid: str, _=Depends(auth)):
    if not store.get_account(aid):
        raise HTTPException(404, "账号不存在")
    store.clear_video_cooldown(aid)
    return {"ok": True}


@app.post("/admin/quota")
async def query_any_quota(_=Depends(auth)):
    """用当前最久未用的可用账号查一次额度（同池账号共享同一 muse.ai 计划的
    通常只有一人使用时够用；多账号时建议按账号查）。"""
    acc = store.pick_account(rotate=True)
    if not acc:
        raise HTTPException(400, "没有可用账号")
    return await query_quota(acc["id"], _)


# ------------------------- 管理：接入信息 / API Key -------------------------
def _public_base() -> str:
    return (CFG.public_base or "").rstrip("/")


@app.get("/admin/apikey")
def get_apikey(_=Depends(auth)):
    base = _public_base()
    base_url = f"{base}/v1" if base else ""
    return {"api_key": CFG.api_key, "base_url": base_url,
            "models_url": f"{base}/v1/models" if base else "",
            "media_url": f"{base}/v1/media/{{name}}" if base else "/v1/media/{name}"}


_KEY_LOCK = threading.Lock()


def _data_key_file():
    if os.getenv("MUSE2API_DOCKER") == "1":
        return os.path.join(CFG.data_dir, "muse2api.key")
    return None


def _save_api_key(key: str):
    path = _data_key_file()
    if path is None:
        _persist_env("MUSE2API_KEY", key)
        return
    _atomic_secret(path, key + "\n")


def _atomic_secret(path: str, contents: str):
    # mkstemp creates a private file before any secret is written.
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".muse2api-key-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(contents)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def _init_api_key():
    if API_KEY_FROM_ENV:
        return
    path = _data_key_file()
    if path:
        try:
            with open(path, encoding="utf-8") as f:
                saved = f.read().strip()
        except FileNotFoundError:
            pass
        else:
            if not saved or "\n" in saved:
                raise RuntimeError("持久化 API Key 文件无效，请恢复备份或显式配置 MUSE2API_KEY")
            CFG.api_key = saved
            return
    if not CFG.api_key or path:
        key = CFG.api_key or "m2a_" + secrets.token_hex(24)
        _save_api_key(key)
        CFG.api_key = key
        log.info("API Key 已保存至 %s，请在服务器本地查看", path or os.path.join(CFG.base_dir, ".env"))


@app.post("/admin/apikey/rotate")
def rotate_apikey(_=Depends(auth)):
    """Publish the new key only after its durable write succeeds."""
    if API_KEY_FROM_ENV and _data_key_file():
        raise HTTPException(409, "密钥由部署环境指定，请修改 MUSE2API_KEY 后重建容器或重启服务")
    with _KEY_LOCK:
        new_key = "m2a_" + secrets.token_hex(24)
        old = CFG.api_key
        _save_api_key(new_key)
        CFG.api_key = new_key
    return {"ok": True, "api_key": new_key, "previous": old,
            "message": "已生成新 Key 并立即生效；旧 Key 已失效，请更新下游项目"}


def _persist_env(key: str, value: str):
    """把配置写回 .env（保留其它行，原子替换）。"""
    path = os.path.join(CFG.base_dir, ".env")
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except OSError:
        lines = []
    found = False
    for i, ln in enumerate(lines):
        if ln.strip().startswith(key + "="):
            lines[i] = f"{key}={value}"
            found = True
    if not found:
        lines.append(f"{key}={value}")
    _atomic_secret(path, "\n".join(lines).strip() + "\n")


# ------------------------- 管理：Cookie 获取 -------------------------
@app.get("/admin/cookie-helper")
def cookie_helper(download: int = 0):
    """返回本机取 cookie 的助手脚本（进阶方式，需要装 Python）。"""
    p = os.path.join(BASE_DIR, "tools", "get_muse_cookie.py")
    if not os.path.isfile(p):
        raise HTTPException(404, "助手脚本缺失")
    headers = {}
    if download:
        headers["Content-Disposition"] = 'attachment; filename="get_muse_cookie.py"'
    return FileResponse(p, media_type="text/x-python", headers=headers)


@app.get("/admin/extension")
def extension_zip():
    """把浏览器扩展打包成 zip 返回（推荐方式，零命令行）。

    用户下载后解压 → chrome://extensions 开发者模式加载 → 点一下就导入 cookie。
    """
    src = os.path.join(BASE_DIR, "extension")
    if not os.path.isdir(src):
        raise HTTPException(404, "扩展目录缺失")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for root, dirs, names in os.walk(src):
            dirs.sort()
            for name in sorted(names):
                p = os.path.join(root, name)
                relative_path = os.path.relpath(p, src).replace(os.sep, "/")
                z.write(p, f"muse2api-extension/{relative_path}")
    buf.seek(0)
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition":
                 'attachment; filename="muse2api-extension.zip"',
                 "Cache-Control": "no-store"})


@app.get("/admin/extension/files")
def extension_files():
    """列出扩展目录内容（前端展示用）。"""
    src = os.path.join(BASE_DIR, "extension")
    if not os.path.isdir(src):
        raise HTTPException(404, "扩展目录缺失")
    files = []
    for root, dirs, names in os.walk(src):
        dirs.sort()
        for name in sorted(names):
            p = os.path.join(root, name)
            files.append(os.path.relpath(p, src).replace(os.sep, "/"))
    return {"files": sorted(files)}


# ------------------------- 管理：任务 / 媒体 -------------------------
@app.get("/admin/tasks")
def admin_tasks(limit: int = 50, _=Depends(auth)):
    return {"tasks": [_task_view(t) for t in store.list_tasks(limit)]}


@app.delete("/admin/tasks/{tid}")
def del_task(tid: str, _=Depends(auth)):
    if not store.delete_task(tid):
        raise HTTPException(404, "任务不存在")
    return {"deleted": True}


@app.post("/admin/tasks/clear")
def clear_tasks(payload: dict = Body(default={}), _=Depends(auth)):
    return {"removed": store.clear_tasks(int(payload.get("keep") or 0))}


@app.get("/admin/media")
def admin_media(_=Depends(auth)):
    d = CFG.media_dir
    items = []
    if os.path.isdir(d):
        for name in os.listdir(d):
            p = os.path.join(d, name)
            if not os.path.isfile(p):
                continue
            ext = os.path.splitext(name)[1].lower()
            stat = os.stat(p)
            is_video = ext in VIDEO_FORMATS
            item = {"name": name, "url": media_url(name), "bytes": stat.st_size,
                    "mtime": int(stat.st_mtime), "kind": "video" if is_video else "image"}
            if is_video:
                from urllib.parse import quote
                item["thumbnail_url"] = f"/v1/media/{quote(name, safe='')}/thumbnail?v={source_version(stat)}"
            items.append(item)
    items.sort(key=lambda x: x["mtime"], reverse=True)
    return {"media": items, "count": len(items)}


@app.post("/admin/media/delete")
def delete_media(payload: dict = Body(default={}), _=Depends(auth)):
    names = payload.get("names", [])
    if isinstance(names, str):
        names = [names]
    if not isinstance(names, list):
        raise HTTPException(400, "names 必须是文件名数组")
    d = CFG.media_dir
    removed = 0
    errors = []
    for name in names:
        if not isinstance(name, str) or "/" in name or "\\" in name or ".." in name:
            errors.append(f"非法文件名: {name}")
            continue
        p = os.path.join(d, name)
        if os.path.isfile(p):
            try:
                os.remove(p)
                _clear_media_thumbnail(name)
                removed += 1
            except OSError as e:
                errors.append(f"{name}: {str(e)}")
    return {"removed": removed, "errors": errors}


@app.delete("/admin/media/{name}")
def delete_single_media(name: str, _=Depends(auth)):
    if "/" in name or "\\" in name or ".." in name:
        raise HTTPException(400, "非法文件名")
    p = os.path.join(CFG.media_dir, name)
    if not os.path.isfile(p):
        raise HTTPException(404, "文件不存在")
    try:
        os.remove(p)
        _clear_media_thumbnail(name)
        return {"status": "ok", "deleted": name}
    except OSError as e:
        raise HTTPException(500, f"删除失败: {e}")


# ------------------------- 前端页面 -------------------------
def _admin_html() -> str:
    p = os.path.join(BASE_DIR, "admin.html")
    try:
        with open(p, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ("<!doctype html><meta charset=utf-8><body style='background:#0b0f19;"
                "color:#e6e8ee;font-family:system-ui;padding:40px'>"
                "<h2>muse2api</h2><p>管理页面文件 admin.html 缺失。</p>"
                "<p>接口可用：<code>/v1/images/generations</code>、"
                "<code>/v1/videos</code></p></body>")


@app.get("/", response_class=HTMLResponse)
def index():
    return HTMLResponse(_admin_html(), headers={"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"})


@app.get("/admin", response_class=HTMLResponse)
def admin_page():
    return HTMLResponse(_admin_html(), headers={"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"})



# ------------------------- 账号自动保活与静默续期 -------------------------
KEEPALIVE_LOCK = asyncio.Lock()
KEEPALIVE_STATE = {
    "running": False,
    "last_run": None,
    "last_result": None,
    "next_run": None,
}


def _probe_account_sync(aid: str, check_quota: bool = False) -> dict:
    """Verify the upstream session through this account's saved route."""
    try:
        with _account_operation(aid) as acc:
            if not acc.get("cookies"):
                return {"ok": False, "id": aid, "label": acc.get("label", aid), "error": "账号无有效 cookie"}
            res = engine.renew_session_http(acc["cookies"], acc.get("cookies_exp"), wake_vm=True,
                                            **({"proxy": _account_proxy(acc)} if _account_proxy(acc) else {}))
            store.update_account(
                aid,
                cookies=res["cookies"],
                cookies_exp=res["cookies_exp"],
                ok=True if res.get("ok") else False,
                synced_at=int(time.time()),
            )
            vm_state = res.get("vm_state") or "RUNNING"
            ot_note = "免密续签30天 · " if res.get("one_tap_renewed") else ""
            store.touch_keepalive(aid, True, f"会话有效 · {ot_note}自动保活 (VM: {vm_state})")
            quota = acc.get("quota")
            if check_quota and GEN_LOCK.acquire(blocking=False):
                try:
                    engine.start()
                    quota = engine.quota(res["cookies"], res["cookies_exp"],
                                         account_id=aid)
                    if not quota.get("found"):
                        raise MuseGenerationError("额度面板未读到有效数据；旧缓存未覆盖")
                    quota["checked_at"] = int(time.time())
                    store.update_account(aid, quota=quota)
                except Exception as qe:  # noqa: BLE001
                    log.warning("读取账号 %s 额度失败: %s", aid, qe)
                finally:
                    GEN_LOCK.release()
            updated = store.get_account(aid) or {}
            updated_exp = updated.get("cookies_exp") or {}
            return {
                "ok": True,
                "id": aid,
                "label": acc.get("label", aid),
                "vm_id": res.get("vm_id"),
                "vm_state": vm_state,
                "wake_ok": res.get("wake_ok"),
                "one_tap_renewed": bool(res.get("one_tap_renewed")),
                "expires_at": updated.get("expires_at"),
                "sess_expires_at": updated_exp.get("hatch_sess"),
                "onetap_expires_at": updated_exp.get("__Host-hatch_one_tap"),
                "quota": quota,
            }
    except HTTPException as exc:
        return {"ok": False, "id": aid, "busy": exc.status_code == 409, "error": str(exc.detail)}
    except MuseAuthError as exc:
        store.touch_keepalive(aid, False, f"保活认证失败: {str(exc)[:200]}")
        return {"ok": False, "id": aid, "error": str(exc)}
    except MuseSessionUnavailable as exc:
        _persist_session_cookies(aid, exc.cookies, exc.cookies_exp)
        store.touch_keepalive(aid, None, f"保活未确认（保留账号状态）: {str(exc)[:200]}")
        return {"ok": False, "id": aid, "error": str(exc), "cookies_rotated": exc.rotated}
    except Exception as exc:
        store.touch_keepalive(aid, None, f"保活未确认（保留账号状态）: {str(exc)[:200]}")
        return {"ok": False, "id": aid, "error": str(exc)}


async def run_keepalive_all(force: bool = False) -> dict:
    """执行账号保活：force=True 时强制刷新所有启用账号，否则刷新临期/未检账号并保持 VM 热备。"""
    async with KEEPALIVE_LOCK:
        now = int(time.time())
        KEEPALIVE_STATE["running"] = True
        KEEPALIVE_STATE["last_run"] = now
        results = []
        skipped = []

        try:
            include_disabled = getattr(CFG, "keepalive_disabled_accounts", False)
            accounts = [a for a in store.list_accounts() if include_disabled or a.get("enabled", True)]
            for a in accounts:
                aid = a["id"]
                label = a.get("label", aid)
                exp_at = a.get("expires_at")
                last_ka = a.get("last_keepalive") or 0

                needs_run = (
                    force
                    or not last_ka
                    or bool(a.get("one_tap_due"))
                    or ((now - last_ka) > 6 * 3600 and
                        (not exp_at or exp_at - now < 36 * 3600 or
                         a.get("ok") is not True))
                )
                if not needs_run:
                    skipped.append({"id": aid, "label": label, "reason": "会话充足且近期已保活"})
                    continue

                log.info("【自动保活】正在为账号 %s (%s) 执行静默续期与 VM 唤醒...", label, aid)
                res = await asyncio.to_thread(_probe_account_sync, aid, False)
                results.append(res)
                log.info("【自动保活】账号 %s 执行结果: ok=%s expires_at=%s", label, res.get("ok"), res.get("expires_at"))
                await asyncio.sleep(0.5)

            summary = {
                "checked_at": now,
                "refreshed_count": len(results),
                "refreshed": results,
                "skipped_count": len(skipped),
                "skipped": skipped,
            }
            KEEPALIVE_STATE["last_result"] = summary
            KEEPALIVE_STATE["next_run"] = now + 900
            return summary
        finally:
            KEEPALIVE_STATE["running"] = False


def _warmup_browser_sync():
    """后台静默预热浏览器与首个可用账号的 WebSocket 隧道，使重启后首条请求也秒回。"""
    if getattr(engine, "current_acc_id", None) and engine.page is not None:
        return
    if not GEN_LOCK.acquire(blocking=False):
        return
    acc = None
    try:
        acc = ACCOUNT_POOL.acquire(rotate=False, timeout=0.1, record_use=False)
        log.info("【浏览器预热】正在后台预热账号 %s (%s) 的热备标签页...", acc.get("label"), acc["id"])
        _bind_account_proxy(acc)
        refreshed = _renew_and_persist(acc["id"], wake_vm=True, force=False) or acc
        engine.start()
        engine.ensure_page(refreshed["cookies"], refreshed.get("cookies_exp"), account_id=acc["id"])
        log.info("【浏览器预热】账号 %s (%s) 热备标签页与 WebSocket 已就绪", acc.get("label"), acc["id"])
    except Exception as exc:  # noqa: BLE001
        log.warning("【浏览器预热】预热异常: %s", exc)
    finally:
        # Warmup runs in a worker thread; do not retain its account reservation or page.
        engine.close_current_page()
        _clear_account_proxy()
        if acc:
            ACCOUNT_POOL.release(acc["id"])
        GEN_LOCK.release()


def _cleanup_storage_sync() -> dict:
    """定期回收残留临时下载目录，并按可选 MUSE2API_MEDIA_RETENTION_DAYS 清理超期媒体文件。"""
    now = time.time()
    removed_temp = 0
    removed_media = 0
    dl_ttl = getattr(CFG, "download_temp_ttl", 7200) or 7200
    if os.path.isdir(CFG.download_dir):
        for name in os.listdir(CFG.download_dir):
            p = os.path.join(CFG.download_dir, name)
            try:
                if now - os.stat(p).st_mtime > dl_ttl:
                    if os.path.isdir(p):
                        shutil.rmtree(p, ignore_errors=True)
                    else:
                        os.remove(p)
                    removed_temp += 1
            except OSError:
                pass
    retention_days = getattr(CFG, "media_retention_days", 0) or 0
    if retention_days > 0 and os.path.isdir(CFG.media_dir):
        cutoff = now - retention_days * 86400
        for name in os.listdir(CFG.media_dir):
            p = os.path.join(CFG.media_dir, name)
            try:
                if os.path.isfile(p) and os.stat(p).st_mtime < cutoff:
                    os.remove(p)
                    _clear_media_thumbnail(name)
                    removed_media += 1
            except OSError:
                pass
    if removed_temp or removed_media:
        log.info("【存储回收】已清理临时下载目录 %d 项，超期媒体 %d 项", removed_temp, removed_media)
    return {"removed_temp": removed_temp, "removed_media": removed_media}


async def _keepalive_loop():
    """后台常驻守护任务：每 15 分钟轮询一次账号健康状态（48h VM 保活 + 30d One-Tap 免密续签）。"""
    log.info("【自动保活守护进程】已启动，检测周期: 15 分钟（已启用 One-Tap 30d/90d 自动免密续签）")
    await asyncio.sleep(1)
    try:
        await asyncio.to_thread(_cleanup_storage_sync)
    except Exception:
        pass
    try:
        await asyncio.to_thread(_check_update_sync, True)
    except Exception:
        pass
    try:
        await asyncio.to_thread(_warmup_browser_sync)
    except Exception as e:  # noqa: BLE001
        log.warning("【浏览器预热】异常: %s", e)
    tick = 0
    while True:
        tick += 1
        if tick % 4 == 0:
            try:
                await asyncio.to_thread(_cleanup_storage_sync)
            except Exception:
                pass
        try:
            await asyncio.to_thread(_check_update_sync, True)
        except Exception:
            pass
        try:
            await run_keepalive_all(force=False)
        except Exception as e:  # noqa: BLE001
            log.error("【自动保活守护进程】轮询异常: %s", e)
        await asyncio.sleep(900)


@app.post("/admin/accounts/keepalive")
async def trigger_keepalive_all(force: bool = True, _=Depends(auth)):
    """管理员手动触发一次全账号保活续期。"""
    if KEEPALIVE_STATE["running"]:
        return {"status": "busy", "message": "保活任务正在执行中，请稍候"}
    return await run_keepalive_all(force=force)


@app.post("/admin/accounts/{aid}/keepalive")
async def trigger_keepalive_single(aid: str, _=Depends(auth)):
    """手动针对单个账号执行保活续期。"""
    return await asyncio.to_thread(_probe_account_sync, aid, False)


@app.get("/admin/keepalive/status")
def get_keepalive_status(_=Depends(auth)):
    """获取保活守护协程状态。"""
    return KEEPALIVE_STATE


# ------------------------- 我的 Fork 仓库更新检测与显式升级（仅 PLFENG/muse2api） -------------------------
# 更新源硬编码为用户自己的 Fork：不读取原仓库、不接受环境变量改写仓库地址。
# 这里也不含任何运行时 push / 提 PR / 向原仓库回传数据的代码。
FORK_SLUG = "PLFENG/muse2api"
REPO_SLUG = FORK_SLUG
REPO_URL = f"https://github.com/{FORK_SLUG}"
REPO_CLONE_URL = f"{REPO_URL}.git"
REPO_REF = os.environ.get("MUSE2API_REPO_REF", "main").strip() or "main"
if not re.fullmatch(r"[A-Za-z0-9_.-]+", REPO_REF) or ".." in REPO_REF:
    raise ValueError("Invalid MUSE2API_REPO_REF")
MANAGED_DEPLOYMENT = os.environ.get("MUSE2API_MANAGED_DEPLOYMENT", "0") == "1"
TRACKED_REPO_PATHS = [
    "app.py", "engine.py", "store.py", "cdp.py", "config.py", "proxy.py",
    "generation_timing.py", "thumbnails.py", "GENERATION_QUEUE.md", "VERSION_REPORTING.md",
    "admin.html", "README.md", "version.json", "requirements.txt",
    "Dockerfile", "docker-compose.yml", ".env.example", ".gitignore",
    "LICENSE", "extension", "deploy", "tools", "web", "desktop", "docs",
]
_UPDATE_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}


def _read_env_key(key: str) -> str:
    val = os.environ.get(key, "").strip()
    if val:
        return val
    path = os.path.join(CFG.base_dir, ".env")
    try:
        with open(path, encoding="utf-8") as f:
            for ln in f.read().splitlines():
                s = ln.strip()
                if s.startswith(key + "="):
                    return s.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        pass
    return ""


def _github_update_transport() -> tuple[str, str, int]:
    """Return (mirror_prefix, http_proxy, timeout_sec) scoped strictly to the fork updater."""
    raw_prefix = (
        _read_env_key("MUSE2API_GITHUB_PROXY_PREFIX")
        or _read_env_key("GITHUB_PROXY_PREFIX")
    ).strip()
    prefix = raw_prefix.rstrip("/") if raw_prefix.startswith(("http://", "https://")) else ""
    if prefix and not re.fullmatch(r"https?://[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]+", prefix):
        prefix = ""
    update_proxy = (
        _read_env_key("MUSE2API_GITHUB_UPDATE_PROXY")
        or _read_env_key("GITHUB_UPDATE_PROXY")
    ).strip()
    if not update_proxy:
        # 未单独指定更新代理时，沿用桌面端/后端的全局用户代理（账号代理不作用于更新）。
        global_proxy = getattr(CFG, "user_proxy", None)
        if global_proxy:
            update_proxy = format_proxy_setting(global_proxy)
    try:
        timeout = max(4, int(_read_env_key("MUSE2API_GITHUB_TIMEOUT") or "12"))
    except ValueError:
        timeout = 12
    return prefix, update_proxy, timeout


def _update_request_options(update_proxy: str):
    """requests kwargs for the update proxy; SOCKS uses the same local relay as account routes."""
    if not update_proxy:
        return nullcontext({})
    try:
        parsed = parse_proxy_setting(update_proxy)
    except ValueError:
        return nullcontext({"proxies": {"http": update_proxy, "https": update_proxy}})
    return request_proxy_context(parsed)


def _github_update_get(url: str, *, timeout: int | None = None,
                       headers: dict | None = None, params: dict | None = None):
    """GET an update URL through the optional mirror/proxy, falling back to direct."""
    import requests
    prefix, update_proxy, default_timeout = _github_update_transport()
    req_timeout = timeout if timeout is not None else default_timeout
    with _update_request_options(update_proxy) as proxy_options:
        base_kw: dict[str, Any] = {"timeout": req_timeout, **proxy_options}
        if params is not None:
            base_kw["params"] = params
        if prefix:
            mirror_kw = dict(base_kw)
            if headers is not None:
                mirror_kw["headers"] = headers
            try:
                resp = requests.get(f"{prefix}/{url}", **mirror_kw)
                if getattr(resp, "status_code", 200) < 400:
                    return resp
            except Exception:
                pass
        direct_kw = dict(base_kw)
        if headers is not None:
            direct_kw["headers"] = headers
        return requests.get(url, **direct_kw)


def _read_local_version() -> dict:
    p = os.path.join(BASE_DIR, "version.json")
    try:
        with open(p, encoding="utf-8") as f:
            obj = json.load(f)
            if isinstance(obj, dict):
                return obj
    except Exception:
        pass
    return {"version": "1.5.0", "highlights": []}


def _installed_sha_file() -> str:
    return os.path.join(CFG.data_dir, ".installed_sha")


def _git(args: list[str], timeout: int = 30):
    import subprocess
    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    # Windows 下服务由 pythonw.exe 运行，Git 子进程也必须显式隐藏窗口，
    # 否则后台检查提交状态时会短暂弹出黑色终端窗口。
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    return subprocess.run(
        ["git", "-c", f"safe.directory={BASE_DIR}", *args],
        cwd=BASE_DIR,
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
        creationflags=creationflags,
    )


def _git_update_opts(prefix: str = "", update_proxy: str = "") -> list[str]:
    opts: list[str] = []
    if update_proxy:
        opts.extend(["-c", f"http.proxy={update_proxy}", "-c", f"https.proxy={update_proxy}"])
    if prefix:
        opts.extend(["-c", f"url.{prefix}/https://github.com/.insteadOf=https://github.com/"])
    return opts


@contextmanager
def _git_update_route(prefix: str = "", update_proxy: str = ""):
    """git options for one network attempt; authenticated/SOCKS proxies go through a loopback relay.

    libcurl does not reliably answer a proxy 407 challenge with credentials embedded in http.proxy,
    so for any proxy with credentials (or SOCKS) start the same short-lived HTTPProxyRelay used by
    account routes, hand git only its loopback URL, and close it right after the git call.
    """
    relay = None
    actual_proxy = update_proxy
    if update_proxy:
        try:
            parsed = parse_proxy_setting(update_proxy)
            if parsed and (parsed.get("username") or parsed.get("password")
                           or parsed["server"].startswith(("socks5://", "socks5h://"))):
                relay = HTTPProxyRelay(parsed)
                actual_proxy = relay.url
        except Exception:
            relay = None
    try:
        yield _git_update_opts(prefix, actual_proxy)
    finally:
        if relay is not None:
            relay.close()


def _ensure_fork_origin():
    """Only ever point origin at the user's fork. Never embed credentials in the URL,
    never impersonate the original author with git user.name/email."""
    git_dir = os.path.join(BASE_DIR, ".git")
    if not os.path.isdir(git_dir):
        raise RuntimeError("not a git checkout")
    res = _git(["remote", "get-url", "origin"])
    if res.returncode != 0:
        _git(["remote", "add", "origin", REPO_CLONE_URL]).check_returncode()
    else:
        _git(["remote", "set-url", "origin", REPO_CLONE_URL]).check_returncode()


def _resolve_fork_head() -> str:
    """Read the Fork branch head with git ls-remote (no GitHub API rate limit, no credentials)."""
    prefix, update_proxy, _ = _github_update_transport()
    prefixes = [prefix, ""] if prefix else [""]
    for pfx in prefixes:
        try:
            with _git_update_route(pfx, update_proxy) as opts:
                res = _git([*opts, "ls-remote", REPO_CLONE_URL, f"refs/heads/{REPO_REF}"], timeout=25)
        except Exception:
            continue
        if res.returncode != 0:
            continue
        for line in (res.stdout or "").splitlines():
            parts = line.split()
            if (len(parts) >= 2 and parts[1] == f"refs/heads/{REPO_REF}"
                    and re.fullmatch(r"[0-9a-f]{40}", parts[0])):
                return parts[0]
    raise RuntimeError("fork head unavailable")


def _check_update_sync(force: bool = False, _auto_upgrade: bool = False) -> dict:
    """Read-only check against PLFENG/muse2api. Never mutates code or git config."""
    now = time.time()
    if not force and _UPDATE_CACHE["data"] and now - _UPDATE_CACHE["ts"] < 90:
        return _UPDATE_CACHE["data"]
    from urllib.parse import quote
    local = _read_local_version()
    local_version = str(local.get("version") or "unknown")
    local_sha = os.environ.get("MUSE2API_BUILD_SHA", "").strip()
    has_git = os.path.exists(os.path.join(BASE_DIR, ".git"))
    if not local_sha and has_git:
        result = _git(["rev-parse", "HEAD"])
        if result.returncode == 0:
            local_sha = result.stdout.strip()
    if not local_sha and os.path.isfile(_installed_sha_file()):
        try:
            with open(_installed_sha_file(), encoding="utf-8") as f:
                local_sha = f.read().strip()
        except OSError:
            pass
    local_sha = local_sha[:7]
    local_dirty = False
    if has_git:
        try:
            changed = _git(["status", "--porcelain", "--", *TRACKED_REPO_PATHS])
            local_dirty = changed.returncode == 0 and bool(changed.stdout.strip())
        except Exception:
            local_dirty = False
    remote_version, remote_sha, remote_commit = "", "", ""
    highlights, highlights_en, errors = [], [], []
    try:
        remote_commit = _resolve_fork_head()
        remote_sha = remote_commit[:7]
    except Exception:
        errors.append("Fork 远端提交读取失败")
    if remote_commit:
        try:
            response = _github_update_get(
                f"https://raw.githubusercontent.com/{FORK_SLUG}/{quote(remote_commit, safe='')}/version.json"
            )
            response.raise_for_status()
            remote = response.json()
            remote_version = str(remote.get("version") or "")
            highlights = list(remote.get("highlights") or [])
            highlights_en = list(remote.get("highlights_en") or [])
        except Exception:
            errors.append("Fork 版本文件读取失败")
    verified = bool(local_sha and remote_sha and remote_version)
    has_update = bool((local_sha and remote_sha and local_sha != remote_sha) or
                      (remote_version and local_version != remote_version))
    data = {"repo_url": REPO_URL, "repo_slug": FORK_SLUG, "repo_ref": REPO_REF, "has_git": has_git,
            "local_version": local_version, "local_sha": local_sha,
            "remote_version": remote_version, "remote_sha": remote_sha, "remote_commit": remote_commit,
            "remote_msg": "", "remote_time": "",
            "has_update": has_update, "up_to_date": (not has_update and not local_dirty) if verified else None,
            "local_dirty": local_dirty,
            "check_error": "; ".join(errors), "managed_deployment": MANAGED_DEPLOYMENT,
            "highlights": highlights, "highlights_en": highlights_en,
            "recent_commits": [], "checked_at": int(now)}
    _UPDATE_CACHE.update(ts=now, data=data)
    return data


def _upgrade_from_github_sync() -> dict:
    """Explicit fast-forward upgrade from the user's fork only; never overwrites local edits."""
    if MANAGED_DEPLOYMENT:
        raise HTTPException(409, "此实例通过镜像部署，请从 PLFENG/muse2api 的配置分支构建并更新容器")
    if GEN_LOCK.locked() or any(t.get("status") in ("queued", "processing") for t in store.tasks.values()):
        raise HTTPException(409, "仍有任务排队或运行，请等待任务完成后更新")
    status = _check_update_sync(force=True)
    target = str(status.get("remote_commit") or "")
    if not re.fullmatch(r"[0-9a-f]{40}", target):
        raise HTTPException(502, "无法确认 Fork 远端目标提交，未执行更新")
    if not status.get("has_git"):
        raise HTTPException(409, "当前目录不是 Git 检出目录，无法从 Fork 自动更新")
    if status.get("local_dirty"):
        raise HTTPException(409, "本地有未提交的改动，已拒绝自动更新；请先提交并推送到你的 Fork 仓库")
    if not status.get("has_update"):
        return {"ok": True, "via": "none", "installed_sha": target,
                "message": f"已是最新版本 {status.get('local_version')} ({target[:7]})", "status": status}
    prefix, update_proxy, _ = _github_update_transport()
    try:
        _ensure_fork_origin()
        with _git_update_route(prefix, update_proxy) as opts:
            fetch = _git([*opts, "fetch", "origin", REPO_REF], timeout=60)
        if fetch.returncode != 0 and prefix:
            # 镜像站失败时仅回退直连你的 Fork 一次；不使用任何令牌。
            with _git_update_route("", update_proxy) as opts:
                fetch = _git([*opts, "fetch", "origin", REPO_REF], timeout=60)
        fetch.check_returncode()
        head = _git(["rev-parse", "FETCH_HEAD"])
        head.check_returncode()
        fetched = head.stdout.strip().split()[0] if head.stdout.strip() else ""
        if fetched != target:
            raise HTTPException(409, "Fork 远端在检查期间发生变化，请重新检查更新")
        merge = _git(["merge", "--ff-only", "FETCH_HEAD"], timeout=60)
        if merge.returncode != 0:
            raise HTTPException(409, "无法快进到 Fork 最新提交（本地分支可能已分叉），请手动处理 Git 分支后重试")
    except HTTPException:
        raise
    except Exception as exc:
        log.warning("Fork 自动更新失败: %s", type(exc).__name__)
        raise HTTPException(502, f"从你的 Fork 仓库更新失败（{type(exc).__name__}），代码未改动") from None
    _UPDATE_CACHE["ts"] = 0.0
    fresh = _check_update_sync(force=True)
    fresh["local_sha"] = target[:7]
    return {"ok": True, "via": "git", "installed_sha": target,
            "message": f"已从 {FORK_SLUG} 更新到 {fresh.get('local_version')} ({target[:7]})", "status": fresh}


@app.get("/admin/update/check")
@app.get("/admin/repo/status")
async def admin_check_update(force: bool = False, _=Depends(auth)):
    """只读检查我的 Fork 仓库（PLFENG/muse2api）是否有新版本；不自动下载或重启。"""
    return await asyncio.to_thread(_check_update_sync, force)


@app.post("/admin/update/upgrade")
@app.post("/admin/repo/pull")
async def admin_upgrade_now(payload: dict = Body(default={}), _=Depends(auth)):
    """显式从我的 Fork 仓库快进更新（拒绝覆盖本地未提交修改），可选平滑重启。"""
    res = await asyncio.to_thread(_upgrade_from_github_sync)
    restart = payload.get("restart", True) if isinstance(payload, dict) else True
    if restart and res.get("via") == "git":
        def _delayed_restart():
            time.sleep(0.5)
            try:
                engine.stop()
            except Exception:
                pass
            os._exit(0)
        threading.Thread(target=_delayed_restart, daemon=True).start()
    return res


@app.on_event("startup")
async def _startup():
    for task in list(store.tasks.values()):
        if task.get("kind") in ("image", "video") and task.get("status") in ("queued", "processing"):
            store.update_task(task["id"], status="failed", error="服务重启中断了任务，请重新提交")
    if _seed_overload_from_tasks(store.list_tasks(200)):
        log.warning("【并行生成】最近的任务遇到过 muse.ai 过载，视频将先按并行模式生成")
    _init_api_key()
    asyncio.create_task(_keepalive_loop())


@app.on_event("shutdown")
def _shutdown():
    engine.stop()
