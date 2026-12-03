'use client';

import type { TranslationItem } from '@/types/reader';

const DB_NAME = 'OpenPaperReaderDB';
const DB_VERSION = 2;
const STORE_NAME = 'pdf_documents';
const TRANSLATION_STORE_NAME = 'pdf_translations';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is not supported in this environment'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(TRANSLATION_STORE_NAME)) {
        db.createObjectStore(TRANSLATION_STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Save PDF binary ArrayBuffer permanently to IndexedDB
 */
export async function savePdfToStorage(id: string, arrayBuffer: ArrayBuffer): Promise<void> {
  try {
    if (!arrayBuffer || arrayBuffer.byteLength === 0) return;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put({ id, data: arrayBuffer, savedAt: Date.now() });

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[IndexedDB] Failed to save PDF binary:', err);
  }
}

/**
 * Retrieve PDF binary ArrayBuffer from IndexedDB by document ID
 */
export async function getPdfFromStorage(id: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);

      req.onsuccess = () => {
        if (req.result && req.result.data) {
          resolve(req.result.data);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[IndexedDB] Failed to read PDF binary:', err);
    return null;
  }
}

/**
 * Persist completed page translations for a document to IndexedDB.
 */
export async function saveTranslationsToStorage(
  id: string,
  translations: Record<number, TranslationItem>
): Promise<void> {
  try {
    if (!id) return;
    const completed: Record<number, TranslationItem> = {};
    for (const [pageKey, item] of Object.entries(translations)) {
      if (item?.status === 'completed') {
        completed[Number(pageKey)] = item;
      }
    }
    if (Object.keys(completed).length === 0) return;

    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(TRANSLATION_STORE_NAME, 'readwrite');
      const store = tx.objectStore(TRANSLATION_STORE_NAME);
      const req = store.put({ id, translations: completed, savedAt: Date.now() });

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[IndexedDB] Failed to save translations:', err);
  }
}

/**
 * Retrieve cached page translations for a document from IndexedDB.
 */
export async function getTranslationsFromStorage(
  id: string
): Promise<Record<number, TranslationItem> | null> {
  try {
    if (!id) return null;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(TRANSLATION_STORE_NAME, 'readonly');
      const store = tx.objectStore(TRANSLATION_STORE_NAME);
      const req = store.get(id);

      req.onsuccess = () => {
        if (req.result && req.result.translations) {
          resolve(req.result.translations as Record<number, TranslationItem>);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[IndexedDB] Failed to read translations:', err);
    return null;
  }
}

/**
 * Remove PDF binary and cached translations from IndexedDB
 */
export async function deletePdfFromStorage(id: string): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, TRANSLATION_STORE_NAME], 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.objectStore(TRANSLATION_STORE_NAME).delete(id);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[IndexedDB] Failed to delete PDF binary:', err);
  }
}
