# CLAUDE.md — ascii-sakura

櫻花飄落的 ASCII 動畫，畫在 Canvas 上。靈感來自 stackedlol/ascii-sharks（MIT），但程式碼為自行實作。

## 技術約束（不可違反）
- TypeScript strict + Vite。**零 runtime 依賴**；devDependencies 只有 typescript / vite / vitest。
- 只用 Canvas 2D，不用 WebGL、不用 DOM 元素畫粒子。
- 所有視覺元素都對齊字元網格：**一格一字元**。像素 ↔ 格子的換算只能透過 `Grid`（`toCell` / `toPx`）。
- 隨機一律用 `mulberry32(seed)` 或 `hash3`，不要用 `Math.random`，確保可重現。
- 模擬只在 `SakuraEngine.update(dt)` 內進行，固定步長 1/60 s；渲染不得改變模擬狀態。

## 模組分工
| 檔案 | 責任 |
|---|---|
| `src/grid.ts` | 網格尺寸、座標換算、per-cell field |
| `src/renderer.ts` | 把狀態畫到 canvas；主題色盤；字元 ramp |
| `src/engine.ts` | 主迴圈、resize、debug overlay |
| `src/math.ts` | 純函式數學工具（必須有測試） |
| 之後：`src/petals.ts`、`src/wind.ts`、`src/ground.ts`、`src/tree.ts` | 各階段新增，一個概念一個檔案 |

## 效能目標
- 1920×1080、預設字級下維持 60fps。
- 花瓣上限 400；渲染時依 alpha 分桶以減少 `fillStyle` 切換。
- 每幀不配置新陣列（重用 `Float32Array`）。

## 里程碑（一階段一個 commit，做完要能 `npm run dev` 看到效果）
1. ✅ 字元網格 + 渲染迴圈 + 環境閃爍 + `?debug`
2. 花瓣粒子：重力、空氣阻力、橫向擺盪
3. 風場（noise）+ 滑鼠拖曳吹風
4. 花瓣翻面：依旋轉角切換字元
5. 落地堆積（每欄高度）與被風揚起
6. 櫻花樹（遞迴/L-system）+ 日/夜主題

## 工作規則
- 每次改動後跑 `npm run typecheck && npm test`，兩者都要過。
- 純數學 / 物理函式要寫 vitest 測試；視覺效果用 `?debug=1` 驗證。
- 參數（速度、數量、顏色）集中成具名常數或 config，不要散落魔術數字。
- 不要一次跨多個里程碑；未被要求的功能不要加。
