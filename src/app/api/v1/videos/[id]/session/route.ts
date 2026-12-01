import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { verifyPassword } from "@/lib/auth";
import { checkRateLimitDistributed, getClientIp } from "@/lib/security";
import { readProtectedVideoSlice } from "@/lib/storage";
import {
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
  const video = await Store.getProtectedVideoByShareIdLive(id);

  if (!video) {
    return NextResponse.json({ error: "Protected video not found" }, { status: 404 });
  }

  // Rate limit session handshakes (prevents passcode brute-force & scraper flooding)
  const clientIp = getClientIp(req);
  const rl = await checkRateLimitDistributed(`vid-sess:${id}:${clientIp}`, 20, 60);
  if (rl.limited) {
    return NextResponse.json(
      { error: "Too many playback requests. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  // Block SaveFrom.net, yt-dlp, curl, wget, IDM, and cross-origin scrapers
  const botCheck = isDownloaderToolRequest(req);
  if (botCheck.blocked) {
    await Store.incrementBlockedAttempt(video.shareId);
    return NextResponse.json(
      { error: botCheck.reason || "Automated downloaders and external scrapers are blocked" },
      { status: 403 }
    );
  }

  if (!video.isActive) {
    return NextResponse.json(
      { error: "This video link has been paused by the owner" },
      { status: 403 }
    );
  }

  if (video.expiresAt && new Date(video.expiresAt).getTime() < Date.now()) {
    return NextResponse.json({ error: "This shared video link has expired" }, { status: 410 });
  }

  let body: { passcode?: string; supportsSubtle?: boolean } = {};
  try {
    body = await req.json();
  } catch {}

  if (video.passcodeHash && video.passcodeHash.trim().length > 0) {
    const entered = String(body.passcode || "").trim();
    if (!verifyPassword(entered, video.passcodeHash)) {
      return NextResponse.json(
        { error: "Incorrect access passcode", requiresPasscode: true },
        { status: 401 }
      );
    }
  }

  const probe = await readProtectedVideoSlice(video.fileName, video.storageBackend, 0, 1);
  if (!probe) {
    return NextResponse.json({ error: "Video media file missing from vault" }, { status: 404 });
  }

  const totalChunks = Math.max(1, Math.ceil(probe.totalSize / VIDEO_STREAM_CHUNK_SIZE));
  const cipherMode = body.supportsSubtle ? "aes-256-gcm" : "sha256-ctr";

  const session = createPlaybackSession(
    video.shareId,
    req.headers.get("user-agent"),
    cipherMode
  );

  await Store.incrementVideoView(video.shareId);

  const response = NextResponse.json(
    {
      ticket: session.ticket,
      keyB64: session.keyB64,
      cipher: session.cipher,
      chunkSize: VIDEO_STREAM_CHUNK_SIZE,
      totalChunks,
      fileSize: probe.totalSize,
      mimeType: video.mimeType,
      expiresAt: session.expiresAt
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
        "Pragma": "no-cache",
        "X-Robots-Tag": "noindex, nofollow",
        "Cross-Origin-Resource-Policy": "same-origin"
      }
    }
  );

  const proto = req.headers.get("x-forwarded-proto") || (req.url.startsWith("https://") ? "https" : "http");
  const isHttps = proto.includes("https");

  response.cookies.set(session.cookieName, session.cookieValue, {
    httpOnly: true,
    sameSite: "strict",
    secure: isHttps,
    path: "/api/v1/videos",
    maxAge: 60 * 15
  });

  return response;
}
