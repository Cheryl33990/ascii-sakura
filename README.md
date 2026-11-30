# ascii-sakura

櫻花以 ASCII 字元的形式在 Canvas 上飄落。零 runtime 依賴、TypeScript 撰寫。

> 靈感來自 [stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks)（MIT）。本專案為自行實作，並以 AI 協作開發（Claude Code）逐階段完成。

## 快速開始

```bash
npm install
npm run dev
```

網址參數：
- `?debug` — 顯示 FPS、網格尺寸
- `?theme=day` — 白天主題（預設 night）

## 開發階段

| 階段 | 內容 | 狀態 |
|---|---|---|
| 1 | 字元網格、固定步長主迴圈、環境閃爍、debug overlay | ✅ |
| 2 | 花瓣粒子（重力、阻力、擺盪） | ⏳ |
| 3 | 風場 + 滑鼠吹風 | ⏳ |
| 4 | 花瓣翻面字元切換 | ⏳ |
| 5 | 落地堆積與揚起 | ⏳ |
| 6 | 櫻花樹 + 日夜主題 | ⏳ |

<!-- 每階段完成後在這裡放 GIF -->

## 架構

- **Grid**：所有東西對齊字元網格，一格一字元。
- **Engine**：固定步長 1/60 s 模擬，渲染頻率與模擬解耦。
- **Renderer**：依亮度選字元（`RAMP`），依 alpha 分桶批次繪製。

## AI 協作紀錄

開發規則寫在 [`CLAUDE.md`](./CLAUDE.md)。每階段記錄：我給的設計決策、AI 產出、我修正的地方。

- **Stage 1**：定義網格與主迴圈架構；AI 產出骨架與測試。

## License

MIT
