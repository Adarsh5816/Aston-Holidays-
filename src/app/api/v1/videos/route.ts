import { NextResponse } from "next/server";
import { Store } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const videos = Store.getProtectedVideos().map((v) => ({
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
    hasPasscode: Boolean(v.passcode && v.passcode.trim().length > 0),
    expiresAt: v.expiresAt,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt
  }));

  return NextResponse.json(videos);
}
