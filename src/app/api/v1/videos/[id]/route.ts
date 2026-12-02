import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { hashPassword, requireAuth } from "@/lib/auth";
import { parseWithSchema, videoPatchSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const preferredRegion = "bom1";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const video = await Store.getProtectedVideoByShareIdLive(id);

  if (!video) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const isExpired = Boolean(video.expiresAt && new Date(video.expiresAt).getTime() < Date.now());

  return NextResponse.json({
    shareId: video.shareId,
    title: video.title,
    description: video.description || "",
    watermarkText: video.watermarkText || "Aston Holidays • Protected Stream",
    isActive: video.isActive,
    isExpired,
    requiresPasscode: Boolean(video.passcodeHash && video.passcodeHash.trim().length > 0),
    mimeType: video.mimeType,
    fileSize: video.fileSize,
    createdAt: video.createdAt
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await context.params;
    const existing = await Store.getProtectedVideoByShareIdLive(id);
    if (!existing) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(videoPatchSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const body = parsed.data;

    let nextPasscodeHash = existing.passcodeHash;
    if (body.passcode === "") {
      nextPasscodeHash = undefined;
    } else if (typeof body.passcode === "string" && body.passcode.trim().length > 0) {
      nextPasscodeHash = hashPassword(body.passcode.trim());
    }

    const updated = {
      ...existing,
      title: typeof body.title === "string" ? body.title.trim() || existing.title : existing.title,
      description:
        typeof body.description === "string" ? body.description.trim() : existing.description,
      watermarkText:
        typeof body.watermarkText === "string"
          ? body.watermarkText.trim()
          : existing.watermarkText,
      isActive: typeof body.isActive === "boolean" ? body.isActive : existing.isActive,
      passcodeHash: nextPasscodeHash,
      expiresAt:
        body.expiresAt === ""
          ? undefined
          : typeof body.expiresAt === "string"
          ? body.expiresAt
          : existing.expiresAt
    };

    await Store.saveProtectedVideo(updated);
    const { fileName: _hiddenPath, passcodeHash: _hiddenHash, ...safe } = updated;

    return NextResponse.json({
      success: true,
      video: {
        ...safe,
        hasPasscode: Boolean(nextPasscodeHash && nextPasscodeHash.trim().length > 0)
      }
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Update failed" }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const deleted = await Store.deleteProtectedVideo(id);
  if (!deleted) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
