#!/usr/bin/env python3
"""
流记 · FlowNote 本地 PC Control 控制台（纯 Python 3 标准库，仅监听 127.0.0.1）
定位：极简日常办公总控台——管今日待办与拍板、看同步状态与冲突处理、
快速检索/预览/微调本地 Markdown（Ctrl+S 即时推回手机）、一键用 VS Code / Obsidian 打开、拖入文件上传。
"""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any


def _load_sync_module():
    agent_dir = str(Path(__file__).resolve().parent)
    if agent_dir not in sys.path:
        sys.path.insert(0, agent_dir)
    import sync as sync_module

    return sync_module


def _slugify(title: str, fallback: str = "note") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9\u4e00-\u9fa5]+", "-", title.strip().lower()).strip("-")
    return cleaned[:36] or fallback


def _safe_resolve(out_dir: Path, rel_path: str) -> Path:
    root = out_dir.resolve()
    raw = (rel_path or "").replace("\\", "/").lstrip("/")
    if not raw:
        return root
    # Reject drive-letter or null bytes
    if "\x00" in raw or re.match(r"^[a-zA-Z]:", raw):
        raise ValueError("非法路径")
    target = (root / raw).resolve()
    try:
        target.relative_to(root)
    except ValueError as exc:
        raise ValueError("路径越界，已拒绝访问") from exc
    return target


def _scope_of_rel(rel: Path) -> str:
    parts = rel.parts
    if not parts:
        return "root"
    top = parts[0].lower()
    if top in ("inbox", "projects", "english", "local", "uploads", "assets"):
        return top
    return "root"


def _read_title_quick(path: Path) -> str:
    if path.suffix.lower() != ".md":
        return path.name
    try:
        with path.open("r", encoding="utf-8", errors="ignore") as fh:
            for i, line in enumerate(fh):
                if i > 40:
                    break
                if line.startswith("# "):
                    return line[2:].strip() or path.stem
    except Exception:
        pass
    return path.stem


def _open_external(target: Path, tool: str) -> tuple[bool, str]:
    abs_path = str(target.resolve())
    if tool == "vscode":
        code_bin = shutil.which("code") or shutil.which("code.cmd")
        if not code_bin:
            return False, "未检测到 VS Code 命令（code）"
        subprocess.Popen([code_bin, abs_path], close_fds=True)
        return True, "已在 VS Code 中打开"
    if tool == "obsidian":
        uri = f"obsidian://open?path={urllib.parse.quote(abs_path)}"
        if sys.platform == "win32":
            os.startfile(uri)  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", uri], close_fds=True)
        else:
            subprocess.Popen(["xdg-open", uri], close_fds=True)
        return True, "已尝试在 Obsidian 中打开"
    if tool == "explorer":
        if sys.platform == "win32":
            if target.is_file():
                subprocess.Popen(["explorer", f"/select,{abs_path}"], close_fds=True)
            else:
                subprocess.Popen(["explorer", abs_path], close_fds=True)
        elif sys.platform == "darwin":
            subprocess.Popen(["open", "-R" if target.is_file() else "", abs_path], close_fds=True)
        else:
            folder = str(target.parent if target.is_file() else target)
            subprocess.Popen(["xdg-open", folder], close_fds=True)
        return True, "已在文件管理器中定位"
    # default system app
    if sys.platform == "win32":
        os.startfile(abs_path)  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", abs_path], close_fds=True)
    else:
        subprocess.Popen(["xdg-open", abs_path], close_fds=True)
    return True, "已用系统默认程序打开"


