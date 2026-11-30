# ascii-sakura

櫻花林河道與櫻吹雪，以 ASCII 字元畫在 Canvas 上。零 runtime 依賴、TypeScript 撰寫。

> 靈感來自 [stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks)（MIT）。本專案為自行實作，並以 AI 協作開發（Claude Code）逐階段完成。

## 快速開始

```bash
npm install
npm run dev
```

網址參數：
- `?debug` — 顯示 FPS、網格尺寸、烘焙時間、各圖層格數
- `?view=layers` — 以純色顯示每格所屬圖層（檢查構圖用）
- `?seed=N` — 換一組隨機種子

## 開發階段

| 階段 | 內容 | 狀態 |
|---|---|---|
| 1 | 字元網格、固定步長主迴圈、debug overlay | ✅ |
| 2 | 靜態構圖：一點透視河道、櫻花樹冠、草地、小路 | ✅ |
| 3 | 光影：樹冠明暗、斑駁樹影、水面倒影 | ⏳ |
| 4 | 花瓣三層景深，從樹冠釋放 | ⏳ |
| 5 | 陣風櫻吹雪、樹冠擺動、滑鼠吹風 | ⏳ |
| 6 | 花筏、漣漪、路面堆積 | ⏳ |
| 7 | 夜櫻 / 淺色主題、blueprint 展示 | ⏳ |

![stage 2](docs/stage2.png)

<!-- 每階段完成後在這裡放 GIF -->

## 架構

- **Grid**：所有東西對齊字元網格，一格一字元。
- **Scene**：一點透視投影，把每格分類到圖層並記錄深度；樹冠花團用世界座標 fBm 產生。
- **Engine**：固定步長 1/60 s 模擬，渲染頻率與模擬解耦。
- **Renderer**：依亮度選字元（`RAMP`），依 alpha 分桶批次繪製。

## AI 協作紀錄

開發規則寫在 [`CLAUDE.md`](./CLAUDE.md)。每階段記錄：我給的設計決策、AI 產出、我修正的地方。

- **Stage 1**：定義網格與主迴圈架構；AI 產出骨架與測試。
- **Stage 2**：我修正了方向——從「單純花瓣」改為「櫻花林河道場景」，並提供參考照片、選定橫式構圖；AI 拆解圖層、實作透視投影，經多輪截圖調整樹冠密度與高度（樹冠底部原本貼齊地平線成一直線，降低後才呈現斜垂感）。

## License

MIT
