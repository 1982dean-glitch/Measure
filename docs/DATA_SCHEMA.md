# 資料結構與 AutoCAD DXF 對應規範

本文件定義專案檔（`.json`）的底層拓撲模型，以及匯出為 **AutoCAD 2D DXF** 的圖層、單位與幾何轉換規範。

---

## 1. 為什麼採用「節點（Nodes）+ 線段（Segments）」拓撲？

相較於單純記錄「每條線的 `(x1, y1, x2, y2)`」，採用**圖結構（Graph Topology）**具備以下關鍵優勢：
1. **保證共點閉合**：相鄰線段共用同一個 `nodeId`，匯出到 AutoCAD 時端點絕對重合，不會出現 `0.001 cm` 微小縫隙導致無法 `HATCH`（剖面線）或 `JOIN`（接合聚合線）。
2. **修改尺寸可連動**：修改某一段牆長時，能明確追蹤下游相連節點並同步平移。
3. **無痛擴充未來功能**：門窗直接綁定在 `segmentId` 上並記錄「距離起點的偏移量」；改牆長時，門窗能跟著移動或標記超界。

---

## 2. 核心資料結構概覽

完整驗證規格請見 [floorplan.schema.json](file:///g:/我的雲端硬碟/Projects/Measure/schema/floorplan.schema.json)，範例檔請見 [sample-room.json](file:///g:/我的雲端硬碟/Projects/Measure/examples/sample-room.json)。

```text
FloorPlanProject
├── schemaVersion        # 資料格式版本（如 "1.0.0"）
├── id / name            # 專案識別與名稱（如「大安區案場 - 客廳」）
├── settings
│   ├── unit             # 固定預設 "cm"
│   ├── displayPrecision # 預設 1（代表 0.0）
│   └── angleSnapDeg     # 預設 45（每 45 度吸附）
├── nodes[]              # 端點集合：{ id, x, y }（單位 cm，雙精度浮點數）
├── segments[]           # 丈量線段集合：
│   ├── id
│   ├── startNodeId
│   ├── endNodeId
│   ├── length           # 使用者輸入的精確尺寸（cm，0.0 精度）
│   ├── angleDeg         # 方向角（0° = 正右，逆時針為正）
│   ├── layer            # CAD 圖層（預設 "A-WALL-MEAS"）
│   ├── note             # 現場備註（預留）
│   ├── wall             # [未來擴充] 牆厚設定（v0.1 為 null）
│   └── openings[]       # [未來擴充] 門窗清單（v0.1 為空陣列）
└── extensions           # [未來擴充] 專案級物件容器（v0.1 皆為空陣列）
    ├── furniture[]      # 現有家具
    ├── ceilings[]       # 天花板高程區域
    └── beams[]          # 結構梁
```

---

## 3. AutoCAD 2D（DXF）匯出規範

AutoCAD 原生 `.dwg` 為專有二進位格式，跨平台輸出標準採 **ASCII `.dxf`（建議版本 AC1015 / AutoCAD 2000）**，可被 AutoCAD、BricsCAD、DraftSight、LibreCAD、SketchUp 與 Revit 原生匯入。

### 3.1 檔案標頭設定（HEADER）
- `$ACADVER`: `AC1015`（AutoCAD 2000，支援完整中文 UTF-8/Big5 圖層名與現代標註相容性）
- `$INSUNITS`: `5`（Centimeters / 公分）
- `$MEASUREMENT`: `1`（Metric / 公制）
- `$LUNITS`: `2`（Decimal / 十進位）
- `$LUPREC`: `1`（小數點後 1 位，對應 `0.0`）

### 3.2 座標系轉換（關鍵）
- **本專案資料座標**：$X$ 向右為正、$Y$ 向上為正（與 AutoCAD WCS 完全一致）。
- **手機 Canvas 渲染**：螢幕像素為 $Y$ 向下為正，僅於畫面繪製與觸控反算時做 $y_{screen} = originY - y_{world} \times scale$ 轉換。
- **結果**：匯出 DXF 時直接輸出 `node.x`, `node.y`，無須額外翻轉，確保圖面在 AutoCAD 中方向完全正確。

### 3.3 建議圖層規劃（LAYERS）

| 圖層名稱 | 建議顏色 (ACI) | 用途 | 階段 |
| :--- | :--- | :--- | :--- |
| `A-WALL-MEAS` | 7 (白/黑) | 現場丈量基準線（`LINE` 或 `LWPOLYLINE`） | v0.1 |
| `A-DIM` | 2 (黃) | 單段丈量尺寸文字 / 標註（`TEXT` / `DIMENSION`） | v0.1 |
| `A-CHECK` | 4 (青) | 空間十字線／對角線檢核（`LINE` 虛線 + 實測/圖面/誤差文字） | v0.1 |
| `A-NOTE` | 8 (灰) | 現場文字備註 | v0.1 預留 |
| `A-WALL` | 1 (紅) 或 7 | 偏移後的實體牆厚雙線 | 未來擴充 |
| `A-DOOR-WIN` | 3 (綠) | 門窗符號與開口 | 未來擴充 |
| `A-FURN` | 4 (青) | 現有家具輪廓 | 未來擴充 |
| `A-CLNG` | 6 (洋紅) | 天花造型與高程標記 | 未來擴充 |
| `S-BEAM` | 5 (藍) | 結構梁虛線（`DASHED`）與尺寸標示 | 未來擴充 |

### 3.4 幾何圖元輸出建議
- 每一條 `Segment` 預設輸出為獨立 `LINE`（方便進 AutoCAD 逐段檢查與修改），並可選配「連續線段合併為 `LWPOLYLINE`」。
- 尺寸文字初期可輸出為對齊線段角度的 `TEXT`（位於 `A-DIM` 圖層），進階階段再補上標準 `DIMENSION` 實體，確保任何版本 CAD 開啟都不跑版。
