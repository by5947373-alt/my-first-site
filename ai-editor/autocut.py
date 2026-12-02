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
    motion_n: np.ndarray = field(default=None, repr=False)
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
        s.motion_n = mo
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
    beats = list(np.array(beats[::-1]) * hop / sr)
    per = period * hop / sr
    while beats and beats[0] - per >= 0:   # 往前補齊開頭的拍點
        beats.insert(0, beats[0] - per)
    return tempo, np.array(beats)


# ----------------------------------------------------------------------------
# 剪輯規劃
# ----------------------------------------------------------------------------
@dataclass
class Shot:
    src: int
    start: float        # 來源起點（秒）
    avail: float        # 可用長度（秒）
    score: float
    motion: float = 0.0


@dataclass
class Slot:
    role: str           # intro | body | flurry | outro
    beats: float        # 長度（拍）
    start: float = 0.0  # 成片時間（秒）
    dur: float = 0.0
    trans: str = "cut"  # 進入這一刀的轉場
    tdur: float = 0.0
    fx: str = ""        # pushin | punch | neg


@dataclass
class Clip:
    path: str
    kind: str
    role: str
    src_start: float
    src_dur: float
    out_start: float
    out_dur: float
    speed: float        # <1 表示慢動作
    score: float
    trans: str
    tdur: float
    fx: str
    zoom: str = ""


XFADES = ["diagtl", "diagbr", "wipeleft", "slideleft", "zoomin", "hblur", "fadewhite", "circleopen", "pixelize"]


def candidate_shots(sources: list[Source], win: float, min_len: float) -> list[Shot]:
    """每個鏡頭切成數段候選，每段記下最精彩的位置。"""
    shots = []
    w = max(1, int(round(win * ANALYSIS_FPS)))
    wmin = max(1, int(round(min_len * ANALYSIS_FPS)))
    chunk = max(2 * w, 4 * ANALYSIS_FPS)
    for si, s in enumerate(sources):
        if s.kind == "image":
            shots.append(Shot(si, 0.0, 1e9, 0.55, 0.0))
            continue
        for a, b in s.scenes:
            for ca in range(a, b, chunk):
                cb = min(b, ca + chunk)
                if cb - ca < wmin:
                    continue
                ww = min(w, cb - ca)
                cs = np.concatenate([[0], np.cumsum(s.score[ca:cb])])
                means = (cs[ww:] - cs[:-ww]) / ww
                i = int(np.argmax(means))
                st = ca / ANALYSIS_FPS
                avail = min((cb - ca) / ANALYSIS_FPS, s.duration - st)
                mot = float(np.mean(s.motion_n[ca + i:ca + i + ww]))
                shots.append(Shot(si, st, avail, float(means[i]), mot))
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
    return max(0.0, min(shot.start + i / ANALYSIS_FPS, src.duration - dur))


def beat_time(beats: np.ndarray, b: float) -> float:
    i = int(math.floor(b))
    if i >= len(beats) - 1:
        per = float(np.median(np.diff(beats[-9:]))) if len(beats) > 1 else 0.6
        return float(beats[-1] + (b - (len(beats) - 1)) * per)
    return float(beats[i] + (b - i) * (beats[i + 1] - beats[i]))


