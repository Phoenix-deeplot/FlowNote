#!/usr/bin/env python3
"""
流记 · FlowNote — 零成本本地离线多语言语音转写服务（OpenAI 兼容 /v1/audio/transcriptions）
基于 Sherpa-ONNX + SenseVoiceSmall-int8：
- 支持中文 / 英文 / 中英混说 / 粤语 / 日语 / 韩语自动识别
- 纯 CPU 运行，10 秒语音约 0.2~0.4 秒出字，彻底 0 API 费用
- 在流记「设置 -> 语音转写 -> 本地免费 ASR 地址」填入: http://127.0.0.1:8090/v1

安装与启动（只需一次）：
  1. pip install fastapi uvicorn python-multipart sherpa-onnx soundfile numpy
     （若需解码 m4a/webm，请确保本机已安装 ffmpeg 并在 PATH 中）
  2. 下载 SenseVoiceSmall-int8 模型到 ./models/sensevoice/
     https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models
     (文件：model.int8.onnx 与 tokens.txt)
  3. 启动服务：
     python agent/asr_local.py --model-dir ./models/sensevoice --port 8090
"""

from __future__ import annotations

import argparse
import os
import subprocess
import tempfile
from pathlib import Path

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
import sherpa_onnx
import soundfile as sf
import uvicorn

app = FastAPI(title="FlowNote Local ASR (SenseVoiceSmall)")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

recognizer: sherpa_onnx.OfflineRecognizer | None = None


def decode_to_16k_mono(input_path: str) -> tuple[np.ndarray, int]:
    """Decode any audio container (m4a/webm/ogg/wav) to 16kHz mono float32."""
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp_wav:
        wav_path = tmp_wav.name
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", input_path, "-ar", "16000", "-ac", "1", "-f", "wav", wav_path],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
        samples, sample_rate = sf.read(wav_path, dtype="float32")
    except Exception:
        # Direct soundfile fallback (works for standard WAV/FLAC without ffmpeg)
        samples, sample_rate = sf.read(input_path, dtype="float32")
    finally:
        if os.path.exists(wav_path):
            os.remove(wav_path)

    if samples.ndim > 1:
        samples = samples.mean(axis=1)
    return samples, sample_rate


@app.get("/health")
def health() -> dict:
    return {"ok": True, "engine": "sherpa-onnx-sensevoice", "loaded": recognizer is not None}


@app.post("/v1/audio/transcriptions")
async def transcribe(
    file: UploadFile = File(...),
    model: str = Form("sensevoice-small"),
    language: str = Form("auto"),
) -> dict:
    if recognizer is None:
        return {"text": "", "error": "Recognizer not initialized"}

    suffix = Path(file.filename or "voice.webm").suffix or ".webm"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(await file.read())
        src_path = tmp.name

    try:
        samples, sample_rate = decode_to_16k_mono(src_path)
        stream = recognizer.create_stream()
        stream.accept_waveform(sample_rate, samples)
        recognizer.decode_stream(stream)
        return {"text": stream.result.text.strip(), "model": model, "language": language}
    finally:
        if os.path.exists(src_path):
            os.remove(src_path)


def main() -> None:
    global recognizer
    parser = argparse.ArgumentParser(description="FlowNote 本地免费多语言 ASR 服务")
    parser.add_argument("--model-dir", required=True, help="包含 model.int8.onnx 和 tokens.txt 的目录")
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()

    model_file = str(Path(args.model_dir) / "model.int8.onnx")
    tokens_file = str(Path(args.model_dir) / "tokens.txt")

    recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=model_file,
        tokens=tokens_file,
        num_threads=args.threads,
        use_itn=True,
        debug=False,
    )
    print(f"[asr_local] SenseVoiceSmall 已加载，监听 http://{args.host}:{args.port}/v1/audio/transcriptions")
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
