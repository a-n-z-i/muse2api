"""Global user proxy setting: parser, authenticated API, .env persistence, engine + updater routing.

Run: venv\\Scripts\\python.exe tests\\test_user_proxy.py  (isolated temp home, local fixtures only)
"""
from __future__ import annotations

import asyncio
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import socket
from types import SimpleNamespace
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
HOME = tempfile.TemporaryDirectory(prefix="muse-user-proxy-test-")
os.environ.update(MUSE2API_HOME=HOME.name, MUSE2API_PROFILE_ROOT=HOME.name, MUSE2API_KEY="fixture-only")
for key in ("MUSE2API_USER_PROXY", "MUSE2API_GLOBAL_PROXY", "GITHUB_UPDATE_PROXY", "MUSE2API_GITHUB_UPDATE_PROXY"):
    os.environ.pop(key, None)

import app  # noqa: E402
from engine import MuseEngine  # noqa: E402
from proxy import format_proxy_setting, parse_proxy_setting, request_proxies  # noqa: E402


def assert_eq(actual, expected, label=""):
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")


async def api(method, path, body=None):
    payload = json.dumps(body).encode() if body is not None else b""
    messages = []
    headers = [(b"authorization", b"Bearer fixture-only"), (b"content-type", b"application/json")]
    if body is not None:
        headers.append((b"content-length", str(len(payload)).encode()))
    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method,
             "scheme": "http", "path": path, "raw_path": path.encode(), "query_string": b"",
             "root_path": "", "server": ("test", 80), "client": ("test", 1), "headers": headers}

    async def receive():
        return {"type": "http.request", "body": payload, "more_body": False}

    async def send(message):
        messages.append(message)

    await app.app(scope, receive, send)
    status = next(m["status"] for m in messages if m["type"] == "http.response.start")
    data = b"".join(m.get("body", b"") for m in messages)
    return status, data.decode("utf-8", "replace")


# ---------- 1. parser ----------
assert parse_proxy_setting("") is None and parse_proxy_setting(None) is None
for raw in ("127.0.0.1:7897", "http://127.0.0.1:7897", "http://127.0.0.1:7897/"):
    assert_eq(parse_proxy_setting(raw), {"server": "http://127.0.0.1:7897", "username": "", "password": ""}, raw)
assert_eq(parse_proxy_setting("socks5://alice:p%40ss%3Aword@127.0.0.1:1080"),
          {"server": "socks5://127.0.0.1:1080", "username": "alice", "password": "p@ss:word"}, "socks5 auth")
assert_eq(parse_proxy_setting("socks5h://proxy.example"), {"server": "socks5h://proxy.example:1080", "username": "", "password": ""}, "default socks port")
assert_eq(parse_proxy_setting("http://[::1]:7897")["server"], "http://[::1]:7897", "ipv6")
for bad in ("https://127.0.0.1:7897", "ftp://host:21", "http://host:7897/path", "http://host:7897?x=1",
            "http://host:0", "http://host:65536", "http://user:pass@host:7897\r\nX: y", "127.0.0.1:7897 bad", "http://host\n"):
    try:
        parse_proxy_setting(bad)
    except ValueError:
        pass
    else:
        raise AssertionError(f"invalid proxy accepted: {bad!r}")
assert_eq(format_proxy_setting({"server": "socks5://127.0.0.1:1080", "username": "u@x", "password": "p:q"}),
          "socks5://u%40x:p%3Aq@127.0.0.1:1080", "canonical format")
assert_eq(format_proxy_setting(None), "", "empty format")
print("PASS: proxy parser accepts bare host:port / HTTP / SOCKS5 / SOCKS5h / auth / IPv6, rejects malformed input")


