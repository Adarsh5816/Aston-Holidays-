import { NextRequest, NextResponse, after } from "next/server";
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
export const preferredRegion = "bom1";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const clientIp = getClientIp(req);

  // Run video lookup, rate-limit check, and request body parse in parallel
  const [video, rl, body] = await Promise.all([
    Store.getProtectedVideoByShareIdLive(id),
    checkRateLimitDistributed(`vid-sess:${id}:${clientIp}`, 20, 60),
    req.json().catch(() => ({} as { passcode?: string; supportsSubtle?: boolean }))
  ]);

  if (!video) {
    return NextResponse.json({ error: "Protected video not found" }, { status: 404 });
  }

  if (rl.limited) {
    return NextResponse.json(
      { error: "Too many playback requests. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  // Block SaveFrom.net, yt-dlp, curl, wget, IDM, and cross-origin scrapers
  const botCheck = isDownloaderToolRequest(req);
  if (botCheck.blocked) {
    after(() => Store.incrementBlockedAttempt(video.shareId));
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

  if (video.passcodeHash && video.passcodeHash.trim().length > 0) {
    const entered = String(body?.passcode || "").trim();
    if (!verifyPassword(entered, video.passcodeHash)) {
      return NextResponse.json(
        { error: "Incorrect access passcode", requiresPasscode: true },
        { status: 401 }
      );
    }
  }

  let fileSize = Number(video.fileSize) || 0;
  if (!fileSize) {
    const probe = await readProtectedVideoSlice(video.fileName, video.storageBackend, 0, 1);
    if (!probe) {
      return NextResponse.json({ error: "Video media file missing from vault" }, { status: 404 });
    }
    fileSize = probe.totalSize;
  }

  const totalChunks = Math.max(1, Math.ceil(fileSize / VIDEO_STREAM_CHUNK_SIZE));
  const cipherMode = body?.supportsSubtle ? "aes-256-gcm" : "sha256-ctr";

  const session = createPlaybackSession(
    video.shareId,
    req.headers.get("user-agent"),
    cipherMode,
    video.fileName,
    video.storageBackend || "local"
  );

  after(() => Store.incrementVideoViewDirect(video.id, video.shareId, video.views || 0));

  const response = NextResponse.json(
    {
      ticket: session.ticket,
      keyB64: session.keyB64,
      cipher: session.cipher,
      chunkSize: VIDEO_STREAM_CHUNK_SIZE,
      totalChunks,
      fileSize,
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
