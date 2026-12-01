import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { readProtectedVideoSlice } from "@/lib/storage";
import {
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
  const video = await Store.getProtectedVideoByShareIdLive(id);

  if (!video) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const toolCheck = isDownloaderToolRequest(req);
  if (toolCheck.blocked) {
    await Store.incrementBlockedAttempt(video.shareId);
    return new NextResponse(toolCheck.reason || "Forbidden", { status: 403 });
  }

  if (!video.isActive) {
    return new NextResponse("Link disabled", { status: 403 });
  }

  if (video.expiresAt && new Date(video.expiresAt).getTime() < Date.now()) {
    return new NextResponse("Link expired", { status: 410 });
  }

  const ticket = req.nextUrl.searchParams.get("t");
  const verification = verifyPlaybackTicket(req, video.shareId, ticket);
  if (!verification.valid || !verification.keyBuf || !verification.cipher) {
    await Store.incrementBlockedAttempt(video.shareId);
    return new NextResponse(verification.reason || "Unauthorized stream access", { status: 401 });
  }

  const chunkIndex = Number(req.nextUrl.searchParams.get("i"));
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    return new NextResponse("Invalid chunk index", { status: 400 });
  }

  const start = chunkIndex * VIDEO_STREAM_CHUNK_SIZE;
  const slice = await readProtectedVideoSlice(
    video.fileName,
    video.storageBackend,
    start,
    VIDEO_STREAM_CHUNK_SIZE
  );
  if (!slice) {
    return new NextResponse("Chunk out of range or media missing", { status: 416 });
  }

  const encryptedChunk = encryptVideoChunk(
    slice.buffer,
    verification.keyBuf,
    chunkIndex,
    verification.cipher
  );

  return new NextResponse(new Uint8Array(encryptedChunk), {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(encryptedChunk.length),
      "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
      "Pragma": "no-cache",
      "Expires": "0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Cross-Origin-Resource-Policy": "same-origin"
    }
  });
}
