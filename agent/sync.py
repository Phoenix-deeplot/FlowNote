#!/usr/bin/env python3
"""
流记 · FlowNote 双向同步 Agent（纯 Python 3 标准库，零外部依赖）
功能：
1. 双向同步云端/本地后端的 L1/L2 卡片（inbox/、projects/、english/）：
   - 仅电脑改动 -> 带 expectedVersion 乐观锁 PATCH 推回云端
   - 电脑新建 .md -> POST /v1/assets 创建卡片并回写 Frontmatter
   - 仅手机改动 -> 拉取并更新本地 Markdown
   - 双端同时改动（冲突）-> 绝不覆盖！另存 *.conflict-<ts>.md 并记录冲突队列
2. 待办清单 TODO.md 双向勾选同步（基于 <!-- todo:<id> --> 锚点）
3. 独立附件及提取文本 *.extracted.md 增量下载到 uploads/
4. 绝不上传或覆盖 local/ 目录中的纯本地草稿
5. watch 模式下默认在同一轻量进程内挂载本地 PC Control 控制台（127.0.0.1:3081）
"""

from __future__ import annotations

import argparse
import atexit
import hashlib
import json
import os
import re
import secrets
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


USER_AGENT = "FlowNote-Agent/2.9.4 (compatible; DesktopSync)"
SYNC_LOCK = threading.Lock()
IGNORED_TOP_DIRS = {"local", "uploads", "assets", ".git", ".obsidian"}
SKIP_ROOT_FILES = {"INDEX.md", "TODO.md"}
CONFLICT_NAME_RE = re.compile(r"\.conflict-\d{8}-\d{6}(?:-\d+)?\.md$", re.IGNORECASE)
TODO_LINE_RE = re.compile(r"^- \[( |x|X)\].*<!--\s*todo:([A-Za-z0-9_-]+)\s*-->")


def http_get_json(url: str, token: str = "") -> dict:
    req = urllib.request.Request(url)
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Accept", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def http_request_json(
    method: str,
    url: str,
    payload: dict | None = None,
    token: str = "",
    timeout: int = 20,
) -> tuple[int, dict]:
    data = None
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method.upper())
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Accept", "application/json")
    if data is not None:
        req.add_header("Content-Type", "application/json; charset=utf-8")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw) if raw.strip() else {}
            return resp.status, parsed if isinstance(parsed, dict) else {"data": parsed}
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw.strip() else {}
            if not isinstance(parsed, dict):
                parsed = {"error": raw}
        except Exception:
            parsed = {"error": raw or f"HTTP {err.code}"}
        return err.code, parsed


def http_upload_file(
    url: str,
    filename: str,
    data: bytes,
    mime: str = "application/octet-stream",
    token: str = "",
    timeout: int = 45,
) -> tuple[int, dict]:
    boundary = f"----FlowNoteBoundary{secrets.token_hex(12)}"
    safe_name = Path(filename).name.replace('"', "_")
    body = bytearray()
    body.extend(f"--{boundary}\r\n".encode("utf-8"))
    body.extend(
        f'Content-Disposition: form-data; name="file"; filename="{safe_name}"\r\n'.encode("utf-8")
    )
    body.extend(f"Content-Type: {mime or 'application/octet-stream'}\r\n\r\n".encode("utf-8"))
    body.extend(data)
    body.extend(f"\r\n--{boundary}--\r\n".encode("utf-8"))

    req = urllib.request.Request(url, data=bytes(body), method="POST")
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Accept", "application/json")
    req.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw) if raw.strip() else {}
            return resp.status, parsed if isinstance(parsed, dict) else {"data": parsed}
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw.strip() else {}
            if not isinstance(parsed, dict):
                parsed = {"error": raw}
        except Exception:
            parsed = {"error": raw or f"HTTP {err.code}"}
        return err.code, parsed


def download_file(url: str, dest: Path, token: str = "") -> bool:
    if dest.exists():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url)
    req.add_header("User-Agent", USER_AGENT)
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=30) as resp:
        dest.write_bytes(resp.read())
    return True


def _unquote_yaml_val(raw: str) -> str:
    s = raw.strip()
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
        inner = s[1:-1]
        if s[0] == '"':
            inner = inner.replace('\\"', '"').replace("\\\\", "\\")
        return inner
    return s


def _yaml_quote(val: str) -> str:
    escaped = str(val).replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")
    return f'"{escaped}"'


def split_frontmatter(text: str) -> tuple[dict, str, bool]:
    norm = text.replace("\r\n", "\n").replace("\r", "\n")
    if not norm.startswith("---\n"):
        return {}, norm, False
    end_idx = norm.find("\n---\n", 4)
    if end_idx == -1:
        if norm.endswith("\n---"):
            end_idx = len(norm) - 4
            fm_block = norm[4:end_idx]
            after_fm = ""
        else:
            return {}, norm, False
    else:
        fm_block = norm[4:end_idx]
        after_fm = norm[end_idx + 5 :]

    meta: dict = {}
    for line in fm_block.splitlines():
        s = line.strip()
        if not s or s.startswith("#") or ":" not in s:
            continue
        k, v = s.split(":", 1)
        key = k.strip()
        val_raw = v.strip()
        if key == "version":
            try:
                meta[key] = int(val_raw)
                continue
            except Exception:
                pass
        if val_raw.startswith("[") and val_raw.endswith("]"):
            inner = val_raw[1:-1].strip()
            meta[key] = [x.strip() for x in inner.split(",") if x.strip()] if inner else []
        else:
            meta[key] = _unquote_yaml_val(val_raw)
    return meta, after_fm, True


