import fs from "fs";
import path from "path";
import { supabaseAdmin } from "./supabase";
import { resolveSafePath } from "./security";

export const RESORT_MEDIA_BUCKET = "resort-media";
export const PROTECTED_VIDEOS_BUCKET = "protected-videos";

const LOCAL_RESORT_UPLOAD_DIR = path.join(process.cwd(), "public", "uploads", "resorts");
const LOCAL_PRIVATE_VIDEOS_DIR = path.join(process.cwd(), "private_videos");

async function ensureBucket(bucket: string, isPublic: boolean): Promise<boolean> {
  if (!supabaseAdmin) return false;
  try {
    const { data: existing } = await supabaseAdmin.storage.getBucket(bucket);
    if (existing) return true;
    const { error } = await supabaseAdmin.storage.createBucket(bucket, {
      public: isPublic
    });
    return !error;
  } catch {
    return false;
  }
}

export async function storeResortImage(
  buffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<string> {
  // 1. Primary: Supabase Storage when service_role key is configured
  if (supabaseAdmin) {
    const bucketReady = await ensureBucket(RESORT_MEDIA_BUCKET, true);
    if (bucketReady) {
      const objectPath = `resorts/${fileName}`;
      const { error } = await supabaseAdmin.storage
        .from(RESORT_MEDIA_BUCKET)
        .upload(objectPath, buffer, {
          contentType: mimeType,
          cacheControl: "31536000",
          upsert: false
        });
      if (!error) {
        const { data } = supabaseAdmin.storage.from(RESORT_MEDIA_BUCKET).getPublicUrl(objectPath);
        if (data?.publicUrl) return data.publicUrl;
      }
    }
  }

  // 2. Local filesystem fallback (dev / single-host writable disk)
  if (process.env.VERCEL) {
    throw new Error(
      "Media upload failed: Supabase Storage is required on Vercel (verify SUPABASE_SERVICE_ROLE_KEY)."
    );
  }
  if (!fs.existsSync(LOCAL_RESORT_UPLOAD_DIR)) {
    fs.mkdirSync(LOCAL_RESORT_UPLOAD_DIR, { recursive: true });
  }
  const safePath = resolveSafePath(LOCAL_RESORT_UPLOAD_DIR, [fileName]);
  if (!safePath.safe) {
    throw new Error(safePath.reason);
  }
  fs.writeFileSync(safePath.fullPath, buffer);
  return `/uploads/resorts/${fileName}`;
}

export async function storeProtectedVideoBuffer(
  fileBuffer: Buffer,
  storedFileName: string,
  mimeType: string
): Promise<"supabase"> {
  if (!supabaseAdmin) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for Supabase video storage.");
  }
  const bucketReady = await ensureBucket(PROTECTED_VIDEOS_BUCKET, false);
  if (!bucketReady) {
    throw new Error("Protected videos storage bucket is unavailable in Supabase.");
  }
  const { error } = await supabaseAdmin.storage
    .from(PROTECTED_VIDEOS_BUCKET)
    .upload(storedFileName, fileBuffer, {
      contentType: mimeType,
      upsert: true
    });
  if (error) {
    throw new Error(`Supabase video upload failed: ${error.message}`);
  }
  return "supabase";
}

export async function storeProtectedVideoChunkToSupabase(
  uploadId: string,
  chunkIndex: number,
  buffer: Buffer
): Promise<void> {
  if (!supabaseAdmin) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for Supabase chunked video uploads.");
  }
  const bucketReady = await ensureBucket(PROTECTED_VIDEOS_BUCKET, false);
  if (!bucketReady) {
    throw new Error("Protected videos storage bucket is unavailable in Supabase.");
  }
  const partPath = `_tmp/${uploadId}/part-${String(chunkIndex).padStart(4, "0")}`;
  const { error } = await supabaseAdmin.storage
    .from(PROTECTED_VIDEOS_BUCKET)
    .upload(partPath, buffer, {
      contentType: "application/octet-stream",
      upsert: true
    });
  if (error) {
    throw new Error(`Failed to upload video chunk ${chunkIndex + 1}: ${error.message}`);
  }
}

export async function assembleProtectedVideoFromSupabase(
  uploadId: string,
  totalChunks: number,
  storedFileName: string,
  mimeType: string,
  maxBytes: number
): Promise<{ fileSize: number }> {
  if (!supabaseAdmin) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for Supabase video assembly.");
  }

  const partPaths = Array.from(
    { length: totalChunks },
    (_, i) => `_tmp/${uploadId}/part-${String(i).padStart(4, "0")}`
  );

  try {
    const buffers: Buffer[] = [];
    let totalSize = 0;

    for (let i = 0; i < partPaths.length; i++) {
      const { data, error } = await supabaseAdmin.storage
        .from(PROTECTED_VIDEOS_BUCKET)
        .download(partPaths[i]);
      if (error || !data) {
        throw new Error(`Upload session expired or missing part ${i}`);
      }
      const partBuf = Buffer.from(await data.arrayBuffer());
      totalSize += partBuf.length;
      if (totalSize > maxBytes) {
        throw new Error(`Video exceeds ${Math.round(maxBytes / (1024 * 1024))} MB maximum vault limit`);
      }
      buffers.push(partBuf);
    }

    const merged = Buffer.concat(buffers, totalSize);
    await storeProtectedVideoBuffer(merged, storedFileName, mimeType);
    return { fileSize: merged.length };
  } finally {
    try {
      await supabaseAdmin.storage.from(PROTECTED_VIDEOS_BUCKET).remove(partPaths);
    } catch {}
  }
}

