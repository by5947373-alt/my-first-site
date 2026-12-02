#!/usr/bin/env bash
# 產生一組測試素材（不需要真的影片）：幾段影片、一張照片、一首 120 BPM 的節拍音樂
set -euo pipefail
OUT="${1:-test_media}"
mkdir -p "$OUT"
q=(-v error -y)

# 1. 有動態、有色彩、帶現場聲音（品質好）
ffmpeg "${q[@]}" -f lavfi -i testsrc2=size=1280x720:rate=30:duration=12 \
  -f lavfi -i "sine=frequency=440:duration=12" -shortest -c:v libx264 -c:a aac "$OUT/01_colorful.mp4"
# 2. 碎形放大（動態大、色彩強）
ffmpeg "${q[@]}" -f lavfi -i mandelbrot=size=1280x720:rate=30 -t 10 -c:v libx264 "$OUT/02_mandelbrot.mp4"
# 3. 太暗的畫面（應該被扣分）
ffmpeg "${q[@]}" -f lavfi -i testsrc2=size=1280x720:rate=30:duration=8 -vf "eq=brightness=-0.85" \
  -c:v libx264 "$OUT/03_dark.mp4"
# 4. 很糊的畫面（應該被扣分）
ffmpeg "${q[@]}" -f lavfi -i testsrc2=size=1280x720:rate=30:duration=8 -vf "boxblur=20:3" \
  -c:v libx264 "$OUT/04_blurry.mp4"
# 5. 有多個鏡頭切換的直式影片
ffmpeg "${q[@]}" -f lavfi -i "smptebars=size=720x1280:rate=30:duration=4" \
  -f lavfi -i "cellauto=size=720x1280:rate=30:rule=110" \
  -f lavfi -i "life=size=720x1280:rate=30:mold=10:ratio=0.3" \
  -filter_complex "[1]trim=0:4,setpts=PTS-STARTPTS,format=yuv420p[b];[2]trim=0:4,setpts=PTS-STARTPTS,format=yuv420p[c];[0]format=yuv420p[a];[a][b][c]concat=n=3:v=1[v]" \
  -map "[v]" -c:v libx264 "$OUT/05_vertical_scenes.mp4"
# 6. 一張照片
ffmpeg "${q[@]}" -f lavfi -i "gradients=size=1600x1200:n=5:seed=3" -frames:v 1 "$OUT/06_photo.jpg"
# 7. 120 BPM 的節拍音樂（大鼓 + 和弦），40 秒，前面留 0.3 秒空白
ffmpeg "${q[@]}" -f lavfi -i \
  "aevalsrc='if(lt(t,0.3),0, 0.9*sin(2*PI*(60+120*exp(-30*mod(t-0.3,0.5)))*mod(t-0.3,0.5))*exp(-12*mod(t-0.3,0.5)) + 0.08*sin(2*PI*220*t)+0.06*sin(2*PI*277*t)+0.05*sin(2*PI*330*t))':s=44100:d=40" \
  -c:a libmp3lame -b:a 192k "$OUT/music_120bpm.mp3"
echo "測試素材已產生在 $OUT/"
