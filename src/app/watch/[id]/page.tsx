import React from "react";
import type { Metadata } from "next";
import ProtectedVideoPlayer from "@/components/ProtectedVideoPlayer";
import { Store } from "@/lib/store";

// Intentionally exclude og:video or stream hints so SaveFrom / link scrapers find nothing
export const metadata: Metadata = {
  title: "Protected Stream | Aston Holidays",
  robots: {
    index: false,
    follow: false,
    nocache: true
  }
};

export const dynamic = "force-dynamic";
export const preferredRegion = "bom1";

export default async function WatchProtectedVideoPage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const video = await Store.getProtectedVideoByShareIdLive(id);

  if (!video) {
    return (
      <ProtectedVideoPlayer
        shareId={id}
        initialMeta={null}
        initialError="This protected video link is invalid or removed."
      />
    );
  }

  const isExpired = Boolean(video.expiresAt && new Date(video.expiresAt).getTime() < Date.now());
  const initialMeta = {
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
  };

  return <ProtectedVideoPlayer shareId={id} initialMeta={initialMeta} />;
}