def format_frontmatter(meta: dict) -> str:
    sources_raw = meta.get("sources", [])
    if isinstance(sources_raw, list):
        sources_str = ", ".join(str(x) for x in sources_raw)
    else:
        sources_str = str(sources_raw or "")
    lines = [
        "---",
        f'asset_id: {_yaml_quote(str(meta.get("asset_id", "")))}',
        f'type: {_yaml_quote(str(meta.get("type", "knowledge_card")))}',
        f'value_tier: {_yaml_quote(str(meta.get("value_tier", "L1")))}',
        f'project: {_yaml_quote(str(meta.get("project", "general")))}',
        f'status: {_yaml_quote(str(meta.get("status", "active")))}',
        f'version: {int(meta.get("version", 1) or 1)}',
        f"sources: [{sources_str}]",
        f'updated_at: {_yaml_quote(str(meta.get("updated_at", "")))}',
        "---",
    ]
    return "\n".join(lines)


def replace_or_prepend_frontmatter(raw_text: str, meta: dict) -> str:
    _, after_fm, _ = split_frontmatter(raw_text)
    body = after_fm.lstrip("\n")
    fm_block = format_frontmatter(meta)
    return f"{fm_block}\n\n{body}" if body else f"{fm_block}\n"


def strip_frontmatter(raw_text: str) -> str:
    _, after_fm, _ = split_frontmatter(raw_text)
    return after_fm.lstrip("\n")


def content_hash(after_fm: str) -> str:
    norm = after_fm.replace("\r\n", "\n").replace("\r", "\n").strip()
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()


def text_sha256(text: str) -> str:
    return hashlib.sha256(text.replace("\r\n", "\n").replace("\r", "\n").encode("utf-8")).hexdigest()


def extract_title_and_body(after_fm: str, fallback_title: str) -> tuple[str, str]:
    norm = after_fm.replace("\r\n", "\n").replace("\r", "\n")
    lines = norm.splitlines()
    title = ""
    title_idx = -1
    for i, line in enumerate(lines):
        if line.startswith("# "):
            title = line[2:].strip()
            title_idx = i
            break
    if title_idx >= 0:
        rest = lines[:title_idx] + lines[title_idx + 1 :]
        body_md = "\n".join(rest).strip()
    else:
        title = fallback_title.strip() or "未命名笔记"
        body_md = norm.strip()
    return title, body_md


def is_conflict_file(name: str) -> bool:
    return bool(CONFLICT_NAME_RE.search(name))


def is_syncable_md(rel: Path) -> bool:
    if rel.suffix.lower() != ".md":
        return False
    parts = rel.parts
    if not parts:
        return False
    if any(p.startswith(".") for p in parts):
        return False
    if parts[0] in IGNORED_TOP_DIRS:
        return False
    if len(parts) == 1 and rel.name in SKIP_ROOT_FILES:
        return False
    if is_conflict_file(rel.name):
        return False
    return True


def make_conflict_path(target: Path) -> Path:
    ts = time.strftime("%Y%m%d-%H%M%S")
    cand = target.with_name(f"{target.stem}.conflict-{ts}.md")
    idx = 1
    while cand.exists():
        cand = target.with_name(f"{target.stem}.conflict-{ts}-{idx}.md")
        idx += 1
    return cand


def render_markdown(asset: dict) -> str:
    sources = ", ".join(str(s) for s in asset.get("sources", []))
    rejected = asset.get("rejectedOptions", [])
    body_md = (asset.get("bodyMd") or "").strip()
    data = asset.get("data") or {}
    user_note = (data.get("userNote") or "").strip() if isinstance(data, dict) else ""

    lines = [
        format_frontmatter(
            {
                "asset_id": asset["id"],
                "type": asset.get("type", "knowledge_card"),
                "value_tier": asset.get("valueTier", "L1"),
                "project": asset.get("project", "general"),
                "status": asset.get("status", "active"),
                "version": asset.get("version", 1),
                "sources": asset.get("sources", []),
                "updated_at": asset.get("updatedAt", ""),
            }
        ),
        "",
        f'# {asset.get("title", "")}',
        "",
        body_md,
    ]
    if user_note and "## 个人笔记" not in body_md:
        lines.extend(["", "## 个人笔记", "", user_note])
    if rejected and "## 被否决" not in body_md:
        lines.extend(["", "## 被否决方案及原因"])
        for item in rejected:
            lines.append(f"- {item}")
    return "\n".join(lines) + "\n"


def safe_rel_path(raw: str) -> Path:
    parts = [p for p in raw.replace("\\", "/").split("/") if p and p not in (".", "..")]
    if not parts:
        return Path("inbox/note.md")
    if parts[0] == "local":
        return Path("inbox") / Path(*parts[1:])
    return Path(*parts)


def fmt_size(num: int) -> str:
    if num < 1024:
        return f"{num} B"
    if num < 1024 * 1024:
        return f"{num / 1024:.1f} KB"
    return f"{num / (1024 * 1024):.2f} MB"


def source_label(source_kind: str) -> str:
    if source_kind == "user":
        return "自己记"
    if source_kind == "pc":
        return "电脑回流"
    return "AI 提炼"


