import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  MAX_PDF_SIZE_BYTES,
  isPathInsideDir,
  isPdfBuffer,
  isPdfExtension,
  sanitizeFileId,
} from '@/lib/security';

export const runtime = 'nodejs';

// Local storage folder in current working directory
const STORAGE_DIR = path.join(process.cwd(), 'storage', 'papers');

async function ensureStorageDir() {
  if (!fs.existsSync(/* turbopackIgnore: true */ STORAGE_DIR)) {
    await fs.promises.mkdir(/* turbopackIgnore: true */ STORAGE_DIR, { recursive: true });
  }
}

async function resolveSafeStoragePdf(candidate: string): Promise<string | null> {
  const resolved = path.resolve(candidate);
  if (!isPathInsideDir(resolved, STORAGE_DIR)) return null;
  if (!isPdfExtension(resolved)) return null;
  try {
    const stat = await fs.promises.stat(/* turbopackIgnore: true */ resolved);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }
  return resolved;
}

/**
 * GET: Retrieve cached PDF file strictly from storage/papers/
 */
export async function GET(req: NextRequest) {
  try {
    await ensureStorageDir();
    const { searchParams } = new URL(req.url);
    const fileId = searchParams.get('id');
    const filePath = searchParams.get('path');
    const fileNameParam = searchParams.get('name');

    let targetPath: string | null = null;

    // 1. Check if fileId exists in storage/papers/
    if (fileId) {
      const sanitizedId = sanitizeFileId(fileId);
      const candidates = [
        path.join(STORAGE_DIR, `${sanitizedId}.pdf`),
        path.join(STORAGE_DIR, sanitizedId),
      ];
      for (const candidate of candidates) {
        targetPath = await resolveSafeStoragePdf(candidate);
        if (targetPath) break;
      }
    }

    // 2. Allow filePath ONLY if it strictly points inside storage/papers/
    if (!targetPath && filePath) {
      const resolved = path.isAbsolute(filePath)
        ? filePath
        : path.resolve(STORAGE_DIR, filePath);
      targetPath = await resolveSafeStoragePdf(resolved);
    }

    // 3. Check storage/papers/ by sanitized fileName
    if (!targetPath && fileNameParam) {
      const sanitizedName = sanitizeFileId(fileNameParam);
      targetPath = await resolveSafeStoragePdf(path.join(STORAGE_DIR, sanitizedName));
    }

    if (!targetPath) {
      return NextResponse.json(
        { error: `找不到本機暫存檔案: ${fileId || fileNameParam || 'unknown'}` },
        { status: 404 }
      );
    }

    const fileBuffer = await fs.promises.readFile(/* turbopackIgnore: true */ targetPath);
    const fileName = path.basename(targetPath);

    return new Response(new Uint8Array(fileBuffer), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${encodeURIComponent(fileName)}"`,
        'X-File-Name': encodeURIComponent(fileName),
        'X-File-Path': encodeURIComponent(targetPath),
        'X-File-Size': fileBuffer.byteLength.toString(),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to read file from local storage';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}

/**
 * POST: Upload and copy PDF into local temporary storage (storage/papers/)
 */
export async function POST(req: NextRequest) {
  try {
    await ensureStorageDir();
    const contentType = req.headers.get('content-type') || '';

    let fileId = '';
    let fileName = 'paper.pdf';
    let fileBuffer: Buffer | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      fileId = (formData.get('id') as string) || '';

      if (!file) {
        return NextResponse.json({ error: '未提供檔案' }, { status: 400 });
      }

      if (file.size > MAX_PDF_SIZE_BYTES) {
        return NextResponse.json({ error: 'PDF 檔案大小超過 100 MB 上限' }, { status: 413 });
      }

      fileName = path.basename(file.name || 'paper.pdf');
      const arrayBuffer = await file.arrayBuffer();
      fileBuffer = Buffer.from(arrayBuffer);
    } else {
      // JSON with base64Data only (never read arbitrary server paths)
      const body = await req.json();
      fileId = typeof body.id === 'string' ? body.id : '';
      fileName = path.basename(
        typeof body.name === 'string'
          ? body.name
          : typeof body.fileName === 'string'
            ? body.fileName
            : 'paper.pdf'
      );

      if (typeof body.base64Data === 'string' && body.base64Data.length > 0) {
        fileBuffer = Buffer.from(body.base64Data, 'base64');
      }
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return NextResponse.json({ error: '檔案內容為空' }, { status: 400 });
    }

    if (fileBuffer.length > MAX_PDF_SIZE_BYTES) {
      return NextResponse.json({ error: 'PDF 檔案大小超過 100 MB 上限' }, { status: 413 });
    }

    if (!isPdfBuffer(fileBuffer)) {
      return NextResponse.json({ error: '無效的 PDF 檔案格式' }, { status: 400 });
    }

    if (!fileId) {
      fileId = `doc-${fileName}-${fileBuffer.length}`;
    }

    const sanitizedId = sanitizeFileId(fileId);
    const targetFileName = sanitizedId.toLowerCase().endsWith('.pdf')
      ? sanitizedId
      : `${sanitizedId}.pdf`;
    const targetFilePath = path.join(STORAGE_DIR, targetFileName);

    if (!isPathInsideDir(targetFilePath, STORAGE_DIR)) {
      return NextResponse.json({ error: '無效的檔案識別碼' }, { status: 400 });
    }

    // Write file to local project storage
    await fs.promises.writeFile(/* turbopackIgnore: true */ targetFilePath, fileBuffer);

    return NextResponse.json({
      success: true,
      message: '檔案已自動暫存至本地專案資料夾',
      fileId,
      fileName,
      size: fileBuffer.length,
      storagePath: targetFilePath,
      url: `/api/agent/file?id=${encodeURIComponent(fileId)}`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to save file to storage';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}

/**
 * DELETE: Delete cached PDF from local storage when user removes from history
 */
export async function DELETE(req: NextRequest) {
  try {
    await ensureStorageDir();
    const { searchParams } = new URL(req.url);
    const fileId = searchParams.get('id');
    const filePath = searchParams.get('path');

    let deleted = false;

    if (fileId) {
      const sanitizedId = sanitizeFileId(fileId);
      const candidates = [
        path.join(STORAGE_DIR, `${sanitizedId}.pdf`),
        path.join(STORAGE_DIR, sanitizedId),
      ];

      for (const candidate of candidates) {
        const safePath = await resolveSafeStoragePdf(candidate);
        if (safePath) {
          await fs.promises.unlink(/* turbopackIgnore: true */ safePath);
          deleted = true;
        }
      }
    }

    if (filePath) {
      // Only delete if it strictly resides inside STORAGE_DIR and is a PDF file
      const normalizedTarget = path.resolve(filePath);
      const safePath = await resolveSafeStoragePdf(normalizedTarget);
      if (safePath) {
        await fs.promises.unlink(/* turbopackIgnore: true */ safePath);
        deleted = true;
      }
    }

    return NextResponse.json({
      success: true,
      message: deleted ? '已從本地暫存資料夾刪除該論文' : '暫存檔案已不存在',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete file from storage';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