def fill(total: int, nb: int, rnd: random.Random, long_p: float) -> list[int]:
    out, rem = [], total
    while rem > 0:
        ln = 2 * nb if rnd.random() < long_p else nb
        ln = min(ln, rem)
        if 0 < rem - ln < max(1, nb // 2):
            ln = rem
        out.append(ln)
        rem -= ln
    return out


def plan_slots(args, beats: np.ndarray, period: float, rnd: random.Random) -> list[Slot]:
    target = {"fast": 0.9, "medium": 1.7, "slow": 3.0}[args.pace]
    nb = min([1, 2, 4, 8], key=lambda c: abs(c * period - target))
    B = max(2 * nb, int(np.searchsorted(beats, args.duration + 1e-6)) - 1)
    slots: list[Slot] = []

    if args.style == "montage":
        intro = min(2 * nb, B)
        slots.append(Slot("intro", intro))
        rest = B - intro
        if rest > 0:
            body = fill(rest, nb, rnd, 0.0)
            if len(body) >= 2 and body[-1] < 2 * nb:
                body[-2] += body.pop()
            for ln in body[:-1]:
                slots.append(Slot("body", ln))
            slots.append(Slot("outro", body[-1]))
    else:
        intro_len = int(min(max(2 * nb, round(0.07 * B / nb) * nb), 4 * nb))
        outro_len = max(intro_len, 4)
        n_intro = 2
        flur_unit = 0.5 if 0.5 * period >= 0.22 else 1.0
        flur_beats = 4
        body = B - n_intro * intro_len - outro_len
        if body < 4 * nb:
            n_intro, body = 1, B - intro_len - outro_len
        if body < 2 * nb:
            n_intro, intro_len, outro_len = 1, max(1, B // 4), max(1, B // 4)
            body = B - intro_len - outro_len
        n_flur = 0
        if body >= 6 * nb + flur_beats:
            n_flur = 1
        if B >= 100 and body >= 16 * nb + 2 * flur_beats:
            n_flur = 2
        body -= n_flur * flur_beats

        for _ in range(n_intro):
            slots.append(Slot("intro", intro_len))
        parts = [body] if n_flur < 2 else [body // 2, body - body // 2]
        for pi, part in enumerate(parts):
            for ln in fill(part, nb, rnd, 0.35):
                slots.append(Slot("body", ln))
            if pi < n_flur:
                for _ in range(int(flur_beats / flur_unit)):
                    slots.append(Slot("flurry", flur_unit))
        if n_flur == 1 and len(parts) == 1:
            pass
        slots.append(Slot("outro", outro_len))

    pos = 0.0
    for s in slots:
        s.start = beat_time(beats, pos)
        s.dur = beat_time(beats, pos + s.beats) - s.start
        pos += s.beats
    shift = slots[0].start
    for s in slots:
        s.start -= shift

    # 轉場與特效
    if args.style == "promo":
        prev = None
        flur_idx = [i for i, s in enumerate(slots) if s.role == "flurry"]
        neg = set(rnd.sample(flur_idx, min(2, len(flur_idx)))) if flur_idx else set()
        for i, s in enumerate(slots):
            if s.role == "intro":
                s.fx = "pushin"
                if i > 0:
                    s.trans, s.tdur = "fade", 0.8
            elif s.role == "outro":
                s.fx = "pushin"
                s.trans, s.tdur = "fadewhite", 0.5
            elif s.role == "flurry":
                s.fx = "neg" if i in neg else ""
            else:  # body
                if prev in ("intro", "flurry"):
                    s.trans, s.tdur = ("fadewhite", 0.3) if prev == "intro" else ("cut", 0.0)
                    s.fx = "punch" if prev == "flurry" else ""
                else:
                    r = rnd.random()
                    if r < 0.5:
                        pass
                    elif r < 0.65:
                        s.fx = "punch"
                    else:
                        s.trans, s.tdur = rnd.choice(XFADES), 0.3
            if s.tdur > 0 and i > 0:
                s.tdur = min(s.tdur, 0.45 * slots[i - 1].dur, 0.45 * s.dur)
            prev = s.role
    return slots


def assign(slots: list[Slot], shots: list[Shot], sources: list[Source], args, rnd: random.Random):
    """決定每一刀用哪個片段。回傳 [(slot, shot, 指定起點或 None)]"""
    main = [s for s in slots if s.role != "flurry"]
    k = len(main)
    is_img = lambda sh: sources[sh.src].kind == "image"
    ranked = sorted(shots, key=lambda x: -x.score)
    floor = 0.35 * ranked[0].score
    good = [s for s in ranked if s.score >= floor]
    if len(good) >= k:
        ranked = good
    cap = max(2, math.ceil(k / max(1, len(sources)) * 2))
    used, picked = {}, []
    for sh in ranked:
        if len(picked) >= k:
            break
        if used.get(sh.src, 0) >= cap:
            continue
        picked.append(sh)
        used[sh.src] = used.get(sh.src, 0) + 1
    for sh in ranked:
        if len(picked) >= k:
            break
        if sh not in picked:
            picked.append(sh)
    reuse = []
    while len(picked) + len(reuse) < k:   # 素材不夠：重複使用好的片段（換不同位置）
        reuse.append(ranked[len(reuse) % len(ranked)])

    fits = lambda sh, d: is_img(sh) or sh.avail * 2 >= d
    pool = picked[:]
    chrono = lambda x: (sources[x.src].ctime, sources[x.src].path, x.start)

    def take(cands, key):
        sh = min(cands, key=key)
        pool.remove(sh)
        return sh

    outro_s = [s for s in main if s.role == "outro"]
    intro_s = [s for s in main if s.role == "intro"]
    body_s = [s for s in main if s.role == "body"]
    hero = None
    if outro_s and pool:
        c = [x for x in pool if fits(x, outro_s[0].dur)] or pool
        hero = take(c, key=lambda x: -(x.score - 0.4 * x.motion + (0.15 if is_img(x) else 0)))
    intro = []
    if args.hook and pool:
        intro.append(take(pool, key=lambda x: -x.score))
    if args.style == "promo":
        med = float(np.median([x.score for x in pool])) if pool else 0
        while len(intro) < len(intro_s) and pool:
            c = [x for x in pool if fits(x, intro_s[0].dur) and x.score >= med] or pool
            intro.append(take(c, key=lambda x: x.motion))
        h = 1 if args.hook and intro else 0
        intro[h:] = sorted(intro[h:], key=chrono)
    else:
        while len(intro) < len(intro_s) and pool:
            intro.append(take(pool, key=chrono) if args.order == "chrono" else take(pool, key=lambda x: -x.score))

    body = pool + reuse
    if args.order == "chrono":
        body.sort(key=chrono)
    elif args.order == "score":
        body.sort(key=lambda x: -x.score)
    elif args.order == "build":
        body.sort(key=lambda x: x.score)
    else:
        rnd.shuffle(body)
    # 同一支影片不要連續出現
    for i in range(1, len(body)):
        if body[i].src == body[i - 1].src:
            for j in range(i + 1, len(body)):
                if body[j].src != body[i - 1].src:
                    body.insert(i, body.pop(j))
                    break
    # 長度不夠的片段跟後面的交換
    for i, s in enumerate(body_s[:len(body)]):
        if not fits(body[i], s.dur):
            for j in range(i + 1, len(body)):
                if fits(body[j], s.dur):
                    body[i], body[j] = body[j], body[i]
                    break

    fp = [x for x in shots if not is_img(x) and x.score >= floor] or [x for x in shots if not is_img(x)] or shots
    flur_pool = sorted(fp, key=lambda x: -(x.score + 0.5 * x.motion))
    order = {"intro": iter(intro), "body": iter(body), "outro": iter([hero] if hero else [])}
    reused = set(id(x) for x in reuse)
    out, fi = [], 0
    for s in slots:
        if s.role == "flurry":
            sh = flur_pool[fi % len(flur_pool)]
            fi += 1
            st = sh.start + rnd.random() * max(0.0, sh.avail - s.dur - 0.5)
            out.append((s, sh, st))
            continue
        sh = next(order[s.role], None)
        if sh is None:
            continue
        st = None
        if id(sh) in reused and not is_img(sh):
            st = sh.start + rnd.random() * max(0.0, sh.avail - s.dur)
        out.append((s, sh, st))
    return out


# ----------------------------------------------------------------------------
# 算圖
# ----------------------------------------------------------------------------
LOOKS = {
    "natural": "eq=contrast=1.06:saturation=1.15:gamma=0.98",
    "cinematic": ("colorbalance=rs=-0.06:gs=-0.01:bs=0.07:rh=0.07:gh=0.02:bh=-0.07,"
                  "eq=contrast=1.12:saturation=0.9:gamma=0.96,vignette=angle=PI/5"),
    "none": "",
}


def fit_filter(W: int, H: int, mode: str) -> str:
    if mode == "blur":
        return (f"split[fa][fb];[fa]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
                f"boxblur=24:2,eq=brightness=-0.06[bg];"
                f"[fb]scale={W}:{H}:force_original_aspect_ratio=decrease[fg];"
                f"[bg][fg]overlay=(W-w)/2:(H-h)/2")
    return f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H}"


ZOOMS = {
    "in":    ("1+0.15*on/{n}", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"),
    "out":   ("1.15-0.15*on/{n}", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"),
    "left":  ("1.12", "(iw-iw/zoom)*on/{n}", "ih/2-(ih/zoom/2)"),
    "right": ("1.12", "(iw-iw/zoom)*(1-on/{n})", "ih/2-(ih/zoom/2)"),
}


def render_clip(c: Clip, idx: int, nframes: int, tail: int, tmp: str, args, W: int, H: int,
                use_audio: bool, first: bool, last: bool) -> str:
    fps = args.fps
    dur = nframes / fps
    alldur = (nframes + tail) / fps
    out = os.path.join(tmp, f"clip_{idx:04d}.mkv")

    if c.kind == "image":
        n = max(1, nframes + tail - 1)
        z, x, y = (e.format(n=n) for e in ZOOMS[c.zoom])
        base = (f"[0:v]scale={W * 2}:{H * 2}:force_original_aspect_ratio=increase,crop={W * 2}:{H * 2},"
                f"zoompan=z='{z}':x='{x}':y='{y}':d=1:s={W}x{H}:fps={fps}")
        inputs = ["-loop", "1", "-framerate", str(fps), "-t", f"{alldur + 1:.3f}", "-i", c.path]
    else:
        sp = f"setpts={1 / c.speed:.5f}*(PTS-STARTPTS)" if c.speed < 0.999 else "setpts=PTS-STARTPTS"
        base = f"[0:v]{sp},fps={fps},{fit_filter(W, H, args.fit)}"
        if c.fx == "pushin":
            base += f",scale=w='trunc({W}*(1+0.08*t/{alldur:.3f})/2)*2':h=-2:eval=frame,crop={W}:{H}"
        elif c.fx == "punch":
            base += f",scale=w='trunc({W}*(1+0.18*pow(max(0,1-t/0.3),2))/2)*2':h=-2:eval=frame,crop={W}:{H}"
        inputs = ["-ss", f"{c.src_start:.3f}", "-t", f"{c.src_dur + 0.5:.3f}", "-i", c.path]

    post = []
    look = LOOKS[args.look]
    if look:
        post.append(look)
    if c.role == "intro" and args.style == "promo":
        post.append("eq=brightness=-0.04:saturation=0.85")
    if c.fx == "neg":
        post.append("negate=enable='lt(t,0.07)'")
    post += ["setsar=1", "format=yuv420p"]
    graph = base + "," + ",".join(post)

    if last and args.logo:
        inputs += ["-loop", "1", "-i", args.logo]
        lw = int(W * (0.32 if args.logo_pos == "center" else 0.16)) // 2 * 2
        pos = "(W-w)/2:(H-h)/2" if args.logo_pos == "center" else f"W-w-{W // 30}:H-h-{H // 20}"
        graph += (f"[b];[1:v]scale={lw}:-1,format=rgba,fade=in:st={min(0.6, dur / 3):.2f}:d=0.8:alpha=1[lg];"
                  f"[b][lg]overlay={pos}:shortest=1")
    fades = []
    if first:
        fades.append(f"fade=in:st=0:d={min(0.8 if args.style == 'promo' else 0.4, dur / 2):.3f}")
    if last:
        fd = min(args.fade_out, dur)
        fades.append(f"fade=out:st={dur - fd:.3f}:d={fd:.3f}")
    fades.append("tpad=stop_mode=clone:stop_duration=5")
    vf = graph + "," + ",".join(fades) + "[v]"

    if use_audio:
        tempo = f"atempo={c.speed:.5f}," if c.speed < 0.999 else ""
        af = (f"[0:a]{tempo}aresample=48000,aformat=channel_layouts=stereo,"
              f"apad,atrim=0:{dur:.4f},asetpts=PTS-STARTPTS[a]")
    else:
        af = f"anullsrc=r=48000:cl=stereo,atrim=0:{dur:.4f}[a]"
    cmd = ["ffmpeg", "-y", "-v", "error", *inputs,
           "-filter_complex", f"{vf};{af}", "-map", "[v]", "-map", "[a]",
           "-frames:v", str(nframes + tail), "-r", str(fps),
           "-c:v", "libx264", "-preset", "veryfast", "-crf", str(max(10, args.crf - 4)), "-pix_fmt", "yuv420p",
           "-c:a", "pcm_s16le", out]
    run(cmd)
    return out


def assemble(parts: list[str], clips: list[Clip], frames: list[tuple[int, int, int]], args, keep: float,
             out_path: str) -> float:
    fps = args.fps
    n = len(parts)
    total = frames[-1][0] + frames[-1][1]
    dur = total / fps
    inputs = []
    for p in parts:
        inputs += ["-i", p]
    fc = []
    for i in range(n):
        fc.append(f"[{i}:v]settb=AVTB,setpts=PTS-STARTPTS[v{i}]")
        fc.append(f"[{i}:a]asetpts=PTS-STARTPTS[a{i}]")
    cur = "v0"
    for i in range(1, n):
        start_f = frames[i][0]
        tail_prev = frames[i - 1][2]
        nxt = f"x{i}"
        if tail_prev > 0:
            fc.append(f"[{cur}][v{i}]xfade=transition={clips[i].trans}:duration={tail_prev / fps:.4f}:"
                      f"offset={start_f / fps:.4f}[{nxt}]")
        else:
            fc.append(f"[{cur}][v{i}]concat=n=2:v=1:a=0[{nxt}]")
        cur = nxt
    fc.append("".join(f"[a{i}]" for i in range(n)) + f"concat=n={n}:v=0:a=1[ac]")
    if args.music:
        fo = min(args.fade_out + 0.5, dur)
        fc.append(f"[ac]volume={keep}[a0m]")
        fc.append(f"[{n}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:{dur:.3f},"
                  f"afade=t=in:st=0:d=0.05,afade=t=out:st={dur - fo:.3f}:d={fo:.3f},volume={args.music_volume}[a1m]")
        fc.append("[a0m][a1m]amix=inputs=2:duration=first:normalize=0,"
                  "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]")
        inputs += ["-ss", f"{args.music_start:.3f}", "-i", args.music]
    else:
        fc.append(f"[ac]volume={keep},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]")
    script = os.path.join(os.path.dirname(parts[0]), "graph.txt")
    with open(script, "w") as f:
        f.write(";\n".join(fc))
    cmd = ["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex_script", script,
           "-map", f"[{cur}]", "-map", "[aout]", "-frames:v", str(total), "-r", str(fps),
           "-c:v", "libx264", "-preset", args.preset, "-crf", str(args.crf), "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "192k", "-t", f"{dur:.3f}", "-movflags", "+faststart", out_path]
    run(cmd)
    return dur


# ----------------------------------------------------------------------------
# 主程式
# ----------------------------------------------------------------------------
def main() -> None:
    ap = argparse.ArgumentParser(description="素材自動成片：挑精彩片段、跟著音樂節拍剪、不上字幕")
    ap.add_argument("input", help="素材資料夾（影片、照片），或多個檔案用逗號隔開")
    ap.add_argument("-o", "--output", default="output.mp4", help="輸出檔名（預設 output.mp4）")
    ap.add_argument("--style", choices=["promo", "montage"], default="promo",
                    help="promo=宣傳片（慢開場、轉場、快切高潮、主視覺收尾）；montage=單純跟拍硬切")
    ap.add_argument("--music", help="背景音樂檔（mp3/wav/m4a…）；有給就會跟著節拍剪")
    ap.add_argument("--music-start", type=float, default=0.0, help="音樂從第幾秒開始用")
    ap.add_argument("--duration", type=float, default=None, help="成片長度（秒），預設 60 或音樂長度")
    ap.add_argument("--aspect", default="16:9", help="畫面比例：16:9、9:16、1:1、4:5")
    ap.add_argument("--height", type=int, default=1080, help="輸出畫質（短邊像素，1080 = 1920x1080）")
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--pace", choices=["fast", "medium", "slow"], default="medium", help="剪接節奏")
    ap.add_argument("--order", choices=["chrono", "score", "build", "random"], default="chrono",
                    help="中段排列：chrono=依拍攝時間、score=精彩優先、build=由弱到強、random")
    ap.add_argument("--hook", action="store_true", help="把最精彩的一刀放在最前面當開場")
    ap.add_argument("--look", choices=["cinematic", "natural", "none"], default=None,
                    help="調色：cinematic=電影感（暗部偏青、亮部偏暖、暗角）、natural=輕微提亮、none=不調")
    ap.add_argument("--logo", help="結尾要浮現的 Logo 圖檔（建議透明背景 PNG）")
    ap.add_argument("--logo-pos", choices=["center", "corner"], default="center")
    ap.add_argument("--fit", choices=["crop", "blur"], default="crop",
                    help="比例不合時：crop=裁切填滿、blur=模糊背景+完整畫面")
    ap.add_argument("--motion", type=float, default=0.30, help="偏好動態畫面的程度（0~0.6）")
    ap.add_argument("--scene-threshold", type=float, default=0.45, help="鏡頭切換偵測敏感度（越小越敏感）")
    ap.add_argument("--keep-audio", type=float, default=None,
                    help="原始現場聲音音量 0~1（有音樂預設 0、沒音樂預設 1）")
    ap.add_argument("--music-volume", type=float, default=1.0)
    ap.add_argument("--fade-out", type=float, default=1.0, help="結尾淡出秒數")
    ap.add_argument("--no-slowmo", dest="slowmo", action="store_false",
                    help="片段不夠長時不要用慢動作補")
    ap.add_argument("--preview", action="store_true", help="快速低畫質預覽")
    ap.add_argument("--plan-only", action="store_true", help="只輸出剪輯清單（JSON），不算圖")
    ap.add_argument("--seed", type=int, default=7, help="換個數字，轉場與排列會不一樣")
    ap.add_argument("--crf", type=int, default=18)
    ap.add_argument("--preset", default="medium")
    args = ap.parse_args()
    check_tools()
    if args.look is None:
        args.look = "cinematic" if args.style == "promo" else "natural"
    if args.logo and not os.path.isfile(args.logo):
        raise SystemExit(f"找不到 Logo 檔：{args.logo}")

    if args.preview:
        args.height, args.crf, args.preset = 360, 28, "veryfast"
    aw, ah = (float(x) for x in args.aspect.split(":"))
    short = args.height - args.height % 2
    if aw >= ah:
        H, W = short, int(round(short * aw / ah / 2)) * 2
    else:
        W, H = short, int(round(short * ah / aw / 2)) * 2

    # ---- 收集素材 ----
    if os.path.isdir(args.input):
        files = sorted(os.path.join(args.input, f) for f in os.listdir(args.input))
    else:
        files = [f.strip() for f in args.input.split(",")]
    skip = {os.path.abspath(x) for x in (args.music, args.logo) if x}
    sources: list[Source] = []
    for f in files:
        ext = os.path.splitext(f)[1].lower()
        if os.path.abspath(f) in skip or os.path.basename(f).startswith("."):
            continue
        if ext not in VIDEO_EXT | IMAGE_EXT:
            continue
        try:
            info = probe(f)
        except subprocess.CalledProcessError:
            log(f"略過（讀不到）：{f}")
            continue
        if not any(s.get("codec_type") == "video" for s in info.get("streams", [])):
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
    if not sources:
        raise SystemExit("沒有可用的素材")
    score_all(sources, args.motion)

    # ---- 音樂 ----
    beats, tempo, music_len = None, None, None
    if args.music:
        sr = 22050
        y = load_audio(args.music, sr, args.music_start)
        music_len = len(y) / sr
        try:
            tempo, beats = detect_beats(y, sr)
            offset = float(beats[0])           # 讓第一個拍點對齊成片的第 0 秒
            args.music_start += offset
            beats = beats - offset
            music_len -= offset
            log(f"音樂：{music_len:.1f}s，速度約 {60 / float(np.median(np.diff(beats))):.1f} BPM，{len(beats)} 個拍點")
        except ValueError as e:
            log(f"節拍偵測失敗（{e}），改用固定節奏")
            beats = None
    if args.duration is None:
        args.duration = min(60.0, music_len) if music_len else 60.0
    if music_len:
        args.duration = min(args.duration, music_len)
    if beats is None:   # 沒有音樂：用 100 BPM 的虛擬節拍
        beats = np.arange(0, args.duration + 60, 0.6)
    period = float(np.median(np.diff(beats)))

    rnd = random.Random(args.seed)
    slots = plan_slots(args, beats, period, rnd)
    body_d = [s.dur for s in slots if s.role == "body"] or [s.dur for s in slots]
    shots = candidate_shots(sources, max(body_d), min(body_d) * 0.5)
    if not shots:
        raise SystemExit("素材太短，找不到可用片段；試試 --pace fast")
    assignment = assign(slots, shots, sources, args, rnd)

    # ---- 組合剪輯清單 ----
    clips: list[Clip] = []
    for i, (s, sh, forced) in enumerate(assignment):
        src = sources[sh.src]
        nxt_t = assignment[i + 1][0].tdur if i + 1 < len(assignment) else 0.0
        need = s.dur + nxt_t
        speed = 1.0
        if src.kind == "video" and sh.avail < need and args.slowmo:
            speed = max(0.5, sh.avail / need)
        src_dur = need * speed
        start = forced if forced is not None else best_subwindow(src, sh, min(src_dur, sh.avail))
        if src.kind == "video":
            start = max(0.0, min(start, src.duration - min(src_dur, src.duration)))
        clips.append(Clip(src.path, src.kind, s.role, round(start, 3), round(src_dur, 3), round(s.start, 3),
                          round(s.dur, 3), round(speed, 3), round(sh.score, 3), s.trans, round(s.tdur, 3), s.fx,
                          zoom=rnd.choice(list(ZOOMS)) if src.kind == "image" else ""))
    # 依實際排到的鏡頭重新計算時間（素材不夠時可能少幾刀）
    t = 0.0
    for c in clips:
        c.out_start = round(t, 3)
        t += c.out_dur
    if clips:
        clips[0].trans, clips[0].tdur = "cut", 0.0
    total = t

    plan = {"output": args.output, "style": args.style, "size": f"{W}x{H}", "fps": args.fps,
            "duration": round(total, 3), "tempo": round(60 / period, 2) if args.music else None,
            "clips": [asdict(c) for c in clips]}
    plan_path = os.path.splitext(args.output)[0] + ".plan.json"
    with open(plan_path, "w", encoding="utf-8") as f:
        json.dump(plan, f, ensure_ascii=False, indent=2)
    roles = {r: sum(c.role == r for c in clips) for r in ("intro", "body", "flurry", "outro")}
    log(f"剪輯清單：{len(clips)} 刀（開場 {roles['intro']}、中段 {roles['body']}、快切 {roles['flurry']}、"
        f"結尾 {roles['outro']}），共 {total:.1f}s → {plan_path}")
    if args.plan_only:
        return

    # ---- 算圖 ----
    keep = args.keep_audio if args.keep_audio is not None else (0.0 if args.music else 1.0)
    fps = args.fps
    frames = []   # (起始格, 格數, 尾巴格數)
    for i, c in enumerate(clips):
        a = round(c.out_start * fps)
        b = round((c.out_start + c.out_dur) * fps)
        tail = round(clips[i + 1].tdur * fps) if i + 1 < len(clips) else 0
        frames.append((a, max(1, b - a), tail))
    has_audio = {s.path: s.has_audio for s in sources}
    tmp = tempfile.mkdtemp(prefix="autocut_")
    try:
        parts = []
        for i, c in enumerate(clips):
            a, n, tail = frames[i]
            label = {"intro": "開場", "body": "中段", "flurry": "快切", "outro": "結尾"}[c.role]
            extra = (f" 慢動作{c.speed:.2f}x" if c.speed < 0.999 else "") + (f" 轉場:{c.trans}" if c.tdur else "") \
                + (f" 特效:{c.fx}" if c.fx else "")
            log(f"[算圖 {i + 1}/{len(clips)}] {label} {os.path.basename(c.path)} @ {c.src_start:.1f}s "
                f"長 {c.out_dur:.2f}s{extra}")
            parts.append(render_clip(c, i, n, tail, tmp, args, W, H, has_audio[c.path] and keep > 0,
                                     first=(i == 0), last=(i == len(clips) - 1)))
        log("組合轉場、混音、輸出中…")
        dur = assemble(parts, clips, frames, args, keep, args.output)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    log(f"完成：{args.output}（{W}x{H}，{dur:.1f}s，{len(clips)} 刀，無字幕）")


if __name__ == "__main__":
    main()
