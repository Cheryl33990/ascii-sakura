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
- **效能**：花瓣上限 600，用 typed array 存，每一幀不配置新陣列；既有量測中 1920×1080 維持 60fps，而且餘裕很大（數據見下方）。
- **響應式取景**：依螢幕寬高比決定看到場景的哪一塊，不會因為螢幕比例不同而拉伸變形。

## 效能實測

以下是既有量測，保留當時記錄的數字。有記錄的條件：夜櫻主題、1920×1080 CSS 像素、裝置像素比 1.5（畫布實際為 2880×1620）、Chrome 156、16 執行緒的桌機 CPU。每次取樣多久、取樣時畫面在做什麼（靜置、陣風、拖曳），以及 p99 怎麼算，都沒有留下記錄，所以無法完全重現；請照下方步驟重測，並把條件和新數字寫在一起。

| | 結果（既有量測） |
|---|---|
| 每幀工作量（模擬＋繪製） | 平均 1.7 ms · p99 2.4 ms · 最差 2.8 ms（60fps 的預算是 16.7 ms） |
| 影格率 | 跟上 160 Hz 螢幕（160 fps） |
| 光照與畫布烘焙時間 | 62 ms（目標：150 ms 以內） |

### 2026-11-30 重測

照下方步驟跑一次，使用正式版（`npx vite preview`），開 `/night?debug`：

- Chrome 156（Claude 桌面 app 的內建瀏覽器）、16 執行緒 CPU，約每 6.2 ms 一幀（~160 Hz）
- 1920×1080 CSS 像素、DPR 1.5，畫布實際為 2880×1620。尺寸是在瀏覽器面板裡**模擬**的，不是真的 1920×1080 視窗
- 頁面沒有 cross-origin isolation，`performance.now()` 進位到約 0.1 ms

| 每幀工作量（取樣 30 秒，先暖機 10 秒） | 幀數 | 平均 | p99 | 最大 |
|---|---|---|---|---|
| 靜置（不操作） | 4,790（~160 fps） | 1.46 ms | 2.40 ms | 3.30 ms |
| 拖曳（模擬） | 4,784 | 1.40 ms | 2.70 ms | 3.30 ms |

| 光照與畫布烘焙時間（各讀一次） | `bake` |
|---|---|
| 頁面載入後（夜櫻） | 56 ms |
| resize 回 1920×1080 後（夜櫻） | 56 ms |
| 按 `T` 切到紙張／夜櫻／白天 | 56／52／66 ms |
| resize 回 1920×1080 後（白天） | 82 ms |

最後一次 resize 造成的整段 task 約 94 ms，同一次的 `bake` 是 82 ms。這是用 `PerformanceObserver` 監看 long task 量的，不是 Performance 面板。

這次量測的限制：

- 拖曳是用 JavaScript 送出的 pointer 事件，不是真的滑鼠。在模擬尺寸下座標被除以 DPR，所以只掃過畫布左側約 60%。
- 每段 30 秒取樣中都截了一次圖，可能帶來少量雜訊。
- 每個情境只取樣一次，每個烘焙數字只讀一次，不足以分辨小差異和雜訊。

### `?debug` 的數字量的是什麼

計時寫在 `src/engine.ts`。

- **`frame`**：每一幀從 frame callback 開始，到 `render()` 結束為止，包含這一幀該跑的所有固定步長模擬與繪製。只算 JavaScript 端（送出 canvas 呼叫），不含 GPU 點陣化。畫面上顯示的是**每約 0.5 秒區間的平均**，不是單幀數值，所以單看它算不出 p99 或最差的一幀。
- **`bake`**：從計算光照前開始，到靜態場景點陣化完成為止：場景與「無樹冠背景」各跑一次 `buildLighting`，再加上 `renderer.bakeScene`（用過藍圖模式的話，還包含藍圖揭露快取）。它在場景地圖生成**之後**才開始計時，所以**不包含** `buildScene`（跑兩次）、網格與畫布的尺寸調整、花瓣／風場／漣漪／堆積的重置，也不包含 resize 事件停止後再重新烘焙前的 150 ms 等待。換主題也會重新烘焙並更新這個數字。因此 `bake` 只是 resize 造成停頓的下限。

### 重測步驟

1. `npm run build`，再執行 `npx vite preview`（量正式版；開發伺服器有額外負擔）。
2. 固定並記下條件：瀏覽器與版本、CPU、螢幕更新率、視窗的 CSS 像素尺寸（在 console 看 `innerWidth` × `innerHeight`）與 `devicePixelRatio`（renderer 最多用到 2）。既有量測是 1920×1080、DPR 1.5。Chrome DevTools 的裝置模擬可以指定尺寸與 DPR，但要註明是模擬。
3. 開 `/night?debug`（或要量的主題），分頁保持在前景；背景分頁會被降速。
4. 等約 10 秒讓花瓣數量穩定，再選定情境並在整段取樣中維持：**靜置**（不操作，陣風會自己來）或**拖曳**（持續在畫布上拖曳）。陣風是隨機的，每次取樣至少 30 秒。
5. **平均**：取樣期間讀幾次面板上的 `frame`，或用下面程式碼印出的 mean。
6. **p99 與最差一幀**：把以下程式碼貼到 console，它會記錄 `SECONDS` 秒內每一幀的工作時間，最後印出幀數、平均、p99 與最大值：

   ```js
   // 頁面載入後貼到 DevTools console，分頁保持在前景。
   (() => {
     const SECONDS = 30;
     const raf = window.requestAnimationFrame;
     const samples = [];
     const end = performance.now() + SECONDS * 1000;
     // 引擎每一幀都會重新要求下一幀，所以之後的 callback 都會經過這層包裝。
     window.requestAnimationFrame = (cb) => raf((now) => {
       const t0 = performance.now();
       cb(now);
       samples.push(performance.now() - t0);
       if (performance.now() < end || window.requestAnimationFrame === raf) return;
       window.requestAnimationFrame = raf; // 取樣結束
       const s = samples.sort((a, b) => a - b);
       const mean = s.reduce((a, b) => a + b, 0) / s.length;
       const p99 = s[Math.ceil(s.length * 0.99) - 1];
       console.log(`frames ${s.length} · mean ${mean.toFixed(2)} ms · p99 ${p99.toFixed(2)} ms · max ${s[s.length - 1].toFixed(2)} ms`);
     });
   })();
   ```

   它包住的正是 `frame` 計時的那個 callback，所以量的是同一段工作（外加可忽略的包裝成本）。頁面沒有 cross-origin isolation 時，瀏覽器會把 `performance.now()` 進位到約 0.1 ms，低於這個量級的差異視為雜訊。
7. **烘焙**：在頁面載入後、調整視窗大小後（等 150 ms 穩定）、按 `T` 換主題後，讀面板上的 `bake`。若要量 resize 造成的完整停頓，用 DevTools 的 Performance 面板錄下來，看 resize 之後那段 task 的長度。

模組分工與每一階段的開發過程寫在 [docs/DEVLOG.md](docs/DEVLOG.md)。

## 致謝

- 靈感來自 [stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks)（MIT）；程式碼為自行實作。
- 以 [Claude Code](https://claude.com/claude-code) 協作開發：設計方向、驗收與取捨由我決定，過程記錄在 [開發紀錄](docs/DEVLOG.md)。

## License

MIT
