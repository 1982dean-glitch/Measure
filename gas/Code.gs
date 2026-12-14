/**
 * Measure — 現場丈量 2D 平面圖 PWA
 * Google Apps Script (GAS) 自動背景同步至 Google Drive 接收端
 *
 * 【部署步驟】
 * 1. 前往 https://script.google.com/ 建立新專案，將本檔案完整貼入 Code.gs。
 * 2. 修改下方 TARGET_FOLDER_ID（Google 雲端硬碟目標母資料夾網址尾端的資料夾 ID）
 *    與 SECRET_TOKEN（需與前端 src/app.js 中的 GAS_SECRET_TOKEN 一致）。
 * 3. 點選右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」：
 *    - 執行身分：我（你的 Google 帳號）
 *    - 誰可以存取：所有人（含未登入者，安全由 SECRET_TOKEN 驗證把關）
 * 4. 複製產生的「網頁應用程式網址 (https://script.google.com/macros/s/.../exec)」，
 *    貼到前端 src/app.js 的 GAS_SYNC_URL 常數中（或於 App 左上選單手動貼入）。
 */

const SECRET_TOKEN = 'measure_sync_2026';
const TARGET_FOLDER_ID = 'YOUR_GOOGLE_DRIVE_FOLDER_ID';

/**
 * 測試用 GET 端點：部署後直接以瀏覽器開啟網址可確認服務已上線
 */
function doGet() {
  return buildJsonResponse({
    status: 'success',
    savedAt: new Date().toISOString(),
    message: 'Measure Google Drive 同步服務運作中'
  });
}

/**
 * 接收前端以 text/plain;charset=utf-8 送出的 POST JSON，
 * 避免瀏覽器觸發 CORS OPTIONS 預檢請求。
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return buildJsonResponse({
        status: 'error',
        savedAt: new Date().toISOString(),
        message: '缺少 POST 內容 (postData.contents)'
      });
    }

    const payload = JSON.parse(e.postData.contents);

    // 1. 驗證金鑰
    if (!payload || payload.token !== SECRET_TOKEN) {
      return buildJsonResponse({
        status: 'error',
        savedAt: new Date().toISOString(),
        message: '金鑰驗證失敗 (Invalid token)'
      });
    }

    // 2. 檢查目標資料夾設定
    if (!TARGET_FOLDER_ID || TARGET_FOLDER_ID === 'YOUR_GOOGLE_DRIVE_FOLDER_ID') {
      return buildJsonResponse({
        status: 'error',
        savedAt: new Date().toISOString(),
        message: '請先於 GAS 設定 TARGET_FOLDER_ID'
      });
    }

    const rootFolder = DriveApp.getFolderById(TARGET_FOLDER_ID);
    const safeName = sanitizeFilename(payload.projectName || '未命名空間');

    // 3. 在目標資料夾內建立或取得同名的案場子資料夾
    const projectFolder = getOrCreateSubFolder(rootFolder, safeName);

    // 4. Upsert 儲存 JSON 專案檔與 AutoCAD DXF 圖檔
    const jsonText =
      typeof payload.projectJson === 'string'
        ? payload.projectJson
        : JSON.stringify(payload.projectData || {}, null, 2);
    upsertTextFile(projectFolder, safeName + '.json', jsonText, 'application/json');

    if (typeof payload.dxfContent === 'string' && payload.dxfContent.length > 0) {
      upsertTextFile(projectFolder, safeName + '.dxf', payload.dxfContent, 'application/dxf');
    }

    const savedAt = new Date().toISOString();
    return buildJsonResponse({
      status: 'success',
      savedAt: savedAt,
      message: '已更新案場「' + safeName + '」的 JSON 與 DXF 備份'
    });
  } catch (err) {
    return buildJsonResponse({
      status: 'error',
      savedAt: new Date().toISOString(),
      message: '同步發生錯誤：' + (err && err.message ? err.message : String(err))
    });
  }
}

/**
 * 過濾檔名與資料夾名稱非法字元
 */
function sanitizeFilename(name) {
  const cleaned = String(name || '未命名空間')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return cleaned || '未命名空間';
}

/**
 * 取得或建立同名子資料夾
 */
function getOrCreateSubFolder(parentFolder, folderName) {
  const iter = parentFolder.getFoldersByName(folderName);
  if (iter.hasNext()) {
    return iter.next();
  }
  return parentFolder.createFolder(folderName);
}

/**
 * Upsert 純文字檔案：若同名檔案已存在則以 setContent() 覆寫，否則建立新檔
 */
function upsertTextFile(folder, fileName, content, mimeType) {
  const iter = folder.getFilesByName(fileName);
  if (iter.hasNext()) {
    const existing = iter.next();
    existing.setContent(content);
    return existing;
  }
  return folder.createFile(fileName, content, mimeType);
}

/**
 * 回傳標準 JSON 格式
 */
function buildJsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
