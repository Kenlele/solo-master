'use client';

import React, { useRef } from 'react';
import { Upload } from 'lucide-react';
import { usePDFViewer } from '@/hooks/usePDFViewer';

interface DropZoneProps {
  onFileSelect?: (file: File) => void;
}

export function DropZone({ onFileSelect }: DropZoneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { loadPdf, isLoading } = usePDFViewer();

  // NOTE: Drag-and-drop is handled globally by the window listeners in SplitView.
  // Do NOT stop propagation of drag events here: swallowing `dragleave`/`drop`
  // leaves SplitView's full-screen "drop to open" overlay stuck on screen.

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (onFileSelect) {
        onFileSelect(file);
      } else {
        await loadPdf(file);
      }
    }
  };

  return (
    <div
      onClick={() => fileInputRef.current?.click()}
      className="h-full w-full flex flex-col items-center justify-center p-8 cursor-pointer transition-all duration-150 bg-[#fafafa] hover:bg-zinc-100/50"
    >
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileInputChange}
        accept="application/pdf,.pdf"
        className="hidden"
      />

      <div className="max-w-md w-full p-10 rounded-2xl border-2 border-dashed border-zinc-200 hover:border-zinc-400 flex flex-col items-center text-center bg-white shadow-xs transition-all duration-200">
        <div className="w-12 h-12 mb-4 rounded-full bg-zinc-50 border border-zinc-200 flex items-center justify-center text-zinc-600">
          {isLoading ? (
            <div className="w-5 h-5 border-2 border-zinc-600 border-t-transparent rounded-full animate-spin" />
          ) : (
            <Upload className="w-5 h-5" />
          )}
        </div>

        <h3 className="text-base font-semibold text-zinc-900 mb-1">
          {isLoading ? '正在載入並解析論文...' : '拖曳論文 PDF 至此處'}
        </h3>
        
        <p className="text-xs text-zinc-400">
          或點擊選擇本機檔案，左側將立即呈現原文，右側即時翻譯
        </p>
      </div>
    </div>
  );
}
