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

export async function storeProtectedVideoFile(
  localFilePath: string,
  storedFileName: string,
  mimeType: string
): Promise<"supabase" | "local"> {
  if (supabaseAdmin) {
    const bucketReady = await ensureBucket(PROTECTED_VIDEOS_BUCKET, false);
    if (bucketReady) {
      const fileBuffer = fs.readFileSync(localFilePath);
      const { error } = await supabaseAdmin.storage
        .from(PROTECTED_VIDEOS_BUCKET)
        .upload(storedFileName, fileBuffer, {
          contentType: mimeType,
          upsert: true
        });
      if (!error) {
        try {
          fs.unlinkSync(localFilePath);
        } catch {}
        return "supabase";
      }
    }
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
