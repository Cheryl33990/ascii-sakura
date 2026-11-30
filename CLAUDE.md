# CLAUDE.md — ascii-sakura

櫻花林河道（櫻吹雪）的 ASCII 動畫場景，畫在 Canvas 上。參考構圖：一點透視的櫻花河道，樹冠從左上垂下、右側小路鋪滿花瓣，**橫式寬螢幕**。靈感來自 stackedlol/ascii-sharks（MIT），但程式碼為自行實作。

## 技術約束（不可違反）
- TypeScript strict + Vite。**零 runtime 依賴**；devDependencies 只有 typescript / vite / vitest。
- 只用 Canvas 2D，不用 WebGL、不用 DOM 元素畫粒子。
- 所有視覺元素都對齊字元網格：**一格一字元**。像素 ↔ 格子的換算只能透過 `Grid`（`toCell` / `toPx`）。
- 隨機一律用 `mulberry32(seed)` 或 `hash3`，不要用 `Math.random`，確保可重現。
- 模擬只在 `SakuraEngine.update(dt)` 內進行，固定步長 1/60 s；渲染不得改變模擬狀態。

## 場景座標（scene.ts）
- 螢幕正規化座標 (u, v)，消失點 `SCENE.vp`；地面點 (x 橫向, z 深度) 投影為 `u = vp.u + x/z`、`v = vp.v + (eye - h)/z`。
- 每格只屬於一個 `Layer`（sky / canopy / trunk / grass / water / stone / path），並帶 `value`（0..1 強度）與 `depth`（z，用於霧化與花瓣視差）。
- 樹冠密度用**世界座標**的 fBm，花團才會隨距離自然變小。構圖參數集中在 `SCENE`，不要在別處寫死。
- **取景框 `Frame`**（響應式）：格子 ↔ (u, v) 一律透過 `colToU` / `rowToV` / `uToCol` / `vToRow` 與 `map.frame`，不要再寫 `(c + 0.5) / cols`。`computeFrame(W, H)`：寬高比在 `SCENE.frame.aspect` 內＝原設計（桌機、手機橫向畫面不變）；更直的螢幕保持比例、左右裁切（最窄 `minWidth`）並多露出天空與近景；超寬螢幕左右多露兩岸。

