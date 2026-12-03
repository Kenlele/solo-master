'use client';

import React, { useEffect, useState, useRef } from 'react';
import { Terminal } from 'lucide-react';
import { usePDFViewer } from '@/hooks/usePDFViewer';

export function AgentStatusBadge() {
  const { loadPdf } = usePDFViewer();
  const [agentStatus, setAgentStatus] = useState<{
    name: string;
    status: string;
    port: number;
  }>({
    name: '',
    status: 'connected',
    port: 3000,
  });

  const lastProcessedDocIdRef = useRef<string | null>(null);

  // Poll lightweight metadata for CLI `/solo-master <pdf>` commands from the agent
  useEffect(() => {
    let isSubscribed = true;

    async function checkAgentEvents() {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      try {
        const res = await fetch('/api/agent/open-pdf');
        if (!res.ok || !isSubscribed) return;
        const data = await res.json();

        if (data.agent && isSubscribed) {
          setAgentStatus(data.agent);
        }

        const activeDoc = data.activeDocument;
        if (
          activeDoc &&
          activeDoc.id !== lastProcessedDocIdRef.current &&
          activeDoc.url
        ) {
          lastProcessedDocIdRef.current = activeDoc.id;

          // Fetch binary PDF only when a new document ID is detected
          const pdfRes = await fetch(activeDoc.url);
          if (!pdfRes.ok || !isSubscribed) return;
          const arrayBuffer = await pdfRes.arrayBuffer();

          console.log(`[Agent Bridge] 接收到來自 Agent CLI 的文件: ${activeDoc.name}`);
          await loadPdf(arrayBuffer, activeDoc.name, activeDoc.filePath, activeDoc.id, {
            skipServerUpload: true,
          });
        }
      } catch {
        // quiet fail on network blip
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkAgentEvents();
      }
    };

    const interval = setInterval(checkAgentEvents, 1500);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    checkAgentEvents();

    return () => {
      isSubscribed = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadPdf]);

  return (
    <div
      title="已連線至本機 Agent，可在終端機輸入 /solo-master xxx.pdf 遠端開啟論文"
      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-50 border border-zinc-200 text-zinc-700 text-[11px] font-mono shadow-2xs select-none hover:bg-zinc-100 transition-colors cursor-default"
    >
      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
      <span className="font-semibold text-zinc-900 flex items-center gap-1">
        <Terminal className="w-3 h-3 text-zinc-600" />
        Agent: {agentStatus.name || 'Antigravity Agent'}
      </span>
      <span className="text-zinc-400">· Ready</span>
    </div>
  );
}
