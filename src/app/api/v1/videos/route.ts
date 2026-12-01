import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  const list = await Store.getProtectedVideosLive();
  const videos = list.map((v) => ({
    id: v.id,
    shareId: v.shareId,
    title: v.title,
    description: v.description,
    originalName: v.originalName,
    mimeType: v.mimeType,
    fileSize: v.fileSize,
    watermarkText: v.watermarkText,
    isActive: v.isActive,
    views: v.views || 0,
    blockedAttempts: v.blockedAttempts || 0,
    hasPasscode: Boolean(v.passcodeHash && v.passcodeHash.trim().length > 0),
    expiresAt: v.expiresAt,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt
  }));

  return NextResponse.json(videos);
}
