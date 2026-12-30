#!/usr/bin/env python3
"""
流记 · FlowNote 本地同步 Agent（纯 Python 3 标准库，零外部依赖）
将云端/本地后端的纯净 L1/L2 卡片、待办清单 TODO.md、目录总览 INDEX.md
以及独立附件（含 PDF/DOCX/XLSX 提取文本 *.extracted.md）增量投影到电脑端 Markdown 目录。
绝不会触碰 <out>/local/ 中由你手写的文件。
"""

from __future__ import annotations

import argparse
import atexit
import json
import os
import secrets
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path


USER_AGENT = "FlowNote-Agent/2.9.1 (compatible; DesktopSync)"


def http_get_json(url: str, token: str = "") -> dict:
    req = urllib.request.Request(url)
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Accept", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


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


def render_markdown(asset: dict) -> str:
    sources = ", ".join(str(s) for s in asset.get("sources", []))
    rejected = asset.get("rejectedOptions", [])
    body_md = (asset.get("bodyMd") or "").strip()
    data = asset.get("data") or {}
    user_note = (data.get("userNote") or "").strip() if isinstance(data, dict) else ""

    lines = [
        "---",
        f'asset_id: "{asset["id"]}"',
        f'type: "{asset["type"]}"',
        f'value_tier: "{asset["valueTier"]}"',
        f'project: "{asset.get("project", "general")}"',
        f'status: "{asset.get("status", "active")}"',
        f'version: {asset.get("version", 1)}',
        f"sources: [{sources}]",
        f'updated_at: "{asset.get("updatedAt", "")}"',
        "---",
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
        # Never overwrite user's local/ directory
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


def sync_todos(server: str, out_dir: Path, token: str = "") -> list[dict]:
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
        "> 供本地 DeepSeek / Codex / Cursor 等 Agent 读取参考；如需回写进度或推待拍板问题，请调用 MCP `progress_report`。",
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
            lines.append(f"- [ ] [{src} · {kind}] {t.get('title', '')}{extra}")

    lines.extend(["", "## 已完成", ""])
    if not done:
        lines.append("- （暂无已完成事项）")
    else:
        for t in done[:50]:
            src = source_label(str(t.get("sourceKind", "ai")))
            lines.append(f"- [x] [{src}] {t.get('title', '')}")

    (out_dir / "TODO.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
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
        if url.startswith("/"):
            full_url = f"{server}{url}"
        else:
            full_url = url

        try:
            if download_file(full_url, uploads_dir / safe_name, token):
                downloaded += 1
        except Exception as exc:
            print(f"[warn] 下载独立附件失败 {safe_name}: {exc}", file=sys.stderr)

        # Pull cached extracted text for PDF / DOCX / XLSX so text-only local LLMs can read them directly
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


def write_index(out_dir: Path, todos: list[dict], uploads: list[dict]) -> None:
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    skip_names = {"INDEX.md", "TODO.md"}
    cards: list[Path] = []
    for p in sorted(out_dir.rglob("*.md")):
        rel = p.relative_to(out_dir)
        top = rel.parts[0] if rel.parts else ""
        if top in ("local", "uploads", "assets"):
            continue
        if len(rel.parts) == 1 and rel.name in skip_names:
            continue
        cards.append(rel)

    pending = [t for t in todos if not t.get("done")]
    lines = [
        "# 流记 · FlowNote 同步目录总览（INDEX）",
        "",
        f"> 更新于 `{ts}`｜卡片 **{len(cards)}** 篇｜待办 **{len(pending)}** 项｜独立附件 **{len(uploads)}** 个",
        "",
        "## 给本地 AI Agent 的读取指引",
        "",
        "- **待办与决策**：优先读 [`TODO.md`](./TODO.md)。",
        "- **项目活文档与知识卡片**：见下方列表（`projects/` 为 L2 活文档，`english/` 为英语词卡，`inbox/` 为 L1 知识卡）。",
        "- **PDF / Word / Excel 正文**：查看 `uploads/<文件名>.extracted.md`（纯文本 AI 可直接阅读）。",
        "- **手写本地文件**：位于 `local/`，同步脚本绝不覆盖。",
        "- **回写进度与新建卡片**：推荐连接 MCP 端点 `/mcp` 调用 `progress_report` 或 `capture`。",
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


def sync_once(server: str, out_dir: Path, token: str = "") -> int:
    server = server.rstrip("/")
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "local").mkdir(parents=True, exist_ok=True)
    state_file = out_dir / ".sync_state.json"

    last_seq = 0
    if state_file.exists():
        try:
            last_seq = int(json.loads(state_file.read_text(encoding="utf-8")).get("last_seq", 0))
        except Exception:
            last_seq = 0

    url = f"{server}/v1/changes?since={last_seq}"
    payload = http_get_json(url, token)
    assets = payload.get("assets", [])
    latest_seq = int(payload.get("latestSeq", last_seq))

    written = 0
    for asset in assets:
        rel = safe_rel_path(asset.get("filePath") or f"inbox/{asset['id']}.md")
        target = out_dir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render_markdown(asset), encoding="utf-8")
        written += 1

        for att in asset.get("attachments", []):
            att_url = att.get("url", "")
            if att_url.startswith("/uploads/"):
                fname = Path(urllib.parse.urlparse(att_url).path).name
                try:
                    download_file(f"{server}{att_url}", out_dir / "assets" / fname, token)
                except Exception as exc:
                    print(f"[warn] 下载附件失败 {att_url}: {exc}", file=sys.stderr)

    todos = sync_todos(server, out_dir, token)
    uploads, dl_count = sync_uploads(server, out_dir, token)
    write_index(out_dir, todos, uploads)

    state_file.write_text(
        json.dumps({"last_seq": latest_seq, "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S")}, indent=2),
        encoding="utf-8",
    )
    print(
        f"[sync] since={last_seq} -> latest={latest_seq}, 卡片+{written}, "
        f"待办={len(todos)}, 独立附件+{dl_count}/{len(uploads)} -> {out_dir}"
    )
    return written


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
    mode_raw = str(raw.get("mode", "") or "").strip().lower()
    mode = mode_raw if mode_raw in ("watch", "once") else ""
    cfg = {
        "server": str(raw.get("server", "") or "").strip(),
        "outDir": str(raw.get("outDir") or raw.get("out_dir") or raw.get("out") or "").strip(),
        "authToken": str(raw.get("authToken") or raw.get("auth_token") or raw.get("token") or "").strip(),
        "mode": mode,
        "intervalSec": interval_sec,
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
    has_old_tok = bool(existing.get("authToken"))

    print("")
    print("=== 流记 · FlowNote 电脑同步配置向导 ===")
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
    print("后续只需双击 sync-pc.bat 即可自动同步；agent/mcp_bridge.py 也会自动读取同一份配置。")
    print("")
    return target


def _setup_pid_and_log(pid_file_raw: str, log_file_raw: str) -> None:
    if log_file_raw:
        log_path = Path(log_file_raw)
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_fh = log_path.open("a", encoding="utf-8", buffering=1)
        sys.stdout = log_fh
        sys.stderr = log_fh
        print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [start] FlowNote sync PID={os.getpid()}", flush=True)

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


def main() -> None:
    parser = argparse.ArgumentParser(description="流记 · FlowNote 本地 Markdown 增量同步 Agent")
    parser.add_argument("--config", default="", help="JSON 配置文件路径（默认自动查找 sync.config.json）")
    parser.add_argument("--init", action="store_true", help="交互式创建或更新 sync.config.json")
    parser.add_argument("--gen-token", action="store_true", help="自动生成一个高强度 fn_... AUTH_TOKEN 并退出")
    parser.add_argument("--server", default=None, help="后端地址（优先级高于环境变量与配置文件）")
    parser.add_argument("--out", default=None, help="本地 Markdown 投影目录")
    parser.add_argument("--token", default=None, help="可选 Bearer Token")
    parser.add_argument("--once", action="store_true", help="仅同步一次")
    parser.add_argument("--watch", action="store_true", help="按后端同步策略持续同步")
    parser.add_argument("--interval", type=int, default=None, help="强制轮询间隔秒数（0 表示自动读取后端设置）")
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
    watch_mode = args.watch or (not args.once and cfg.get("mode") == "watch")

    if cfg_path:
        print(f"[config] 已加载 {cfg_path}（server={server}, out={out_raw}, token={'已配置' if token else '未配置'}）")

    out_dir = Path(out_raw)
    if watch_mode and not args.once:
        last_sched_day = ""
        policy = fetch_sync_policy(server, token)
        mode = policy["syncMode"]
        if interval == 0 and mode == "manual":
            print("[sync] 后端当前设置为「手动同步」，退出 watch 模式（如需单次同步请传 --once）。")
            return
        print(f"[sync] 持续监控 {server} -> {out_dir}（策略={mode}, 间隔={policy['syncIntervalMin']}m, 定时={policy['syncHour']:02d}:00）")
        while True:
            try:
                if interval > 0:
                    sync_once(server, out_dir, token)
                    time.sleep(max(3, interval))
                    continue

                policy = fetch_sync_policy(server, token)
                mode = policy["syncMode"]
                if mode == "manual":
                    print("[sync] 检测到后端改为「手动同步」，暂停自动拉取（60s 后再检查）")
                    time.sleep(60)
                elif mode == "scheduled":
                    now = time.localtime()
                    day_key = f"{now.tm_year}-{now.tm_mon}-{now.tm_mday}"
                    if now.tm_hour == policy["syncHour"] and last_sched_day != day_key:
                        sync_once(server, out_dir, token)
                        last_sched_day = day_key
                    time.sleep(30)
                elif mode == "realtime":
                    sync_once(server, out_dir, token)
                    time.sleep(8)
                else:
                    sync_once(server, out_dir, token)
                    time.sleep(max(60, policy["syncIntervalMin"] * 60))
            except Exception as exc:
                print(f"[error] 同步失败: {exc}", file=sys.stderr)
                time.sleep(15)
    else:
        sync_once(server, out_dir, token)


if __name__ == "__main__":
    main()
