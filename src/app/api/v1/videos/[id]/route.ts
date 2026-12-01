import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const video = Store.getProtectedVideoByShareId(id);

  if (!video) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const isExpired = Boolean(video.expiresAt && new Date(video.expiresAt).getTime() < Date.now());

  // Never expose fileName, disk path, passcode, or direct media URLs
  return NextResponse.json({
    shareId: video.shareId,
    title: video.title,
    description: video.description || "",
    watermarkText: video.watermarkText || "Aston Holidays • Protected Stream",
    isActive: video.isActive,
    isExpired,
    requiresPasscode: Boolean(video.passcode && video.passcode.trim().length > 0),
    mimeType: video.mimeType,
    fileSize: video.fileSize,
    createdAt: video.createdAt
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const existing = Store.getProtectedVideoByShareId(id);
    if (!existing) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    const body = await req.json();
    const updated = {
      ...existing,
      title: typeof body.title === "string" ? body.title.trim() || existing.title : existing.title,
      description: typeof body.description === "string" ? body.description.trim() : existing.description,
      watermarkText:
        typeof body.watermarkText === "string" ? body.watermarkText.trim() : existing.watermarkText,
      isActive: typeof body.isActive === "boolean" ? body.isActive : existing.isActive,
      passcode:
        body.passcode === ""
          ? undefined
          : typeof body.passcode === "string"
          ? body.passcode.trim()
          : existing.passcode,
      expiresAt:
        body.expiresAt === ""
          ? undefined
          : typeof body.expiresAt === "string"
          ? body.expiresAt
          : existing.expiresAt
    };

    Store.saveProtectedVideo(updated);
    const { fileName: _hiddenPath, passcode: _hiddenCode, ...safe } = updated;

    return NextResponse.json({
      success: true,
      video: {
        ...safe,
        hasPasscode: Boolean(updated.passcode && updated.passcode.trim().length > 0)
      }
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Update failed" }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const deleted = Store.deleteProtectedVideo(id);
  if (!deleted) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