# ---------- 2. authenticated API + .env persistence + secret redaction ----------
async def test_api():
    status, text = await api("GET", "/admin/proxy")
    assert_eq(status, 200, "GET initial status")
    assert_eq(json.loads(text), {"enabled": False, "server": "", "username": "", "has_password": False}, "initial proxy")
    # Missing bearer auth must be rejected: call raw without Authorization through a minimal ASGI request.
    msgs = []
    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "PUT", "scheme": "http",
             "path": "/admin/proxy", "raw_path": b"/admin/proxy", "query_string": b"", "root_path": "",
             "server": ("test", 80), "client": ("test", 1), "headers": [(b"content-type", b"application/json")]}
    payload = b'{"server":"127.0.0.1:7897"}'
    async def receive(): return {"type": "http.request", "body": payload, "more_body": False}
    async def send(m): msgs.append(m)
    await app.app(scope, receive, send)
    assert next(m["status"] for m in msgs if m["type"] == "http.response.start") == 401
    env_file = Path(HOME.name) / ".env"
    assert app.CFG.user_proxy is None and (not env_file.exists() or "MUSE2API_USER_PROXY=" not in env_file.read_text(encoding="utf-8"))
    print("PASS: /admin/proxy requires authentication and rejects unauthenticated writes")

    status, text = await api("PUT", "/admin/proxy", {"server": "127.0.0.1:7897"})
    assert_eq(status, 200, "save bare host:port")
    result = json.loads(text)
    assert result["enabled"] is True and result["server"] == "http://127.0.0.1:7897" and result["has_password"] is False
    assert_eq(app.CFG.user_proxy, {"server": "http://127.0.0.1:7897", "username": "", "password": ""}, "runtime CFG")
    env_text = (Path(HOME.name) / ".env").read_text(encoding="utf-8")
    assert "MUSE2API_USER_PROXY=http://127.0.0.1:7897" in env_text, env_text
    status, text = await api("PUT", "/admin/proxy", {"server": "http://127.0.0.1:7897"})
    env_text = (Path(HOME.name) / ".env").read_text(encoding="utf-8")
    assert env_text.count("MUSE2API_USER_PROXY=") == 1, "env persistence must be idempotent"

    status, text = await api("PUT", "/admin/proxy", {"server": "socks5://alice:topsecret@127.0.0.1:1080"})
    assert_eq(status, 200, "save authenticated")
    assert "topsecret" not in text and "password" not in json.loads(text), "PUT response must not echo password"
    got = json.loads(text)
    assert got["server"] == "socks5://127.0.0.1:1080" and got["username"] == "alice" and got["has_password"] is True
    status, text = await api("GET", "/admin/proxy")
    assert status == 200 and "topsecret" not in text and json.loads(text)["has_password"] is True
    status, text = await api("GET", "/admin/status")
    assert status == 200 and "topsecret" not in text and json.loads(text)["user_proxy"]["enabled"] is True
    # keep saved password when only re-saving same server + username without a password
    status, text = await api("PUT", "/admin/proxy", {"server": "socks5://127.0.0.1:1080", "username": "alice"})
    assert_eq(status, 200, "preserve password")
    assert app.CFG.user_proxy["password"] == "topsecret"
    # changing server without entering the password must fail and not echo credentials
    status, text = await api("PUT", "/admin/proxy", {"server": "http://127.0.0.1:8888", "username": "alice"})
    assert status == 400 and "topsecret" not in text and app.CFG.user_proxy["server"] == "socks5://127.0.0.1:1080"
    # invalid URL with embedded credentials is rejected without echoing them
    status, text = await api("PUT", "/admin/proxy", {"server": "https://bob:do-not-echo@host:443"})
    assert status in (400, 422) and "do-not-echo" not in text, text
    assert app.CFG.user_proxy["server"] == "socks5://127.0.0.1:1080"

    status, text = await api("PUT", "/admin/proxy", {"server": ""})
    assert_eq(status, 200, "clear proxy")
    result = json.loads(text)
    assert result["enabled"] is False and app.CFG.user_proxy is None
    env_text = (Path(HOME.name) / ".env").read_text(encoding="utf-8")
    assert "MUSE2API_USER_PROXY=\n" in env_text or env_text.rstrip().endswith("MUSE2API_USER_PROXY=")
    print("PASS: /admin/proxy saves runtime + .env, keeps password on unchanged identity, redacts secrets, clears to direct")


asyncio.run(test_api())


