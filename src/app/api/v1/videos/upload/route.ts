import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { Store } from "@/lib/store";
import { ProtectedVideo } from "@/lib/types";
import { PRIVATE_VIDEOS_DIR } from "@/lib/videoSecurity";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".ogg", ".ogv"]);

const EXT_TO_MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/mp4", // MP4 container playback compatibility
  ".m4v": "video/mp4",
  ".ogg": "video/ogg",
  ".ogv": "video/ogg"
};

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const chunk = formData.get("chunk") as File | null;
    const rawUploadId = String(formData.get("uploadId") || "");
    const chunkIndex = Number(formData.get("chunkIndex") || 0);
    const totalChunks = Number(formData.get("totalChunks") || 1);
    const originalName = String(formData.get("fileName") || "video.mp4");
    const providedMime = String(formData.get("mimeType") || "");

    const title = String(formData.get("title") || "").trim();
    const description = String(formData.get("description") || "").trim();
    const watermarkText = String(formData.get("watermarkText") || "").trim();
    const passcode = String(formData.get("passcode") || "").trim();
    const expiresInDays = Number(formData.get("expiresInDays") || 0);

    if (!chunk || typeof chunk.arrayBuffer !== "function") {
      return NextResponse.json({ error: "No video chunk received" }, { status: 400 });
    }

    const safeUploadId = rawUploadId.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeUploadId) {
      return NextResponse.json({ error: "Invalid uploadId" }, { status: 400 });
    }

    const origExt = path.extname(originalName).toLowerCase() || ".mp4";
    if (!ALLOWED_VIDEO_EXTS.has(origExt)) {
      return NextResponse.json(
        { error: `Unsupported video format (${origExt}). Allowed: MP4, WebM, MOV, M4V, OGG.` },
        { status: 400 }
      );
    }

    const tmpDir = path.join(PRIVATE_VIDEOS_DIR, "_tmp");
    if (!fs.existsSync(PRIVATE_VIDEOS_DIR)) {
      fs.mkdirSync(PRIVATE_VIDEOS_DIR, { recursive: true });
    }
    if (!fs.existsSync(tmpDir)) {
      fs.mkdirSync(tmpDir, { recursive: true });
    }

    const tmpPath = path.join(tmpDir, `${safeUploadId}.part`);
    const buffer = Buffer.from(await chunk.arrayBuffer());

    if (chunkIndex === 0) {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
      fs.writeFileSync(tmpPath, buffer);
    } else {
      if (!fs.existsSync(tmpPath)) {
        return NextResponse.json({ error: "Upload session expired or missing part 0" }, { status: 409 });
      }
      fs.appendFileSync(tmpPath, buffer);
    }

    // Wait for remaining chunks
    if (chunkIndex < totalChunks - 1) {
      return NextResponse.json({
        success: true,
        completed: false,
        chunkIndex,
        totalChunks
      });
    }

    // Final chunk received -> seal inside private_videos/ outside public/
    const shareId = `ast_${crypto.randomBytes(6).toString("base64url")}`;
    const storedFileName = `${shareId}${origExt}`;
    const finalPath = path.join(PRIVATE_VIDEOS_DIR, storedFileName);
    fs.renameSync(tmpPath, finalPath);

    const stat = fs.statSync(finalPath);
    const mimeType =
      EXT_TO_MIME[origExt] ||
      (providedMime.startsWith("video/") ? providedMime : "video/mp4");

    const expiresAt =
      expiresInDays > 0
        ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()
        : undefined;

    const cleanBaseTitle = path.basename(originalName, origExt).replace(/[_-]+/g, " ").trim();
    const videoRecord: ProtectedVideo = {
      id: `vid-${Date.now()}`,
      shareId,
      title: title || cleanBaseTitle || "Protected Aston Video",
      description: description || undefined,
      fileName: storedFileName,
      originalName,
      mimeType,
      fileSize: stat.size,
      watermarkText: watermarkText || "Aston Holidays • Protected Stream",
      isActive: true,
      views: 0,
      blockedAttempts: 0,
      passcode: passcode || undefined,
      expiresAt,
      createdAt: new Date().toISOString()
    };

    Store.saveProtectedVideo(videoRecord);

    const { fileName: _hiddenPath, passcode: _hiddenCode, ...safeVideo } = videoRecord;
    return NextResponse.json(
      {
        success: true,
        completed: true,
        video: {
          ...safeVideo,
          hasPasscode: Boolean(passcode)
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
