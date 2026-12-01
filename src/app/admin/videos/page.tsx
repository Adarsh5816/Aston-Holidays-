"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import AdminSidebar from "@/components/AdminSidebar";
import {
  Video,
  Upload,
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  Lock,
  Trash2,
  Eye,
  ShieldAlert,
  PauseCircle,
  PlayCircle,
  Loader2,
  Edit3,
  X,
  Clock
} from "lucide-react";

interface VaultVideoItem {
  id: string;
  shareId: string;
  title: string;
  description?: string;
  originalName: string;
  mimeType: string;
  fileSize: number;
  watermarkText?: string;
  isActive: boolean;
  views: number;
  blockedAttempts: number;
  hasPasscode: boolean;
  expiresAt?: string;
  createdAt: string;
}

const UPLOAD_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks

function formatSize(bytes: number): string {
  if (!bytes) return "0 MB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ProtectedVideosAdminPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [videos, setVideos] = useState<VaultVideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [origin, setOrigin] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Upload form state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [watermarkText, setWatermarkText] = useState("Aston Holidays • Protected Preview");
  const [passcode, setPasscode] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number>(0);

  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [uploadSuccessLink, setUploadSuccessLink] = useState("");

  // Edit modal state
  const [editingVideo, setEditingVideo] = useState<VaultVideoItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editWatermark, setEditWatermark] = useState("");
  const [editPasscode, setEditPasscode] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const loadVideos = async () => {
    try {
      const res = await fetch("/api/v1/videos", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setVideos(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error("Failed to fetch videos:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
    loadVideos();
  }, []);

  const handleFilePicked = (file: File | null) => {
    if (!file) return;
    setUploadError("");
    setUploadSuccessLink("");
    setSelectedFile(file);
    if (!title.trim()) {
      const cleanName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
      setTitle(cleanName || "Protected Resort Video");
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setUploadError("Please select a video file (.mp4, .webm, .mov, .m4v, .ogg).");
      return;
    }

    setUploading(true);
    setUploadError("");
    setUploadSuccessLink("");
    setUploadPercent(0);

    try {
      const totalChunks = Math.max(1, Math.ceil(selectedFile.size / UPLOAD_CHUNK_SIZE));
      const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      let createdVideo: VaultVideoItem | null = null;

      for (let idx = 0; idx < totalChunks; idx++) {
        const start = idx * UPLOAD_CHUNK_SIZE;
        const end = Math.min(selectedFile.size, start + UPLOAD_CHUNK_SIZE);
        const chunkBlob = selectedFile.slice(start, end);

        const fd = new FormData();
        fd.append("chunk", chunkBlob, selectedFile.name);
        fd.append("uploadId", uploadId);
        fd.append("chunkIndex", String(idx));
        fd.append("totalChunks", String(totalChunks));
        fd.append("fileName", selectedFile.name);
        fd.append("mimeType", selectedFile.type || "video/mp4");

        if (idx === totalChunks - 1) {
          fd.append("title", title.trim());
          fd.append("description", description.trim());
          fd.append("watermarkText", watermarkText.trim());
          fd.append("passcode", passcode.trim());
          fd.append("expiresInDays", String(expiresInDays));
        }

        setUploadStatusText(
          `Uploading encrypted vault chunk ${idx + 1} of ${totalChunks} (${formatSize(end)} / ${formatSize(
            selectedFile.size
          )})`
        );

        const res = await fetch("/api/v1/videos/upload", {
          method: "POST",
          body: fd
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Chunk upload failed");
        }

        setUploadPercent(Math.round(((idx + 1) / totalChunks) * 100));
        if (data.completed && data.video) {
          createdVideo = data.video;
        }
      }

      if (createdVideo) {
        const shareUrl = `${origin || window.location.origin}/watch/${createdVideo.shareId}`;
        setUploadSuccessLink(shareUrl);
        setSelectedFile(null);
        setTitle("");
        setDescription("");
        setPasscode("");
        setExpiresInDays(0);
        if (fileInputRef.current) fileInputRef.current.value = "";
        await loadVideos();
      }
    } catch (err: any) {
      setUploadError(err?.message || "Failed to upload video.");
    } finally {
      setUploading(false);
      setUploadStatusText("");
    }
  };

  const getShareUrl = (shareId: string) => `${origin}/watch/${shareId}`;

  const copyShareLink = async (shareId: string) => {
    const url = getShareUrl(shareId);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(shareId);
      setTimeout(() => setCopiedId((prev) => (prev === shareId ? null : prev)), 2500);
    } catch {
      prompt("Copy protected share link:", url);
    }
  };

  const toggleActive = async (video: VaultVideoItem) => {
    const res = await fetch(`/api/v1/videos/${encodeURIComponent(video.shareId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !video.isActive })
    });
    if (res.ok) {
      await loadVideos();
    }
  };

  const deleteVideo = async (video: VaultVideoItem) => {
    if (!confirm(`Permanently delete "${video.title}" and revoke its share link?`)) return;
    const res = await fetch(`/api/v1/videos/${encodeURIComponent(video.shareId)}`, {
      method: "DELETE"
    });
    if (res.ok) {
      await loadVideos();
    }
  };

  const openEdit = (video: VaultVideoItem) => {
    setEditingVideo(video);
    setEditTitle(video.title);
    setEditDescription(video.description || "");
    setEditWatermark(video.watermarkText || "Aston Holidays • Protected Preview");
    setEditPasscode("");
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVideo) return;
    setSavingEdit(true);
    try {
      const payload: Record<string, any> = {
        title: editTitle.trim(),
        description: editDescription.trim(),
        watermarkText: editWatermark.trim()
      };
      if (editPasscode.trim() !== "") {
        payload.passcode = editPasscode.trim();
      }
      const res = await fetch(`/api/v1/videos/${encodeURIComponent(editingVideo.shareId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        setEditingVideo(null);
        await loadVideos();
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const removePasscode = async (video: VaultVideoItem) => {
    const res = await fetch(`/api/v1/videos/${encodeURIComponent(video.shareId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "" })
    });
    if (res.ok) {
      setEditingVideo(null);
      await loadVideos();
    }
  };

  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-[#F5F6F8]">
      <AdminSidebar />

      <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto w-full">
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-6 border-b border-stone-200 gap-4">
          <div>
            <h1 className="text-2xl font-black text-stone-900 tracking-tight flex items-center gap-2.5">
              <Video className="w-6 h-6 text-[#2E4F28]" />
              <span>Protected Video Vault (No-Download Share)</span>
            </h1>
            <p className="text-xs text-stone-500 mt-1">
              Upload resort walkthroughs &amp; promo videos into private encrypted storage and generate view-only share links blocked from SaveFrom.net, yt-dlp, IDM, and direct downloads.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl shrink-0">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            AES-256 Stream Shield Active
          </span>
        </div>

        {/* Security Architecture Overview Banner */}
        <div className="mt-6 grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="bg-white p-3.5 rounded-2xl border border-stone-200/80 text-xs">
            <p className="font-bold text-stone-900 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-700" /> Private Vault Storage
            </p>
            <p className="text-[11px] text-stone-500 mt-1">
              Stored outside public web directories — zero direct `.mp4` URLs exist anywhere.
            </p>
          </div>
          <div className="bg-white p-3.5 rounded-2xl border border-stone-200/80 text-xs">
            <p className="font-bold text-stone-900 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-emerald-700" /> SaveFrom &amp; Grabber Block
            </p>
            <p className="text-[11px] text-stone-500 mt-1">
              No HTML video tags or OG stream metadata; bots, curl, yt-dlp &amp; IDM get 403 blocked.
            </p>
          </div>
          <div className="bg-white p-3.5 rounded-2xl border border-stone-200/80 text-xs">
            <p className="font-bold text-stone-900 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" /> Encrypted Binary Chunks
            </p>
            <p className="text-[11px] text-stone-500 mt-1">
              Delivered as encrypted binary slices bound to an `HttpOnly` cookie &amp; browser ticket.
            </p>
          </div>
          <div className="bg-white p-3.5 rounded-2xl border border-stone-200/80 text-xs">
            <p className="font-bold text-stone-900 flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-emerald-700" /> View-Only Shield &amp; Watermark
            </p>
            <p className="text-[11px] text-stone-500 mt-1">
              No download button, right-click blocked, shortcuts blocked, and live moving watermark.
            </p>
          </div>
        </div>

        {/* Upload Section + Vault Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 mt-6">
          {/* Left: Upload Form */}
          <div className="xl:col-span-5">
            <form
              onSubmit={handleUploadSubmit}
              className="bg-white rounded-3xl border border-stone-200 p-6 shadow-sm space-y-4"
            >
              <div className="flex items-center justify-between pb-3 border-b border-stone-100">
                <div>
                  <h2 className="text-base font-bold text-stone-900">Upload New Protected Video</h2>
                  <p className="text-[11px] text-stone-500">
                    Supports MP4, WebM, MOV, M4V, OGG via chunked upload
                  </p>
                </div>
                <Upload className="w-5 h-5 text-[#2E4F28]" />
              </div>

              {/* Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const f = e.dataTransfer.files?.[0] || null;
                  handleFilePicked(f);
                }}
                onClick={() => !uploading && fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition ${
                  isDragging
                    ? "border-emerald-600 bg-emerald-50/70"
                    : selectedFile
                    ? "border-emerald-500 bg-emerald-50/40"
                    : "border-stone-300 hover:border-emerald-600/60 bg-stone-50/70"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/ogg,.mp4,.webm,.mov,.m4v,.ogg"
                  onChange={(e) => handleFilePicked(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <Video className="w-8 h-8 mx-auto text-[#2E4F28] mb-2" />
                {selectedFile ? (
                  <div>
                    <p className="text-xs font-bold text-stone-900 break-all">{selectedFile.name}</p>
                    <p className="text-[11px] text-emerald-700 font-semibold mt-1">
                      {formatSize(selectedFile.size)} • Ready for protected upload
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-xs font-bold text-stone-800">
                      Click to choose a video or drag &amp; drop here
                    </p>
                    <p className="text-[11px] text-stone-500 mt-1">
                      Encrypted inside private vault outside public web root
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">Video Title *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. 3BHK Private Pool Villa Walkthrough"
                  className="w-full px-3.5 py-2 rounded-xl border border-stone-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">
                  Description (Optional)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Notes shown beneath the protected video player..."
                  className="w-full px-3.5 py-2 rounded-xl border border-stone-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">
                  Moving Forensic Watermark Text
                </label>
                <input
                  type="text"
                  value={watermarkText}
                  onChange={(e) => setWatermarkText(e.target.value)}
                  placeholder="Aston Holidays • Protected Preview"
                  className="w-full px-3.5 py-2 rounded-xl border border-stone-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">
                    Viewer Passcode (Optional)
                  </label>
                  <input
                    type="text"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Leave blank for open link"
                    className="w-full px-3.5 py-2 rounded-xl border border-stone-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">Link Expiry</label>
                  <select
                    value={expiresInDays}
                    onChange={(e) => setExpiresInDays(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-stone-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                  >
                    <option value={0}>Never Expires</option>
                    <option value={1}>24 Hours</option>
                    <option value={7}>7 Days</option>
                    <option value={30}>30 Days</option>
                  </select>
                </div>
              </div>

              {/* Upload Progress */}
              {uploading && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-emerald-900">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      {uploadStatusText || "Securing video..."}
                    </span>
                    <span>{uploadPercent}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-emerald-200 overflow-hidden">
                    <div
                      className="h-full bg-[#2E4F28] transition-all duration-200"
                      style={{ width: `${uploadPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {uploadError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                  {uploadError}
                </div>
              )}

              {uploadSuccessLink && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 space-y-2">
                  <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                    <Check className="w-4 h-4 text-emerald-700" />
                    Protected Share Link Ready!
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={uploadSuccessLink}
                      className="flex-1 text-[11px] font-mono bg-white border border-emerald-200 rounded-lg px-2.5 py-1.5 text-stone-800"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(uploadSuccessLink).catch(() => {});
                        setCopiedId("latest");
                        setTimeout(() => setCopiedId(null), 2000);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#2E4F28] text-white text-[11px] font-bold hover:bg-[#233D1F]"
                    >
                      {copiedId === "latest" ? "Copied!" : "Copy"}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={uploading || !selectedFile}
                className="w-full py-3 rounded-xl bg-[#2E4F28] hover:bg-[#233D1F] disabled:opacity-50 text-white text-xs font-bold transition shadow-sm flex items-center justify-center gap-2"
              >
                {uploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Securing Video in Vault ({uploadPercent}%)...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Upload &amp; Generate Protected Share Link</span>
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Right: Protected Video Library */}
          <div className="xl:col-span-7 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-stone-900">
                Uploaded Protected Videos ({videos.length})
              </h2>
            </div>

            {loading ? (
              <div className="bg-white rounded-3xl border border-stone-200 p-10 text-center text-xs text-stone-500">
                Loading protected video vault...
              </div>
            ) : videos.length === 0 ? (
              <div className="bg-white rounded-3xl border border-stone-200 p-10 text-center space-y-2">
                <Video className="w-10 h-10 text-stone-300 mx-auto" />
                <p className="text-sm font-bold text-stone-700">No protected videos uploaded yet</p>
                <p className="text-xs text-stone-500">
                  Upload a video on the left to generate a no-download shareable streaming link.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {videos.map((v) => {
                  const shareUrl = getShareUrl(v.shareId);
                  const isExpired = Boolean(
                    v.expiresAt && new Date(v.expiresAt).getTime() < Date.now()
                  );

                  return (
                    <div
                      key={v.id}
                      className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold text-stone-900">{v.title}</h3>
                            {isExpired ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                Expired
                              </span>
                            ) : v.isActive ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                Active Link
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-stone-200 text-stone-700">
                                Paused
                              </span>
                            )}
                            {v.hasPasscode && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                                <Lock className="w-3 h-3" /> Passcode
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-stone-500">
                            Original: <span className="font-mono">{v.originalName}</span> •{" "}
                            {formatSize(v.fileSize)} • Watermark:{" "}
                            <span className="font-semibold text-stone-700">
                              {v.watermarkText || "Aston Holidays"}
                            </span>
                          </p>
                        </div>

                        <div className="flex items-center gap-2 text-[11px]">
                          <span
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-100 text-stone-700 font-semibold"
                            title="Authorized Stream Plays"
                          >
                            <Eye className="w-3.5 h-3.5 text-stone-500" />
                            {v.views} Views
                          </span>
                          <span
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 font-semibold"
                            title="Blocked scraper / SaveFrom / direct download requests"
                          >
                            <ShieldAlert className="w-3.5 h-3.5 text-red-600" />
                            {v.blockedAttempts} Blocked
                          </span>
                        </div>
                      </div>

                      {v.description && (
                        <p className="text-xs text-stone-600 bg-stone-50 px-3 py-2 rounded-xl border border-stone-100">
                          {v.description}
                        </p>
                      )}

                      {/* Shareable Link Bar */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-stone-50 p-2.5 rounded-xl border border-stone-200/80">
                        <input
                          type="text"
                          readOnly
                          value={shareUrl}
                          className="flex-1 bg-white px-3 py-1.5 rounded-lg border border-stone-200 text-xs font-mono text-stone-800"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => copyShareLink(v.shareId)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2E4F28] hover:bg-[#233D1F] text-white text-xs font-bold transition"
                          >
                            {copiedId === v.shareId ? (
                              <>
                                <Check className="w-3.5 h-3.5" /> Copied!
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" /> Copy Link
                              </>
                            )}
                          </button>

                          <Link
                            href={`/watch/${v.shareId}`}
                            target="_blank"
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-stone-200 hover:bg-stone-100 text-stone-800 text-xs font-bold transition"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Watch
                          </Link>
                        </div>
                      </div>

                      {/* Controls Row */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                        <div className="flex items-center gap-2 text-stone-400">
                          <Clock className="w-3.5 h-3.5" />
                          <span>
                            Uploaded {new Date(v.createdAt).toLocaleDateString()}
                            {v.expiresAt
                              ? ` • Expires ${new Date(v.expiresAt).toLocaleDateString()}`
                              : ""}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleActive(v)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 font-semibold transition"
                          >
                            {v.isActive ? (
                              <>
                                <PauseCircle className="w-3.5 h-3.5" /> Pause Link
                              </>
                            ) : (
                              <>
                                <PlayCircle className="w-3.5 h-3.5 text-emerald-700" /> Activate
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => openEdit(v)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold transition"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Settings
                          </button>

                          <button
                            type="button"
                            onClick={() => deleteVideo(v)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-semibold transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Edit Settings Modal */}
        {editingVideo && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-stone-200 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-stone-100">
                <h3 className="text-base font-bold text-stone-900">Edit Video Protection</h3>
                <button
                  type="button"
                  onClick={() => setEditingVideo(null)}
                  className="text-stone-400 hover:text-stone-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-stone-700 mb-1">Title</label>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200"
                  />
                </div>
                <div>
                  <label className="block font-bold text-stone-700 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200"
                  />
                </div>
                <div>
                  <label className="block font-bold text-stone-700 mb-1">Watermark Text</label>
                  <input
                    type="text"
                    value={editWatermark}
                    onChange={(e) => setEditWatermark(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200"
                  />
                </div>
                <div>
                  <label className="block font-bold text-stone-700 mb-1">
                    Set / Change Passcode
                  </label>
                  <input
                    type="text"
                    value={editPasscode}
                    onChange={(e) => setEditPasscode(e.target.value)}
                    placeholder={
                      editingVideo.hasPasscode
                        ? "Leave blank to keep existing passcode"
                        : "Enter new passcode..."
                    }
                    className="w-full px-3 py-2 rounded-xl border border-stone-200"
                  />
                  {editingVideo.hasPasscode && (
                    <button
                      type="button"
                      onClick={() => removePasscode(editingVideo)}
                      className="text-[11px] text-red-600 font-semibold mt-1 hover:underline"
                    >
                      Remove existing passcode
                    </button>
                  )}
                </div>

                <div className="pt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingVideo(null)}
                    className="px-4 py-2 rounded-xl text-stone-600 hover:bg-stone-100 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="px-5 py-2 rounded-xl bg-[#2E4F28] hover:bg-[#233D1F] text-white font-bold"
                  >
                    {savingEdit ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
