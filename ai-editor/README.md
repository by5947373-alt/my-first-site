# AI 自動剪輯：素材自動成片（不上字幕）

把一堆影片和照片放進資料夾，再給一首背景音樂，程式會自動：

1. **分析每一格畫面**：清晰度、色彩、動態、曝光、現場聲音大小
2. **偵測鏡頭切換**，在每個鏡頭裡挑出最精彩的片段；太暗、失焦、手震的片段會被扣分
3. **偵測音樂節拍（BPM）**，讓每一刀都剪在拍點上；開頭和結尾的鏡頭會長一點
4. **排列鏡頭**：依拍攝時間，或依精彩程度
5. **統一畫面**：統一比例（16:9、9:16、1:1）、輕微調色；照片會加上緩慢推拉的運鏡
6. **混音輸出**：音量標準化、開頭淡入、結尾淡出。**不會加任何字幕或文字**

## 需要安裝

- Python 3.9 以上，加上 `numpy`（`pip install numpy`）
- [ffmpeg](https://ffmpeg.org/download.html)（Mac 可以用 `brew install ffmpeg` 安裝）

## 最簡單的用法

```bash
python3 autocut.py 我的素材資料夾 --music 音樂.mp3 -o 成片.mp4
```

## 常用參數

| 參數 | 說明 |
|---|---|
| `--music 檔案` | 背景音樂；有給的話會跟著節拍剪 |
| `--duration 30` | 成片長度（秒），預設 60 秒，或是音樂的長度 |
| `--aspect 9:16` | 畫面比例，用於短影音、Reels；也可以用 `16:9`、`1:1`、`4:5` |
| `--fit blur` | 橫式素材放進直式畫面時，用模糊背景補滿，不裁切 |
| `--pace fast` | 剪接節奏：`fast`（約 1 秒一刀）、`medium`、`slow`（約 3 秒一刀） |
| `--order score` | 排列方式：`chrono` 依拍攝時間、`score` 精彩的放前面、`build` 由平靜堆到高潮、`random` 隨機 |
| `--hook` | 把最精彩的一刀放在開頭當鉤子 |
| `--keep-audio 0.3` | 保留現場原音的音量（0 到 1）；有音樂時預設是 0 |
| `--music-start 15` | 音樂從第 15 秒開始用，可以跳過前奏 |
| `--preview` | 先輸出 360p 的快速預覽版 |
| `--plan-only` | 只產生剪輯清單（`.plan.json`），不輸出影片 |
| `--seed 3` | 換一個數字，會得到不同的照片運鏡和隨機排序 |

## 範例

```bash
# 旅遊 Vlog 混剪，橫式，60 秒，依拍攝順序
python3 autocut.py ~/Videos/japan --music bgm.mp3 -o japan.mp4

# 短影音：直式、30 秒、快節奏、精彩畫面開場
python3 autocut.py ~/Videos/japan --music bgm.mp3 --aspect 9:16 --fit blur --pace fast --hook --duration 30 -o japan_reel.mp4

# 先看預覽，滿意了再輸出正式版
python3 autocut.py ~/Videos/japan --music bgm.mp3 --preview -o preview.mp4
```

## 自己測試

沒有素材的話，可以先產生一組測試用的影片和 120 BPM 的節拍音樂：

```bash
bash make_test_media.sh test_media
python3 autocut.py test_media --music test_media/music_120bpm.mp3 --duration 20 --preview -o test.mp4
```

## 運作原理（簡要）

- 「AI」的部分是電腦視覺和音訊分析，不需要網路或 API 金鑰，全部在本機執行
- 精彩度分數 = 清晰度 × 35% + 色彩 × 20% + 動態 × 30% + 現場音量 × 12%，再乘上曝光和清晰度的品質係數，並扣掉手震分數
- 節拍偵測用頻譜變化（spectral flux）計算 onset，以自相關估計速度，再用動態規劃追蹤每一拍
- 片段長度不夠填滿一個節拍時，會自動用 0.5 到 1 倍的慢動作補齊（可以用 `--no-slowmo` 關閉）
