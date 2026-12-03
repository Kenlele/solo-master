import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  MAX_PDF_SIZE_BYTES,
  isPathInsideDir,
  isPdfBuffer,
  sanitizeFileId,
} from '@/lib/security';
import { detectAgentName } from '@/lib/agentDetect';

export const runtime = 'nodejs';

const STORAGE_DIR = path.join(process.cwd(), 'storage', 'papers');

async function ensureStorageDir() {
  if (!fs.existsSync(/* turbopackIgnore: true */ STORAGE_DIR)) {
    await fs.promises.mkdir(/* turbopackIgnore: true */ STORAGE_DIR, { recursive: true });
  }
}

// Server-side active document metadata store (binary is served via /api/agent/file)
let currentActiveDocument: {
  id: string;
  name: string;
  size: number;
  filePath?: string;
  url: string;
  updatedAt: number;
} | null = null;

let currentAgentInfo: {
  name: string;
  status: string;
  port: number;
} = {
  name: detectAgentName(),
  status: 'connected',
  port: 3000,
};

export async function GET() {
  return NextResponse.json({
    activeDocument: currentActiveDocument,
    agent: currentAgentInfo,
  });
}

export async function POST(req: NextRequest) {
  try {
    await ensureStorageDir();
    const body = await req.json();
    const { filePath, agent, agentName, base64Data } = body;
    let { fileName } = body;

    const rawHeaderAgent = req.headers.get('x-agent-name');
    let decodedHeaderAgent = '';
    if (rawHeaderAgent) {
      try {
        decodedHeaderAgent = decodeURIComponent(rawHeaderAgent);
      } catch {
        decodedHeaderAgent = rawHeaderAgent;
      }
    }

    const reqAgentName = agentName || agent?.name || decodedHeaderAgent;
    if (reqAgentName) {
      currentAgentInfo = {
        name: reqAgentName,
        status: 'connected',
        port: 3000,
      };
    }

    let fileBuffer: Buffer | null = null;

    // Require base64Data directly from CLI/client instead of reading arbitrary disk paths via HTTP
    if (typeof base64Data === 'string' && base64Data.length > 0) {
      fileBuffer = Buffer.from(base64Data, 'base64');
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return NextResponse.json(
        { error: '請提供有效的 base64Data PDF 內容' },
        { status: 400 }
      );
    }

    if (fileBuffer.length > MAX_PDF_SIZE_BYTES) {
      return NextResponse.json(
        { error: 'PDF 檔案大小超過 100 MB 上限' },
        { status: 413 }
      );
    }

    if (!isPdfBuffer(fileBuffer)) {
      return NextResponse.json(
        { error: '無效的 PDF 檔案格式' },
        { status: 400 }
      );
    }

    fileName = path.basename(
      typeof fileName === 'string' && fileName.trim()
        ? fileName
        : typeof filePath === 'string' && filePath.trim()
          ? path.basename(filePath)
          : 'paper.pdf'
    );
    const docId = `doc-${fileName}-${Date.now()}`;

    // Persist copy in local storage/papers/ for lightweight binary streaming & history reload
    const sanitizedId = sanitizeFileId(docId);
    const targetStorageName = sanitizedId.toLowerCase().endsWith('.pdf')
      ? sanitizedId
      : `${sanitizedId}.pdf`;
    const targetStoragePath = path.join(STORAGE_DIR, targetStorageName);

    if (!isPathInsideDir(targetStoragePath, STORAGE_DIR)) {
      return NextResponse.json({ error: '無效的檔案識別碼' }, { status: 400 });
    }

    await fs.promises.writeFile(/* turbopackIgnore: true */ targetStoragePath, fileBuffer);

    currentActiveDocument = {
      id: docId,
      name: fileName,
      size: fileBuffer.length,
      filePath: targetStoragePath,
      url: `/api/agent/file?id=${encodeURIComponent(docId)}`,
      updatedAt: Date.now(),
    };

    return NextResponse.json({
      success: true,
      message: `已成功載入 ${fileName} 至 Web 閱讀器`,
      document: {
        id: currentActiveDocument.id,
        name: currentActiveDocument.name,
        size: currentActiveDocument.size,
        filePath: currentActiveDocument.filePath,
        url: currentActiveDocument.url,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to open PDF';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
