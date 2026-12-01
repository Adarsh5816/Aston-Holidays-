"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  ShieldCheck,
  Lock,
  Loader2,
  AlertTriangle,
  RotateCcw,
  RotateCw,
  EyeOff
} from "lucide-react";
import {
  base64ToUint8Array,
  decryptVideoChunk,
  supportsWebCryptoSubtle
} from "@/lib/videoCryptoClient";

interface VideoMeta {
  shareId: string;
  title: string;
  description: string;
  watermarkText: string;
  isActive: boolean;
  isExpired: boolean;
  requiresPasscode: boolean;
  mimeType: string;
  fileSize: number;
  createdAt: string;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ProtectedVideoPlayer({ shareId }: { shareId: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [status, setStatus] = useState<
    "loading_meta" | "passcode" | "buffering" | "ready" | "error"
  >("loading_meta");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [passcodeInput, setPasscodeInput] = useState<string>("");
  const [passcodeError, setPasscodeError] = useState<string>("");
  const [bufferProgress, setBufferProgress] = useState<number>(0);

  // Custom player controls state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [volume, setVolume] = useState<number>(1);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showControls, setShowControls] = useState<boolean>(true);
  const [shieldNotice, setShieldNotice] = useState<string | null>(null);

  // Moving forensic watermark coordinates
  const [wmPos, setWmPos] = useState<{ top: string; left: string }>({
    top: "14%",
    left: "10%"
  });
  const [wmClock, setWmClock] = useState<string>("");

  const flashShieldNotice = useCallback((msg: string) => {
    setShieldNotice(msg);
    setTimeout(() => {
      setShieldNotice((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  // Anti-download & anti-inspect keyboard/contextmenu protection
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      flashShieldNotice("Right-click & video saving are disabled on this protected stream.");
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      if (
        e.key === "F12" ||
        (ctrlOrMeta && key === "s") ||
        (ctrlOrMeta && key === "u") ||
        (ctrlOrMeta && key === "p") ||
        (ctrlOrMeta && e.shiftKey && (key === "i" || key === "j" || key === "c"))
      ) {
        e.preventDefault();
        e.stopPropagation();
        flashShieldNotice("Saving, printing, or inspecting this protected stream is disabled.");
      }

      if (key === " " && status === "ready") {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "BUTTON") {
          e.preventDefault();
          const v = videoRef.current;
          if (v) {
            if (v.paused) v.play().catch(() => {});
            else v.pause();
          }
        }
      }
    };

    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("keydown", handleKeyDown, { capture: true });

    return () => {
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [flashShieldNotice, status]);

  // Move forensic watermark gently every 6 seconds
  useEffect(() => {
    const updateClock = () => setWmClock(new Date().toLocaleTimeString());
    updateClock();
    const timer = setInterval(() => {
      updateClock();
      const topPct = 10 + Math.floor(Math.random() * 68);
      const leftPct = 8 + Math.floor(Math.random() * 58);
      setWmPos({ top: `${topPct}%`, left: `${leftPct}%` });
    }, 6000);
    return () => clearInterval(timer);
  }, []);

  // Track fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Clean up Blob URL on unmount
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  const startEncryptedStream = useCallback(
    async (enteredPasscode?: string) => {
      try {
        setStatus("buffering");
        setBufferProgress(0);
        setPasscodeError("");

        const subtleSupported = supportsWebCryptoSubtle();
        const sessRes = await fetch(`/api/v1/videos/${encodeURIComponent(shareId)}/session`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            passcode: enteredPasscode || "",
            supportsSubtle: subtleSupported
          })
        });

        const sessData = await sessRes.json();
        if (!sessRes.ok) {
          if (sessRes.status === 401 && sessData.requiresPasscode) {
            setStatus("passcode");
            if (enteredPasscode) {
              setPasscodeError("Incorrect passcode. Please try again.");
            }
            return;
          }
          setErrorMsg(sessData.error || "Unable to authorize protected stream.");
          setStatus("error");
          return;
        }

        const {
          ticket,
          keyB64,
          cipher,
          totalChunks,
          mimeType
        }: {
          ticket: string;
          keyB64: string;
          cipher: "aes-256-gcm" | "sha256-ctr";
          totalChunks: number;
          mimeType: string;
        } = sessData;

        const keyBytes = base64ToUint8Array(keyB64);
        let subtleKey: CryptoKey | null = null;
        if (cipher === "aes-256-gcm" && subtleSupported) {
          const cleanKey = new Uint8Array(keyBytes);
          subtleKey = await window.crypto.subtle.importKey(
            "raw",
            cleanKey,
            { name: "AES-GCM" },
            false,
            ["decrypt"]
          );
        }

        const decryptedParts: Uint8Array[] = new Array(totalChunks);
        let completed = 0;
        const concurrency = Math.min(3, totalChunks);
        let nextIndex = 0;

        const worker = async () => {
          while (true) {
            const idx = nextIndex++;
            if (idx >= totalChunks) break;

            const chunkRes = await fetch(
              `/api/v1/videos/${encodeURIComponent(shareId)}/chunk?i=${idx}&t=${encodeURIComponent(ticket)}`,
              {
                method: "GET",
                credentials: "same-origin",
                cache: "no-store"
              }
            );

            if (!chunkRes.ok) {
              throw new Error(`Stream blocked or expired (HTTP ${chunkRes.status})`);
            }

            const encryptedArrBuf = await chunkRes.arrayBuffer();
            const plainChunk = await decryptVideoChunk(
              new Uint8Array(encryptedArrBuf),
              keyBytes,
              idx,
              cipher,
              subtleKey
            );

            decryptedParts[idx] = plainChunk;
            completed++;
            setBufferProgress(Math.round((completed / totalChunks) * 100));
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        const blobParts: BlobPart[] = decryptedParts.map(
          (part) => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer
        );
        const videoBlob = new Blob(blobParts, { type: mimeType || "video/mp4" });
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
        }
        const objUrl = URL.createObjectURL(videoBlob);
        blobUrlRef.current = objUrl;

        setStatus("ready");
        // Attach object URL after state render
        setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.src = objUrl;
            videoRef.current.load();
          }
        }, 30);
      } catch (err: any) {
        setErrorMsg(err?.message || "Protected stream decryption failed.");
        setStatus("error");
      }
    },
    [shareId]
  );

  // Initial load of metadata
  useEffect(() => {
    let active = true;
    const loadMeta = async () => {
      try {
        const res = await fetch(`/api/v1/videos/${encodeURIComponent(shareId)}`, {
          cache: "no-store"
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          if (active) {
            setErrorMsg(data.error || "This protected video link is invalid or removed.");
            setStatus("error");
          }
          return;
        }
        const data: VideoMeta = await res.json();
        if (!active) return;
        setMeta(data);

        if (!data.isActive) {
          setErrorMsg("Access to this video has been paused by the owner.");
          setStatus("error");
          return;
        }
        if (data.isExpired) {
          setErrorMsg("This shared video link has expired.");
          setStatus("error");
          return;
        }
        if (data.requiresPasscode) {
          setStatus("passcode");
          return;
        }
        await startEncryptedStream();
      } catch {
        if (active) {
          setErrorMsg("Network error while loading protected video.");
          setStatus("error");
        }
      }
    };
    loadMeta();
    return () => {
      active = false;
    };
  }, [shareId, startEncryptedStream]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const skipSeconds = (delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta));
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
      setCurrentTime(val);
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setVolume(val);
    setIsMuted(val === 0);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
    }
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    const next = !isMuted;
    v.muted = next;
    setIsMuted(next);
  };

