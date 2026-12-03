'use client';

import React, { useEffect, useRef, useCallback, useState } from 'react';
import { 
  ZoomIn, 
  ZoomOut, 
  ChevronLeft, 
  ChevronRight, 
  Upload, 
  RotateCw,
  Highlighter,
  PenTool,
  MousePointer,
  Eraser,
  Undo2,
  FileText,
  X,
  Zap
} from 'lucide-react';
import { useReaderStore } from '@/store/useReaderStore';
import { usePDFViewer } from '@/hooks/usePDFViewer';
import { PDFPage } from './PDFPage';
import { DropZone } from './DropZone';

export function PDFViewer() {
  const file = useReaderStore((s) => s.file);
  const currentPage = useReaderStore((s) => s.currentPage);
  const totalPages = useReaderStore((s) => s.totalPages);
  const scale = useReaderStore((s) => s.scale);
  const rotation = useReaderStore((s) => s.rotation);
  const extractedPages = useReaderStore((s) => s.extractedPages);
  const setCurrentPage = useReaderStore((s) => s.setCurrentPage);
  const setScale = useReaderStore((s) => s.setScale);
  const setRotation = useReaderStore((s) => s.setRotation);
  const setPendingCustomText = useReaderStore((s) => s.setPendingCustomText);
  const activeDrawingTool = useReaderStore((s) => s.activeDrawingTool);
  const setActiveDrawingTool = useReaderStore((s) => s.setActiveDrawingTool);
  const activeStrokeColor = useReaderStore((s) => s.activeStrokeColor);
  const setActiveStrokeColor = useReaderStore((s) => s.setActiveStrokeColor);
  const activeStrokeSize = useReaderStore((s) => s.activeStrokeSize);
  const setActiveStrokeSize = useReaderStore((s) => s.setActiveStrokeSize);
  const undoStroke = useReaderStore((s) => s.undoStroke);

  const [isTextDrawerOpen, setIsTextDrawerOpen] = useState(false);
  const [selectedPassage, setSelectedPassage] = useState('');

  const {
    loadPdf,
    renderPage,
    extractPageText,
    error,
  } = usePDFViewer();

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Scroll to target page when new file is loaded (restores last read page)
  useEffect(() => {
    if (file?.id && scrollContainerRef.current) {
      const targetPage = useReaderStore.getState().currentPage;
      if (targetPage > 1) {
        const timer = setTimeout(() => {
          const pageEl = document.getElementById(`pdf-page-${targetPage}`);
          if (pageEl) {
            pageEl.scrollIntoView({ behavior: 'auto', block: 'start' });
          }
        }, 80);
        return () => clearTimeout(timer);
      } else {
        scrollContainerRef.current.scrollTop = 0;
      }
    }
  }, [file?.id]);

  // Sync scroll to target page
  const scrollToPage = useCallback((pageNum: number) => {
    const pageEl = document.getElementById(`pdf-page-${pageNum}`);
    if (pageEl && scrollContainerRef.current) {
      pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handlePageChange = useCallback(
    (newPage: number) => {
      if (newPage < 1 || newPage > totalPages) return;
      setCurrentPage(newPage);
      scrollToPage(newPage);
    },
    [totalPages, setCurrentPage, scrollToPage]
  );

  // Keyboard shortcuts (including Ctrl+Z for undo)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        undoStroke(currentPage);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        handlePageChange(currentPage + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        handlePageChange(currentPage - 1);
      } else if ((e.ctrlKey || e.metaKey) && e.key === '=') {
        e.preventDefault();
        setScale((s) => s + 0.15);
      } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        setScale((s) => s - 0.15);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentPage, handlePageChange, setScale, undoStroke]);

  if (!file) {
    return <DropZone onFileSelect={(f) => loadPdf(f)} />;
  }

  const HIGHLIGHTER_COLORS = [
    { name: '經典黃色螢光', value: 'rgba(250, 204, 21, 0.4)', bg: 'bg-yellow-300' },
    { name: '清新綠色螢光', value: 'rgba(74, 222, 128, 0.4)', bg: 'bg-green-400' },
    { name: '活力粉橘螢光', value: 'rgba(251, 146, 60, 0.4)', bg: 'bg-orange-400' },
  ];

  const PEN_COLORS = [
    { name: '藍色筆跡', value: '#2563eb', bg: 'bg-blue-600' },
    { name: '黑色筆跡', value: '#18181b', bg: 'bg-zinc-900' },
    { name: '紅色重點', value: '#dc2626', bg: 'bg-red-600' },
  ];

  const HIGHLIGHTER_SIZES = [
    { label: '細', size: 14 },
    { label: '中', size: 24 },
    { label: '粗', size: 38 },
  ];

  const PEN_SIZES = [
    { label: '細', size: 1.8 },
    { label: '中', size: 3.5 },
    { label: '粗', size: 6.0 },
  ];

  return (
    <div className="h-full w-full flex flex-col bg-[#f4f4f6] relative overflow-hidden">
      {/* Scrollable PDF Canvas Pages */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto overflow-x-auto p-4 md:p-8 flex flex-col items-center custom-scrollbar"
      >
        {error && (
          <div className="p-4 my-8 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs max-w-md text-center">
            {error}
          </div>
        )}

        {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
          <PDFPage
            key={`${file.id}-${file.loadedAt ?? 0}-page-${pageNum}`}
            pageNumber={pageNum}
            scale={scale}
            rotation={rotation}
            renderPage={renderPage}
            extractPageText={extractPageText}
            onVisible={setCurrentPage}
          />
        ))}
      </div>

      {/* Floating Apple-Notes Style Tool & Page Control Bar */}
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/95 backdrop-blur-md border border-zinc-200 shadow-lg text-xs text-zinc-700 select-none">
        {/* Page Nav */}
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => handlePageChange(currentPage - 1)}
            disabled={currentPage <= 1}
            title="上一頁"
            className="p-1 rounded-full hover:bg-zinc-100 disabled:opacity-30 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <span className="font-mono text-xs px-1.5 font-medium">
            {currentPage} / {totalPages || 1}
          </span>

          <button
            onClick={() => handlePageChange(currentPage + 1)}
            disabled={currentPage >= totalPages}
            title="下一頁"
            className="p-1 rounded-full hover:bg-zinc-100 disabled:opacity-30 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="w-[1px] h-4 bg-zinc-200 mx-1" />

        {/* Note-Taking & Drawing Tools */}
        <div className="flex items-center gap-1">
          {/* 1. Cursor / Hand Mode */}
          <button
            onClick={() => setActiveDrawingTool('cursor')}
            title="瀏覽平移模式 (拖曳瀏覽滾動)"
            className={`p-1.5 rounded-full transition-all ${
              activeDrawingTool === 'cursor'
                ? 'bg-zinc-800 text-white shadow-xs'
                : 'hover:bg-zinc-100 text-zinc-600'
            }`}
          >
            <MousePointer className="w-3.5 h-3.5" />
          </button>

          {/* 2. Highlighter Tool */}
          <button
            onClick={() => setActiveDrawingTool('highlighter')}
            title="透明螢光筆 (按住滑鼠或 Apple Pencil 劃線，絕不遮擋文字)"
            className={`p-1.5 rounded-full transition-all flex items-center gap-1 ${
              activeDrawingTool === 'highlighter'
                ? 'bg-yellow-100 text-yellow-950 ring-2 ring-yellow-400 font-medium'
                : 'hover:bg-zinc-100 text-zinc-600'
            }`}
          >
            <Highlighter className="w-3.5 h-3.5 text-yellow-600" />
            {activeDrawingTool === 'highlighter' && (
              <span className="text-[11px] font-sans pr-1">螢光筆</span>
            )}
          </button>

          {/* Highlighter Color Choices & Size Preset */}
          {activeDrawingTool === 'highlighter' && (
            <div className="flex items-center gap-1.5 pl-1 pr-1.5 border-l border-zinc-200">
              {HIGHLIGHTER_COLORS.map((c) => (
                <button
                  key={c.value}
                  onClick={() => setActiveStrokeColor(c.value)}
                  title={c.name}
                  className={`w-3.5 h-3.5 rounded-full ${c.bg} transition-transform ${
                    activeStrokeColor === c.value ? 'scale-125 ring-2 ring-zinc-600' : 'opacity-60 hover:opacity-100'
                  }`}
                />
              ))}

              <div className="w-[1px] h-3 bg-zinc-200 mx-0.5" />

              {HIGHLIGHTER_SIZES.map((s) => (
                <button
                  key={s.size}
                  onClick={() => setActiveStrokeSize(s.size)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                    activeStrokeSize === s.size
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-500 hover:bg-zinc-100'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {/* 3. Pen Tool */}
          <button
            onClick={() => setActiveDrawingTool('pen')}
            title="手寫筆 (手繪圈選筆記)"
            className={`p-1.5 rounded-full transition-all flex items-center gap-1 ${
              activeDrawingTool === 'pen'
                ? 'bg-blue-100 text-blue-950 ring-2 ring-blue-400 font-medium'
                : 'hover:bg-zinc-100 text-zinc-600'
            }`}
          >
            <PenTool className="w-3.5 h-3.5 text-blue-600" />
            {activeDrawingTool === 'pen' && (
              <span className="text-[11px] font-sans pr-1">手寫筆</span>
            )}
          </button>

          {/* Pen Color Choices & Size Preset */}
          {activeDrawingTool === 'pen' && (
            <div className="flex items-center gap-1.5 pl-1 pr-1.5 border-l border-zinc-200">
              {PEN_COLORS.map((c) => (
                <button
                  key={c.value}
                  onClick={() => setActiveStrokeColor(c.value)}
                  title={c.name}
                  className={`w-3.5 h-3.5 rounded-full ${c.bg} transition-transform ${
                    activeStrokeColor === c.value ? 'scale-125 ring-2 ring-zinc-600' : 'opacity-60 hover:opacity-100'
                  }`}
                />
              ))}

              <div className="w-[1px] h-3 bg-zinc-200 mx-0.5" />

              {PEN_SIZES.map((s) => (
                <button
                  key={s.size}
                  onClick={() => setActiveStrokeSize(s.size)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                    activeStrokeSize === s.size
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-500 hover:bg-zinc-100'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {/* 4. Selective Eraser Tool (點選單筆劃線刪除) */}
          <button
            onClick={() => setActiveDrawingTool('eraser')}
            title="橡皮擦 (點選或滑過任一劃線即可單獨刪除那一段)"
            className={`p-1.5 rounded-full transition-all flex items-center gap-1 ${
              activeDrawingTool === 'eraser'
                ? 'bg-red-100 text-red-950 ring-2 ring-red-400 font-medium'
                : 'hover:bg-zinc-100 text-zinc-600'
            }`}
          >
            <Eraser className="w-3.5 h-3.5 text-red-500" />
            {activeDrawingTool === 'eraser' && (
              <span className="text-[11px] font-sans pr-1">橡皮擦</span>
            )}
          </button>

          {/* 5. Undo Last Stroke (復原上一筆) */}
          <button
            onClick={() => undoStroke(currentPage)}
            title="復原上一筆 (Ctrl+Z)"
            className="p-1.5 rounded-full hover:bg-zinc-100 text-zinc-600 hover:text-zinc-900 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="w-[1px] h-4 bg-zinc-200 mx-1" />

        {/* Zoom & Rotate */}
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => setScale((s) => Math.max(0.6, s - 0.15))}
            title="縮小"
            className="p-1 rounded-full hover:bg-zinc-100 transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>

          <span className="font-mono text-[11px] w-9 text-center select-none text-zinc-500">
            {Math.round(scale * 100)}%
          </span>

          <button
            onClick={() => setScale((s) => Math.min(2.5, s + 0.15))}
            title="放大"
            className="p-1 rounded-full hover:bg-zinc-100 transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setRotation((r) => r + 90)}
            title="旋轉 90°"
            className="p-1 rounded-full hover:bg-zinc-100 transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => {
              setSelectedPassage('');
              setIsTextDrawerOpen((open) => !open);
            }}
            title="原文選字與一鍵翻譯段落"
            className={`px-2 py-1 rounded-full transition-colors flex items-center gap-1 cursor-pointer ${
              isTextDrawerOpen
                ? 'bg-zinc-900 text-white'
                : 'hover:bg-zinc-100 text-zinc-700'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span className="hidden md:inline text-[11px] font-medium">原文選字</span>
          </button>

          <label
            title="開啟或更換新論文"
            className="p-1 rounded-full hover:bg-zinc-100 transition-colors cursor-pointer text-zinc-700"
          >
            <Upload className="w-3.5 h-3.5" />
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) loadPdf(f);
              }}
            />
          </label>
        </div>
      </div>

      {/* Selectable Extracted Source Text Drawer */}
      {isTextDrawerOpen && (
        <div className="absolute inset-x-4 bottom-16 top-4 z-40 bg-white/98 backdrop-blur-md border border-zinc-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-200 bg-zinc-50/80 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-zinc-700 shrink-0" />
              <span className="text-xs font-semibold text-zinc-900 truncate">
                第 {currentPage} 頁原文選字
              </span>
              <span className="text-[11px] text-zinc-400 hidden sm:inline">
                （反白文字或點擊段落即可送出翻譯）
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!selectedPassage}
                onClick={() => {
                  if (!selectedPassage) return;
                  setPendingCustomText(selectedPassage);
                  setSelectedPassage('');
                  setIsTextDrawerOpen(false);
                }}
                className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-30 text-white text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-yellow-400" />
                <span>⚡ 翻譯選取段落</span>
              </button>

              <button
                type="button"
                onClick={() => setIsTextDrawerOpen(false)}
                title="關閉原文選字面板"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-200/60 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            onMouseUp={() => {
              const sel = window.getSelection()?.toString().trim() || '';
              setSelectedPassage(sel);
            }}
            onKeyUp={() => {
              const sel = window.getSelection()?.toString().trim() || '';
              setSelectedPassage(sel);
            }}
            className="flex-1 overflow-y-auto p-4 md:p-6 space-y-3 select-text custom-scrollbar"
          >
            {!(extractedPages[currentPage] || '').trim() ? (
              <div className="py-16 text-center text-xs text-zinc-400">
                第 {currentPage} 頁尚無可選取的提取文字（可能仍在載入或為掃描圖檔）。
              </div>
            ) : (
              (extractedPages[currentPage] || '')
                .split(/\n\s*\n/)
                .map((para) => para.trim())
                .filter(Boolean)
                .map((para, idx) => (
                  <div
                    key={idx}
                    onClick={() => {
                      const sel = window.getSelection()?.toString().trim();
                      if (!sel) {
                        setSelectedPassage(para);
                      }
                    }}
                    className={`p-3 rounded-xl border text-xs leading-relaxed text-zinc-800 whitespace-pre-wrap transition-colors ${
                      selectedPassage === para
                        ? 'bg-amber-50/70 border-amber-300'
                        : 'bg-zinc-50/50 border-zinc-200/80 hover:border-zinc-300 hover:bg-white'
                    }`}
                  >
                    {para}
                  </div>
                ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
