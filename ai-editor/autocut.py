#!/usr/bin/env python3
"""
autocut.py — 素材自動成片（不上字幕）

把一個資料夾裡的影片 / 照片丟進來，自動：
  1. 分析每一格畫面（清晰度、色彩、動態、曝光、現場聲音）
  2. 偵測鏡頭切換，挑出每個鏡頭裡最精彩的片段
  3. 偵測背景音樂的節拍（BPM），讓每一刀都剪在拍點上
  4. 依時間順序（或精彩程度）排列，套統一畫面比例與調色
  5. 混音、淡入淡出，輸出成片 —— 不加任何字幕

只需要：Python 3.9+、numpy、ffmpeg / ffprobe。

用法：
  python3 autocut.py 素材資料夾 --music 音樂.mp3 -o 成片.mp4
  python3 autocut.py 素材資料夾 --music 音樂.mp3 --aspect 9:16 --pace fast --duration 30
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field, asdict
from datetime import datetime

import numpy as np

VIDEO_EXT = {".mp4", ".mov", ".m4v", ".mkv", ".avi", ".webm", ".mts", ".m2ts", ".3gp"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".heic", ".tif", ".tiff"}

ANALYSIS_FPS = 4          # 分析用的取樣率（每秒幾格）
AW, AH = 160, 90          # 分析用的縮圖大小


# ----------------------------------------------------------------------------
# 小工具
# ----------------------------------------------------------------------------
def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def run(cmd: list[str]) -> None:
    p = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if p.returncode != 0:
        log("指令失敗：" + " ".join(cmd))
        log(p.stderr.decode("utf-8", "replace")[-3000:])
        raise SystemExit(1)


def check_tools() -> None:
    for t in ("ffmpeg", "ffprobe"):
        if shutil.which(t) is None:
            raise SystemExit(f"找不到 {t}，請先安裝 ffmpeg（https://ffmpeg.org/download.html）")


def probe(path: str) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
        capture_output=True, check=True,
    ).stdout
    return json.loads(out)


def creation_time(path: str, info: dict) -> float:
    tags = dict(info.get("format", {}).get("tags", {}))
    for s in info.get("streams", []):
        tags.update({k: v for k, v in s.get("tags", {}).items() if k not in tags})
    for key in ("creation_time", "com.apple.quicktime.creationdate", "date"):
        v = tags.get(key)
        if v:
            try:
                return datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp()
            except ValueError:
                pass
    return os.path.getmtime(path)


def robust_norm(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    if hi - lo < 1e-9:
        return np.full_like(x, 0.5, dtype=np.float64)
    return np.clip((x - lo) / (hi - lo), 0.0, 1.0)


# ----------------------------------------------------------------------------
# 素材分析
# ----------------------------------------------------------------------------
@dataclass
class Source:
    path: str
    kind: str                 # "video" | "image"
    duration: float
    has_audio: bool
    ctime: float
    # 每格特徵（影片才有）
    sharp: np.ndarray = field(default=None, repr=False)
    color: np.ndarray = field(default=None, repr=False)
    motion: np.ndarray = field(default=None, repr=False)
    bright: np.ndarray = field(default=None, repr=False)
    histd: np.ndarray = field(default=None, repr=False)
    loud: np.ndarray = field(default=None, repr=False)
    score: np.ndarray = field(default=None, repr=False)
    scenes: list = field(default_factory=list)


def frame_features(rgb: np.ndarray) -> tuple[float, float, float, np.ndarray, np.ndarray]:
    f = rgb.astype(np.float32)
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    gray = 0.299 * r + 0.587 * g + 0.114 * b
    lap = 4 * gray[1:-1, 1:-1] - gray[:-2, 1:-1] - gray[2:, 1:-1] - gray[1:-1, :-2] - gray[1:-1, 2:]
    sharp = float(lap.var())
    rg, yb = r - g, 0.5 * (r + g) - b
    colorful = float(np.hypot(rg.std(), yb.std()) + 0.3 * np.hypot(rg.mean(), yb.mean()))
    bright = float(gray.mean() / 255.0)
    q = (rgb >> 5).astype(np.int32)  # 每通道 8 階
    idx = (q[..., 0] << 6) | (q[..., 1] << 3) | q[..., 2]
    hist = np.bincount(idx.ravel(), minlength=512).astype(np.float32)
    hist /= hist.sum()
    return sharp, colorful, bright, gray, hist


def analyze_video(src: Source) -> None:
    cmd = ["ffmpeg", "-v", "error", "-i", src.path, "-an",
           "-vf", f"fps={ANALYSIS_FPS},scale={AW}:{AH}",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    size = AW * AH * 3
    sharp, color, bright, motion, histd = [], [], [], [], []
    prev_gray = prev_hist = None
    while True:
        buf = p.stdout.read(size)
        if len(buf) < size:
            break
        rgb = np.frombuffer(buf, np.uint8).reshape(AH, AW, 3)
        s, c, br, gray, hist = frame_features(rgb)
        sharp.append(s); color.append(c); bright.append(br)
        motion.append(0.0 if prev_gray is None else float(np.abs(gray - prev_gray).mean()))
        histd.append(0.0 if prev_hist is None else float(0.5 * np.abs(hist - prev_hist).sum()))
        prev_gray, prev_hist = gray, hist
    p.wait()
    n = len(sharp)
    if n == 0:
        raise ValueError("讀不到畫面")
    if n > 1:
        motion[0] = motion[1]
    src.sharp, src.color, src.bright = np.array(sharp), np.array(color), np.array(bright)
    src.motion, src.histd = np.array(motion), np.array(histd)

    # 現場聲音的音量（笑聲、歡呼常常就是精彩時刻）
    src.loud = np.zeros(n)
    if src.has_audio:
        sr = 8000
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", src.path, "-vn", "-ac", "1", "-ar", str(sr),
                              "-f", "s16le", "-"], capture_output=True).stdout
        a = np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
        hop = sr // ANALYSIS_FPS
        for i in range(n):
            seg = a[i * hop:(i + 1) * hop]
            if len(seg):
                src.loud[i] = 20 * np.log10(np.sqrt(np.mean(seg ** 2)) + 1e-6)
        src.loud[src.loud == 0] = -120.0


def detect_scenes(src: Source, thresh: float) -> None:
    n = len(src.sharp)
    cuts = [0]
    min_gap = ANALYSIS_FPS // 2
    for i in range(1, n):
        if src.histd[i] > thresh and i - cuts[-1] >= min_gap:
            cuts.append(i)
    cuts.append(n)
    src.scenes = [(cuts[i], cuts[i + 1]) for i in range(len(cuts) - 1) if cuts[i + 1] > cuts[i]]


def score_all(sources: list[Source], prefer_motion: float) -> None:
    vids = [s for s in sources if s.kind == "video"]
    if not vids:
        return
    allv = lambda attr: np.concatenate([getattr(s, attr) for s in vids])
    ls = np.log1p(allv("sharp"))
    col, mot, loud = allv("color"), allv("motion"), allv("loud")
    p = lambda x, q: float(np.percentile(x, q))
    rng = {
        "sharp": (p(ls, 5), p(ls, 95)),
        "color": (p(col, 5), p(col, 95)),
        "motion": (p(mot, 5), p(mot, 90)),
        "loud": (p(loud, 10), p(loud, 98)),
    }
    for s in vids:
        sh = robust_norm(np.log1p(s.sharp), *rng["sharp"])
        co = robust_norm(s.color, *rng["color"])
        mo = robust_norm(s.motion, *rng["motion"])
        lo = robust_norm(s.loud, *rng["loud"]) if s.has_audio else np.zeros_like(sh)
        base = 0.35 * sh + 0.20 * co + prefer_motion * mo + 0.12 * lo
        # 曝光：太暗或過曝的畫面大幅降分
        expo_gate = np.clip((s.bright - 0.06) / 0.16, 0, 1) * np.clip((0.97 - s.bright) / 0.07, 0, 1)
        # 失焦：清晰度太低的畫面大幅降分
        sharp_gate = 0.25 + 0.75 * np.clip(sh / 0.3, 0, 1)
        # 晃動：動很大但畫面糊 → 多半是手震
        shake = np.clip(mo - sh, 0, 1) * 0.3
        s.score = base * expo_gate * sharp_gate - shake
        # 鏡頭轉場附近的格子不要用
        for a, b in s.scenes:
            s.score[a] -= 0.5
            if b - 1 > a:
                s.score[b - 1] -= 0.5


# ----------------------------------------------------------------------------
# 音樂節拍偵測（純 numpy，onset 能量 + 自相關找速度 + 動態規劃追拍）
# ----------------------------------------------------------------------------
def load_audio(path: str, sr: int, start: float = 0.0) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{start:.3f}", "-i", path, "-vn", "-ac", "1",
                          "-ar", str(sr), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


def detect_beats(y: np.ndarray, sr: int) -> tuple[float, np.ndarray]:
    n_fft, hop = 2048, 512
    if len(y) < n_fft * 4:
        raise ValueError("音樂太短")
    win = np.hanning(n_fft).astype(np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(y, n_fft)[::hop]
    mag = np.abs(np.fft.rfft(frames * win, axis=1))
    logm = np.log1p(10 * mag)
    flux = np.maximum(0, np.diff(logm, axis=0)).sum(axis=1)
    flux = np.concatenate([[0], flux])
    k = int(sr / hop * 0.5)
    local = np.convolve(flux, np.ones(k) / k, mode="same")
    onset = np.maximum(0, flux - local)
    onset /= onset.std() + 1e-9
    fps = sr / hop

    # 速度：自相關 + 以 120 BPM 為中心的偏好
    ac = np.correlate(onset, onset, mode="full")[len(onset) - 1:]
    lags = np.arange(len(ac))
    bpm = np.where(lags > 0, 60 * fps / np.maximum(lags, 1), 0)
    valid = (bpm >= 60) & (bpm <= 200)
    weight = np.exp(-0.5 * (np.log2(np.maximum(bpm, 1) / 120.0) / 1.0) ** 2)
    cand = np.where(valid, ac * weight, -np.inf)
    period = int(np.argmax(cand))
    tempo = 60 * fps / period

    # 動態規劃追拍（Ellis 2007）
    n = len(onset)
    score = onset.copy()
    back = np.full(n, -1)
    alpha = 100.0
    lo, hi = int(round(period / 2)), int(round(period * 2))
    offs = np.arange(lo, hi + 1)
    penalty = -alpha * np.log(offs / period) ** 2
    for t in range(hi, n):
        prev = t - offs
        cand_s = score[prev] + penalty
        j = int(np.argmax(cand_s))
        score[t] = onset[t] + cand_s[j]
        back[t] = prev[j]
    tail = max(hi, n - period)
    t = tail + int(np.argmax(score[tail:]))
    beats = []
    while t >= 0:
        beats.append(t)
        t = back[t]
    beats = np.array(beats[::-1]) * hop / sr
    return tempo, beats


# ----------------------------------------------------------------------------
# 剪輯規劃
# ----------------------------------------------------------------------------
@dataclass
class Shot:
    src: int
    start: float        # 來源起點（秒）
    avail: float        # 可用長度（秒）
    score: float


@dataclass
class Clip:
    path: str
    kind: str
    src_start: float
    src_dur: float
    out_start: float
    out_dur: float
    speed: float        # <1 表示慢動作
    score: float
    zoom: str = ""


def candidate_shots(sources: list[Source], min_len: float, max_len: float, per_scene: int) -> list[Shot]:
    shots = []
    for si, s in enumerate(sources):
        if s.kind == "image":
            shots.append(Shot(si, 0.0, 1e9, 0.55))
            continue
        w = max(1, int(round(max_len * ANALYSIS_FPS)))
        wmin = max(1, int(round(min_len * ANALYSIS_FPS)))
        for a, b in s.scenes:
            length = b - a
            if length < wmin:
                continue
            ww = min(w, length)
            cs = np.concatenate([[0], np.cumsum(s.score[a:b])])
            means = (cs[ww:] - cs[:-ww]) / ww
            taken = []
            order = np.argsort(-means)
            for i in order:
                if len(taken) >= per_scene:
                    break
                if all(abs(i - t) >= ww for t in taken):
                    taken.append(i)
            for i in taken:
                st = (a + i) / ANALYSIS_FPS
                avail = min(ww / ANALYSIS_FPS, s.duration - st)
                if avail >= min_len * 0.98:
                    shots.append(Shot(si, st, avail, float(means[i])))
    return shots


def best_subwindow(src: Source, shot: Shot, dur: float) -> float:
    """在 shot 範圍內，找長度 dur 分數最高的起點。"""
    if src.kind == "image" or shot.avail <= dur + 1e-6:
        return shot.start
    a = int(shot.start * ANALYSIS_FPS)
    n = int(shot.avail * ANALYSIS_FPS)
    w = max(1, int(round(dur * ANALYSIS_FPS)))
    seg = src.score[a:a + n]
    if len(seg) <= w:
        return shot.start
    cs = np.concatenate([[0], np.cumsum(seg)])
    i = int(np.argmax((cs[w:] - cs[:-w]) / w))
    return min(shot.start + i / ANALYSIS_FPS, src.duration - dur)


def plan_slots(args, beats: np.ndarray | None, tempo: float | None) -> tuple[list[float], float, list[float]]:
    """回傳每一刀的長度、基本長度、拍點（相對於音樂起點）。"""
    target_cut = {"fast": 0.9, "medium": 1.7, "slow": 3.0}[args.pace]
    total = args.duration
    if beats is None:
        base = target_cut
        n = max(1, int(round(total / base)))
        slots = [base] * n
        if n >= 4:
            slots[0] = slots[-1] = base * 1.5
        return slots, base, []

    period = 60.0 / tempo
    choices = [1, 2, 4, 8]
    nb = min(choices, key=lambda c: abs(c * period - target_cut))
    beats = beats[beats >= 0]
    # 拍點切成固定間隔；開頭（約前 10%）與結尾用兩倍長度，給觀眾喘口氣
    cuts, i = [0.0], 0
    first_beat_idx = 0
    t_end = min(total, beats[-1]) if len(beats) else total
    while True:
        progress = cuts[-1] / max(t_end, 1e-6)
        step = nb * 2 if progress < 0.10 else nb
        i += step
        if first_beat_idx + i >= len(beats):
            break
        t = beats[first_beat_idx + i] - beats[first_beat_idx]
        if t > t_end + 1e-6:
            break
        cuts.append(t)
    if len(cuts) < 2:
        return [total], total, []
    slots = list(np.diff(cuts))
    # 結尾併成較長的一刀
    if len(slots) >= 3 and slots[-1] < nb * period * 1.5:
        slots[-2] += slots[-1]
        slots.pop()
    return slots, nb * period, cuts


def arrange(shots: list[Shot], sources: list[Source], k: int, order: str, hook: bool, seed: int) -> list[Shot]:
    rnd = random.Random(seed)
    nfiles = len(sources)
    # 多樣性：同一個檔案最多用幾刀
    cap = max(2, math.ceil(k / max(1, nfiles) * 2))
    # 品質門檻：明顯比最好的差很多的片段，素材夠用就不拿
    ranked = sorted(shots, key=lambda x: -x.score)
    floor = 0.35 * ranked[0].score
    good = [s for s in ranked if s.score >= floor]
    if len(good) >= k:
        ranked = good
    used = {}
    picked = []
    for sh in ranked:
        if len(picked) >= k:
            break
        if used.get(sh.src, 0) >= cap:
            continue
        picked.append(sh)
        used[sh.src] = used.get(sh.src, 0) + 1
    if len(picked) < k:  # 素材不夠就放寬限制
        rest = [s for s in ranked if s not in picked]
        picked += rest[:k - len(picked)]

    hook_shot = None
    if hook and len(picked) > 2:
        hook_shot = max(picked, key=lambda x: x.score)
        picked.remove(hook_shot)

    if order == "chrono":
        picked.sort(key=lambda x: (sources[x.src].ctime, sources[x.src].path, x.start))
    elif order == "score":
        picked.sort(key=lambda x: -x.score)
    elif order == "build":   # 由平靜慢慢堆到高潮
        picked.sort(key=lambda x: x.score)
    else:
        rnd.shuffle(picked)
    if hook_shot:
        picked.insert(0, hook_shot)
    return picked


# ----------------------------------------------------------------------------
# 算圖
# ----------------------------------------------------------------------------
def fit_filter(W: int, H: int, mode: str) -> str:
    if mode == "blur":
        return (f"split[a][b];[a]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
                f"boxblur=24:2,eq=brightness=-0.06[bg];"
                f"[b]scale={W}:{H}:force_original_aspect_ratio=decrease[fg];"
                f"[bg][fg]overlay=(W-w)/2:(H-h)/2")
    return f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H}"


ZOOMS = {
    "in":    ("1+0.15*on/{n}", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"),
    "out":   ("1.15-0.15*on/{n}", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"),
    "left":  ("1.12", "(iw-iw/zoom)*on/{n}", "ih/2-(ih/zoom/2)"),
    "right": ("1.12", "(iw-iw/zoom)*(1-on/{n})", "ih/2-(ih/zoom/2)"),
}


def render_clip(clip: Clip, idx: int, nframes: int, tmp: str, args, W: int, H: int, has_audio: bool,
                first: bool, last: bool) -> str:
    fps = args.fps
    dur = nframes / fps
    out = os.path.join(tmp, f"clip_{idx:04d}.mkv")
    grade = "eq=contrast=1.06:saturation=1.15:gamma=0.98," if args.grade else ""
    fades = ""
    if first:
        fades += f",fade=in:st=0:d={min(0.4, dur / 2):.3f}"
    if last:
        fd = min(args.fade_out, dur)
        fades += f",fade=out:st={dur - fd:.3f}:d={fd:.3f}"

    if clip.kind == "image":
        n = max(1, nframes - 1)
        z, x, y = (e.format(n=n) for e in ZOOMS[clip.zoom])
        vf = (f"[0:v]scale={W * 2}:{H * 2}:force_original_aspect_ratio=increase,crop={W * 2}:{H * 2},"
              f"zoompan=z='{z}':x='{x}':y='{y}':d=1:s={W}x{H}:fps={fps},{grade}setsar=1,format=yuv420p{fades}[v]")
        inputs = ["-loop", "1", "-framerate", str(fps), "-t", f"{dur + 1:.3f}", "-i", clip.path]
        af = f"anullsrc=r=48000:cl=stereo,atrim=0:{dur:.4f}[a]"
    else:
        speed_f = f"setpts={1 / clip.speed:.5f}*(PTS-STARTPTS)," if clip.speed < 0.999 else "setpts=PTS-STARTPTS,"
        vf = (f"[0:v]{speed_f}fps={fps},{fit_filter(W, H, args.fit)},{grade}setsar=1,format=yuv420p{fades}[v]")
        inputs = ["-ss", f"{clip.src_start:.3f}", "-t", f"{clip.src_dur + 0.5:.3f}", "-i", clip.path]
        if has_audio:
            tempo = f"atempo={clip.speed:.5f}," if clip.speed < 0.999 else ""
            af = (f"[0:a]{tempo}aresample=48000,aformat=channel_layouts=stereo,"
                  f"apad,atrim=0:{dur:.4f},asetpts=PTS-STARTPTS[a]")
        else:
            af = f"anullsrc=r=48000:cl=stereo,atrim=0:{dur:.4f}[a]"
    cmd = ["ffmpeg", "-y", "-v", "error", *inputs,
           "-filter_complex", f"{vf};{af}", "-map", "[v]", "-map", "[a]",
           "-frames:v", str(nframes), "-r", str(fps),
           "-c:v", "libx264", "-preset", args.preset, "-crf", str(args.crf), "-pix_fmt", "yuv420p",
           "-c:a", "pcm_s16le", out]
    run(cmd)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description="素材自動成片：挑精彩片段、跟著音樂節拍剪、不上字幕")
    ap.add_argument("input", help="素材資料夾（影片、照片），或多個檔案用逗號隔開")
    ap.add_argument("-o", "--output", default="output.mp4", help="輸出檔名（預設 output.mp4）")
    ap.add_argument("--music", help="背景音樂檔（mp3/wav/m4a…）；有給就會跟著節拍剪")
    ap.add_argument("--music-start", type=float, default=0.0, help="音樂從第幾秒開始用")
    ap.add_argument("--duration", type=float, default=None, help="成片長度（秒），預設 60 或音樂長度")
    ap.add_argument("--aspect", default="16:9", help="畫面比例：16:9、9:16、1:1、4:5")
    ap.add_argument("--height", type=int, default=1080, help="輸出畫面高度（16:9 時 1080 = 1920x1080）")
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--pace", choices=["fast", "medium", "slow"], default="medium", help="剪接節奏")
    ap.add_argument("--order", choices=["chrono", "score", "build", "random"], default="chrono",
                    help="排列方式：chrono=依拍攝時間、score=精彩優先、build=由弱到強、random")
    ap.add_argument("--hook", action="store_true", help="把最精彩的一刀放在最前面當開場")
    ap.add_argument("--fit", choices=["crop", "blur"], default="crop",
                    help="比例不合時：crop=裁切填滿、blur=模糊背景+完整畫面")
    ap.add_argument("--motion", type=float, default=0.30, help="偏好動態畫面的程度（0~0.6）")
    ap.add_argument("--scene-threshold", type=float, default=0.45, help="鏡頭切換偵測敏感度（越小越敏感）")
    ap.add_argument("--keep-audio", type=float, default=None,
                    help="原始現場聲音音量 0~1（有音樂預設 0、沒音樂預設 1）")
    ap.add_argument("--music-volume", type=float, default=1.0)
    ap.add_argument("--fade-out", type=float, default=1.0, help="結尾淡出秒數")
    ap.add_argument("--no-grade", dest="grade", action="store_false", help="不要套輕微調色")
    ap.add_argument("--no-slowmo", dest="slowmo", action="store_false",
                    help="片段不夠長時不要用慢動作補")
    ap.add_argument("--preview", action="store_true", help="快速低畫質預覽")
    ap.add_argument("--plan-only", action="store_true", help="只輸出剪輯清單（JSON），不算圖")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--crf", type=int, default=18)
    ap.add_argument("--preset", default="medium")
    args = ap.parse_args()
    check_tools()

    if args.preview:
        args.height, args.crf, args.preset = 360, 28, "veryfast"
    aw, ah = (float(x) for x in args.aspect.split(":"))
    H = args.height - args.height % 2
    W = int(round(H * aw / ah / 2)) * 2
    if aw < ah:  # 直式：height 參數仍代表短邊
        W = args.height - args.height % 2
        H = int(round(W * ah / aw / 2)) * 2

    # ---- 收集素材 ----
    if os.path.isdir(args.input):
        files = sorted(os.path.join(args.input, f) for f in os.listdir(args.input))
    else:
        files = [f.strip() for f in args.input.split(",")]
    music_abs = os.path.abspath(args.music) if args.music else None
    sources: list[Source] = []
    for f in files:
        ext = os.path.splitext(f)[1].lower()
        if os.path.abspath(f) == music_abs or os.path.basename(f).startswith("."):
            continue
        if ext not in VIDEO_EXT | IMAGE_EXT:
            continue
        try:
            info = probe(f)
        except subprocess.CalledProcessError:
            log(f"略過（讀不到）：{f}")
            continue
        has_v = any(s.get("codec_type") == "video" for s in info.get("streams", []))
        if not has_v:
            continue
        kind = "image" if ext in IMAGE_EXT else "video"
        dur = float(info.get("format", {}).get("duration") or 0)
        if kind == "video" and dur < 0.5:
            continue
        has_a = any(s.get("codec_type") == "audio" for s in info.get("streams", []))
        sources.append(Source(f, kind, dur, has_a, creation_time(f, info)))
    if not sources:
        raise SystemExit("資料夾裡找不到可用的影片或照片")
    log(f"找到 {sum(s.kind == 'video' for s in sources)} 支影片、{sum(s.kind == 'image' for s in sources)} 張照片")

    # ---- 分析 ----
    for i, s in enumerate(sources):
        if s.kind == "video":
            log(f"[分析 {i + 1}/{len(sources)}] {os.path.basename(s.path)}（{s.duration:.1f}s）")
            try:
                analyze_video(s)
                detect_scenes(s, args.scene_threshold)
            except ValueError as e:
                log(f"  略過：{e}")
                s.kind = "bad"
    sources = [s for s in sources if s.kind != "bad"]
    score_all(sources, args.motion)

    # ---- 音樂 ----
    beats = tempo = None
    music_len = None
    if args.music:
        sr = 22050
        y = load_audio(args.music, sr, args.music_start)
        music_len = len(y) / sr
        try:
            tempo, beats = detect_beats(y, sr)
            # 讓第一個拍點對齊成片的第 0 秒
            offset = float(beats[0])
            args.music_start += offset
            beats = beats - offset
            music_len -= offset
            log(f"音樂：{music_len:.1f}s，偵測速度約 {tempo:.1f} BPM，{len(beats)} 個拍點")
        except ValueError as e:
            log(f"節拍偵測失敗（{e}），改用固定節奏")
    if args.duration is None:
        args.duration = min(60.0, music_len) if music_len else 60.0
    if music_len:
        args.duration = min(args.duration, music_len)

    slots, base, cut_times = plan_slots(args, beats, tempo)
    min_slot, max_slot = min(slots), max(slots)
    shots = candidate_shots(sources, min_slot, max_slot, per_scene=3)
    if not shots:
        raise SystemExit("素材太短，找不到可用片段；試試 --pace fast")
    if len(shots) < len(slots):
        # 素材不夠：多抓幾刀，再不夠就縮短成片
        shots = candidate_shots(sources, min_slot, max_slot, per_scene=4)
        if len(shots) < len(slots):
            log(f"素材只夠剪 {len(shots)} 刀（原規劃 {len(slots)} 刀），成片會縮短")
            slots = slots[:len(shots)]
    picked = arrange(shots, sources, len(slots), args.order, args.hook, args.seed)

    # ---- 組合剪輯清單 ----
    rnd = random.Random(args.seed)
    clips: list[Clip] = []
    t = 0.0
    for sh, d in zip(picked, slots):
        src = sources[sh.src]
        speed = 1.0
        if src.kind == "video" and sh.avail < d:
            if args.slowmo:
                speed = max(0.5, sh.avail / d)
            src_dur = d * speed
        else:
            src_dur = d
        start = best_subwindow(src, sh, src_dur)
        clips.append(Clip(src.path, src.kind, round(start, 3), round(src_dur, 3), round(t, 3), round(d, 3),
                          round(speed, 3), round(sh.score, 3),
                          zoom=rnd.choice(list(ZOOMS)) if src.kind == "image" else ""))
        t += d
    total = t

    plan = {"output": args.output, "size": f"{W}x{H}", "fps": args.fps, "duration": round(total, 3),
            "tempo": round(tempo, 2) if tempo else None, "clips": [asdict(c) for c in clips]}
    plan_path = os.path.splitext(args.output)[0] + ".plan.json"
    with open(plan_path, "w", encoding="utf-8") as f:
        json.dump(plan, f, ensure_ascii=False, indent=2)
    log(f"剪輯清單：{len(clips)} 刀，共 {total:.1f}s → {plan_path}")
    if args.plan_only:
        return

    # ---- 算圖 ----
    keep = args.keep_audio if args.keep_audio is not None else (0.0 if args.music else 1.0)
    tmp = tempfile.mkdtemp(prefix="autocut_")
    try:
        parts = []
        frame_pos = 0
        for i, c in enumerate(clips):
            end_frame = round((c.out_start + c.out_dur) * args.fps)
            nframes = max(1, end_frame - frame_pos)
            frame_pos = end_frame
            log(f"[算圖 {i + 1}/{len(clips)}] {os.path.basename(c.path)} @ {c.src_start:.1f}s "
                f"長 {c.out_dur:.2f}s" + (f"（慢動作 {c.speed:.2f}x）" if c.speed < 0.999 else ""))
            src_has_audio = next(s.has_audio for s in sources if s.path == c.path)
            parts.append(render_clip(c, i, nframes, tmp, args, W, H, src_has_audio and keep > 0,
                                     first=(i == 0), last=(i == len(clips) - 1)))
        lst = os.path.join(tmp, "list.txt")
        with open(lst, "w") as f:
            for p in parts:
                f.write(f"file '{p}'\n")
        joined = os.path.join(tmp, "joined.mkv")
        run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", joined])

        dur = frame_pos / args.fps
        if args.music:
            fo = min(args.fade_out + 0.5, dur)
            fc = (f"[0:a]volume={keep}[a0];"
                  f"[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:{dur:.3f},"
                  f"afade=t=in:st=0:d=0.05,afade=t=out:st={dur - fo:.3f}:d={fo:.3f},volume={args.music_volume}[a1];"
                  f"[a0][a1]amix=inputs=2:duration=first:normalize=0,"
                  f"loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]")
            cmd = ["ffmpeg", "-y", "-v", "error", "-i", joined,
                   "-ss", f"{args.music_start:.3f}", "-i", args.music,
                   "-filter_complex", fc, "-map", "0:v", "-map", "[a]"]
        else:
            cmd = ["ffmpeg", "-y", "-v", "error", "-i", joined,
                   "-af", f"volume={keep},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000",
                   "-map", "0:v", "-map", "0:a"]
        cmd += ["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", f"{dur:.3f}",
                "-movflags", "+faststart", args.output]
        log("混音、輸出中…")
        run(cmd)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    log(f"完成：{args.output}（{W}x{H}，{dur:.1f}s，{len(clips)} 刀，無字幕）")


if __name__ == "__main__":
    main()
