import React from "react";
import type { Metadata } from "next";
import ProtectedVideoPlayer from "@/components/ProtectedVideoPlayer";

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

export default async function WatchProtectedVideoPage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ProtectedVideoPlayer shareId={id} />;
}
