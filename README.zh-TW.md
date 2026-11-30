# ascii-sakura

[![CI](https://github.com/Cheryl33990/ascii-sakura/actions/workflows/ci.yml/badge.svg)](https://github.com/Cheryl33990/ascii-sakura/actions/workflows/ci.yml)

[English](README.md) | **繁體中文**

**▶ 線上展示：[cheryl33990.github.io/ascii-sakura](https://cheryl33990.github.io/ascii-sakura/)**（另有 [夜櫻](https://cheryl33990.github.io/ascii-sakura/night)、[紙張](https://cheryl33990.github.io/ascii-sakura/paper)、[藍圖](https://cheryl33990.github.io/ascii-sakura/blueprint)）

櫻花林河道的櫻吹雪，全部用 ASCII 字元畫在 Canvas 上。花瓣從樹冠飄落、被陣風捲起、落進河裡隨水漂走，也會在小路上慢慢堆積。

![夜櫻](docs/media/night.gif)

- **會動的場景**：花瓣分近、中、遠三層景深；陣風一來就是一場櫻吹雪，樹冠跟著擺動。
- **可以互動**：在畫面上拖曳就是吹風，被吹到的樹冠會落下一陣花瓣。
- **三種主題**：白天、夜櫻點燈、紙上墨色，按 `T` 即時切換。
- **藍圖模式**：從線稿開始，一層一層把場景上色完成。
- **手機也能看**：直立、橫向、平板和超寬螢幕都會依比例取景。
- **中英雙語**：頁面上的連結會跟隨瀏覽器語言顯示中文或英文。
- **無障礙**：尊重系統的「減少動態效果」設定（不起陣風、樹冠不擺動、花瓣變少，拖曳吹風照常），畫布也附有給螢幕閱讀器的文字描述。
- **零依賴**：TypeScript ＋ Canvas 2D，執行時不需要任何套件。

## 主題

| 白天 | 紙張 |
|---|---|
| ![白天](docs/media/day.gif) | ![紙張](docs/media/paper.gif) |

**藍圖逐層展示**：從藍圖線稿開始，依序畫上天空、水面、石岸、草地、小路、樹幹、樹冠，再加上光影、倒影，最後讓風與花瓣動起來。

![藍圖逐層展示](docs/media/blueprint.gif)

## 操作

| | 桌機 | 手機 |
|---|---|---|
| 吹風 | 滑鼠拖曳 | 手指拖曳 |
| 切換主題 | `T`，或右上角連結 | 右上角連結 |
| 藍圖展示 | `B`；播放中按空白鍵重播 | 右上角「藍圖」 |

每個主題都有自己的網址：`/`（白天）、`/night`（夜櫻）、`/paper`（紙張）、`/blueprint`（藍圖）。

## 快速開始

```bash
npm install
npm run dev        # 開發伺服器
npm run build      # 打包到 dist/，每個主題網址都會產生頁面
npm test           # 單元測試
```

開發用的網址參數：

| 參數 | 用途 |
|---|---|
| `?theme=day\|night\|paper` | 指定主題（可搭配 `/blueprint`） |
| `?debug` | 顯示 FPS、網格尺寸、烘焙時間、花瓣數量等 |
| `?view=layers` / `?view=light` | 圖層檢視 / 光照檢視 |
| `?lang=en\|zh` | 指定頁面連結的語言（預設跟隨瀏覽器語言） |
| `?seed=N` | 換一組隨機種子 |
| `?motion=reduce\|full` | 強制減少／完整動態（預設跟隨系統的「減少動態效果」設定） |

## 技術重點

- **一格一字元**：所有東西都對齊字元網格，依亮度挑字元（`.:-=+*%#@`），同一個顏色的字元一次畫完。
- **一點透視**：每一格反推回地面或樹冠上的世界座標，樹冠花團用世界座標的雜訊產生，越遠越小。
- **烘焙光影**：樹冠受光、路面斑駁樹影、水面倒影都在換尺寸或換主題時算一次；每一幀只貼上背景，再畫會動的東西。
- **固定步長模擬**：物理以 1/60 秒為一步，與畫面更新頻率分開；隨機數一律有種子，同一個種子每次結果都一樣。
- **效能**：花瓣上限 600，用 typed array 存，每一幀不配置新陣列；1920×1080 維持 60fps，而且餘裕很大（數據見下方）。
- **響應式取景**：依螢幕寬高比決定看到場景的哪一塊，不會因為螢幕比例不同而拉伸變形。

## 效能實測

在夜櫻主題、1920×1080 CSS 像素、裝置像素比 1.5（畫布實際為 2880×1620）下量測，環境為 Chrome 156、16 執行緒的桌機 CPU：

| | 結果 |
|---|---|
| 每幀工作量（模擬＋繪製） | 平均 1.7 ms · p99 2.4 ms · 最差 2.8 ms（60fps 的預算是 16.7 ms） |
| 影格率 | 跟上 160 Hz 螢幕（160 fps） |
| resize 後重新烘焙 | 62 ms（目標：150 ms 以內） |

每幀耗時指的是 JavaScript 端（模擬步驟與 canvas 呼叫），不含 GPU 點陣化。想在自己的電腦上確認，開啟 `?debug`：左上角會顯示 `fps`、`frame`（每幀工作毫秒數）與 `bake`（毫秒）。

模組分工與每一階段的開發過程寫在 [docs/DEVLOG.md](docs/DEVLOG.md)。

## 致謝

- 靈感來自 [stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks)（MIT）；程式碼為自行實作。
- 以 [Claude Code](https://claude.com/claude-code) 協作開發：設計方向、驗收與取捨由我決定，過程記錄在 [開發紀錄](docs/DEVLOG.md)。

## License

MIT