  const cyclePlaybackRate = () => {
    const rates = [1, 1.25, 1.5, 2];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(next);
    if (videoRef.current) {
      videoRef.current.playbackRate = next;
    }
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen().catch(() => {});
    } else {
      await document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <div
      className="min-h-screen bg-[#0D130C] text-white flex flex-col items-center justify-center p-4 sm:p-8 select-none"
      style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" }}
      onContextMenu={(e) => {
        e.preventDefault();
        flashShieldNotice("Right-click & video downloads are disabled.");
      }}
    >
      <div className="w-full max-w-5xl space-y-5">
        {/* Top Security Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl px-4 py-3 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#7eb840]/20 border border-[#7eb840]/40 flex items-center justify-center text-[#7eb840]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-bold text-white leading-tight">
                {meta?.title || "Aston Protected Stream"}
              </h1>
              <p className="text-[11px] text-stone-400">
                Encrypted View-Only Stream • Downloading &amp; External Grabbers Disabled
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/80 border border-emerald-700/50 text-emerald-300 font-semibold">
              <EyeOff className="w-3.5 h-3.5" /> View-Only Mode
            </span>
            {meta?.fileSize ? (
              <span className="hidden sm:inline-block px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-stone-300 font-mono">
                {formatBytes(meta.fileSize)}
              </span>
            ) : null}
          </div>
        </div>

        {/* Shield Feedback Toast */}
        {shieldNotice && (
          <div className="bg-amber-500/15 border border-amber-400/40 text-amber-200 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0 text-amber-300" />
            <span>{shieldNotice}</span>
          </div>
        )}

        {/* Main Video Stage */}
        <div
          ref={containerRef}
          onMouseMove={() => setShowControls(true)}
          onMouseLeave={() => isPlaying && setShowControls(false)}
          className="relative w-full aspect-video bg-black rounded-2xl overflow-hidden border border-white/10 shadow-2xl"
        >
          {/* Loading Meta State */}
          {status === "loading_meta" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-stone-300">
              <Loader2 className="w-8 h-8 animate-spin text-[#7eb840]" />
              <p className="text-xs font-medium">Verifying secure stream...</p>
            </div>
          )}