CONTROL_HTML = r"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>流记 · FlowNote 本地控制台</title>
<style>
  :root {
    --bg: #f5f5f4;
    --panel: #ffffff;
    --subtle: #fafaf9;
    --ink: #18181b;
    --ink-2: #52525b;
    --ink-3: #8a8a93;
    --teal: #0f766e;
    --teal-soft: #f0fdfa;
    --teal-border: rgba(15, 118, 110, 0.24);
    --amber: #b45309;
    --amber-soft: #fffbeb;
    --amber-border: #fde68a;
    --red: #b91c1c;
    --red-soft: #fef2f2;
    --border: rgba(24, 24, 27, 0.09);
    --shadow: 0 1px 2px rgba(24, 24, 27, 0.04), 0 8px 24px rgba(24, 24, 27, 0.03);
    --radius: 14px;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background: var(--bg);
    color: var(--ink);
    font-family: "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
    font-size: 13.5px;
    line-height: 1.5;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  button, input, textarea, select { font: inherit; color: inherit; }
  .topbar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 20px;
    background: rgba(255, 255, 255, 0.92);
    border-bottom: 1px solid var(--border);
    backdrop-filter: blur(8px);
  }
  .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .logo {
    width: 30px; height: 30px; border-radius: 9px;
    background: linear-gradient(135deg, #0f766e, #115e59);
    color: #fff; font-weight: 700; display: grid; place-items: center; font-size: 14px;
    flex-shrink: 0;
  }
  .brand-title { font-size: 15px; font-weight: 700; letter-spacing: -0.02em; }
  .brand-sub { font-size: 12px; color: var(--ink-3); display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .meta-pill {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 9px; border-radius: 999px;
    background: var(--bg); border: 1px solid var(--border);
    font-size: 11.5px; color: var(--ink-2);
    max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .meta-pill.ok { background: var(--teal-soft); color: var(--teal); border-color: var(--teal-border); }
  .actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
  .btn {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 7px 13px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--panel);
    color: var(--ink); font-size: 12.5px; font-weight: 600;
    cursor: pointer; transition: background .15s, border-color .15s, transform .1s;
    white-space: nowrap;
  }
  .btn:hover { background: var(--subtle); border-color: rgba(24,24,27,0.18); }
  .btn:active { transform: translateY(1px); }
  .btn:disabled { opacity: .55; cursor: not-allowed; }
  .btn.primary { background: var(--ink); color: #fafafa; border-color: var(--ink); }
  .btn.primary:hover { background: #27272a; }
  .btn.teal { background: var(--teal); color: #fff; border-color: var(--teal); }
  .btn.teal:hover { background: #0d625c; }
  .btn.sm { padding: 4px 10px; font-size: 12px; }
  .btn.danger { color: var(--red); border-color: rgba(185,28,28,0.25); background: var(--red-soft); }

  .conflict-banner {
    flex: 0 0 auto;
    margin: 12px 20px 0;
    padding: 12px 16px;
    border-radius: 12px;
    background: var(--amber-soft);
    border: 1px solid var(--amber-border);
    display: none;
    flex-direction: column;
    gap: 8px;
  }
  .conflict-banner.show { display: flex; }
  .conflict-head { font-weight: 700; color: var(--amber); font-size: 13px; display: flex; align-items: center; gap: 8px; }
  .conflict-item {
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    padding: 8px 10px; border-radius: 9px; background: #fff; border: 1px solid rgba(180,83,9,0.18);
  }
  .conflict-path { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; color: var(--ink); }
  .conflict-btns { display: flex; gap: 6px; flex-wrap: wrap; }

  .layout {
    flex: 1 1 auto;
    min-height: 0;
    display: grid;
    grid-template-columns: 350px minmax(0, 1fr);
    gap: 14px;
    padding: 14px 20px 18px;
  }
  .col-left {
    display: flex; flex-direction: column; gap: 12px;
    min-height: 0; overflow-y: auto; padding-right: 2px;
  }
  .card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 14px;
    box-shadow: var(--shadow);
  }
  .card-head {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    margin-bottom: 10px;
  }
  .card-title { font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
  .count-badge {
    font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px;
    background: var(--bg); color: var(--ink-2);
  }
  .todo-form { display: flex; gap: 6px; margin-bottom: 10px; }
  .input {
    width: 100%; padding: 7px 11px; border-radius: 9px;
    border: 1px solid var(--border); background: var(--subtle);
    outline: none; font-size: 12.5px;
  }
  .input:focus { border-color: var(--teal); background: #fff; }
  .todo-list { display: flex; flex-direction: column; gap: 5px; max-height: 250px; overflow-y: auto; }
  .todo-item {
    display: flex; align-items: flex-start; gap: 8px;
    padding: 6px 8px; border-radius: 9px; border: 1px solid transparent;
    transition: background .12s;
  }
  .todo-item:hover { background: var(--subtle); border-color: var(--border); }
  .todo-item input[type=checkbox] { margin-top: 3px; accent-color: var(--teal); cursor: pointer; }
  .todo-body { flex: 1; min-width: 0; }
  .todo-txt { word-break: break-word; font-size: 12.5px; }
  .todo-item.done .todo-txt { text-decoration: line-through; color: var(--ink-3); }
  .todo-meta { font-size: 11px; color: var(--ink-3); margin-top: 1px; }
  .todo-del {
    border: none; background: transparent; color: var(--ink-3);
    cursor: pointer; font-size: 13px; padding: 0 4px; border-radius: 5px;
  }
  .todo-del:hover { color: var(--red); background: var(--red-soft); }

  .decision-item {
    padding: 10px; border-radius: 10px;
    background: var(--amber-soft); border: 1px solid var(--amber-border);
    margin-bottom: 8px;
  }
  .decision-item:last-child { margin-bottom: 0; }
  .decision-title { font-weight: 700; font-size: 12.5px; margin-bottom: 6px; }
  .decision-opts { display: flex; flex-direction: column; gap: 5px; }

  .dropzone {
    border: 1.5px dashed rgba(15, 118, 110, 0.35);
    border-radius: 11px;
    padding: 14px 12px;
    text-align: center;
    background: var(--teal-soft);
    color: var(--teal);
    cursor: pointer;
    transition: background .15s, border-color .15s;
    font-size: 12.5px;
  }
  .dropzone.drag { background: #ccfbf1; border-color: var(--teal); }
  .dropzone small { display: block; color: var(--ink-2); font-size: 11px; margin-top: 3px; }

  .hist-list { display: flex; flex-direction: column; gap: 5px; max-height: 210px; overflow-y: auto; }
  .hist-row {
    display: grid; grid-template-columns: 54px 44px minmax(0, 1fr); gap: 6px; align-items: baseline;
    font-size: 11.5px; padding: 4px 6px; border-radius: 7px; background: var(--subtle);
  }
  .hist-ts { color: var(--ink-3); font-family: ui-monospace, Consolas, monospace; font-size: 11px; }
  .dir-tag { font-weight: 700; font-size: 10.5px; text-align: center; border-radius: 4px; padding: 1px 4px; }
  .dir-push, .dir-create, .dir-todo { background: #e0f2fe; color: #0369a1; }
  .dir-pull { background: #dcfce7; color: #166534; }
  .dir-conflict { background: #fef3c7; color: #92400e; }
  .hist-msg { color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .col-right {
    display: flex; flex-direction: column;
    min-height: 0; background: var(--panel);
    border: 1px solid var(--border); border-radius: var(--radius);
    box-shadow: var(--shadow); overflow: hidden;
  }
  .ws-bar {
    flex: 0 0 auto;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
    display: flex; flex-direction: column; gap: 9px;
    background: var(--subtle);
  }
  .ws-top { display: flex; gap: 8px; align-items: center; }
  .pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .pill {
    padding: 4px 11px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--panel);
    color: var(--ink-2); font-size: 12px; cursor: pointer;
  }
  .pill.active { background: var(--ink); color: #fff; border-color: var(--ink); }

  .ws-split {
    flex: 1 1 auto; min-height: 0;
    display: grid; grid-template-columns: 310px minmax(0, 1fr);
  }
  .file-list {
    border-right: 1px solid var(--border);
    overflow-y: auto; padding: 8px;
    display: flex; flex-direction: column; gap: 4px;
  }
  .file-row {
    padding: 8px 10px; border-radius: 10px; cursor: pointer;
    border: 1px solid transparent; transition: background .12s;
  }
  .file-row:hover { background: var(--subtle); }
  .file-row.active { background: var(--teal-soft); border-color: var(--teal-border); }
  .file-name { font-weight: 600; font-size: 12.8px; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .file-sub {
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    font-size: 11px; color: var(--ink-3); margin-top: 2px;
  }
  .file-rel { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, Consolas, monospace; }
  .sdot { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; font-weight: 600; font-size: 10.5px; }
  .sdot::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .st-synced { color: #0f766e; }
  .st-modified { color: #0284c7; }
  .st-local_only { color: #71717a; }
  .st-conflict { color: #b45309; }
  .st-attachment { color: #6d28d9; }

  .editor-pane {
    display: flex; flex-direction: column; min-height: 0; min-width: 0;
  }
  .ed-head {
    flex: 0 0 auto;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  }
  .ed-path {
    font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: var(--ink-2);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .ed-tools { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .ed-area {
    flex: 1 1 auto; min-height: 0; width: 100%; border: none; outline: none; resize: none;
    padding: 16px 18px;
    font-family: ui-monospace, "Cascadia Mono", Consolas, "PingFang SC", "Microsoft YaHei", monospace;
    font-size: 13px; line-height: 1.65; background: #fff; color: var(--ink);
  }
  .ed-empty {
    flex: 1; display: grid; place-items: center; text-align: center;
    color: var(--ink-3); padding: 24px;
  }
  .ed-foot {
    flex: 0 0 auto; padding: 7px 14px; border-top: 1px solid var(--border);
    background: var(--subtle); display: flex; justify-content: space-between; align-items: center;
    font-size: 11.5px; color: var(--ink-3);
  }

  .modal-bg {
    position: fixed; inset: 0; background: rgba(24,24,27,0.32);
    display: none; place-items: center; z-index: 50; padding: 20px;
  }
  .modal-bg.show { display: grid; }
  .modal {
    width: min(460px, 100%); background: #fff; border-radius: 16px;
    border: 1px solid var(--border); padding: 18px; box-shadow: 0 24px 48px rgba(0,0,0,0.12);
    display: flex; flex-direction: column; gap: 11px;
  }
  .modal h3 { margin: 0; font-size: 15px; }
  .field label { display: block; font-size: 12px; color: var(--ink-2); margin-bottom: 4px; font-weight: 600; }

  .toast {
    position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
    background: #18181b; color: #fff; padding: 8px 16px; border-radius: 999px;
    font-size: 12.5px; opacity: 0; pointer-events: none; transition: opacity .2s;
    z-index: 100; box-shadow: 0 8px 24px rgba(0,0,0,0.16);
  }
  .toast.show { opacity: 1; }

  @media (max-width: 1040px) {
    body { overflow: auto; }
    .layout { grid-template-columns: 1fr; }
    .ws-split { grid-template-columns: 1fr; }
    .file-list { max-height: 240px; border-right: none; border-bottom: 1px solid var(--border); }
    .editor-pane { min-height: 360px; }
  }
</style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <div class="logo">流</div>
      <div>
        <div class="brand-title">流记 · FlowNote 本地控制台</div>
        <div class="brand-sub">
          <span class="meta-pill ok" id="serverPill">连接中…</span>
          <span class="meta-pill" id="dirPill">-</span>
          <span id="lastSyncTxt">尚未同步</span>
        </div>
      </div>
    </div>
    <div class="actions">
      <button class="btn" id="pairBtn" type="button">📱 连接手机</button>
      <button class="btn" id="openRootBtn" type="button">📂 打开目录</button>
      <button class="btn" id="newNoteBtn" type="button">＋ 新建笔记</button>
      <button class="btn teal" id="syncBtn" type="button">↻ 立即双向同步</button>
    </div>
  </header>

  <section class="conflict-banner" id="conflictBanner">
    <div class="conflict-head">⚠ 检测到双端同时修改，已自动保护两个版本（绝不覆盖）</div>
    <div id="conflictList"></div>
  </section>

  <main class="layout">
    <aside class="col-left">
      <section class="card" id="decisionsCard" style="display:none;">
        <div class="card-head">
          <div class="card-title">待拍板决策 <span class="count-badge" id="decCount">0</span></div>
        </div>
        <div id="decisionsList"></div>
      </section>

      <section class="card">
        <div class="card-head">
          <div class="card-title">今日待办 <span class="count-badge" id="todoCount">0</span></div>
          <button class="btn sm" id="refreshSideBtn" type="button">刷新</button>
        </div>
        <form class="todo-form" id="todoForm">
          <input class="input" id="todoInput" placeholder="输入待办，回车即同步到手机…" />
          <button class="btn primary sm" type="submit">添加</button>
        </form>
        <div class="todo-list" id="todoList"></div>
      </section>

      <section class="card">
        <div class="card-head">
          <div class="card-title">拖入文件上传 <span class="count-badge">同步手机</span></div>
        </div>
        <div class="dropzone" id="dropzone">
          点击选择或拖拽文件到此处
          <small>支持 PDF / DOCX / XLSX / MD / 图片（自动存 uploads/ 并推送云端）</small>
          <input type="file" id="fileInput" style="display:none;" />
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <div class="card-title">最近同步记录</div>
          <span class="count-badge" id="histCount">0</span>
        </div>
        <div class="hist-list" id="histList"></div>
      </section>
    </aside>

    <section class="col-right">
      <div class="ws-bar">
        <div class="ws-top">
          <input type="search" class="input" id="searchInput" placeholder="搜索本地卡片、活文档、英语词卡、local 草稿或附件…" />
        </div>
        <div class="pills" id="scopePills">
          <button class="pill active" data-scope="all" type="button">全部</button>
          <button class="pill" data-scope="inbox" type="button">收件箱</button>
          <button class="pill" data-scope="projects" type="button">项目活文档</button>
          <button class="pill" data-scope="english" type="button">英语词卡</button>
          <button class="pill" data-scope="local" type="button">纯本地 local</button>
          <button class="pill" data-scope="uploads" type="button">附件 uploads</button>
        </div>
      </div>

      <div class="ws-split">
        <div class="file-list" id="fileList"></div>
        <div class="editor-pane" id="editorPane">
          <div class="ed-empty">
            <div>
              <div style="font-size:15px;font-weight:600;color:var(--ink-2);margin-bottom:4px;">从左侧选择一篇文件</div>
              <div style="font-size:12px;">支持直接微调并按 <code>Ctrl+S</code> 即时推回手机，或一键用 VS Code / Obsidian 深度编辑。</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>

  <div class="modal-bg" id="newModal">
    <div class="modal">
      <h3>新建笔记</h3>
      <div class="field">
        <label>标题</label>
        <input class="input" id="newTitle" placeholder="例如：下周产品调研结论" />
      </div>
      <div class="field">
        <label>存放位置</label>
        <select class="input" id="newFolder">
          <option value="inbox">inbox/（双向同步到手机）</option>
          <option value="projects">projects/（L2 项目活文档 · 双向同步）</option>
          <option value="local">local/（纯本地草稿 · 永不上传）</option>
        </select>
      </div>
      <div class="field" id="projField" style="display:none;">
        <label>项目名（子文件夹）</label>
        <input class="input" id="newProject" value="general" placeholder="general" />
      </div>
      <div class="field">
        <label>初始内容（Markdown）</label>
        <textarea class="input" id="newContent" rows="5" placeholder="写下你的要点…"></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
        <button class="btn" id="cancelNewBtn" type="button">取消</button>
        <button class="btn teal" id="confirmNewBtn" type="button">创建并保存</button>
      </div>
    </div>
  </div>

  <div class="modal-bg" id="pairModal">
    <div class="modal" style="text-align:center;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h3 style="margin:0;">📱 扫码 / 短码连接手机</h3>
        <button class="btn sm" id="closePairBtn" type="button">×</button>
      </div>
      <div id="pairQrBox" style="display:grid;place-items:center;min-height:190px;padding:10px;background:#fafaf9;border:1px solid var(--border);border-radius:12px;">
        <span style="color:var(--ink-3);font-size:12.5px;">正在生成 5 分钟一次性二维码…</span>
      </div>
      <div style="font-size:28px;font-weight:800;letter-spacing:0.12em;color:var(--teal);font-family:ui-monospace,Consolas,monospace;" id="pairCodeTxt">------</div>
      <div style="font-size:12px;color:var(--ink-2);" id="pairCountdown">有效期 5 分钟 · 用完即毁</div>
      <div style="font-size:11.5px;color:var(--ink-3);word-break:break-all;background:var(--subtle);padding:6px 10px;border-radius:8px;border:1px solid var(--border);" id="pairServerTxt">-</div>
      <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:4px;">
        <button class="btn" id="refreshPairBtn" type="button">↻ 刷新配对码</button>
        <button class="btn teal" id="copyPairUriBtn" type="button">📋 复制配对口令</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

<script>
const state = {
  scope: 'all',
  query: '',
  files: [],
  selectedPath: '',
  selectedMeta: null,
  dirty: false,
  status: null,
};

function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

let toastTimer = 0;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

async function api(url, opts) {
  const resp = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

function statusLabel(st) {
  return {
    synced: '已同步',
    modified: '待推送',
    local_only: '纯本地',
    conflict: '冲突',
    attachment: '附件',
  }[st] || st;
}

function dirLabel(d) {
  return { push: '↑推送', pull: '↓拉取', create: '＋新建', conflict: '⚠冲突', todo: '✓待办' }[d] || d;
}

async function loadStatus() {
  const s = await api('/api/status');
  state.status = s;
  document.getElementById('serverPill').textContent = `${s.server} ${s.hasToken ? '· 令牌已配置' : '· 无令牌'}`;
  document.getElementById('dirPill').textContent = s.outDir;
  document.getElementById('lastSyncTxt').textContent = s.updatedAt
    ? `上次同步 ${s.updatedAt.replace('T',' ').slice(5,19)} · seq=${s.lastSeq}`
    : '尚未同步';

  const banner = document.getElementById('conflictBanner');
  const clist = document.getElementById('conflictList');
  if (s.conflicts && s.conflicts.length > 0) {
    banner.classList.add('show');
    clist.innerHTML = s.conflicts.map(c => `
      <div class="conflict-item">
        <div>
          <div class="conflict-path">${esc(c.rel_path)} <span style="color:var(--ink-3)">(v${c.local_version} vs 手机 v${c.remote_version})</span></div>
          <div style="font-size:11.5px;color:var(--ink-2)">冲突稿：<code>${esc(c.conflict_path)}</code></div>
        </div>
        <div class="conflict-btns">
          <button class="btn sm" onclick="openFile('${esc(c.conflict_path)}')">查看冲突稿</button>
          <button class="btn sm teal" onclick="resolveConflict('${esc(c.id)}','keep_local')">保留电脑版</button>
          <button class="btn sm" onclick="resolveConflict('${esc(c.id)}','keep_remote')">采用手机版</button>
          <button class="btn sm" onclick="resolveConflict('${esc(c.id)}','keep_both')">保留两份</button>
        </div>
      </div>
    `).join('');
  } else {
    banner.classList.remove('show');
    clist.innerHTML = '';
  }

  const hist = (s.history || []).slice().reverse();
  document.getElementById('histCount').textContent = hist.length;
  document.getElementById('histList').innerHTML = hist.length
    ? hist.map(h => `
      <div class="hist-row">
        <span class="hist-ts">${esc(h.ts)}</span>
        <span class="dir-tag dir-${esc(h.direction)}">${esc(dirLabel(h.direction))}</span>
        <span class="hist-msg" title="${esc(h.path + ' · ' + h.summary)}">${esc(h.summary || h.path)}</span>
      </div>`).join('')
    : '<div style="color:var(--ink-3);font-size:12px;">暂无同步记录</div>';
}

async function loadFiles() {
  const qs = new URLSearchParams({ scope: state.scope, q: state.query });
  const data = await api('/api/files?' + qs.toString());
  state.files = data.files || [];
  const box = document.getElementById('fileList');
  if (!state.files.length) {
    box.innerHTML = '<div style="padding:20px;text-align:center;color:var(--ink-3);font-size:12.5px;">暂无匹配文件</div>';
    return;
  }
  box.innerHTML = state.files.map(f => `
    <div class="file-row ${f.relPath === state.selectedPath ? 'active' : ''}" data-path="${esc(f.relPath)}">
      <div class="file-name">${esc(f.title || f.name)}</div>
      <div class="file-sub">
        <span class="file-rel" title="${esc(f.relPath)}">${esc(f.relPath)}</span>
        <span class="sdot st-${esc(f.syncStatus)}">${esc(statusLabel(f.syncStatus))}${f.version ? ' v' + f.version : ''}</span>
      </div>
    </div>
  `).join('');
  box.querySelectorAll('.file-row').forEach(el => {
    el.addEventListener('click', () => openFile(el.dataset.path));
  });
}

async function openFile(relPath) {
  if (state.dirty && !confirm('当前文件有未保存的修改，确定切换？')) return;
  try {
    const data = await api('/api/file?path=' + encodeURIComponent(relPath));
    state.selectedPath = data.relPath;
    state.selectedMeta = data;
    state.dirty = false;
    renderEditor(data);
    document.querySelectorAll('.file-row').forEach(el => {
      el.classList.toggle('active', el.dataset.path === data.relPath);
    });
  } catch (err) {
    toast('读取失败：' + err.message);
  }
}

function renderEditor(data) {
  const pane = document.getElementById('editorPane');
  const isText = data.isText;
  const canPromote = data.scope === 'local' && data.relPath.toLowerCase().endsWith('.md');
  pane.innerHTML = `
    <div class="ed-head">
      <div class="ed-path" title="${esc(data.relPath)}">${esc(data.relPath)} ${data.version ? `· v${data.version}` : ''}</div>
      <div class="ed-tools">
        ${canPromote ? `<button class="btn sm" id="promoteBtn" type="button">↑ 移入云同步</button>` : ''}
        <button class="btn sm" id="openVscodeBtn" type="button">VS Code</button>
        <button class="btn sm" id="openObsBtn" type="button">Obsidian</button>
        <button class="btn sm" id="openDefaultBtn" type="button">默认打开</button>
        <button class="btn sm" id="openFolderBtn" type="button">定位</button>
        ${isText ? `<button class="btn sm teal" id="saveFileBtn" type="button">💾 保存并同步</button>` : ''}
      </div>
    </div>
    ${isText
      ? `<textarea class="ed-area" id="edTextarea" spellcheck="false"></textarea>`
      : `<div class="ed-empty"><div><div style="font-weight:600;color:var(--ink-2);margin-bottom:6px;">二进制附件（${esc(data.name)}）</div><div style="font-size:12px;">请点击上方「默认打开」或「定位」查看原文件。</div></div></div>`}
    <div class="ed-foot">
      <span id="edState">${data.scope === 'local' ? '纯本地草稿（不会上传云端）' : '双向同步文件（Ctrl+S 保存并立即推回手机）'}</span>
      <span>${data.size} B</span>
    </div>
  `;

  document.getElementById('openVscodeBtn').onclick = () => extOpen(data.relPath, 'vscode');
  document.getElementById('openObsBtn').onclick = () => extOpen(data.relPath, 'obsidian');
  document.getElementById('openDefaultBtn').onclick = () => extOpen(data.relPath, 'default');
  document.getElementById('openFolderBtn').onclick = () => extOpen(data.relPath, 'explorer');
  if (canPromote) {
    document.getElementById('promoteBtn').onclick = () => promoteFile(data.relPath);
  }
  if (isText) {
    const ta = document.getElementById('edTextarea');
    ta.value = data.content || '';
    ta.addEventListener('input', () => {
      state.dirty = true;
      document.getElementById('edState').textContent = '● 有未保存修改（Ctrl+S 保存并同步）';
    });
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveCurrentFile();
      }
    });
    document.getElementById('saveFileBtn').onclick = saveCurrentFile;
  }
}

async function saveCurrentFile() {
  if (!state.selectedPath) return;
  const ta = document.getElementById('edTextarea');
  if (!ta) return;
  const btn = document.getElementById('saveFileBtn');
  btn.disabled = true;
  try {
    const res = await api('/api/file', {
      method: 'PUT',
      body: JSON.stringify({ path: state.selectedPath, content: ta.value, syncNow: true }),
    });
    state.dirty = false;
    if (res.content !== undefined) ta.value = res.content;
    document.getElementById('edState').textContent = res.syncResult
      ? `✓ 已保存并同步（推送+${res.syncResult.pushed}, 冲突=${res.syncResult.conflicts}）`
      : '✓ 已保存到本地';
    toast(res.syncResult?.conflicts ? '⚠ 检测到冲突，请看顶部提示' : '已保存并同步');
    await Promise.all([loadStatus(), loadFiles()]);
  } catch (err) {
    toast('保存失败：' + err.message);
  } finally {
    btn.disabled = false;
  }
}

async function promoteFile(relPath) {
  try {
    const res = await api('/api/file/promote', { method: 'POST', body: JSON.stringify({ path: relPath }) });
    toast('已移入 inbox/ 并同步到手机');
    state.selectedPath = res.newPath;
    state.dirty = false;
    await Promise.all([loadStatus(), loadFiles()]);
    if (res.newPath) await openFile(res.newPath);
  } catch (err) {
    toast('移入失败：' + err.message);
  }
}

async function extOpen(relPath, tool) {
  try {
    const res = await api('/api/file/open', { method: 'POST', body: JSON.stringify({ path: relPath, tool }) });
    toast(res.message || '已打开');
  } catch (err) {
    toast('打开失败：' + err.message);
  }
}

async function resolveConflict(id, action) {
  try {
    await api('/api/conflicts/resolve', { method: 'POST', body: JSON.stringify({ conflictId: id, action }) });
    toast('冲突已处理');
    state.dirty = false;
    await Promise.all([loadStatus(), loadFiles()]);
    if (state.selectedPath) {
      const still = state.files.find(f => f.relPath === state.selectedPath);
      if (still) await openFile(still.relPath);
    }
  } catch (err) {
    toast('处理冲突失败：' + err.message);
  }
}

async function loadTodos() {
  try {
    const data = await api('/api/todos');
    const todos = data.todos || [];
    const pending = todos.filter(t => !t.done).length;
    document.getElementById('todoCount').textContent = pending;
    const box = document.getElementById('todoList');
    if (!todos.length) {
      box.innerHTML = '<div style="color:var(--ink-3);font-size:12px;">暂无待办事项</div>';
      return;
    }
    box.innerHTML = todos.map(t => `
      <div class="todo-item ${t.done ? 'done' : ''}">
        <input type="checkbox" ${t.done ? 'checked' : ''} onchange="toggleTodo('${esc(t.id)}', this.checked)" />
        <div class="todo-body">
          <div class="todo-txt">${esc(t.title)}</div>
          <div class="todo-meta">${t.sourceKind === 'user' ? '自己记' : t.sourceKind === 'pc' ? '电脑回流' : 'AI 提炼'} · ${t.kind === 'decision' ? '决策' : '任务'}</div>
        </div>
        <button class="todo-del" title="删除" onclick="delTodo('${esc(t.id)}')">×</button>
      </div>
    `).join('');
  } catch (err) {
    document.getElementById('todoList').innerHTML = `<div style="color:var(--red);font-size:12px;">拉取待办失败：${esc(err.message)}</div>`;
  }
}

async function toggleTodo(id, done) {
  try {
    await api('/api/todos/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ done }) });
    toast(done ? '已完成并同步手机' : '已恢复待办');
    await Promise.all([loadTodos(), loadStatus()]);
  } catch (err) {
    toast('更新失败：' + err.message);
    await loadTodos();
  }
}

async function delTodo(id) {
  try {
    await api('/api/todos/' + encodeURIComponent(id), { method: 'DELETE' });
    await Promise.all([loadTodos(), loadStatus()]);
  } catch (err) {
    toast('删除失败：' + err.message);
  }
}

async function loadDecisions() {
  try {
    const data = await api('/api/decisions');
    const items = data.decisions || [];
    const card = document.getElementById('decisionsCard');
    if (!items.length) { card.style.display = 'none'; return; }
    card.style.display = 'block';
    document.getElementById('decCount').textContent = items.length;
    document.getElementById('decisionsList').innerHTML = items.map(d => `
      <div class="decision-item">
        <div class="decision-title">${esc(d.title)}</div>
        <div class="decision-opts">
          ${(d.options || []).map(o => `<button class="btn sm" onclick="resolveDecision('${esc(d.id)}','${esc(o.key)}')">${esc(o.label)}</button>`).join('')}
        </div>
      </div>
    `).join('');
  } catch { /* ignore */ }
}

async function resolveDecision(id, choice) {
  try {
    await api('/api/decisions/' + encodeURIComponent(id) + '/resolve', { method: 'POST', body: JSON.stringify({ choice }) });
    toast('已拍板并同步手机与活文档');
    await Promise.all([loadDecisions(), loadTodos(), loadStatus()]);
  } catch (err) {
    toast('拍板失败：' + err.message);
  }
}

async function runSync() {
  const btn = document.getElementById('syncBtn');
  btn.disabled = true;
  btn.textContent = '同步中…';
  try {
    const res = await api('/api/sync', { method: 'POST' });
    toast(`同步完成：推送+${res.pushed} · 新建+${res.created} · 拉取+${res.pulled}${res.conflicts ? ' · 冲突=' + res.conflicts : ''}`);
    await Promise.all([loadStatus(), loadFiles(), loadTodos(), loadDecisions()]);
  } catch (err) {
    toast('同步失败：' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '↻ 立即双向同步';
  }
}

async function uploadSelectedFile(file) {
  if (!file) return;
  if (file.size > 2.5 * 1024 * 1024) {
    toast('文件超过 2.5MB 上限');
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    const resStr = String(reader.result || '');
    const b64 = resStr.includes(',') ? resStr.split(',')[1] : resStr;
    try {
      await api('/api/file/upload', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, mime: file.type || 'application/octet-stream', contentBase64: b64 }),
      });
      toast('已上传并同步：' + file.name);
      await Promise.all([loadStatus(), loadFiles()]);
    } catch (err) {
      toast('上传失败：' + err.message);
    }
  };
  reader.readAsDataURL(file);
}

// Wire events
document.getElementById('syncBtn').onclick = runSync;
document.getElementById('refreshSideBtn').onclick = () => Promise.all([loadTodos(), loadDecisions(), loadStatus()]);
document.getElementById('openRootBtn').onclick = () => extOpen('', 'explorer');

document.getElementById('todoForm').onsubmit = async (e) => {
  e.preventDefault();
  const inp = document.getElementById('todoInput');
  const title = inp.value.trim();
  if (!title) return;
  try {
    await api('/api/todos', { method: 'POST', body: JSON.stringify({ title, kind: 'task', sourceKind: 'pc' }) });
    inp.value = '';
    toast('已添加并同步手机');
    await Promise.all([loadTodos(), loadStatus()]);
  } catch (err) {
    toast('添加失败：' + err.message);
  }
};

document.querySelectorAll('#scopePills .pill').forEach(btn => {
  btn.onclick = () => {
    state.scope = btn.dataset.scope;
    document.querySelectorAll('#scopePills .pill').forEach(b => b.classList.toggle('active', b === btn));
    loadFiles();
  };
});

let searchTimer = 0;
document.getElementById('searchInput').addEventListener('input', (e) => {
  state.query = e.target.value.trim();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadFiles, 180);
});

const dz = document.getElementById('dropzone');
const fi = document.getElementById('fileInput');
dz.onclick = () => fi.click();
fi.onchange = () => { uploadSelectedFile(fi.files[0]); fi.value = ''; };
dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('drag'); };
dz.ondragleave = () => dz.classList.remove('drag');
dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('drag'); uploadSelectedFile(e.dataTransfer.files[0]); };

const newModal = document.getElementById('newModal');
document.getElementById('newNoteBtn').onclick = () => { newModal.classList.add('show'); document.getElementById('newTitle').focus(); };
document.getElementById('cancelNewBtn').onclick = () => newModal.classList.remove('show');
document.getElementById('newFolder').onchange = (e) => {
  document.getElementById('projField').style.display = e.target.value === 'projects' ? 'block' : 'none';
};
document.getElementById('confirmNewBtn').onclick = async () => {
  const title = document.getElementById('newTitle').value.trim();
  const folder = document.getElementById('newFolder').value;
  const project = document.getElementById('newProject').value.trim() || 'general';
  const content = document.getElementById('newContent').value;
  if (!title) { toast('请填写标题'); return; }
  try {
    const res = await api('/api/file/new', { method: 'POST', body: JSON.stringify({ title, folder, project, content }) });
    newModal.classList.remove('show');
    document.getElementById('newTitle').value = '';
    document.getElementById('newContent').value = '';
    toast(folder === 'local' ? '已新建纯本地草稿' : '已新建并推送至手机');
    await Promise.all([loadStatus(), loadFiles()]);
    if (res.relPath) await openFile(res.relPath);
  } catch (err) {
    toast('新建失败：' + err.message);
  }
};

// Pair modal
const pairModal = document.getElementById('pairModal');
let pairTimer = 0;
let currentPairUri = '';
async function openPairModal() {
  pairModal.classList.add('show');
  document.getElementById('pairQrBox').innerHTML = '<span style="color:var(--ink-3);font-size:12.5px;">正在生成 5 分钟一次性二维码…</span>';
  document.getElementById('pairCodeTxt').textContent = '------';
  clearInterval(pairTimer);
  try {
    const res = await api('/api/pair/create', { method: 'POST' });
    currentPairUri = res.pairUri || '';
    document.getElementById('pairQrBox').innerHTML = res.qrSvg || '';
    document.getElementById('pairCodeTxt').textContent = res.formattedCode || res.code;
    document.getElementById('pairServerTxt').textContent = '目标后端：' + res.pairServer;
    let left = Number(res.expiresInSec || 300);
    const tick = () => {
      if (left <= 0) {
        clearInterval(pairTimer);
        document.getElementById('pairCountdown').textContent = '已过期，请点击「刷新配对码」';
        return;
      }
      const m = Math.floor(left / 60);
      const s = String(left % 60).padStart(2, '0');
      document.getElementById('pairCountdown').textContent = `剩余 ${m}:${s} · 一次性有效，用完即毁`;
      left -= 1;
    };
    tick();
    pairTimer = setInterval(tick, 1000);
  } catch (err) {
    document.getElementById('pairQrBox').innerHTML = `<span style="color:var(--red);font-size:12.5px;">生成失败：${esc(err.message)}</span>`;
  }
}
document.getElementById('pairBtn').onclick = openPairModal;
document.getElementById('refreshPairBtn').onclick = openPairModal;
document.getElementById('closePairBtn').onclick = () => { pairModal.classList.remove('show'); clearInterval(pairTimer); };
document.getElementById('copyPairUriBtn').onclick = async () => {
  if (!currentPairUri) return;
  try {
    await navigator.clipboard.writeText(currentPairUri);
    toast('已复制配对口令，粘贴到手机 App 即可 2 秒连接');
  } catch {
    toast('复制失败，请手动复制');
  }
};

// Initial load & light background refresh
Promise.all([loadStatus(), loadFiles(), loadTodos(), loadDecisions()]);
setInterval(() => {
  if (document.visibilityState === 'visible') {
    loadStatus();
    loadFiles();
    loadTodos();
    loadDecisions();
  }
}, 15000);
</script>
</body>
</html>
"""


class ControlContext:
    def __init__(self, server: str, out_dir: Path, token: str, port: int, sync_mod: Any = None):
        self.server = server.rstrip("/")
        self.out_dir = out_dir
        self.token = token
        self.port = port
        self.sync_mod = sync_mod or _load_sync_module()


def _make_handler(ctx: ControlContext):
    sync_mod = ctx.sync_mod

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, obj: dict) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def _send_html(self, html: str) -> None:
            raw = html.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def _read_json_body(self) -> dict:
            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length).decode("utf-8", errors="replace")
            return json.loads(raw) if raw.strip() else {}

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)

            try:
                if path in ("/", "/index.html"):
                    self._send_html(CONTROL_HTML)
                    return

                if path == "/api/status":
                    state = sync_mod.load_sync_state(ctx.out_dir)
                    files_map = state.get("files") or {}
                    local_dir = ctx.out_dir / "local"
                    uploads_dir = ctx.out_dir / "uploads"
                    local_cnt = sum(1 for p in local_dir.rglob("*") if p.is_file()) if local_dir.exists() else 0
                    uploads_cnt = sum(1 for p in uploads_dir.rglob("*") if p.is_file()) if uploads_dir.exists() else 0
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "server": ctx.server,
                            "outDir": str(ctx.out_dir),
                            "hasToken": bool(ctx.token),
                            "controlUrl": f"http://127.0.0.1:{ctx.port}",
                            "lastSeq": int(state.get("last_seq", 0) or 0),
                            "updatedAt": state.get("updated_at", ""),
                            "counts": {
                                "synced": len(files_map),
                                "local": local_cnt,
                                "uploads": uploads_cnt,
                                "conflicts": len(state.get("conflicts", [])),
                            },
                            "conflicts": state.get("conflicts", []),
                            "history": state.get("history", []),
                        },
                    )
                    return

                if path == "/api/files":
                    scope = (qs.get("scope", ["all"])[0] or "all").lower()
                    query = (qs.get("q", [""])[0] or "").strip().lower()
                    state = sync_mod.load_sync_state(ctx.out_dir)
                    files_state = state.get("files") or {}
                    conflict_paths = {str(c.get("rel_path")) for c in state.get("conflicts", [])}

                    items = []
                    if ctx.out_dir.exists():
                        for p in sorted(ctx.out_dir.rglob("*")):
                            if not p.is_file():
                                continue
                            rel = p.relative_to(ctx.out_dir)
                            if any(part.startswith(".") for part in rel.parts):
                                continue
                            sc = _scope_of_rel(rel)
                            if sc == "assets":
                                continue
                            if scope != "all" and sc != scope:
                                continue
                            rel_posix = rel.as_posix()
                            title = _read_title_quick(p)
                            if query and query not in rel_posix.lower() and query not in title.lower():
                                continue

                            stat = p.stat()
                            asset_id = ""
                            version = 0
                            sync_status = "local_only"
                            if sc == "uploads":
                                sync_status = "attachment"
                            elif sc == "local":
                                sync_status = "local_only"
                            elif sync_mod.is_conflict_file(p.name):
                                sync_status = "conflict"
                            elif rel_posix in conflict_paths:
                                sync_status = "conflict"
                                tr = files_state.get(rel_posix) or {}
                                asset_id = str(tr.get("asset_id") or "")
                                version = int(tr.get("version") or 0)
                            elif rel_posix in files_state:
                                tr = files_state[rel_posix]
                                asset_id = str(tr.get("asset_id") or "")
                                version = int(tr.get("version") or 0)
                                sync_status = "synced"
                                try:
                                    cur_hash = sync_mod.content_hash(
                                        sync_mod.split_frontmatter(p.read_text(encoding="utf-8"))[1]
                                    )
                                    if cur_hash != tr.get("hash"):
                                        sync_status = "modified"
                                except Exception:
                                    pass
                            elif len(rel.parts) == 1 and rel.name in ("INDEX.md", "TODO.md"):
                                sync_status = "synced"
                            elif p.suffix.lower() == ".md":
                                sync_status = "modified"

                            items.append(
                                {
                                    "relPath": rel_posix,
                                    "name": p.name,
                                    "title": title,
                                    "scope": sc,
                                    "size": stat.st_size,
                                    "mtime": stat.st_mtime,
                                    "assetId": asset_id,
                                    "version": version,
                                    "syncStatus": sync_status,
                                }
                            )
                    items.sort(key=lambda x: x["mtime"], reverse=True)
                    self._send_json(200, {"files": items[:300]})
                    return

                if path == "/api/file":
                    rel_raw = qs.get("path", [""])[0]
                    target = _safe_resolve(ctx.out_dir, rel_raw)
                    if not target.is_file():
                        self._send_json(404, {"error": "文件不存在"})
                        return
                    rel = target.relative_to(ctx.out_dir.resolve())
                    sc = _scope_of_rel(rel)
                    text_exts = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".log", ".html", ".css", ".js", ".ts", ".py"}
                    is_text = target.suffix.lower() in text_exts and target.stat().st_size <= 1024 * 1024
                    content = target.read_text(encoding="utf-8", errors="replace") if is_text else ""
                    meta = {}
                    version = 0
                    if is_text and target.suffix.lower() == ".md":
                        meta, _, _ = sync_mod.split_frontmatter(content)
                        version = int(meta.get("version") or 0)
                    self._send_json(
                        200,
                        {
                            "relPath": rel.as_posix(),
                            "name": target.name,
                            "scope": sc,
                            "size": target.stat().st_size,
                            "isText": is_text,
                            "content": content,
                            "meta": meta,
                            "version": version,
                        },
                    )
                    return

                if path == "/api/todos":
                    data = sync_mod.http_get_json(f"{ctx.server}/v1/todos", ctx.token)
                    self._send_json(200, data)
                    return

                if path == "/api/decisions":
                    data = sync_mod.http_get_json(f"{ctx.server}/v1/stream/messages?limit=60", ctx.token)
                    msgs = data.get("messages", []) or []
                    pending = []
                    for m in msgs:
                        if m.get("role") != "pc_agent":
                            continue
                        dec = (m.get("meta") or {}).get("decision")
                        if isinstance(dec, dict) and not dec.get("chosen"):
                            pending.append(dec)
                    self._send_json(200, {"decisions": pending})
                    return

                self._send_json(404, {"error": "Not found"})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json_body()

                if path == "/api/pair/create":
                    st_p, resp_p = sync_mod.http_request_json(
                        "POST", f"{ctx.server}/v1/auth/pair/create", payload={}, token=ctx.token
                    )
                    if st_p != 200 or not resp_p.get("code"):
                        self._send_json(st_p if st_p >= 400 else 500, {"error": resp_p.get("error") or "生成配对码失败"})
                        return
                    code = str(resp_p["code"])
                    pair_server = sync_mod.resolve_pair_server_url(ctx.server)
                    pair_uri = f"flownote://pair?s={urllib.parse.quote(pair_server, safe=':/')}&c={code}"
                    agent_dir = str(Path(__file__).resolve().parent)
                    if agent_dir not in sys.path:
                        sys.path.insert(0, agent_dir)
                    import qr_svg

                    svg = qr_svg.render_qr_svg(pair_uri, box_size=6, border=2)
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "code": code,
                            "formattedCode": str(resp_p.get("formattedCode") or f"{code[:3]}-{code[3:]}"),
                            "pairServer": pair_server,
                            "pairUri": pair_uri,
                            "qrSvg": svg,
                            "expiresInSec": int(resp_p.get("expiresInSec") or 300),
                            "authTokenEnabled": bool(resp_p.get("authTokenEnabled")),
                        },
                    )
                    return

                if path == "/api/sync":
                    res = sync_mod.sync_once(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(200, res)
                    return

                if path == "/api/file/new":
                    title = str(body.get("title") or "").strip()
                    folder = str(body.get("folder") or "inbox").strip().lower()
                    project = str(body.get("project") or "general").strip() or "general"
                    content_raw = str(body.get("content") or "").strip()
                    if not title:
                        self._send_json(400, {"error": "标题不能为空"})
                        return
                    if folder not in ("inbox", "projects", "local"):
                        folder = "inbox"
                    slug = _slugify(title)
                    if folder == "projects":
                        sub_dir = ctx.out_dir / "projects" / _slugify(project, "general")
                    else:
                        sub_dir = ctx.out_dir / folder
                    sub_dir.mkdir(parents=True, exist_ok=True)
                    dest = sub_dir / f"{slug}.md"
                    idx = 1
                    while dest.exists():
                        dest = sub_dir / f"{slug}-{idx}.md"
                        idx += 1
                    full_md = f"# {title}\n\n{content_raw}\n" if content_raw else f"# {title}\n\n"
                    dest.write_text(full_md, encoding="utf-8")
                    rel_posix = dest.relative_to(ctx.out_dir).as_posix()
                    sync_res = None
                    if folder != "local":
                        sync_res = sync_mod.sync_once(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(201, {"ok": True, "relPath": rel_posix, "syncResult": sync_res})
                    return

                if path == "/api/file/promote":
                    rel_raw = str(body.get("path") or "")
                    src = _safe_resolve(ctx.out_dir, rel_raw)
                    if not src.is_file():
                        self._send_json(404, {"error": "文件不存在"})
                        return
                    inbox_dir = ctx.out_dir / "inbox"
                    inbox_dir.mkdir(parents=True, exist_ok=True)
                    dest = inbox_dir / src.name
                    idx = 1
                    while dest.exists():
                        dest = inbox_dir / f"{src.stem}-{idx}{src.suffix}"
                        idx += 1
                    shutil.move(str(src), str(dest))
                    sync_res = sync_mod.sync_once(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(
                        200,
                        {"ok": True, "newPath": dest.relative_to(ctx.out_dir).as_posix(), "syncResult": sync_res},
                    )
                    return

                if path == "/api/file/open":
                    rel_raw = str(body.get("path") or "")
                    tool = str(body.get("tool") or "default").lower()
                    target = _safe_resolve(ctx.out_dir, rel_raw) if rel_raw else ctx.out_dir
                    if not target.exists():
                        ctx.out_dir.mkdir(parents=True, exist_ok=True)
                        target = ctx.out_dir
                    ok, msg = _open_external(target, tool)
                    self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "error": "" if ok else msg})
                    return

                if path == "/api/file/upload":
                    raw_name = Path(str(body.get("filename") or "upload.bin")).name
                    b64 = str(body.get("contentBase64") or "")
                    mime = str(body.get("mime") or mimetypes.guess_type(raw_name)[0] or "application/octet-stream")
                    if not b64:
                        self._send_json(400, {"error": "缺少文件内容"})
                        return
                    data = base64.b64decode(b64)
                    uploads_dir = ctx.out_dir / "uploads"
                    uploads_dir.mkdir(parents=True, exist_ok=True)
                    local_dest = uploads_dir / raw_name
                    local_dest.write_bytes(data)
                    code, resp = sync_mod.http_upload_file(
                        f"{ctx.server}/v1/assets/upload", raw_name, data, mime, ctx.token
                    )
                    if code not in (200, 201):
                        self._send_json(code, {"error": resp.get("error") or f"上传云端失败 HTTP {code}"})
                        return
                    sync_mod.sync_once(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(200, {"ok": True, "upload": resp})
                    return

                if path == "/api/conflicts/resolve":
                    cid = str(body.get("conflictId") or "")
                    action = str(body.get("action") or "")
                    if action not in ("keep_local", "keep_remote", "keep_both"):
                        self._send_json(400, {"error": "无效处理动作"})
                        return
                    with sync_mod.SYNC_LOCK:
                        state = sync_mod.load_sync_state(ctx.out_dir)
                        target_cf = next((c for c in state.get("conflicts", []) if c.get("id") == cid), None)
                        if not target_cf:
                            self._send_json(404, {"error": "冲突记录不存在"})
                            return
                        main_path = _safe_resolve(ctx.out_dir, target_cf["rel_path"])
                        cf_path = _safe_resolve(ctx.out_dir, target_cf["conflict_path"])
                        asset_id = str(target_cf.get("asset_id") or "")

                        if action == "keep_local":
                            raw_local = main_path.read_text(encoding="utf-8") if main_path.is_file() else ""
                            meta, after_fm, _ = sync_mod.split_frontmatter(raw_local)
                            title, body_md = sync_mod.extract_title_and_body(after_fm, main_path.stem)
                            st_g, remote_g = sync_mod.http_request_json(
                                "GET", f"{ctx.server}/v1/assets/{urllib.parse.quote(asset_id)}", token=ctx.token
                            )
                            latest_ver = int(
                                (remote_g.get("asset") or {}).get("version", target_cf.get("remote_version", 1))
                                if st_g == 200
                                else target_cf.get("remote_version", 1)
                            )
                            st_p, resp_p = sync_mod.http_request_json(
                                "PATCH",
                                f"{ctx.server}/v1/assets/{urllib.parse.quote(asset_id)}",
                                payload={"title": title, "bodyMd": body_md, "expectedVersion": latest_ver, "origin": "pc"},
                                token=ctx.token,
                            )
                            if st_p != 200:
                                self._send_json(st_p, {"error": resp_p.get("error") or "覆盖云端失败"})
                                return
                            new_asset = resp_p["asset"]
                            updated_text = sync_mod.replace_or_prepend_frontmatter(raw_local, sync_mod._meta_from_asset(new_asset, meta))
                            main_path.write_text(updated_text, encoding="utf-8")
                            state.setdefault("files", {})[target_cf["rel_path"]] = {
                                "asset_id": asset_id,
                                "version": int(new_asset.get("version", latest_ver + 1)),
                                "hash": sync_mod.content_hash(sync_mod.split_frontmatter(updated_text)[1]),
                                "mtime": main_path.stat().st_mtime,
                            }
                            if cf_path.exists():
                                cf_path.unlink()
                            sync_mod.append_history(state, "push", target_cf["rel_path"], "冲突解决：保留电脑版并覆盖云端")

                        elif action == "keep_remote":
                            if cf_path.is_file():
                                remote_text = cf_path.read_text(encoding="utf-8")
                                main_path.write_text(remote_text, encoding="utf-8")
                                rmeta, rafter, _ = sync_mod.split_frontmatter(remote_text)
                                state.setdefault("files", {})[target_cf["rel_path"]] = {
                                    "asset_id": asset_id,
                                    "version": int(rmeta.get("version") or target_cf.get("remote_version", 1)),
                                    "hash": sync_mod.content_hash(rafter),
                                    "mtime": main_path.stat().st_mtime,
                                }
                                cf_path.unlink()
                                sync_mod.append_history(state, "pull", target_cf["rel_path"], "冲突解决：已采用手机版")

                        elif action == "keep_both":
                            if cf_path.is_file():
                                remote_text = cf_path.read_text(encoding="utf-8")
                                body_only = sync_mod.strip_frontmatter(remote_text)
                                ts = time.strftime("%Y%m%d-%H%M")
                                copy_path = (ctx.out_dir / "inbox" / f"{main_path.stem}-mobile-copy-{ts}.md")
                                copy_path.parent.mkdir(parents=True, exist_ok=True)
                                copy_path.write_text(body_only, encoding="utf-8")
                                cf_path.unlink()
                                sync_mod.append_history(state, "create", copy_path.relative_to(ctx.out_dir).as_posix(), "冲突解决：已保留双份")

                        state["conflicts"] = [c for c in state.get("conflicts", []) if c.get("id") != cid]
                        sync_mod.save_sync_state(ctx.out_dir, state)

                    sync_mod.sync_once(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(200, {"ok": True})
                    return

                if path == "/api/todos":
                    code, resp = sync_mod.http_request_json("POST", f"{ctx.server}/v1/todos", body, ctx.token)
                    if code in (200, 201):
                        sync_mod.sync_todos(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(code, resp)
                    return

                if path.startswith("/api/decisions/") and path.endswith("/resolve"):
                    dec_id = path.split("/")[3]
                    code, resp = sync_mod.http_request_json(
                        "POST", f"{ctx.server}/v1/decisions/{urllib.parse.quote(dec_id)}/resolve", body, ctx.token
                    )
                    if code == 200:
                        sync_mod.sync_once(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(code, resp)
                    return

                self._send_json(404, {"error": "Not found"})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def do_PUT(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/api/file":
                self._send_json(404, {"error": "Not found"})
                return
            try:
                body = self._read_json_body()
                rel_raw = str(body.get("path") or "")
                content = str(body.get("content") or "")
                sync_now = bool(body.get("syncNow", True))
                target = _safe_resolve(ctx.out_dir, rel_raw)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")
                rel = target.relative_to(ctx.out_dir.resolve())
                sync_res = None
                if sync_now and (sync_mod.is_syncable_md(rel) or rel.as_posix() == "TODO.md"):
                    sync_res = sync_mod.sync_once(ctx.server, ctx.out_dir, ctx.token)
                    content = target.read_text(encoding="utf-8")
                self._send_json(200, {"ok": True, "relPath": rel.as_posix(), "content": content, "syncResult": sync_res})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def do_PATCH(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path.startswith("/api/todos/"):
                tid = parsed.path.split("/")[3]
                try:
                    body = self._read_json_body()
                    code, resp = sync_mod.http_request_json(
                        "PATCH", f"{ctx.server}/v1/todos/{urllib.parse.quote(tid)}", body, ctx.token
                    )
                    if code == 200:
                        sync_mod.sync_todos(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(code, resp)
                except Exception as exc:
                    self._send_json(500, {"error": str(exc)})
                return
            self._send_json(404, {"error": "Not found"})

        def do_DELETE(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path.startswith("/api/todos/"):
                tid = parsed.path.split("/")[3]
                try:
                    code, resp = sync_mod.http_request_json(
                        "DELETE", f"{ctx.server}/v1/todos/{urllib.parse.quote(tid)}", token=ctx.token
                    )
                    if code == 200:
                        sync_mod.sync_todos(ctx.server, ctx.out_dir, ctx.token)
                    self._send_json(code, resp)
                except Exception as exc:
                    self._send_json(500, {"error": str(exc)})
                return
            self._send_json(404, {"error": "Not found"})

    return Handler


def create_control_server(
    server: str,
    out_dir: Path,
    token: str = "",
    port: int = 3081,
    sync_mod: Any = None,
) -> ThreadingHTTPServer:
    ctx = ControlContext(server, out_dir, token, port, sync_mod=sync_mod)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), _make_handler(ctx))
    httpd.daemon_threads = True
    return httpd


def start_control_server_in_thread(
    server: str,
    out_dir: Path,
    token: str = "",
    port: int = 3081,
    sync_mod: Any = None,
) -> ThreadingHTTPServer:
    httpd = create_control_server(server, out_dir, token, port=port, sync_mod=sync_mod)
    t = threading.Thread(target=httpd.serve_forever, daemon=True, name="FlowNoteControlUI")
    t.start()
    return httpd


def main() -> None:
    parser = argparse.ArgumentParser(description="流记 · FlowNote 本地 PC Control 控制台")
    parser.add_argument("--config", default="", help="sync.config.json 路径")
    parser.add_argument("--server", default=None, help="后端地址")
    parser.add_argument("--out", default=None, help="本地同步目录")
    parser.add_argument("--token", default=None, help="可选 Bearer Token")
    parser.add_argument("--port", type=int, default=None, help="本地控制台端口（默认 3081）")
    parser.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    args = parser.parse_args()

    sync_mod = _load_sync_module()
    cfg, _ = sync_mod.load_sync_config(args.config)
    server = (
        args.server
        or os.environ.get("FLOWNOTE_SERVER", "").strip()
        or cfg.get("server")
        or "http://127.0.0.1:3080"
    ).rstrip("/")
    out_dir = Path(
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
    port = args.port if args.port is not None else int(cfg.get("controlPort", 3081) or 3081)

    out_dir.mkdir(parents=True, exist_ok=True)
    httpd = create_control_server(server, out_dir, token, port=port, sync_mod=sync_mod)
    url = f"http://127.0.0.1:{port}"
    print(f"[control] 流记 PC 控制台已启动：{url}（仅限本机访问）")
    if args.open:
        webbrowser.open(url)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[control] 已停止。")


if __name__ == "__main__":
    main()
