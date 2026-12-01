import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { Store } from "@/lib/store";
import {
  PRIVATE_VIDEOS_DIR,
  VIDEO_STREAM_CHUNK_SIZE,
  createPlaybackSession,
  isDownloaderToolRequest
} from "@/lib/videoSecurity";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const video = Store.getProtectedVideoByShareId(id);

  if (!video) {
    return NextResponse.json({ error: "Protected video not found" }, { status: 404 });
  }

  // 1. Block SaveFrom.net, yt-dlp, curl, wget, IDM, and cross-origin scrapers
  const botCheck = isDownloaderToolRequest(req);
  if (botCheck.blocked) {
    Store.incrementBlockedAttempt(video.shareId);
    return NextResponse.json(
      { error: botCheck.reason || "Automated downloaders and external scrapers are blocked" },
      { status: 403 }
    );
  }

  if (!video.isActive) {
    return NextResponse.json({ error: "This video link has been paused by the owner" }, { status: 403 });
  }

  if (video.expiresAt && new Date(video.expiresAt).getTime() < Date.now()) {
    return NextResponse.json({ error: "This shared video link has expired" }, { status: 410 });
  }

  let body: { passcode?: string; supportsSubtle?: boolean } = {};
  try {
    body = await req.json();
  } catch {}

  if (video.passcode && video.passcode.trim().length > 0) {
    if ((body.passcode || "").trim() !== video.passcode.trim()) {
      return NextResponse.json({ error: "Incorrect access passcode", requiresPasscode: true }, { status: 401 });
    }
  }

  const filePath = path.join(PRIVATE_VIDEOS_DIR, video.fileName);
  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: "Video media file missing from vault" }, { status: 404 });
  }

  const stat = fs.statSync(filePath);
  const totalChunks = Math.max(1, Math.ceil(stat.size / VIDEO_STREAM_CHUNK_SIZE));
  const cipherMode = body.supportsSubtle ? "aes-256-gcm" : "sha256-ctr";

  const session = createPlaybackSession(
    video.shareId,
    req.headers.get("user-agent"),
    cipherMode
  );

  Store.incrementVideoView(video.shareId);

  const response = NextResponse.json(
    {
      ticket: session.ticket,
      keyB64: session.keyB64,
      cipher: session.cipher,
      chunkSize: VIDEO_STREAM_CHUNK_SIZE,
      totalChunks,
      fileSize: stat.size,
      mimeType: video.mimeType,
      expiresAt: session.expiresAt
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
        "Pragma": "no-cache",
        "X-Robots-Tag": "noindex, nofollow"
      }
    }
  );

  const proto = req.headers.get("x-forwarded-proto") || (req.url.startsWith("https://") ? "https" : "http");
  const isHttps = proto.includes("https");

  // Split-secret binding: HttpOnly cookie cannot be read by JS or copied from URL bar
  response.cookies.set(session.cookieName, session.cookieValue, {
    httpOnly: true,
    sameSite: "strict",
    secure: isHttps,
    path: "/api/v1/videos",
    maxAge: 60 * 15
  });

  return response;
}
