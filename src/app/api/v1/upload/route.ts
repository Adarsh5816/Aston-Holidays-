import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  checkRateLimitDistributed,
  detectImageMimeFromMagicBytes,
  getClientIp
} from "@/lib/security";
import { storeResortImage } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB per image
const MAX_FILES_PER_REQUEST = 10;

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  const clientIp = getClientIp(req);
  const rl = await checkRateLimitDistributed(`upload:img:${clientIp}`, 30, 60);
  if (rl.limited) {
    return NextResponse.json(
      { error: "Upload rate limit exceeded" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    const savedUrls: string[] = [];

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const files = formData.getAll("files") as (File | string)[];
      const singleFile = formData.get("file") as File | null;
      const allFiles = (files.length > 0 ? files : singleFile ? [singleFile] : []).slice(
        0,
        MAX_FILES_PER_REQUEST
      );

      if (allFiles.length === 0) {
        return NextResponse.json({ error: "No files received in request" }, { status: 400 });
      }

      for (const item of allFiles) {
        if (!item || typeof item === "string" || typeof item.arrayBuffer !== "function") {
          continue;
        }
        const file = item as File;
        if (file.size === 0) continue;
        if (file.size > MAX_IMAGE_BYTES) {
          return NextResponse.json(
            { error: `Image "${file.name}" exceeds 10 MB size limit.` },
            { status: 413 }
          );
        }

        const buffer = Buffer.from(await file.arrayBuffer());
        const magic = detectImageMimeFromMagicBytes(buffer);
        if (!magic.valid || !magic.ext || !magic.mime) {
          return NextResponse.json(
            {
              error: `Invalid or unsupported image binary for "${file.name}". Allowed: JPEG, PNG, WebP, GIF, AVIF, HEIC, BMP (SVG is blocked).`
            },
            { status: 400 }
          );
        }

        const cleanBase = (file.name || "photo")
          .replace(/\.[^.]+$/, "")
          .replace(/[^a-zA-Z0-9_-]/g, "_")
          .slice(0, 35);
        const fileName = `resort-${Date.now()}-${Math.floor(Math.random() * 10000)}-${cleanBase}${magic.ext}`;

        const storedUrl = await storeResortImage(buffer, fileName, magic.mime);
        savedUrls.push(storedUrl);
      }
    } else if (contentType.includes("application/json")) {
      const body = await req.json();
      const items = (Array.isArray(body.items) ? body.items : [body]).slice(
        0,
        MAX_FILES_PER_REQUEST
      );

      for (const item of items) {
        const dataUrl = item?.dataUrl || item?.base64;
        if (!dataUrl || typeof dataUrl !== "string") continue;

        const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
        const base64Data = match ? match[2] : dataUrl;
        const buffer = Buffer.from(base64Data, "base64");

        if (buffer.length === 0) continue;
        if (buffer.length > MAX_IMAGE_BYTES) {
          return NextResponse.json(
            { error: "Uploaded image exceeds 10 MB size limit." },
            { status: 413 }
          );
        }

        const magic = detectImageMimeFromMagicBytes(buffer);
        if (!magic.valid || !magic.ext || !magic.mime) {
          return NextResponse.json(
            { error: "Invalid image binary signature (SVG and non-image payloads are rejected)." },
            { status: 400 }
          );
        }

        const cleanBase = String(item.name || "photo")
          .replace(/\.[^.]+$/, "")
          .replace(/[^a-zA-Z0-9_-]/g, "_")
          .slice(0, 35);
        const fileName = `resort-${Date.now()}-${Math.floor(Math.random() * 10000)}-${cleanBase}${magic.ext}`;

        const storedUrl = await storeResortImage(buffer, fileName, magic.mime);
        savedUrls.push(storedUrl);
      }
    } else {
      return NextResponse.json(
        { error: "Unsupported content type" },
        { status: 400 }
      );
    }

    if (savedUrls.length === 0) {
      return NextResponse.json({ error: "No valid image files were found to save" }, { status: 400 });
    }

    return NextResponse.json(
      {
        success: true,
        url: savedUrls[0],
        urls: savedUrls
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error("Upload route error:", err);
    return NextResponse.json(
      { error: err.message || "Server error while saving uploaded photos" },
      { status: 500 }
    );
  }
}
