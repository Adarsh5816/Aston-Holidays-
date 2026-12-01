import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { Store } from "@/lib/store";
import {
  PRIVATE_VIDEOS_DIR,
  VIDEO_STREAM_CHUNK_SIZE,
  encryptVideoChunk,
  isDownloaderToolRequest,
  verifyPlaybackTicket
} from "@/lib/videoSecurity";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const video = Store.getProtectedVideoByShareId(id);

  if (!video) {
    return new NextResponse("Not Found", { status: 404 });
  }

  // 1. Block direct URL opening (Sec-Fetch-Site: none), external referers, curl/yt-dlp/IDM/SaveFrom
  const toolCheck = isDownloaderToolRequest(req);
  if (toolCheck.blocked) {
    Store.incrementBlockedAttempt(video.shareId);
    return new NextResponse(toolCheck.reason || "Forbidden", { status: 403 });
  }

  if (!video.isActive) {
    return new NextResponse("Link disabled", { status: 403 });
  }

  if (video.expiresAt && new Date(video.expiresAt).getTime() < Date.now()) {
    return new NextResponse("Link expired", { status: 410 });
  }

  // 2. Verify signed ticket + browser UA binding + HttpOnly SameSite=Strict cookie
  const ticket = req.nextUrl.searchParams.get("t");
  const verification = verifyPlaybackTicket(req, video.shareId, ticket);
  if (!verification.valid || !verification.keyBuf || !verification.cipher) {
    Store.incrementBlockedAttempt(video.shareId);
    return new NextResponse(verification.reason || "Unauthorized stream access", { status: 401 });
  }

  const chunkIndex = Number(req.nextUrl.searchParams.get("i"));
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    return new NextResponse("Invalid chunk index", { status: 400 });
  }

  const filePath = path.join(PRIVATE_VIDEOS_DIR, video.fileName);
  if (!fs.existsSync(filePath)) {
    return new NextResponse("Media missing", { status: 404 });
  }

  const stat = fs.statSync(filePath);
  const start = chunkIndex * VIDEO_STREAM_CHUNK_SIZE;
  if (start >= stat.size) {
    return new NextResponse("Chunk out of range", { status: 416 });
  }

  const bytesToRead = Math.min(VIDEO_STREAM_CHUNK_SIZE, stat.size - start);
  const plainBuf = Buffer.allocUnsafe(bytesToRead);
  const fd = fs.openSync(filePath, "r");
  try {
    fs.readSync(fd, plainBuf, 0, bytesToRead, start);
  } finally {
    fs.closeSync(fd);
  }

  // Encrypt slice on-the-fly so no raw video bytes ever cross the wire
  const encryptedChunk = encryptVideoChunk(
    plainBuf,
    verification.keyBuf,
    chunkIndex,
    verification.cipher
  );

  return new NextResponse(new Uint8Array(encryptedChunk), {
    status: 200,
    headers: {
      // Intentionally opaque binary type (NOT video/mp4) so SaveFrom / IDM / browser grabbers ignore it
      "Content-Type": "application/octet-stream",
      "Content-Length": String(encryptedChunk.length),
      "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
      "Pragma": "no-cache",
      "Expires": "0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive"
    }
  });
}
