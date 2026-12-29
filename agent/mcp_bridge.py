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


def forward_request(url: str, token: str, raw_line: str) -> str | None:
    req = urllib.request.Request(url, data=raw_line.encode("utf-8"), method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")

    with urllib.request.urlopen(req, timeout=30) as resp:
        if resp.status == 202 or resp.status == 204:
            return None
        body = resp.read().decode("utf-8", errors="replace").strip()
        return body or None


def main() -> None:
    configure_stdio_utf8()
    parser = argparse.ArgumentParser(description="FlowNote stdio -> HTTP MCP Bridge")
    parser.add_argument(
        "--url",
        default=os.environ.get("FLOWNOTE_MCP_URL", "http://127.0.0.1:3080/mcp"),
        help="FlowNote 远程/本地 /mcp 端点地址",
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("FLOWNOTE_AUTH_TOKEN", ""),
        help="可选 AUTH_TOKEN（对应 Bearer Token）",
    )
    args = parser.parse_args()

    url = args.url.strip()
    token = args.token.strip()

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