## 模組分工
| 檔案 | 責任 |
|---|---|
| `src/grid.ts` | 網格尺寸、座標換算 |
| `src/scene.ts` | 純函式：產生靜態圖層地圖（可測試，不碰 canvas） |
| `src/noise.ts` | value noise / fBm |
| `src/light.ts` | 純函式：烘焙光影（樹冠受光、路面樹影、水面鏡射倒影），參數集中在 `LIGHT`；每個函式收 `LightConfig`（主題可覆寫） |
| `src/petals.ts` | 花瓣池（上限 600，typed array）：從樹冠格子釋放（另有「畫面外上方的樹」從上緣落到近景小路，`PETALS.overhead`）、三層景深、重力＋阻力＋擺盪，參數集中在 `PETALS` |
| `src/wind.ts` | 風場（粗網格，每 4×4 格一塊）：微風＋隨機陣風＋亂流＋滑鼠拖曳注入；導出樹冠逐列整數格擺動，參數集中在 `WIND` |
| `src/water.ts` | 河面：花筏（世界座標漂流、往觀者流、雜訊聚團、上限 90）、落水漣漪（世界座標圓環，上限 48），參數集中在 `WATER` |
| `src/pile.ts` | 路面堆積：每格 0..3 層、緩慢消散；落在小路旁草地/石岸的花瓣掃進小路；變更記錄環供 renderer 增量重畫，參數集中在 `PILE` |
| `src/theme.ts` | 主題（`day` / `night` 夜櫻點燈 / `paper` 紙張墨色）：renderer 用到的**所有顏色**＋光照覆寫；`ink` 主題反轉亮度→字元密度；不隨主題變的藍圖與除錯檢視顏色在 `BLUEPRINT_COLORS` / `DEBUG_COLORS`。顏色只能寫在這裡（`tests/colors.test.ts` 會掃描原始碼把關） |
| `src/blueprint.ts` | 純函式：blueprint 逐層展示的步驟表與時間軸 `blueprintStage(t)`，參數集中在 `BLUEPRINT` |
| `src/renderer.ts` | 靜態場景烘焙成離屏 canvas（背景＝無樹冠場景、樹冠另一層），每幀 blit 背景、逐列偏移貼樹冠；動態層畫在上面。blueprint 模式另烘焙每格三種外觀＋揭露順序，每幀只畫新揭露的格子 |
| `src/engine.ts` | 主迴圈、resize、debug overlay；blueprint 時鐘在 `update` 內推進，未到的步驟不更新風／花瓣／地面，空白鍵重播；`setTheme` 就地換主題（重烘焙，模擬狀態不重置）、`playBlueprint`、`setReducedMotion`（prefers-reduced-motion：不起陣風、花瓣釋放 × `PETALS.reducedRate`）；debug overlay 的 `frame` 為每幀模擬＋渲染耗時 |
| `src/routes.ts` | 純函式：網址 ↔ 主題／blueprint（`/`、`/night`、`/paper`、`/blueprint`，`?theme=` 優先）、`T` 的主題循環 |
| `src/main.ts` | 頁面外框：讀網址、右上角導覽連結（HTML，非粒子）、`T` / `B` 快捷鍵、同步網址與頁面配色 |
| `vite.config.ts` | build 時把 index.html 複製到每個路由（`night/index.html`…），靜態主機也能直接開路由 |
| `src/math.ts` | 純函式數學工具 |
| `public/` | `favicon.svg`、`og.png`（1200×630 分享預覽圖）；`index.html` 的 Open Graph 標籤用部署網址的絕對路徑 |

## 效能目標
- 1920×1080、字級 10px 下維持 60fps；靜態場景只在 resize 時重烘焙（目標 < 150ms）。
- 花瓣上限 600；依顏色分桶以減少 `fillStyle` 切換。
- 每幀不配置新陣列。

## 里程碑（一階段一個 commit，做完要能 `npm run dev` 看到效果）
1. ✅ 字元網格 + 固定步長主迴圈 + `?debug`
2. ✅ 靜態構圖：一點透視河道、兩岸櫻花樹冠/樹幹、草地、石岸、花瓣小路、天空；`?view=layers` 圖層檢視
3. ✅ 光影：樹冠受光/背光、路面斑駁樹影、水面倒影（取樣河面上方的樹冠與天空）；`?view=light` 光照檢視
4. ✅ 花瓣三層景深（近大快、遠小淡），**從樹冠格子釋放**（例外：近景小路上方沒有可見樹冠，改由畫面外上方的樹從上緣落下），重力 + 阻力 + 擺盪
5. ✅ 陣風 → 櫻吹雪大量釋放、樹冠擺動；滑鼠拖曳吹風
6. ✅ 花筏（落水花瓣隨水流漂）、漣漪、路面堆積
7. ✅ 夜櫻主題 + 紙張淺色主題 + blueprint 逐層展示模式（`?theme=day|night|paper`、`?blueprint`，可併用）
   - 之後：主題路由 `/night` `/paper` `/blueprint`＋導覽連結＋`T` 切換主題、`B` 播放藍圖（參考 ascii-sharks 的一主題一路由）

## 工作規則
- 每次改動後跑 `npm run typecheck && npm test`，兩者都要過。
- 純數學 / 物理函式要寫 vitest 測試；視覺效果用 `?debug=1` 驗證。
- 參數（速度、數量、顏色）集中成具名常數或 config，不要散落魔術數字。
- 不要一次跨多個里程碑；未被要求的功能不要加。
