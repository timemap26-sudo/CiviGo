# CiviGo 🇺🇸 美國公民考試練習

練習 **2025 新版美國公民入籍考試（Civics Test）** 的網頁 App，會用英文**念題目**給你聽，附繁體中文翻譯。手機、電腦都能用，可以加到主畫面離線使用。

## 功能

- **128 題完整題庫**：USCIS 2025 版（M-1778, 09/25），適用 2025/10/20 之後送件的 N-400
- **會念題目**：用瀏覽器內建語音（Web Speech API）念題目與答案，可調語速、選聲音、慢速重念，也可以加念中文
- **📖 逐題練習**：念題目 → 顯示答案 → 自己評分，可依章節篩選、隨機順序
- **🎤 模擬面試**：隨機 20 題，答對 12 題即通過、答錯 9 題即結束，跟真的面試規則一樣
- **🎙️ 用說的回答**（Chrome / Edge / Safari）：對著麥克風用英文回答，自動比對答案
- **🎧 聽力播放**：自動念題目 → 停頓讓你作答 → 念答案 → 下一題，適合通勤
- **🔁 錯題複習**：自動記錄答錯的題目，加上 ⭐ 收藏的題目
- **你所在州的題目**（州長、參議員、眾議員、州首府）可以填入自己的答案，App 會念給你聽
- 練習紀錄存在這台裝置上（localStorage），不需註冊

## 使用

不需要安裝或編譯，直接開 `index.html` 即可；要用離線功能和麥克風，請用 http 伺服器開：

```bash
python3 -m http.server 8000
```

然後打開 <http://localhost:8000>。

推到 `main` 後會由 GitHub Actions 自動部署到 GitHub Pages（第一次需要到 repo 的 **Settings → Pages → Source** 選 **GitHub Actions**）。

## 注意

- 總統、副總統、眾議院議長、首席大法官等答案會隨選舉或任命改變。App 內的答案更新於 2026 年 11 月，面試前請到 [uscis.gov/citizenship/testupdates](https://www.uscis.gov/citizenship/testupdates) 確認。
- 題庫內容依 USCIS 官方題目整理，若有出入請以 [USCIS 官方 PDF](https://www.uscis.gov/citizenship/find-study-materials-and-resources/study-for-the-test) 為準。中文翻譯僅供參考，面試時須用英文回答。

## 檔案

| 檔案 | 說明 |
| --- | --- |
| `index.html` / `styles.css` / `app.js` | App 介面與邏輯 |
| `data.js` | 128 題題目、答案、中文翻譯 |
| `sw.js` / `manifest.webmanifest` / `icon.svg` | PWA（離線、加到主畫面） |
