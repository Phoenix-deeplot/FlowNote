#!/usr/bin/env python3
"""
流记 · FlowNote stdio ↔ Streamable HTTP MCP 桥接器（纯 Python 3 标准库，零外部依赖）
适用于仅支持本地 stdio MCP 的桌面客户端（如部分 DeepSeek / Claude / Cherry Studio 配置）。

用法：
  python agent/mcp_bridge.py --url https://你的后端域名/mcp [--token 你的AUTH_TOKEN]
环境变量：
  FLOWNOTE_MCP_URL / FLOWNOTE_AUTH_TOKEN
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path


def configure_stdio_utf8() -> None:
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        reconf = getattr(stream, "reconfigure", None)
        if callable(reconf):
            try:
                reconf(encoding="utf-8", errors="replace")
            except Exception:
                pass


def write_json(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


USER_AGENT = "FlowNote-MCP-Bridge/2.9.1 (compatible; DesktopAgent)"


def forward_request(url: str, token: str, raw_line: str) -> str | None:
    req = urllib.request.Request(url, data=raw_line.encode("utf-8"), method="POST")
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")

    with urllib.request.urlopen(req, timeout=30) as resp:
        if resp.status == 202 or resp.status == 204:
            return None
        body = resp.read().decode("utf-8", errors="replace").strip()
        return body or None


def load_config_fallback(config_path: str = "") -> dict:
    candidates = (
        [Path(config_path)]
        if config_path
        else [
            Path.cwd() / "sync.config.json",
            Path(__file__).resolve().parent.parent / "sync.config.json",
        ]
    )
    for p in candidates:
        if p.is_file():
            try:
                raw = json.loads(p.read_text(encoding="utf-8-sig"))
                if isinstance(raw, dict):
                    return raw
            except Exception:
                return {}
    return {}


def main() -> None:
    configure_stdio_utf8()
    parser = argparse.ArgumentParser(description="FlowNote stdio -> HTTP MCP Bridge")
    parser.add_argument(
        "--config",
        default="",
        help="可选 sync.config.json 路径（默认自动读取当前目录或仓库根目录 sync.config.json）",
    )
    parser.add_argument(
        "--url",
        default=None,
        help="FlowNote 远程/本地 /mcp 端点地址（默认读 FLOWNOTE_MCP_URL 或 sync.config.json）",
    )
    parser.add_argument(
        "--token",
        default=None,
        help="可选 AUTH_TOKEN（默认读 FLOWNOTE_AUTH_TOKEN 或 sync.config.json）",
    )
    args = parser.parse_args()

    cfg = load_config_fallback(args.config)
    cfg_server = str(cfg.get("server", "") or "").strip().rstrip("/")
    cfg_mcp_url = f"{cfg_server}/mcp" if cfg_server else ""
    cfg_token = str(cfg.get("authToken") or cfg.get("auth_token") or cfg.get("token") or "").strip()

    url = (
        args.url
        or os.environ.get("FLOWNOTE_MCP_URL", "").strip()
        or cfg_mcp_url
        or "http://127.0.0.1:3080/mcp"
    ).strip()
    token = (
        args.token
        if args.token is not None
        else (os.environ.get("FLOWNOTE_AUTH_TOKEN", "").strip() or cfg_token)
    ).strip()

    for line in sys.stdin:
        raw = line.strip()
        if not raw:
            continue

        req_id = None
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                req_id = parsed.get("id")
        except Exception as exc:
            write_json({
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": f"Invalid JSON: {exc}"},
            })
            continue

        try:
            reply = forward_request(url, token, raw)
            if reply is not None:
                sys.stdout.write(reply + "\n")
                sys.stdout.flush()
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")[:200]
            sys.stderr.write(f"[mcp_bridge] HTTP {exc.code}: {err_body}\n")
            sys.stderr.flush()
            if req_id is not None:
                write_json({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32000, "message": f"HTTP {exc.code}: {err_body or exc.reason}"},
                })
        except Exception as exc:
            sys.stderr.write(f"[mcp_bridge] Error: {exc}\n")
            sys.stderr.flush()
            if req_id is not None:
                write_json({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32000, "message": str(exc)},
                })


if __name__ == "__main__":
    main()
