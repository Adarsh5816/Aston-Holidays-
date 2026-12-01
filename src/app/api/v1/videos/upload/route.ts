import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { Store } from "@/lib/store";
import { ProtectedVideo } from "@/lib/types";
import { PRIVATE_VIDEOS_DIR } from "@/lib/videoSecurity";
import { hashPassword, requireAuth } from "@/lib/auth";
import {
  checkRateLimitDistributed,
  detectVideoMagicBytes,
  getClientIp,
  resolveSafePath,
  sanitizeString
} from "@/lib/security";
import {
  assembleProtectedVideoFromSupabase,
  storeProtectedVideoBuffer,
  storeProtectedVideoChunkToSupabase,
  storeProtectedVideoFile
} from "@/lib/storage";
import { isSupabaseAdminConfigured } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".ogg", ".ogv"]);
const MAX_CHUNK_BYTES = 5 * 1024 * 1024; // 5 MB max per chunk
const MAX_VIDEO_BYTES = 250 * 1024 * 1024; // 250 MB total max

const EXT_TO_MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/mp4",
  ".m4v": "video/mp4",
  ".ogg": "video/ogg",
  ".ogv": "video/ogg"
};

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  const clientIp = getClientIp(req);
  const rl = await checkRateLimitDistributed(`video-upload:${auth.session.sub}:${clientIp}`, 250, 60);
  if (rl.limited) {
    return NextResponse.json(
      { error: "Upload rate limit exceeded" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const formData = await req.formData();
    const chunk = formData.get("chunk") as File | null;
    const rawUploadId = String(formData.get("uploadId") || "");
    const chunkIndex = Number(formData.get("chunkIndex") || 0);
    const totalChunks = Number(formData.get("totalChunks") || 1);
    const originalName = String(formData.get("fileName") || "video.mp4");
    const providedMime = String(formData.get("mimeType") || "");

    const title = sanitizeString(formData.get("title") || "", 200);
    const description = sanitizeString(formData.get("description") || "", 2000);
    const watermarkText = sanitizeString(formData.get("watermarkText") || "", 120);
    const passcode = String(formData.get("passcode") || "").trim().slice(0, 80);
    const expiresInDays = Math.max(0, Math.min(365, Number(formData.get("expiresInDays") || 0) || 0));

    if (!chunk || typeof chunk.arrayBuffer !== "function") {
      return NextResponse.json({ error: "No video chunk received" }, { status: 400 });
    }

    if (
      !Number.isInteger(chunkIndex) ||
      !Number.isInteger(totalChunks) ||
      chunkIndex < 0 ||
      totalChunks < 1 ||
      totalChunks > 200 ||
      chunkIndex >= totalChunks
    ) {
      return NextResponse.json({ error: "Invalid chunk index or count" }, { status: 400 });
    }

    const safeUploadId = rawUploadId.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeUploadId || safeUploadId.length < 4) {
      return NextResponse.json({ error: "Invalid uploadId" }, { status: 400 });
    }

    const origExt = path.extname(originalName).toLowerCase() || ".mp4";
    if (!ALLOWED_VIDEO_EXTS.has(origExt)) {
      return NextResponse.json(
        { error: `Unsupported video format (${origExt}). Allowed: MP4, WebM, MOV, M4V, OGG.` },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await chunk.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_CHUNK_BYTES) {
      return NextResponse.json({ error: "Chunk size out of bounds (max 5 MB per chunk)" }, { status: 413 });
    }

    if (chunkIndex === 0 && !detectVideoMagicBytes(buffer, origExt)) {
      return NextResponse.json(
        { error: "Invalid video file signature: binary header does not match declared video container." },
        { status: 400 }
      );
    }

    const mimeType =
      EXT_TO_MIME[origExt] ||
      (providedMime.startsWith("video/") ? providedMime : "video/mp4");
    const shareId = `ast_${crypto.randomBytes(6).toString("base64url")}`;
    const storedFileName = `${shareId}${origExt}`;

    let fileSize = 0;
    let storageBackend: "supabase" | "local" = "local";

    if (isSupabaseAdminConfigured()) {
      if (totalChunks === 1) {
        storageBackend = await storeProtectedVideoBuffer(buffer, storedFileName, mimeType);
        fileSize = buffer.length;
      } else {
        await storeProtectedVideoChunkToSupabase(safeUploadId, chunkIndex, buffer);

        if (chunkIndex < totalChunks - 1) {
          return NextResponse.json({
            success: true,
            completed: false,
            chunkIndex,
            totalChunks
          });
        }

        const assembled = await assembleProtectedVideoFromSupabase(
          safeUploadId,
          totalChunks,
          storedFileName,
          mimeType,
          MAX_VIDEO_BYTES
        );
        fileSize = assembled.fileSize;
        storageBackend = "supabase";
      }
    } else {
      if (process.env.VERCEL) {
        return NextResponse.json(
          {
            error:
              "Server storage not configured: SUPABASE_SERVICE_ROLE_KEY is required on Vercel for Protected Video Vault uploads."
          },
          { status: 500 }
        );
      }

      const tmpDir = path.join(PRIVATE_VIDEOS_DIR, "_tmp");
      if (!fs.existsSync(PRIVATE_VIDEOS_DIR)) {
        fs.mkdirSync(PRIVATE_VIDEOS_DIR, { recursive: true });
      }
      if (!fs.existsSync(tmpDir)) {
        fs.mkdirSync(tmpDir, { recursive: true });
      }

      const safeTmpCheck = resolveSafePath(tmpDir, [`${safeUploadId}.part`]);
      if (!safeTmpCheck.safe) {
        return NextResponse.json({ error: safeTmpCheck.reason }, { status: 400 });
      }
      const tmpPath = safeTmpCheck.fullPath;

      if (chunkIndex === 0) {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
        fs.writeFileSync(tmpPath, buffer);
      } else {
        if (!fs.existsSync(tmpPath)) {
          return NextResponse.json({ error: "Upload session expired or missing part 0" }, { status: 409 });
        }
        const existingSize = fs.statSync(tmpPath).size;
        if (existingSize + buffer.length > MAX_VIDEO_BYTES) {
          try { fs.unlinkSync(tmpPath); } catch {}
          return NextResponse.json({ error: "Video exceeds 250 MB maximum vault limit" }, { status: 413 });
        }
        fs.appendFileSync(tmpPath, buffer);
      }

      if (chunkIndex < totalChunks - 1) {
        return NextResponse.json({
          success: true,
          completed: false,
          chunkIndex,
          totalChunks
        });
      }

      const safeFinalCheck = resolveSafePath(PRIVATE_VIDEOS_DIR, [storedFileName]);
      if (!safeFinalCheck.safe) {
        return NextResponse.json({ error: safeFinalCheck.reason }, { status: 400 });
      }
      const finalPath = safeFinalCheck.fullPath;
      fs.renameSync(tmpPath, finalPath);

      fileSize = fs.statSync(finalPath).size;
      storageBackend = await storeProtectedVideoFile(finalPath, storedFileName, mimeType);
    }

    const expiresAt =
      expiresInDays > 0
        ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()
        : undefined;

    const cleanBaseTitle = path.basename(originalName, origExt).replace(/[_-]+/g, " ").trim();
    const passcodeHash = passcode ? hashPassword(passcode) : undefined;

    const videoRecord: ProtectedVideo = {
      id: `vid-${Date.now()}`,
      shareId,
      title: title || cleanBaseTitle || "Protected Aston Video",
      description: description || undefined,
      fileName: storedFileName,
      storageBackend,
      originalName: sanitizeString(originalName, 140),
      mimeType,
      fileSize,
      watermarkText: watermarkText || "Aston Holidays • Protected Stream",
      isActive: true,
      views: 0,
      blockedAttempts: 0,
      passcodeHash,
      expiresAt,
      createdAt: new Date().toISOString()
    };

    await Store.saveProtectedVideo(videoRecord);

    const { fileName: _hiddenPath, passcodeHash: _hiddenHash, ...safeVideo } = videoRecord;
    return NextResponse.json(
      {
        success: true,
        completed: true,
        video: {
          ...safeVideo,
          hasPasscode: Boolean(passcodeHash)
        }
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error("Protected video upload error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to upload protected video" },
      { status: 500 }
    );
  }
}
