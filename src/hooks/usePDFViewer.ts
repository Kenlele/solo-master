'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { useReaderStore } from '@/store/useReaderStore';
import { getTranslationsFromStorage, savePdfToStorage } from '@/lib/pdfCache';
import { extractStructuredTextFromPdfItems, type PdfTextItemLike } from '@/lib/pdfLayout';

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;
let activePdfDoc: PDFDocumentProxy | null = null;

async function getPdfjsLib() {
  if (typeof window === 'undefined') {
    throw new Error('PDF.js can only be loaded in the browser');
  }
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist').then((pdfjs) => {
      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        // Use locally hosted worker to support offline environments and avoid CDN failures
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      }
      return pdfjs;
    });
  }
  return pdfjsLibPromise;
}

export function usePDFViewer() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  const renderTasksRef = useRef<Map<number, RenderTask>>(new Map());

  const {
    setFile,
    setTotalPages,
    setExtractedPageText,
  } = useReaderStore();

  /**
   * Load PDF from File, ArrayBuffer, or URL with local filePath support & auto local folder caching
   */
  const loadPdf = useCallback(
    async (
      source: File | ArrayBuffer | string,
      customName?: string,
      customFilePath?: string,
      customDocId?: string,
      options?: { skipServerUpload?: boolean }
    ) => {
      setIsLoading(true);
      setError(null);

      // Cancel all existing page render tasks
      renderTasksRef.current.forEach((task) => {
        try {
          task.cancel();
        } catch {}
      });
      renderTasksRef.current.clear();

      // Clean destroy previous PDF document instance
      if (activePdfDoc) {
        try {
          activePdfDoc.destroy();
        } catch {}
        activePdfDoc = null;
      }

      try {
        const pdfjs = await getPdfjsLib();
        let fileName = customName || 'paper.pdf';
        let fileSize = 0;
        let docId = customDocId || '';
        let resolvedFilePath = customFilePath;

        let loadingTask;

        if (source instanceof File) {
          fileName = source.name;
          fileSize = source.size;
          docId = customDocId || `doc-${source.name}-${source.size}`;
          
          const rawBuffer = await source.arrayBuffer();
          // Keep one dedicated copy for IndexedDB; pass rawBuffer directly to PDF.js worker
          const bufferForStorage = rawBuffer.slice(0);
          savePdfToStorage(docId, bufferForStorage);

          loadingTask = pdfjs.getDocument({
            data: new Uint8Array(rawBuffer),
            cMapUrl: `https://unpkg.com/pdfjs-dist@${pdfjs.version}/cmaps/`,
            cMapPacked: true,
          });

          // Upload/copy to server-side local storage folder (storage/papers/)
          try {
            const formData = new FormData();
            formData.append('file', source);
            formData.append('id', docId);
            fetch('/api/agent/file', {
              method: 'POST',
              body: formData,
            }).then(async (res) => {
              if (res.ok) {
                const data = await res.json();
                if (data.storagePath) {
                  resolvedFilePath = data.storagePath;
                  useReaderStore.getState().addOrUpdateHistory({
                    id: docId,
                    name: fileName,
                    filePath: data.storagePath,
                  });
                }
              }
            }).catch(() => {});
          } catch {}

        } else if (source instanceof ArrayBuffer) {
          fileSize = source.byteLength;
          docId = customDocId || `doc-${fileName}-${fileSize}`;

          const bufferForStorage = source.slice(0);
          savePdfToStorage(docId, bufferForStorage);

          loadingTask = pdfjs.getDocument({
            data: new Uint8Array(source),
            cMapUrl: `https://unpkg.com/pdfjs-dist@${pdfjs.version}/cmaps/`,
            cMapPacked: true,
          });

          // Upload/copy arrayBuffer to server storage unless already sourced from server
          if (!options?.skipServerUpload) {
            try {
              const blob = new Blob([bufferForStorage], { type: 'application/pdf' });
              const formData = new FormData();
              formData.append('file', blob, fileName);
              formData.append('id', docId);
              fetch('/api/agent/file', {
                method: 'POST',
                body: formData,
              }).then(async (res) => {
                if (res.ok) {
                  const data = await res.json();
                  if (data.storagePath) {
                    resolvedFilePath = data.storagePath;
                    useReaderStore.getState().addOrUpdateHistory({
                      id: docId,
                      name: fileName,
                      filePath: data.storagePath,
                    });
                  }
                }
              }).catch(() => {});
            } catch {}
          }

        } else {
          // Remote URL or local API URL
          fileName = customName || source.split('/').pop() || 'paper.pdf';
          docId = customDocId || `doc-${fileName}`;
          loadingTask = pdfjs.getDocument({
            url: source,
            cMapUrl: `https://unpkg.com/pdfjs-dist@${pdfjs.version}/cmaps/`,
            cMapPacked: true,
          });
        }

        const doc = await loadingTask.promise;
        activePdfDoc = doc;

        setFile({
          id: docId,
          name: fileName,
          size: fileSize,
          totalPages: doc.numPages,
          filePath: resolvedFilePath,
          url: typeof source === 'string' ? source : undefined,
          loadedAt: Date.now(),
        });

        setTotalPages(doc.numPages);

        // Restore cached page translations from IndexedDB if available
        getTranslationsFromStorage(docId)
          .then((cached) => {
            if (cached && useReaderStore.getState().file?.id === docId) {
              useReaderStore.getState().hydrateTranslations(cached);
            }
          })
          .catch(() => {});

        setIsLoading(false);
        return doc;
      } catch (err: unknown) {
        console.error('Failed to load PDF:', err);
        const errMsg = err instanceof Error ? err.message : '無法解析該 PDF 檔案，請確認檔案格式是否正確。';
        setError(errMsg);
        setIsLoading(false);
        throw err;
      }
    },
    [setFile, setTotalPages]
  );

  /**
   * Extract text from a specific page (and prefetch next page text in background)
   */
  const extractPageText = useCallback(
    async (pageNumber: number): Promise<string> => {
      const doc = activePdfDoc;
      if (!doc) return '';

      const extractSinglePage = async (targetPage: number): Promise<string> => {
        const existing = useReaderStore.getState().extractedPages[targetPage];
        if (existing) return existing;

        const page: PDFPageProxy = await doc.getPage(targetPage);
        const textContent = await page.getTextContent();
        const items = textContent.items as PdfTextItemLike[];
        if (!items || items.length === 0) return '';

        const cleanText = extractStructuredTextFromPdfItems(items);
        setExtractedPageText(targetPage, cleanText);
        return cleanText;
      };

      try {
        const cleanText = await extractSinglePage(pageNumber);
        const nextPage = pageNumber + 1;
        if (
          activePdfDoc === doc &&
          nextPage <= doc.numPages &&
          !useReaderStore.getState().extractedPages[nextPage]
        ) {
          void extractSinglePage(nextPage).catch(() => {});
        }
        return cleanText;
      } catch {
        return '';
      }
    },
    [setExtractedPageText]
  );

  /**
   * Render a specific page to an HTML5 Canvas with concurrency safety
   */
  const renderPage = useCallback(
    async (
      pageNumber: number,
      canvas: HTMLCanvasElement,
      scale: number,
      rotation: number = 0
    ) => {
      if (!activePdfDoc || !canvas) return;

      const existingTask = renderTasksRef.current.get(pageNumber);
      if (existingTask) {
        try {
          existingTask.cancel();
        } catch {}
        renderTasksRef.current.delete(pageNumber);
      }

      try {
        const page: PDFPageProxy = await activePdfDoc.getPage(pageNumber);
        const viewport = page.getViewport({ scale, rotation });
        const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const renderContext = {
          canvasContext: ctx,
          viewport: viewport,
          canvas: canvas,
        };

        const renderTask = page.render(renderContext);
        renderTasksRef.current.set(pageNumber, renderTask);

        await renderTask.promise;
        renderTasksRef.current.delete(pageNumber);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'RenderingCancelledException') {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`Render page ${pageNumber} notice:`, message);
      }
    },
    []
  );

  useEffect(() => {
    const tasks = renderTasksRef.current;
    return () => {
      tasks.forEach((task) => {
        try {
          task.cancel();
        } catch {}
      });
      tasks.clear();
    };
  }, []);

  return {
    pdfDoc: activePdfDoc,
    isLoading,
    error,
    loadPdf,
    extractPageText,
    renderPage,
  };
}
