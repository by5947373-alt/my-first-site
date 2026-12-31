# 《未竟之書》3D VR 展廳

- 平面為十字形：中央大廳是序章的巨書，四個主題各占一翼（自入口右手邊起順時針為第一到第四章），第四翼盡頭是終章。
- 展覽內容都在 `works.js`：章節、作品圖片、創作說明。牆面小卡與點選後的說明讀同一份文字。
- 新增作品：圖片放進 `assets/works/`，在 `works` 加一筆並填編號 `no`。依編號排序、每章四幅（01–04 第一章，依此類推），還沒有作品的編號會掛「尚未寫下」的空框。
- 本機預覽：在專案根目錄執行 `npm start`，開啟 `http://localhost:8080/unfinished-tale/`。也可以把整個資料夾放到任何靜態空間。
- VR：需以 HTTPS 開啟，用 Meta Quest 等頭戴裝置的瀏覽器進入後選「以 VR 進入」。
- 大量改字後可重跑 `tools/subset-fonts.py` 縮小字型下載量（非必要）。

## 功能與對應檔案

- `js/stage.js`：六種氛圍（`MOODS`）、自動玻璃門、懸吊海報、導言台、影片銀幕。
- `js/ui.js`：開場短片、形象影片、上方工具列、語音與視角面板、主題簡介、目錄搜尋、雙搖桿。
- `js/audio.js`、`js/script.js`：背景音樂、語音導覽與講稿。改過 `works.js` 的文字後一定要重跑 `tools/make-voice.py`（只重錄有變動的段落），再用 `tools/check-voice.py` 檢查，錄音和文字一起上線；只換沒有錄音的作品時，會自動改用裝置朗讀。
- `js/studio.js`、`js/segment.js`：我的人物、去背、合照。照片只在觀眾的裝置上處理。模型為 MediaPipe Selfie Segmenter（Apache-2.0），由 `tools/pack-segmenter.py` 轉檔。
- 展覽專書：`node tools/booklet.mjs 輸出.pdf`，上傳後把連結填進 `works.js` 的 `booklet`。
- 分享捷徑：網址後加 `#work-05`、`#chapter-2`、`#book`、`#finale` 可直接到該處。
- 語音由 Qwen3-TTS VoiceDesign（Apache-2.0）合成；`assets/media/score.mp3` 為本展原創配樂。