# ---------- 3. engine/update routing uses global proxy, explicit account proxy wins ----------
class MiniForwardProxy(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.seen.append((self.command, self.path))
        if self.path.startswith("http://raw.example/version.json"):
            body = json.dumps({"version": "9.9.9", "via": "global-proxy-fixture"}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
        elif self.path.startswith("http://public.example/ref.png"):
            body = b"\x89PNG\r\n\x1a\nfixture-ref-via-global-proxy"
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(502)
            self.send_header("Content-Length", "0")
            self.send_header("Connection", "close")
            self.end_headers()
        self.close_connection = True


proxy_server = ThreadingHTTPServer(("127.0.0.1", 0), MiniForwardProxy)
proxy_server.daemon_threads = True
proxy_server.seen = []
proxy_thread = threading.Thread(target=proxy_server.serve_forever, daemon=True)
proxy_thread.start()
proxy_url = f"http://127.0.0.1:{proxy_server.server_port}"
try:
    app.CFG.user_proxy = {"server": proxy_url, "username": "", "password": ""}
    # Real HTTP client through the global proxy.
    with patch.dict(os.environ, {"MUSE2API_USER_PROXY": proxy_url}):
        resp = app._github_update_get("http://raw.example/version.json")
    assert_eq(resp.status_code, 200, "proxy response status")
    assert_eq(resp.json()["via"], "global-proxy-fixture", "proxy response body")
    assert any("http://raw.example/version.json" in path for _, path in proxy_server.seen), proxy_server.seen
    prefix, update_proxy, _ = app._github_update_transport()
    assert_eq((prefix, update_proxy), ("", proxy_url), "updater inherits global proxy")
    git_opts = app._git_update_opts(prefix, update_proxy)
    assert f"http.proxy={proxy_url}" in git_opts and f"https.proxy={proxy_url}" in git_opts, git_opts
    print("PASS: real requests + updater transport/git options use the global proxy ->", proxy_url)

    # Explicit update proxy still overrides the global setting.
    with patch.dict(os.environ, {"GITHUB_UPDATE_PROXY": "http://127.0.0.1:7890"}):
        assert_eq(app._github_update_transport()[1], "http://127.0.0.1:7890", "explicit update proxy precedence")

    # Engine HTTP renewal: no per-account proxy -> global; explicit account proxy -> account.
    reply = SimpleNamespace(status_code=200, cookies=[], json=lambda: {"status": "assigned", "vm_id": "fixture", "vm_state": "RUNNING"})
    with patch("requests.get", return_value=reply) as get, patch("requests.post", return_value=reply) as post:
        res = MuseEngine.renew_session_http({"hatch_sess": "synthetic-cookie"}, {})
        assert res["ok"] is True
        assert get.call_args_list, "renew_session_http should call upstream"
        for call in get.call_args_list + post.call_args_list:
            assert_eq(call.kwargs.get("proxies"), request_proxies(app.CFG.user_proxy)["proxies"], "engine HTTP global proxy")
        account_proxy = {"server": "http://10.9.8.7:8888", "username": "", "password": ""}
        get.reset_mock(); post.reset_mock()
        MuseEngine.renew_session_http({"hatch_sess": "synthetic-cookie"}, {}, proxy=account_proxy)
        assert get.call_args_list
        for call in get.call_args_list + post.call_args_list:
            assert_eq(call.kwargs.get("proxies"), request_proxies(account_proxy)["proxies"], "account proxy overrides global")
    print("PASS: renew_session_http falls back to global proxy and honors explicit account proxy override")

    # Chromium page context selection: global fallback vs explicit account proxy.
    eng = MuseEngine(app.CFG)
    eng.proxy_resolver = lambda aid: None
    eng.current_acc_id = "fixture"
    eng._last_http_renew["fixture"] = time.time()
    eng._ensure_local().proxy_config = {"server": "http://old.invalid:1"}
    old_page, new_page = Mock(), Mock()
    eng.page = old_page
    with patch.object(eng, "_open_page", return_value=new_page) as open_page, \
            patch.object(eng, "_apply_cookies"), patch.object(eng, "_wait_ws_ready", return_value=True):
        assert eng.ensure_page({}, account_id="fixture") is new_page
        old_page.close.assert_called_once()
        open_page.assert_called_once_with(proxy=app.CFG.user_proxy)
    eng.close_current_page()

    eng2 = MuseEngine(app.CFG)
    explicit = {"server": "http://10.9.8.7:8888", "username": "", "password": ""}
    eng2.proxy_resolver = lambda aid: explicit
    eng2.current_acc_id = "fixture"
    eng2._last_http_renew["fixture"] = time.time()
    old_page2, new_page2 = Mock(), Mock()
    eng2.page = old_page2
    with patch.object(eng2, "_open_page", return_value=new_page2) as open_page2, \
            patch.object(eng2, "_apply_cookies"), patch.object(eng2, "_wait_ws_ready", return_value=True):
        assert eng2.ensure_page({}, account_id="fixture") is new_page2
        open_page2.assert_called_once_with(proxy=explicit)
    eng2.close_current_page()
    print("PASS: Chromium context for accounts without their own proxy uses the global proxy; explicit account proxies win")

    # Remote reference image fetch: no proxy -> original DNS-pinned urllib path; global proxy -> requests via proxy.
    eng3 = MuseEngine(app.CFG)
    public_addrs = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 80))]
    real_getaddrinfo = socket.getaddrinfo
    def dns_for(host, *args, **kwargs):
        if host == "public.example":
            return public_addrs
        if host == "private.example":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 80))]
        return real_getaddrinfo(host, *args, **kwargs)
    with patch("engine.socket.getaddrinfo", side_effect=dns_for):
        data_b64, mime = eng3._normalize_image("http://public.example/ref.png")
    assert mime == "image/png" and base64.b64decode(data_b64) == b"\x89PNG\r\n\x1a\nfixture-ref-via-global-proxy"
    assert any(path == "http://public.example/ref.png" for _, path in proxy_server.seen), proxy_server.seen
    with patch("engine.socket.getaddrinfo", side_effect=dns_for):
        try:
            eng3._normalize_image("http://private.example/ref.png")
        except Exception as exc:
            assert type(exc).__name__ == "RefImageSafetyError", type(exc).__name__
        else:
            raise AssertionError("private reference host must be rejected even when a global proxy is configured")
    print("PASS: remote reference images fetch through the global proxy while preserving public-address checks")

    # Clear at runtime -> no proxy on next request.
    app.CFG.user_proxy = None
    with patch("requests.get", return_value=reply) as get:
        MuseEngine.renew_session_http({"hatch_sess": "synthetic-cookie"}, {})
        assert get.call_args_list
        for call in get.call_args_list:
            assert "proxies" not in call.kwargs or not call.kwargs.get("proxies"), "direct route after clearing"
    print("PASS: clearing global proxy returns subsequent requests to direct")
finally:
    app.CFG.user_proxy = None
    proxy_server.shutdown()
    proxy_server.server_close()
    proxy_thread.join(2)
    HOME.cleanup()

print("USER PROXY TESTS PASS")