          {/* Passcode Gate */}
          {status === "passcode" && (
            <div className="absolute inset-0 flex items-center justify-center p-6 bg-stone-950/95">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  startEncryptedStream(passcodeInput);
                }}
                className="w-full max-w-sm bg-white/5 border border-white/15 rounded-2xl p-6 space-y-4 text-center"
              >
                <div className="w-12 h-12 mx-auto rounded-2xl bg-[#7eb840]/20 border border-[#7eb840]/40 flex items-center justify-center text-[#7eb840]">
                  <Lock className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">Passcode Required</h2>
                  <p className="text-xs text-stone-400 mt-1">
                    Enter the access passcode shared with you to unlock this protected video.
                  </p>
                </div>
                <input
                  type="password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter passcode..."
                  autoFocus
                  className="w-full px-4 py-2.5 rounded-xl bg-black/60 border border-white/20 text-white text-sm text-center tracking-widest focus:outline-none focus:border-[#7eb840]"
                />
                {passcodeError && (
                  <p className="text-xs text-red-400 font-semibold">{passcodeError}</p>
                )}
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-[#7eb840] hover:bg-[#6da335] text-stone-950 font-bold text-xs transition"
                >
                  Unlock Protected Stream
                </button>
              </form>
            </div>
          )}

          {/* Encrypted Buffering State */}
          {status === "buffering" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 bg-stone-950">
              <Loader2 className="w-9 h-9 animate-spin text-[#7eb840]" />
              <div className="w-full max-w-xs space-y-2 text-center">
                <p className="text-xs font-semibold text-stone-200">
                  Decrypting protected stream... {bufferProgress}%
                </p>
                <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[#7eb840] transition-all duration-200"
                    style={{ width: `${bufferProgress}%` }}
                  />
                </div>
                <p className="text-[10px] text-stone-500">
                  AES-256 Ephemeral Session • Zero Direct Download URL
                </p>
              </div>
            </div>
          )}

          {/* Error State */}
          {status === "error" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-stone-950">
              <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-white">Playback Unavailable</h2>
              <p className="text-xs text-stone-400 max-w-md">{errorMsg}</p>
            </div>
          )}

          {/* Actual Video Element (No native controls, no download option, non-interactive behind shield) */}
          {status === "ready" && (
            <>
              <video
                ref={videoRef}
                controls={false}
                playsInline
                disablePictureInPicture
                disableRemotePlayback
                controlsList="nodownload noplaybackrate noremoteplayback"
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
                onContextMenu={(e) => e.preventDefault()}
                onDragStart={(e) => e.preventDefault()}
                className="w-full h-full object-contain pointer-events-none select-none"
              />

              {/* Transparent Interaction Shield: intercepts right-click & click */}
              <div
                onClick={togglePlay}
                onDoubleClick={toggleFullscreen}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  flashShieldNotice("Save Video As & direct download are disabled.");
                }}
                onDragStart={(e) => e.preventDefault()}
                className="absolute inset-0 z-10 cursor-pointer"
              >
                {/* Center Play Badge when paused */}
                {!isPlaying && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                    <div className="w-16 h-16 rounded-full bg-[#7eb840] text-stone-950 flex items-center justify-center shadow-2xl transition transform hover:scale-105">
                      <Play className="w-7 h-7 fill-current ml-1" />
                    </div>
                  </div>
                )}

                {/* Moving Forensic Watermark */}
                <div
                  className="absolute pointer-events-none transition-all duration-1000 ease-in-out opacity-45"
                  style={{ top: wmPos.top, left: wmPos.left }}
                >
                  <div className="px-2.5 py-1 rounded bg-black/40 border border-white/10 text-[10px] sm:text-xs font-mono text-white/90 tracking-wide whitespace-nowrap shadow">
                    {meta?.watermarkText || "Aston Holidays • Protected"} • {wmClock}
                  </div>
                </div>
              </div>

              {/* Custom Secure Control Bar (No Download Button) */}
              <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 pt-8 pb-3 transition-opacity duration-200 ${
                  showControls || !isPlaying ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
              >
                {/* Seek Bar */}
                <input
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={currentTime}
                  onChange={handleSeek}
                  className="w-full h-1.5 accent-[#7eb840] cursor-pointer mb-3"
                />

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 sm:gap-3">
                    <button
                      type="button"
                      onClick={togglePlay}
                      className="p-1.5 rounded-lg hover:bg-white/15 text-white transition"
                      aria-label={isPlaying ? "Pause" : "Play"}
                    >
                      {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => skipSeconds(-10)}
                      className="p-1.5 rounded-lg hover:bg-white/15 text-stone-300 hover:text-white transition"
                      title="Rewind 10s"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => skipSeconds(10)}
                      className="p-1.5 rounded-lg hover:bg-white/15 text-stone-300 hover:text-white transition"
                      title="Forward 10s"
                    >
                      <RotateCw className="w-4 h-4" />
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={toggleMute}
                        className="p-1.5 rounded-lg hover:bg-white/15 text-stone-300 hover:text-white transition"
                      >
                        {isMuted || volume === 0 ? (
                          <VolumeX className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={isMuted ? 0 : volume}
                        onChange={handleVolumeChange}
                        className="hidden sm:block w-20 h-1 accent-[#7eb840] cursor-pointer"
                      />
                    </div>

                    <span className="text-[11px] font-mono text-stone-300 ml-1">
                      {formatTime(currentTime)} / {formatTime(duration)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={cyclePlaybackRate}
                      className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-mono font-bold text-white transition"
                      title="Playback Speed"
                    >
                      {playbackRate}x
                    </button>

                    <button
                      type="button"
                      onClick={toggleFullscreen}
                      className="p-1.5 rounded-lg hover:bg-white/15 text-stone-300 hover:text-white transition"
                      aria-label="Toggle Fullscreen"
                    >
                      {isFullscreen ? (
                        <Minimize className="w-4 h-4" />
                      ) : (
                        <Maximize className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Optional Video Description */}
        {meta?.description && (
          <div className="bg-white/5 border border-white/10 rounded-2xl p-4 text-xs text-stone-300 leading-relaxed">
            {meta.description}
          </div>
        )}
      </div>
    </div>
  );
}
