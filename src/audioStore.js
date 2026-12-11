// 離線錄音音檔本體儲存管理（IndexedDB，避免佔用 localStorage 5MB 配額）
const DB_NAME = 'measure_audio_v1';
const DB_VERSION = 1;
const STORE_NAME = 'recordings';

function hasIndexedDb() {
  return typeof indexedDB !== 'undefined';
}

function openAudioDb() {
  if (!hasIndexedDb()) {
    return Promise.reject(new Error('此環境不支援 IndexedDB 音檔儲存'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('開啟錄音資料庫失敗'));
  });
}

export async function saveAudioBlob({ id, blob, mimeType = 'audio/webm', durationSec = 0 }) {
  if (!id || !blob) throw new Error('無效的錄音資料');
  const db = await openAudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({
      id,
      blob,
      mimeType,
      durationSec,
      createdAt: new Date().toISOString()
    });
    tx.oncomplete = () => {
      db.close();
      resolve(id);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('寫入錄音檔失敗'));
    };
  });
}

export async function getAudioRecord(id) {
  if (!id || !hasIndexedDb()) return null;
  const db = await openAudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => {
      db.close();
      resolve(req.result || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('讀取錄音檔失敗'));
    };
  });
}

export async function deleteAudioBlob(id) {
  if (!id || !hasIndexedDb()) return;
  try {
    const db = await openAudioDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (err) {
    console.warn('清理錄音檔失敗', err);
  }
}

export async function deleteAudioBlobs(ids) {
  if (!Array.isArray(ids) || ids.length === 0 || !hasIndexedDb()) return;
  try {
    const db = await openAudioDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) {
        if (id) store.delete(id);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (err) {
    console.warn('批次清理錄音檔失敗', err);
  }
}

export function pickSupportedAudioMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus'
  ];
  for (const t of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(t)) {
      return t;
    }
  }
  return '';
}

export function getAudioFileExtension(mimeType = '') {
  const m = String(mimeType).toLowerCase();
  if (m.includes('mp4') || m.includes('aac') || m.includes('m4a')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  return 'webm';
}