export async function storeProtectedVideoFile(
  localFilePath: string,
  storedFileName: string,
  mimeType: string
): Promise<"supabase" | "local"> {
  if (supabaseAdmin) {
    const fileBuffer = fs.readFileSync(localFilePath);
    await storeProtectedVideoBuffer(fileBuffer, storedFileName, mimeType);
    try {
      fs.unlinkSync(localFilePath);
    } catch {}
    return "supabase";
  }
  return "local";
}

export async function readProtectedVideoSlice(
  storedFileName: string,
  storageBackend: "supabase" | "local" | undefined,
  start: number,
  length: number
): Promise<{ buffer: Buffer; totalSize: number } | null> {
  if (storageBackend === "supabase" && supabaseAdmin) {
    const rangeEnd = start + Math.max(1, length) - 1;
    const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

    // 1. Direct authenticated HTTP Range request (single round-trip, skips createSignedUrl call)
    if (supabaseUrl && serviceKey) {
      try {
        const encodedObj = storedFileName
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/");
        const directUrl = `${supabaseUrl}/storage/v1/object/authenticated/${PROTECTED_VIDEOS_BUCKET}/${encodedObj}`;
        const res = await fetch(directUrl, {
          headers: {
            Authorization: `Bearer ${serviceKey}`,
            apikey: serviceKey,
            Range: `bytes=${start}-${rangeEnd}`
          },
          cache: "no-store"
        });
        if (res.status === 416) return null;
        if (res.status === 206) {
          const contentRange = res.headers.get("content-range") || "";
          const totalMatch = contentRange.match(/\/(\d+)$/);
          const sliceBuf = Buffer.from(await res.arrayBuffer());
          const totalSize = totalMatch ? Number(totalMatch[1]) : start + sliceBuf.length;
          return { buffer: sliceBuf, totalSize };
        }
        if (res.status === 200) {
          const fullBuf = Buffer.from(await res.arrayBuffer());
          if (start >= fullBuf.length) return null;
          const end = Math.min(fullBuf.length, start + length);
          return { buffer: fullBuf.subarray(start, end), totalSize: fullBuf.length };
        }
      } catch {}
    }

    // 2. Fallback: short-lived signed URL Range request
    try {
      const { data: signed, error: signErr } = await supabaseAdmin.storage
        .from(PROTECTED_VIDEOS_BUCKET)
        .createSignedUrl(storedFileName, 60);
      if (!signErr && signed?.signedUrl) {
        const res = await fetch(signed.signedUrl, {
          headers: { Range: `bytes=${start}-${rangeEnd}` },
          cache: "no-store"
        });
        if (res.status === 416) return null;
        if (res.status === 206) {
          const contentRange = res.headers.get("content-range") || "";
          const totalMatch = contentRange.match(/\/(\d+)$/);
          const sliceBuf = Buffer.from(await res.arrayBuffer());
          const totalSize = totalMatch ? Number(totalMatch[1]) : start + sliceBuf.length;
          return { buffer: sliceBuf, totalSize };
        }
        if (res.status === 200) {
          const fullBuf = Buffer.from(await res.arrayBuffer());
          if (start >= fullBuf.length) return null;
          const end = Math.min(fullBuf.length, start + length);
          return { buffer: fullBuf.subarray(start, end), totalSize: fullBuf.length };
        }
      }
    } catch {}

    const { data, error } = await supabaseAdmin.storage
      .from(PROTECTED_VIDEOS_BUCKET)
      .download(storedFileName);
    if (error || !data) return null;
    const fullBuf = Buffer.from(await data.arrayBuffer());
    if (start >= fullBuf.length) return null;
    const end = Math.min(fullBuf.length, start + length);
    return { buffer: fullBuf.subarray(start, end), totalSize: fullBuf.length };
  }

  const safePath = resolveSafePath(LOCAL_PRIVATE_VIDEOS_DIR, [storedFileName]);
  if (!safePath.safe || !fs.existsSync(safePath.fullPath)) {
    return null;
  }

  const stat = fs.statSync(safePath.fullPath);
  if (start >= stat.size) return null;
  const bytesToRead = Math.min(length, stat.size - start);
  const buf = Buffer.allocUnsafe(bytesToRead);
  const fd = fs.openSync(safePath.fullPath, "r");
  try {
    fs.readSync(fd, buf, 0, bytesToRead, start);
  } finally {
    fs.closeSync(fd);
  }
  return { buffer: buf, totalSize: stat.size };
}

export async function deleteProtectedVideoFile(
  storedFileName: string,
  storageBackend?: "supabase" | "local"
): Promise<void> {
  if (storageBackend === "supabase" && supabaseAdmin) {
    await supabaseAdmin.storage.from(PROTECTED_VIDEOS_BUCKET).remove([storedFileName]);
  }
  const safePath = resolveSafePath(LOCAL_PRIVATE_VIDEOS_DIR, [storedFileName]);
  if (safePath.safe && fs.existsSync(safePath.fullPath)) {
    fs.unlinkSync(safePath.fullPath);
  }
}