def load_sync_state(out_dir: Path) -> dict:
    state_file = out_dir / ".sync_state.json"
    default_state = {
        "last_seq": 0,
        "updated_at": "",
        "files": {},
        "todos_hash": "",
        "conflicts": [],
        "history": [],
    }
    if not state_file.exists():
        return default_state
    try:
        raw = json.loads(state_file.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return default_state
        state = dict(default_state)
        state["last_seq"] = int(raw.get("last_seq", 0) or 0)
        state["updated_at"] = str(raw.get("updated_at", "") or "")
        state["files"] = raw.get("files") if isinstance(raw.get("files"), dict) else {}
        state["todos_hash"] = str(raw.get("todos_hash", "") or "")
        state["conflicts"] = raw.get("conflicts") if isinstance(raw.get("conflicts"), list) else []
        state["history"] = raw.get("history") if isinstance(raw.get("history"), list) else []
        # Auto-prune resolved/deleted conflict files
        pruned = []
        for c in state["conflicts"]:
            if not isinstance(c, dict):
                continue
            cp = str(c.get("conflict_path") or "")
            if cp and (out_dir / cp).is_file():
                pruned.append(c)
        state["conflicts"] = pruned
        return state
    except Exception:
        return default_state


def save_sync_state(out_dir: Path, state: dict) -> None:
    state_file = out_dir / ".sync_state.json"
    state["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    if isinstance(state.get("history"), list) and len(state["history"]) > 60:
        state["history"] = state["history"][-60:]
    tmp_path = state_file.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(state_file)


def append_history(state: dict, direction: str, path: str, summary: str) -> None:
    hist = state.setdefault("history", [])
    hist.append(
        {
            "ts": time.strftime("%H:%M:%S"),
            "direction": direction,
            "path": path,
            "summary": summary[:120],
        }
    )
    if len(hist) > 60:
        del hist[:-60]


def _meta_from_asset(asset: dict, fallback: dict | None = None) -> dict:
    fb = fallback or {}
    return {
        "asset_id": asset.get("id", fb.get("asset_id", "")),
        "type": asset.get("type", fb.get("type", "knowledge_card")),
        "value_tier": asset.get("valueTier", fb.get("value_tier", "L1")),
        "project": asset.get("project", fb.get("project", "general")),
        "status": asset.get("status", fb.get("status", "active")),
        "version": int(asset.get("version", fb.get("version", 1)) or 1),
        "sources": asset.get("sources", fb.get("sources", [])),
        "updated_at": asset.get("updatedAt", fb.get("updated_at", "")),
    }


def _record_conflict(
    out_dir: Path,
    state: dict,
    rel_posix: str,
    target: Path,
    asset_id: str,
    local_version: int,
    remote_asset: dict,
    disk_hash: str,
) -> Path:
    conflict_file = make_conflict_path(target)
    conflict_file.write_text(render_markdown(remote_asset), encoding="utf-8")
    conflict_rel = conflict_file.relative_to(out_dir).as_posix()
    remote_version = int(remote_asset.get("version", local_version + 1) or (local_version + 1))
    state.setdefault("conflicts", []).append(
        {
            "id": f"cf_{secrets.token_hex(4)}",
            "rel_path": rel_posix,
            "conflict_path": conflict_rel,
            "asset_id": asset_id,
            "local_version": local_version,
            "remote_version": remote_version,
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }
    )
    state.setdefault("files", {})[rel_posix] = {
        "asset_id": asset_id,
        "version": remote_version,
        "hash": disk_hash,
        "mtime": target.stat().st_mtime,
    }
    append_history(state, "conflict", rel_posix, f"双端冲突 v{local_version} vs v{remote_version}，已另存 {conflict_file.name}")
    return conflict_file


def push_local_changes(
    server: str,
    out_dir: Path,
    token: str,
    state: dict,
) -> tuple[int, int, int]:
    pushed = 0
    created = 0
    conflicts = 0
    files_state: dict = state.setdefault("files", {})

    for md_path in sorted(out_dir.rglob("*.md")):
        rel = md_path.relative_to(out_dir)
        if not is_syncable_md(rel):
            continue
        rel_posix = rel.as_posix()
        try:
            raw_text = md_path.read_text(encoding="utf-8")
        except Exception:
            continue

        meta, after_fm, has_fm = split_frontmatter(raw_text)
        cur_hash = content_hash(after_fm)
        tracked = files_state.get(rel_posix)
        fm_asset_id = str(meta.get("asset_id") or "").strip() if has_fm else ""

        # Migration safety for legacy one-way files with frontmatter not yet recorded in state["files"]
        if tracked is None and fm_asset_id:
            status, remote_resp = http_request_json(
                "GET", f"{server}/v1/assets/{urllib.parse.quote(fm_asset_id)}", token=token
            )
            if status == 200 and isinstance(remote_resp.get("asset"), dict):
                remote_asset = remote_resp["asset"]
                remote_hash = content_hash(split_frontmatter(render_markdown(remote_asset))[1])
                remote_ver = int(remote_asset.get("version", 1) or 1)
                if cur_hash == remote_hash:
                    files_state[rel_posix] = {
                        "asset_id": fm_asset_id,
                        "version": remote_ver,
                        "hash": cur_hash,
                        "mtime": md_path.stat().st_mtime,
                    }
                    continue
                tracked = {
                    "asset_id": fm_asset_id,
                    "version": int(meta.get("version") or 1),
                    "hash": "",
                }
            elif status == 404:
                # Remote was deleted; treat as untracked local draft instead of crashing
                fm_asset_id = ""
            else:
                continue

        # Case 1: Existing tracked file modified locally
        if tracked and tracked.get("asset_id"):
            if cur_hash == tracked.get("hash"):
                continue
            asset_id = str(tracked["asset_id"])
            expected_ver = int(tracked.get("version", meta.get("version") or 1) or 1)
            title, body_md = extract_title_and_body(after_fm, md_path.stem)
            patch_payload: dict = {
                "title": title,
                "bodyMd": body_md,
                "expectedVersion": expected_ver,
                "origin": "pc",
            }
            if meta.get("project"):
                patch_payload["project"] = str(meta["project"])

            status, resp = http_request_json(
                "PATCH",
                f"{server}/v1/assets/{urllib.parse.quote(asset_id)}",
                payload=patch_payload,
                token=token,
            )
            if status == 200 and isinstance(resp.get("asset"), dict):
                updated_asset = resp["asset"]
                new_meta = _meta_from_asset(updated_asset, meta)
                updated_text = replace_or_prepend_frontmatter(raw_text, new_meta)
                md_path.write_text(updated_text, encoding="utf-8")
                _, new_after_fm, _ = split_frontmatter(updated_text)
                files_state[rel_posix] = {
                    "asset_id": asset_id,
                    "version": int(updated_asset.get("version", expected_ver + 1) or (expected_ver + 1)),
                    "hash": content_hash(new_after_fm),
                    "mtime": md_path.stat().st_mtime,
                }
                append_history(state, "push", rel_posix, f"已推送至云端 v{files_state[rel_posix]['version']}")
                pushed += 1
            elif status == 409 and isinstance(resp.get("asset"), dict):
                _record_conflict(
                    out_dir,
                    state,
                    rel_posix,
                    md_path,
                    asset_id,
                    expected_ver,
                    resp["asset"],
                    cur_hash,
                )
                conflicts += 1
            else:
                print(f"[warn] 推送失败 {rel_posix} (HTTP {status}): {resp.get('error', '')}", file=sys.stderr)
            continue

        # Case 2: New local .md file without asset_id inside syncable folders
        top = rel.parts[0] if rel.parts else ""
        if top not in ("inbox", "projects", "english"):
            continue
        if not after_fm.strip():
            continue

        project = str(meta.get("project") or (rel.parts[1] if top == "projects" and len(rel.parts) >= 3 else "general"))
        value_tier = "L2" if top == "projects" else "L1"
        asset_type = "living_doc" if top == "projects" else ("english_card" if top == "english" else "knowledge_card")
        title, body_md = extract_title_and_body(after_fm, md_path.stem)

        status, resp = http_request_json(
            "POST",
            f"{server}/v1/assets",
            payload={
                "title": title,
                "bodyMd": body_md,
                "project": project,
                "type": asset_type,
                "valueTier": value_tier,
                "filePath": rel_posix,
                "origin": "pc",
            },
            token=token,
        )
        if status in (200, 201) and isinstance(resp.get("asset"), dict):
            created_asset = resp["asset"]
            new_meta = _meta_from_asset(created_asset)
            updated_text = replace_or_prepend_frontmatter(raw_text, new_meta)
            md_path.write_text(updated_text, encoding="utf-8")
            _, new_after_fm, _ = split_frontmatter(updated_text)
            files_state[rel_posix] = {
                "asset_id": created_asset["id"],
                "version": int(created_asset.get("version", 1) or 1),
                "hash": content_hash(new_after_fm),
                "mtime": md_path.stat().st_mtime,
            }
            append_history(state, "create", rel_posix, f"已新建云端卡片 {created_asset['id']}")
            created += 1
        else:
            print(f"[warn] 新建云端卡片失败 {rel_posix} (HTTP {status}): {resp.get('error', '')}", file=sys.stderr)

    return pushed, created, conflicts


def push_todo_checkbox_changes(server: str, out_dir: Path, token: str, state: dict) -> int:
    todo_path = out_dir / "TODO.md"
    if not todo_path.is_file():
        return 0
    try:
        raw_text = todo_path.read_text(encoding="utf-8")
    except Exception:
        return 0
    cur_hash = text_sha256(raw_text)
    if cur_hash == state.get("todos_hash"):
        return 0

    local_states: dict[str, bool] = {}
    for line in raw_text.splitlines():
        m = TODO_LINE_RE.match(line.strip())
        if m:
            done_flag = m.group(1).lower() == "x"
            todo_id = m.group(2)
            local_states[todo_id] = done_flag
    if not local_states:
        return 0

    try:
        remote_todos = (http_get_json(f"{server}/v1/todos", token)).get("todos", []) or []
    except Exception as exc:
        print(f"[warn] 核对 TODO.md 状态失败: {exc}", file=sys.stderr)
        return 0

    changed = 0
    for t in remote_todos:
        tid = str(t.get("id") or "")
        if tid not in local_states:
            continue
        remote_done = bool(t.get("done"))
        local_done = local_states[tid]
        if local_done != remote_done:
            status, _ = http_request_json(
                "PATCH",
                f"{server}/v1/todos/{urllib.parse.quote(tid)}",
                payload={"done": local_done},
                token=token,
            )
            if status == 200:
                changed += 1
                mark = "已完成" if local_done else "未完成"
                append_history(state, "todo", "TODO.md", f"回写待办「{t.get('title', '')[:24]}」→ {mark}")
    return changed


def sync_todos(server: str, out_dir: Path, token: str = "", state: dict | None = None) -> list[dict]:
    todos: list[dict] = []
    try:
        payload = http_get_json(f"{server}/v1/todos", token)
        todos = payload.get("todos", []) or []
    except Exception as exc:
        print(f"[warn] 拉取待办失败: {exc}", file=sys.stderr)
        return todos

    pending = [t for t in todos if not t.get("done")]
    done = [t for t in todos if t.get("done")]
    ts = time.strftime("%Y-%m-%d %H:%M:%S")

    lines = [
        "# 流记 · 待办清单（TODO）",
        "",
        f"> 自动同步于 `{ts}`｜待处理 **{len(pending)}** 项｜已完成 **{len(done)}** 项",
        "> 提示：在下方把 `[ ]` 改为 `[x]`（保留末尾 `<!-- todo:... -->` 锚点），保存后将自动双向同步回手机！",
        "",
        "## 待处理",
        "",
    ]
    if not pending:
        lines.append("- （暂无待处理事项）")
    else:
        for t in pending:
            src = source_label(str(t.get("sourceKind", "ai")))
            kind = "决策" if t.get("kind") == "decision" else "任务"
            extra = f" · 关联卡片 `{t['assetId']}`" if t.get("assetId") else ""
            tid = str(t.get("id") or "")
            anchor = f" <!-- todo:{tid} -->" if tid else ""
            lines.append(f"- [ ] [{src} · {kind}] {t.get('title', '')}{extra}{anchor}")

    lines.extend(["", "## 已完成", ""])
    if not done:
        lines.append("- （暂无已完成事项）")
    else:
        for t in done[:50]:
            src = source_label(str(t.get("sourceKind", "ai")))
            tid = str(t.get("id") or "")
            anchor = f" <!-- todo:{tid} -->" if tid else ""
            lines.append(f"- [x] [{src}] {t.get('title', '')}{anchor}")

    text = "\n".join(lines) + "\n"
    (out_dir / "TODO.md").write_text(text, encoding="utf-8")
    if state is not None:
        state["todos_hash"] = text_sha256(text)
    return todos


def sync_uploads(server: str, out_dir: Path, token: str = "") -> tuple[list[dict], int]:
    uploads: list[dict] = []
    downloaded = 0
    try:
        payload = http_get_json(f"{server}/v1/uploads", token)
        uploads = payload.get("files", []) or []
    except Exception as exc:
        print(f"[warn] 拉取独立附件列表失败: {exc}", file=sys.stderr)
        return uploads, downloaded

    uploads_dir = out_dir / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)

    for f in uploads:
        raw_name = str(f.get("name") or "")
        safe_name = Path(raw_name).name
        if not safe_name or safe_name in (".", ".."):
            continue
        url = str(f.get("url") or f"/uploads/{urllib.parse.quote(safe_name)}")
        full_url = f"{server}{url}" if url.startswith("/") else url

        try:
            if download_file(full_url, uploads_dir / safe_name, token):
                downloaded += 1
        except Exception as exc:
            print(f"[warn] 下载独立附件失败 {safe_name}: {exc}", file=sys.stderr)

        extracted_path = uploads_dir / f"{safe_name}.extracted.md"
        if not extracted_path.exists():
            try:
                text_data = http_get_json(
                    f"{server}/v1/uploads/{urllib.parse.quote(safe_name)}/text",
                    token,
                )
                extracted = str(text_data.get("text") or "").strip()
                if extracted:
                    extracted_path.write_text(
                        f"# 提取文本：{safe_name}\n\n{extracted}\n",
                        encoding="utf-8",
                    )
            except Exception:
                pass

    return uploads, downloaded


def read_card_title(md_path: Path) -> str:
    try:
        for line in md_path.read_text(encoding="utf-8").splitlines():
            if line.startswith("# "):
                return line[2:].strip()
    except Exception:
        pass
    return md_path.stem


def write_index(out_dir: Path, todos: list[dict], uploads: list[dict], conflicts_count: int = 0) -> None:
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    cards: list[Path] = []
    for p in sorted(out_dir.rglob("*.md")):
        rel = p.relative_to(out_dir)
        if not is_syncable_md(rel):
            continue
        cards.append(rel)

    pending = [t for t in todos if not t.get("done")]
    conflict_note = f"｜⚠ 待处理冲突 **{conflicts_count}** 项" if conflicts_count else ""
    lines = [
        "# 流记 · FlowNote 同步目录总览（INDEX）",
        "",
        f"> 更新于 `{ts}`｜卡片 **{len(cards)}** 篇｜待办 **{len(pending)}** 项｜独立附件 **{len(uploads)}** 个{conflict_note}",
        "",
        "## 给本地 AI Agent 的读取指引",
        "",
        "- **待办与决策**：优先读 [`TODO.md`](./TODO.md)（勾选 `[x]` 会双向回写手机）。",
        "- **项目活文档与知识卡片**：见下方列表（`projects/`、`english/`、`inbox/` 均为**双向同步**）。",
        "- **PDF / Word / Excel 正文**：查看 `uploads/<文件名>.extracted.md`（纯文本 AI 可直接阅读）。",
        "- **手写本地文件**：位于 `local/`，同步脚本**绝不上传、绝不覆盖**。",
        "- **本地 PC 控制台**：双击 `control-pc.bat` 打开 `http://127.0.0.1:3081`。",
        "",
        "## 已同步卡片",
        "",
    ]
    if not cards:
        lines.append("- （暂无已同步卡片）")
    else:
        for rel in cards:
            rel_posix = rel.as_posix()
            title = read_card_title(out_dir / rel)
            lines.append(f"- [{title}](./{rel_posix}) — `{rel_posix}`")

    lines.extend(["", "## 独立附件（uploads/）", ""])
    if not uploads:
        lines.append("- （暂无独立附件）")
    else:
        for f in uploads:
            safe_name = Path(str(f.get("name") or "")).name
            if not safe_name:
                continue
            size_txt = fmt_size(int(f.get("size") or 0))
            ext_md = out_dir / "uploads" / f"{safe_name}.extracted.md"
            ext_note = f"｜[提取文本](./uploads/{safe_name}.extracted.md)" if ext_md.exists() else ""
            lines.append(f"- [{safe_name}](./uploads/{safe_name})（{size_txt}）{ext_note}")

    (out_dir / "INDEX.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def sync_once(server: str, out_dir: Path, token: str = "") -> dict:
    with SYNC_LOCK:
        server = server.rstrip("/")
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "local").mkdir(parents=True, exist_ok=True)
        (out_dir / "inbox").mkdir(parents=True, exist_ok=True)
        state = load_sync_state(out_dir)
        last_seq = int(state.get("last_seq", 0) or 0)

        # Phase 1: Push local .md edits & newly created files
        pushed, created, conflicts = push_local_changes(server, out_dir, token, state)

        # Phase 2: Push TODO.md checkbox flips before regenerating TODO.md
        todo_pushed = push_todo_checkbox_changes(server, out_dir, token, state)

        # Phase 3: Pull remote delta changes
        url = f"{server}/v1/changes?since={last_seq}"
        payload = http_get_json(url, token)
        assets = payload.get("assets", []) or []
        latest_seq = int(payload.get("latestSeq", last_seq) or last_seq)

        pulled = 0
        files_state: dict = state.setdefault("files", {})
        for asset in assets:
            rel = safe_rel_path(asset.get("filePath") or f"inbox/{asset['id']}.md")
            rel_posix = rel.as_posix()
            target = out_dir / rel
            remote_ver = int(asset.get("version", 1) or 1)
            tracked = files_state.get(rel_posix)

            if target.exists() and tracked:
                try:
                    disk_text = target.read_text(encoding="utf-8")
                    disk_hash = content_hash(split_frontmatter(disk_text)[1])
                except Exception:
                    disk_hash = str(tracked.get("hash") or "")
                tracked_ver = int(tracked.get("version", 0) or 0)
                tracked_hash = str(tracked.get("hash") or "")

                if remote_ver <= tracked_ver and disk_hash == tracked_hash:
                    # Already up-to-date (including our own push echoed back in /v1/changes)
                    continue
                if disk_hash != tracked_hash and remote_ver > tracked_ver:
                    _record_conflict(
                        out_dir,
                        state,
                        rel_posix,
                        target,
                        asset["id"],
                        tracked_ver,
                        asset,
                        disk_hash,
                    )
                    conflicts += 1
                    continue

            target.parent.mkdir(parents=True, exist_ok=True)
            rendered = render_markdown(asset)
            target.write_text(rendered, encoding="utf-8")
            files_state[rel_posix] = {
                "asset_id": asset["id"],
                "version": remote_ver,
                "hash": content_hash(split_frontmatter(rendered)[1]),
                "mtime": target.stat().st_mtime,
            }
            append_history(state, "pull", rel_posix, f"已拉取云端更新 v{remote_ver}")
            pulled += 1

            for att in asset.get("attachments", []):
                att_url = att.get("url", "")
                if att_url.startswith("/uploads/"):
                    fname = Path(urllib.parse.urlparse(att_url).path).name
                    try:
                        download_file(f"{server}{att_url}", out_dir / "assets" / fname, token)
                    except Exception as exc:
                        print(f"[warn] 下载附件失败 {att_url}: {exc}", file=sys.stderr)

        todos = sync_todos(server, out_dir, token, state)
        uploads, dl_count = sync_uploads(server, out_dir, token)
        write_index(out_dir, todos, uploads, len(state.get("conflicts", [])))

        state["last_seq"] = latest_seq
        save_sync_state(out_dir, state)

        print(
            f"[sync] since={last_seq} -> latest={latest_seq}, "
            f"推送+{pushed}, 新建+{created}, 拉取+{pulled}, 冲突={conflicts}, "
            f"待办={len(todos)}(回写+{todo_pushed}), 独立附件+{dl_count}/{len(uploads)} -> {out_dir}"
        )
        return {
            "ok": True,
            "since": last_seq,
            "latestSeq": latest_seq,
            "pushed": pushed,
            "created": created,
            "pulled": pulled,
            "conflicts": conflicts,
            "conflictCount": len(state.get("conflicts", [])),
            "todoPushed": todo_pushed,
            "todos": len(todos),
            "uploadsDownloaded": dl_count,
            "uploadsTotal": len(uploads),
        }


def snapshot_local_mtimes(out_dir: Path) -> dict[str, float]:
    snap: dict[str, float] = {}
    if not out_dir.exists():
        return snap
    todo_path = out_dir / "TODO.md"
    if todo_path.is_file():
        try:
            snap["TODO.md"] = todo_path.stat().st_mtime
        except Exception:
            pass
    for p in out_dir.rglob("*.md"):
        try:
            rel = p.relative_to(out_dir)
            if is_syncable_md(rel):
                snap[rel.as_posix()] = p.stat().st_mtime
        except Exception:
            continue
    return snap


def fetch_sync_policy(server: str, token: str = "") -> dict:
    try:
        data = http_get_json(f"{server.rstrip('/')}/v1/settings", token)
        s = data.get("settings", {})
        return {
            "syncMode": s.get("syncMode", "interval"),
            "syncIntervalMin": int(s.get("syncIntervalMin", 5) or 5),
            "syncHour": int(s.get("syncHour", 21) if s.get("syncHour") is not None else 21),
        }
    except Exception:
        return {"syncMode": "interval", "syncIntervalMin": 5, "syncHour": 21}


def generate_auth_token() -> str:
    return f"fn_{secrets.token_hex(24)}"


def detect_lan_ip() -> str:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(1.0)
        sock.connect(("8.8.8.8", 80))
        ip = str(sock.getsockname()[0])
        sock.close()
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    try:
        ip = socket.gethostbyname(socket.gethostname())
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    return "127.0.0.1"


def resolve_pair_server_url(server: str) -> str:
    clean = server.rstrip("/")
    parsed = urllib.parse.urlparse(clean)
    host = (parsed.hostname or "").lower()
    if host in ("127.0.0.1", "localhost", "::1"):
        lan = detect_lan_ip()
        if lan != "127.0.0.1":
            port_part = f":{parsed.port}" if parsed.port else ""
            path_part = parsed.path.rstrip("/")
            return f"{parsed.scheme}://{lan}{port_part}{path_part}"
    return clean


def run_pair_cli(server: str, token: str) -> None:
    pair_server = resolve_pair_server_url(server)
    status, resp = http_request_json("POST", f"{server.rstrip('/')}/v1/auth/pair/create", payload={}, token=token)
    if status != 200 or not resp.get("code"):
        print(f"[error] 生成配对码失败 (HTTP {status}): {resp.get('error', resp)}", file=sys.stderr)
        sys.exit(1)
    code = str(resp["code"])
    formatted = str(resp.get("formattedCode") or f"{code[:3]}-{code[3:]}")
    pair_uri = f"flownote://pair?s={urllib.parse.quote(pair_server, safe=':/')}&c={code}"
    print("")
    print("=== 流记 · FlowNote 手机 5 分钟一次性配对码 ===")
    print(f"后端地址：{pair_server}")
    print(f"6 位短码：{formatted}（5 分钟内有效，用完即毁）")
    print(f"配对口令：{pair_uri}")
    print("")
    try:
        agent_dir = str(Path(__file__).resolve().parent)
        if agent_dir not in sys.path:
            sys.path.insert(0, agent_dir)
        import qr_svg

        print(qr_svg.render_qr_ascii(pair_uri))
        print("")
    except Exception as exc:
        print(f"[warn] ASCII 二维码渲染失败: {exc}", file=sys.stderr)


def find_default_config_path() -> Path | None:
    candidates = [
        Path.cwd() / "sync.config.json",
        Path(__file__).resolve().parent.parent / "sync.config.json",
    ]
    for p in candidates:
        if p.is_file():
            return p
    return None


def load_sync_config(config_path: str = "") -> tuple[dict, Path | None]:
    target: Path | None = Path(config_path) if config_path else find_default_config_path()
    if not target or not target.is_file():
        return {}, None
    raw = json.loads(target.read_text(encoding="utf-8-sig"))
    if not isinstance(raw, dict):
        return {}, target
    interval_raw = raw.get("intervalSec", raw.get("interval", 0))
    try:
        interval_sec = max(0, int(interval_raw or 0))
    except Exception:
        interval_sec = 0
    cp_raw = raw.get("controlPort", 3081)
    try:
        control_port = max(0, int(cp_raw if cp_raw is not None else 3081))
    except Exception:
        control_port = 3081
    mode_raw = str(raw.get("mode", "") or "").strip().lower()
    mode = mode_raw if mode_raw in ("watch", "once") else ""
    cfg = {
        "server": str(raw.get("server", "") or "").strip(),
        "outDir": str(raw.get("outDir") or raw.get("out_dir") or raw.get("out") or "").strip(),
        "authToken": str(raw.get("authToken") or raw.get("auth_token") or raw.get("token") or "").strip(),
        "mode": mode,
        "intervalSec": interval_sec,
        "controlPort": control_port,
    }
    return cfg, target


def run_init_wizard(target: Path) -> Path:
    existing: dict = {}
    if target.is_file():
        try:
            existing, _ = load_sync_config(str(target))
        except Exception:
            existing = {}

    default_server = existing.get("server") or "https://flownote-api.zhitree.top"
    default_out = existing.get("outDir") or "e:/AI-Notes/zt"
    default_mode = existing.get("mode") or "watch"
    default_cport = int(existing.get("controlPort", 3081))
    has_old_tok = bool(existing.get("authToken"))

    print("")
    print("=== 流记 · FlowNote 电脑双向同步配置向导 ===")
    print(f"配置文件路径：{target}")
    print("")

    server = input(f"1. 远程后端地址 [{default_server}]: ").strip() or default_server
    out_dir = input(f"2. 本地同步文件夹 [{default_out}]: ").strip() or default_out
    tok_hint = "回车保留现有/输入 gen 自动生成" if has_old_tok else "留空无令牌/输入 gen 自动生成"
    tok_in = input(f"3. AUTH_TOKEN ({tok_hint}): ").strip()

    generated = False
    if tok_in.lower() == "gen":
        auth_token = generate_auth_token()
        generated = True
    elif tok_in:
        auth_token = tok_in
    elif has_old_tok:
        auth_token = existing["authToken"]
    else:
        auth_token = ""

    mode_in = input(f"4. 同步模式 watch(持续) / once(单次) [{default_mode}]: ").strip().lower()
    mode = mode_in if mode_in in ("watch", "once") else default_mode

    payload = {
        "server": server.rstrip("/"),
        "outDir": out_dir,
        "authToken": auth_token,
        "mode": mode,
        "intervalSec": int(existing.get("intervalSec", 0) or 0),
        "controlPort": default_cport,
    }
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("")
    print(f"[OK] 已写入配置：{target}（已加入 .gitignore，不会误提交 Git）")
    if generated:
        print("")
        print("[重要] 已为你自动生成新的 AUTH_TOKEN：")
        print(f"  {auth_token}")
        print("请将同一串令牌填入 Cloudflare Worker Secret (AUTH_TOKEN) 或后台设置页，以及手机 App「偏好」。")
    print("")
    print(f"后续双击 sync-pc.bat 后台双向同步，双击 control-pc.bat 打开本地控制台（127.0.0.1:{default_cport}）。")
    print("")
    return target


def _setup_pid_and_log(pid_file_raw: str, log_file_raw: str) -> None:
    if log_file_raw:
        log_path = Path(log_file_raw)
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_fh = log_path.open("a", encoding="utf-8", buffering=1)
        sys.stdout = log_fh
        sys.stderr = log_fh
        print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [start] FlowNote bidirectional sync PID={os.getpid()}", flush=True)

    if pid_file_raw:
        pid_path = Path(pid_file_raw)
        pid_path.parent.mkdir(parents=True, exist_ok=True)
        my_pid = str(os.getpid())
        pid_path.write_text(my_pid, encoding="utf-8")

        def _cleanup_pid() -> None:
            try:
                if pid_path.is_file() and pid_path.read_text(encoding="utf-8").strip() == my_pid:
                    pid_path.unlink(missing_ok=True)
            except Exception:
                pass

        atexit.register(_cleanup_pid)


def _start_embedded_control(server: str, out_dir: Path, token: str, control_port: int) -> None:
    if control_port <= 0:
        return
    try:
        agent_dir = str(Path(__file__).resolve().parent)
        if agent_dir not in sys.path:
            sys.path.insert(0, agent_dir)
        import control_server

        control_server.start_control_server_in_thread(
            server, out_dir, token, port=control_port, sync_mod=sys.modules[__name__]
        )
        print(f"[control] 本地 PC 控制台已就绪：http://127.0.0.1:{control_port}", flush=True)
    except Exception as exc:
        print(f"[warn] 本地 PC 控制台启动失败（同步仍正常）: {exc}", file=sys.stderr, flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="流记 · FlowNote 双向 Markdown 同步 Agent")
    parser.add_argument("--config", default="", help="JSON 配置文件路径（默认自动查找 sync.config.json）")
    parser.add_argument("--init", action="store_true", help="交互式创建或更新 sync.config.json")
    parser.add_argument("--gen-token", action="store_true", help="自动生成一个高强度 fn_... AUTH_TOKEN 并退出")
    parser.add_argument("--pair", action="store_true", help="生成 5 分钟一次性手机配对二维码与 6 位短码")
    parser.add_argument("--server", default=None, help="后端地址（优先级高于环境变量与配置文件）")
    parser.add_argument("--out", default=None, help="本地 Markdown 投影目录")
    parser.add_argument("--token", default=None, help="可选 Bearer Token")
    parser.add_argument("--once", action="store_true", help="仅同步一次")
    parser.add_argument("--watch", action="store_true", help="按后端同步策略持续双向同步")
    parser.add_argument("--interval", type=int, default=None, help="强制云端拉取间隔秒数（0 表示自动读取后端设置）")
    parser.add_argument("--control-port", type=int, default=None, help="本地 PC 控制台端口（0 表示禁用，默认 3081）")
    parser.add_argument("--pid-file", default="", help="后台运行时写入当前 PID 的文件路径")
    parser.add_argument("--log-file", default="", help="后台运行时追加输出日志的文件路径")
    args = parser.parse_args()

    if args.gen_token:
        print(generate_auth_token())
        return

    repo_default_cfg = Path(__file__).resolve().parent.parent / "sync.config.json"
    if args.init:
        run_init_wizard(Path(args.config) if args.config else repo_default_cfg)
        return

    _setup_pid_and_log(args.pid_file, args.log_file)

    cfg, cfg_path = load_sync_config(args.config)
    if args.config and cfg_path is None:
        print(f"[error] 未找到指定的配置文件: {args.config}", file=sys.stderr)
        sys.exit(1)

    server = (
        args.server
        or os.environ.get("FLOWNOTE_SERVER", "").strip()
        or cfg.get("server")
        or "http://127.0.0.1:3080"
    ).rstrip("/")
    out_raw = (
        args.out
        or os.environ.get("FLOWNOTE_OUT_DIR", "").strip()
        or cfg.get("outDir")
        or "e:/AI-Notes/zt"
    )
    token = (
        args.token
        if args.token is not None
        else (os.environ.get("FLOWNOTE_AUTH_TOKEN", "").strip() or cfg.get("authToken") or "")
    )
    interval = (
        args.interval
        if args.interval is not None
        else int(cfg.get("intervalSec", 0) or 0)
    )
    control_port = (
        args.control_port
        if args.control_port is not None
        else int(cfg.get("controlPort", 3081))
    )
    watch_mode = args.watch or (not args.once and cfg.get("mode") == "watch")

    if cfg_path:
        print(f"[config] 已加载 {cfg_path}（server={server}, out={out_raw}, token={'已配置' if token else '未配置'}, controlPort={control_port}）")

    if args.pair:
        run_pair_cli(server, token)
        return

    out_dir = Path(out_raw)
    if watch_mode and not args.once:
        _start_embedded_control(server, out_dir, token, control_port)
        last_sched_day = ""
        last_pull_ts = 0.0
        last_policy_ts = 0.0
        policy = fetch_sync_policy(server, token)
        last_mtimes = snapshot_local_mtimes(out_dir)

        print(
            f"[sync] 双向持续监控 {server} <-> {out_dir}"
            f"（策略={policy['syncMode']}, 间隔={policy['syncIntervalMin']}m, 定时={policy['syncHour']:02d}:00, 本地改动即时推送=5s）"
        )
        while True:
            try:
                now_ts = time.time()
                cur_mtimes = snapshot_local_mtimes(out_dir)
                local_changed = cur_mtimes != last_mtimes

                should_pull = False
                if interval > 0:
                    should_pull = (now_ts - last_pull_ts) >= max(3, interval)
                else:
                    if (now_ts - last_policy_ts) >= 60:
                        policy = fetch_sync_policy(server, token)
                        last_policy_ts = now_ts
                    mode = policy["syncMode"]
                    if mode == "realtime":
                        should_pull = (now_ts - last_pull_ts) >= 8
                    elif mode == "scheduled":
                        now_lt = time.localtime()
                        day_key = f"{now_lt.tm_year}-{now_lt.tm_mon}-{now_lt.tm_mday}"
                        if now_lt.tm_hour == policy["syncHour"] and last_sched_day != day_key:
                            should_pull = True
                            last_sched_day = day_key
                    elif mode == "manual":
                        should_pull = False
                    else:
                        should_pull = (now_ts - last_pull_ts) >= max(60, policy["syncIntervalMin"] * 60)

                if local_changed or should_pull:
                    sync_once(server, out_dir, token)
                    last_pull_ts = time.time()
                    last_mtimes = snapshot_local_mtimes(out_dir)
            except Exception as exc:
                print(f"[error] 同步失败: {exc}", file=sys.stderr, flush=True)
            time.sleep(5)
    else:
        sync_once(server, out_dir, token)


if __name__ == "__main__":
    main()
