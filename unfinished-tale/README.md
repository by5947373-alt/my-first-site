# 《未竟之書》3D VR 展廳

- 展覽內容都在 `works.js`：章節、作品圖片、創作說明。牆面小卡與點選後的說明讀同一份文字。
- 新增作品：圖片放進 `assets/works/`，在 `works` 加一筆並填 `chapter`（第幾章，同檔名前的 01、02…）與 `no`（該章第幾幅）。每章四幅，還沒有作品的位置會掛「尚未寫下」的空框。
- 本機預覽：在專案根目錄執行 `npm start`，開啟 `http://localhost:8080/unfinished-tale/`。也可以把整個資料夾放到任何靜態空間。
- VR：需以 HTTPS 開啟，用 Meta Quest 等頭戴裝置的瀏覽器進入後選「以 VR 進入」。
- 大量改字後可重跑 `tools/subset-fonts.py` 縮小字型下載量（非必要）。
