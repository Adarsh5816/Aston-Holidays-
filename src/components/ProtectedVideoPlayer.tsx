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

interface StreamSessionPayload {
  ticket: string;
  keyB64: string;
  cipher: "aes-256-gcm" | "sha256-ctr";
  chunkSize: number;
  totalChunks: number;
  fileSize: number;
  mimeType: string;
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

async function ensureServiceWorkerReady(): Promise<ServiceWorker | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }

  try {
    await navigator.serviceWorker.register("/video-vault-sw.js", { scope: "/" });

    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error("SW ready timeout")), 4500))
    ]);

    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          navigator.serviceWorker.removeEventListener("controllerchange", onCtrl);
          reject(new Error("SW controller timeout"));
        }, 4000);
        const onCtrl = () => {
          if (navigator.serviceWorker.controller) {
            clearTimeout(timer);
            navigator.serviceWorker.removeEventListener("controllerchange", onCtrl);
            resolve();
          }
        };
        navigator.serviceWorker.addEventListener("controllerchange", onCtrl);
      });
    }

    return navigator.serviceWorker.controller;
  } catch {
    return null;
  }
}

async function registerServiceWorkerStream(
  shareId: string,
  sess: StreamSessionPayload,
  prewarmPromise?: Promise<ServiceWorker | null>
): Promise<{ url: string; streamToken: string } | null> {
  try {
    const controller = (await (prewarmPromise || ensureServiceWorkerReady())) || navigator.serviceWorker?.controller || null;
    if (!controller) return null;

    const streamToken =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "")
        : `st_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    const ack = await new Promise<{ ok: boolean }>((resolve, reject) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => reject(new Error("SW register timeout")), 2000);
      channel.port1.onmessage = (evt) => {
        clearTimeout(timer);
        resolve(evt.data || { ok: false });
      };
      controller.postMessage(
        {
          type: "REGISTER_STREAM",
          streamToken,
          shareId,
          ticket: sess.ticket,
          keyB64: sess.keyB64,
          cipher: sess.cipher,
          chunkSize: sess.chunkSize,
          totalChunks: sess.totalChunks,
          fileSize: sess.fileSize,
          mimeType: sess.mimeType
        },
        [channel.port2]
      );
    });

    if (!ack.ok) return null;
    return {
      url: `/__vault_stream/${encodeURIComponent(streamToken)}/${encodeURIComponent(shareId)}.mp4`,
      streamToken
    };
  } catch {
    return null;
  }
}

export default function ProtectedVideoPlayer({
  shareId,
  initialMeta,
  initialError
}: {
  shareId: string;
  initialMeta?: VideoMeta | null;
  initialError?: string | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const swTokenRef = useRef<string | null>(null);
  const swPrewarmRef = useRef<Promise<ServiceWorker | null> | null>(null);
  const activeSessionRef = useRef<StreamSessionPayload | null>(null);
  const usedSwFallbackRef = useRef<boolean>(false);
  const autoplayAttemptedRef = useRef<boolean>(false);
  const userExitedFullscreenRef = useRef<boolean>(false);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [meta, setMeta] = useState<VideoMeta | null>(initialMeta ?? null);
  const [status, setStatus] = useState<
    "loading_meta" | "passcode" | "buffering" | "ready" | "error"
  >(() => {
    if (initialError) return "error";
    if (initialMeta) {
      if (!initialMeta.isActive || initialMeta.isExpired) return "error";
      if (initialMeta.requiresPasscode) return "passcode";
      return "buffering";
    }
    return "loading_meta";
  });
  const [errorMsg, setErrorMsg] = useState<string>(() => {
    if (initialError) return initialError;
    if (initialMeta && !initialMeta.isActive) return "Access to this video has been paused by the owner.";
    if (initialMeta && initialMeta.isExpired) return "This shared video link has expired.";
    return "";
  });
  const [passcodeInput, setPasscodeInput] = useState<string>("");
  const [passcodeError, setPasscodeError] = useState<string>("");
  const [bufferProgress, setBufferProgress] = useState<number>(0);
  const [streamSourceUrl, setStreamSourceUrl] = useState<string | null>(null);
  const [isStreamingLive, setIsStreamingLive] = useState<boolean>(false);
  const [isWaitingMedia, setIsWaitingMedia] = useState<boolean>(false);
  const [bufferedPercent, setBufferedPercent] = useState<number>(0);
  const [needsUnmuteGesture, setNeedsUnmuteGesture] = useState<boolean>(false);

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

  const wakeControls = useCallback(() => {
    setShowControls(true);
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused) {
        setShowControls(false);
      }
    }, 3000);
  }, []);

  const tryEnterFullscreen = useCallback(async () => {
    if (userExitedFullscreenRef.current) return;
    const el = containerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (!el || document.fullscreenElement) return;
    try {
      if (typeof el.requestFullscreen === "function") {
        await el.requestFullscreen();
      } else if (typeof el.webkitRequestFullscreen === "function") {
        await el.webkitRequestFullscreen();
      }
    } catch {
      // Browser requires user gesture if invoked before first click; handled on first tap
    }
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

  // Clean up Blob URL & Service Worker memory session on unmount
  useEffect(() => {
    const releaseSwStream = () => {
      if (swTokenRef.current && navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: "UNREGISTER_STREAM",
          streamToken: swTokenRef.current
        });
        swTokenRef.current = null;
      }
    };

    window.addEventListener("pagehide", releaseSwStream);
    return () => {
      window.removeEventListener("pagehide", releaseSwStream);
      releaseSwStream();
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current);
      }
    };
  }, []);

  const loadFullBlobFallback = useCallback(
    async (sess: StreamSessionPayload) => {
      try {
        setIsStreamingLive(false);
        setStatus("buffering");
        setBufferProgress(0);

        const subtleSupported = supportsWebCryptoSubtle();
        const keyBytes = base64ToUint8Array(sess.keyB64);
        let subtleKey: CryptoKey | null = null;
        if (sess.cipher === "aes-256-gcm" && subtleSupported) {
          const cleanKey = new Uint8Array(keyBytes);
          subtleKey = await window.crypto.subtle.importKey(
            "raw",
            cleanKey,
            { name: "AES-GCM" },
            false,
            ["decrypt"]
          );
        }

        const decryptedParts: Uint8Array[] = new Array(sess.totalChunks);
        let completed = 0;
        const concurrency = Math.min(8, sess.totalChunks);
        let nextIndex = 0;

        const worker = async () => {
          while (true) {
            const idx = nextIndex++;
            if (idx >= sess.totalChunks) break;

            const chunkRes = await fetch(
              `/api/v1/videos/${encodeURIComponent(shareId)}/chunk?i=${idx}&t=${encodeURIComponent(sess.ticket)}`,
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
              sess.cipher,
              subtleKey
            );

            decryptedParts[idx] = plainChunk;
            completed++;
            setBufferProgress(Math.round((completed / sess.totalChunks) * 100));
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        const blobParts: BlobPart[] = decryptedParts.map(
          (part) => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer
        );
        const videoBlob = new Blob(blobParts, { type: sess.mimeType || "video/mp4" });
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
        }
        const objUrl = URL.createObjectURL(videoBlob);
        blobUrlRef.current = objUrl;
        autoplayAttemptedRef.current = false;
        setStreamSourceUrl(objUrl);
        setBufferedPercent(100);
        setStatus("ready");
      } catch (err: any) {
        setErrorMsg(err?.message || "Protected stream decryption failed.");
        setStatus("error");
      }
    },
    [shareId]
  );

  const startEncryptedStream = useCallback(
    async (enteredPasscode?: string) => {
      try {
        setStatus("buffering");
        setBufferProgress(0);
        setPasscodeError("");
        autoplayAttemptedRef.current = false;
        usedSwFallbackRef.current = false;

        if (!swPrewarmRef.current) {
          swPrewarmRef.current = ensureServiceWorkerReady();
        }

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

        const sess: StreamSessionPayload = {
          ticket: sessData.ticket,
          keyB64: sessData.keyB64,
          cipher: sessData.cipher,
          chunkSize: Number(sessData.chunkSize) || 1024 * 1024,
          totalChunks: Number(sessData.totalChunks) || 1,
          fileSize: Number(sessData.fileSize) || 0,
          mimeType: sessData.mimeType || "video/mp4"
        };
        activeSessionRef.current = sess;

        // Best-effort OS fullscreen when triggered from user gesture (e.g. passcode unlock)
        tryEnterFullscreen();

        // Try progressive chunked streaming via Service Worker first (starts playing while loading)
        const swStream = await registerServiceWorkerStream(
          shareId,
          sess,
          swPrewarmRef.current || undefined
        );
        if (swStream) {
          swTokenRef.current = swStream.streamToken;
          setIsStreamingLive(true);
          setIsWaitingMedia(true);
          setStreamSourceUrl(swStream.url);
          setStatus("ready");
          return;
        }

        // Fallback for environments without Service Worker support (e.g. strict in-app WebViews)
        await loadFullBlobFallback(sess);
      } catch (err: any) {
        setErrorMsg(err?.message || "Protected stream decryption failed.");
        setStatus("error");
      }
    },
    [loadFullBlobFallback, shareId, tryEnterFullscreen]
  );

  // Attach source URL and attempt instant autoplay once video mounts
  useEffect(() => {
    const v = videoRef.current;
    if (status !== "ready" || !streamSourceUrl || !v) return;
    if (v.getAttribute("data-src-url") !== streamSourceUrl) {
      v.setAttribute("data-src-url", streamSourceUrl);
      v.src = streamSourceUrl;
      v.load();
    }
  }, [status, streamSourceUrl]);

  const attemptAutoplay = useCallback(async () => {
    const v = videoRef.current;
    if (!v || autoplayAttemptedRef.current) return;
    autoplayAttemptedRef.current = true;
    try {
      v.muted = false;
      setIsMuted(false);
      await v.play();
      setNeedsUnmuteGesture(false);
      wakeControls();
    } catch {
      // Browser blocked unmuted autoplay before gesture: start muted immediately so playback runs with zero downtime
      try {
        v.muted = true;
        setIsMuted(true);
        await v.play();
        setNeedsUnmuteGesture(true);
        wakeControls();
      } catch {
        setNeedsUnmuteGesture(false);
      }
    }
  }, [wakeControls]);

  // Initial load of metadata (skips extra API hop when server-provided initialMeta is present)
  useEffect(() => {
    let active = true;
    swPrewarmRef.current = ensureServiceWorkerReady();

    if (initialError) {
      return () => {
        active = false;
      };
    }

    if (initialMeta) {
      if (!initialMeta.isActive || initialMeta.isExpired || initialMeta.requiresPasscode) {
        return () => {
          active = false;
        };
      }
      startEncryptedStream();
      return () => {
        active = false;
      };
    }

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
  }, [initialError, initialMeta, shareId, startEncryptedStream]);

  const handleStageTap = async () => {
    wakeControls();
    const v = videoRef.current;
    if (!v) return;

    // On first user gesture: unmute (if auto-muted) and expand to OS fullscreen
    if (needsUnmuteGesture) {
      v.muted = false;
      v.volume = volume > 0 ? volume : 1;
      setIsMuted(false);
      setNeedsUnmuteGesture(false);
      tryEnterFullscreen();
      if (v.paused) {
        v.play().catch(() => {});
      }
      return;
    }

    if (!document.fullscreenElement && !userExitedFullscreenRef.current) {
      tryEnterFullscreen();
    }

    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const togglePlay = () => {
    wakeControls();
    const v = videoRef.current;
    if (!v) return;
    if (needsUnmuteGesture) {
      v.muted = false;
      setIsMuted(false);
      setNeedsUnmuteGesture(false);
    }
    if (!document.fullscreenElement && !userExitedFullscreenRef.current) {
      tryEnterFullscreen();
    }
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const skipSeconds = (delta: number) => {
    wakeControls();
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta));
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    wakeControls();
    const val = Number(e.target.value);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
      setCurrentTime(val);
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    wakeControls();
    const val = Number(e.target.value);
    setVolume(val);
    setIsMuted(val === 0);
    setNeedsUnmuteGesture(false);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
    }
  };

  const toggleMute = () => {
    wakeControls();
    const v = videoRef.current;
    if (!v) return;
    const next = !isMuted;
    v.muted = next;
    setIsMuted(next);
    if (!next) setNeedsUnmuteGesture(false);
  };

  const cyclePlaybackRate = () => {
    wakeControls();
    const rates = [1, 1.25, 1.5, 2];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(next);
    if (videoRef.current) {
      videoRef.current.playbackRate = next;
    }
  };

  const toggleFullscreen = async () => {
    wakeControls();
    const el = containerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (!el) return;
    if (!document.fullscreenElement) {
      userExitedFullscreenRef.current = false;
      if (typeof el.requestFullscreen === "function") {
        await el.requestFullscreen().catch(() => {});
      } else if (typeof el.webkitRequestFullscreen === "function") {
        await el.webkitRequestFullscreen().catch(() => {});
      }
    } else {
      userExitedFullscreenRef.current = true;
      await document.exitFullscreen().catch(() => {});
    }
  };

  const updateBufferedMetrics = (v: HTMLVideoElement) => {
    if (!v.duration || !v.buffered || v.buffered.length === 0) return;
    const end = v.buffered.end(v.buffered.length - 1);
    setBufferedPercent(Math.min(100, Math.round((end / v.duration) * 100)));
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={wakeControls}
      onTouchStart={wakeControls}
      onMouseLeave={() => isPlaying && setShowControls(false)}
      className="fixed inset-0 w-screen h-screen bg-black text-white overflow-hidden select-none"
      style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" }}
      onContextMenu={(e) => {
        e.preventDefault();
        flashShieldNotice("Right-click & video downloads are disabled.");
      }}
    >
      {/* Floating Auto-Hiding Top Security Header */}
      <div
        className={`absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-4 sm:px-6 pt-3 pb-8 flex flex-wrap items-center justify-between gap-3 transition-opacity duration-200 ${
          showControls || status !== "ready" || !isPlaying
            ? "opacity-100"
            : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#7eb840]/20 border border-[#7eb840]/40 flex items-center justify-center text-[#7eb840] shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm font-bold text-white leading-tight truncate">
              {meta?.title || "Aston Protected Stream"}
            </h1>
            <p className="text-[10px] sm:text-[11px] text-stone-300 truncate">
              {isStreamingLive && bufferedPercent < 100
                ? `Streaming Encrypted Vault (${bufferedPercent}% buffered)`
                : "Encrypted View-Only Stream • Downloading Disabled"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] shrink-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/80 border border-emerald-700/50 text-emerald-300 font-semibold">
            <EyeOff className="w-3.5 h-3.5" /> View-Only
          </span>
          {meta?.fileSize ? (
            <span className="hidden sm:inline-block px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-stone-200 font-mono">
              {formatBytes(meta.fileSize)}
            </span>
          ) : null}
        </div>
      </div>

      {/* Shield Feedback Toast */}
      {shieldNotice && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-40 bg-amber-500/20 border border-amber-400/50 text-amber-100 text-xs font-semibold px-4 py-2 rounded-xl flex items-center gap-2 backdrop-blur-md shadow-lg">
          <Lock className="w-4 h-4 shrink-0 text-amber-300" />
          <span>{shieldNotice}</span>
        </div>
      )}

      {/* Loading Meta State */}
      {status === "loading_meta" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-stone-300 bg-black">
          <Loader2 className="w-9 h-9 animate-spin text-[#7eb840]" />
          <p className="text-xs font-medium">Starting protected full-screen stream...</p>
        </div>
      )}

      {/* Passcode Gate */}
      {status === "passcode" && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-stone-950/95">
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
              Unlock &amp; Play Full Screen
            </button>
          </form>
        </div>
      )}

      {/* Fallback Buffering State (only shown when SW progressive streaming isn't available) */}
      {status === "buffering" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 bg-black">
          <Loader2 className="w-9 h-9 animate-spin text-[#7eb840]" />
          <div className="w-full max-w-xs space-y-2 text-center">
            <p className="text-xs font-semibold text-stone-200">
              {bufferProgress > 0
                ? `Decrypting protected stream... ${bufferProgress}%`
                : "Connecting to encrypted stream..."}
            </p>
            <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#7eb840] transition-all duration-200"
                style={{ width: `${Math.max(8, bufferProgress)}%` }}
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
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-black">
          <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-base font-bold text-white">Playback Unavailable</h2>
          <p className="text-xs text-stone-400 max-w-md">{errorMsg}</p>
        </div>
      )}

      {/* Main Full-Viewport Video Stage */}
      {status === "ready" && (
        <>
          <video
            ref={videoRef}
            controls={false}
            playsInline
            autoPlay
            preload="auto"
            disablePictureInPicture
            disableRemotePlayback
            controlsList="nodownload noplaybackrate noremoteplayback"
            onPlay={() => {
              setIsPlaying(true);
              setIsWaitingMedia(false);
            }}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onWaiting={() => setIsWaitingMedia(true)}
            onPlaying={() => setIsWaitingMedia(false)}
            onCanPlay={() => {
              setIsWaitingMedia(false);
              attemptAutoplay();
            }}
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || 0);
              updateBufferedMetrics(e.currentTarget);
            }}
            onProgress={(e) => updateBufferedMetrics(e.currentTarget)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
            onError={() => {
              // Seamless fallback if this browser/WebView skips Service Worker for <video>
              if (
                isStreamingLive &&
                !usedSwFallbackRef.current &&
                activeSessionRef.current
              ) {
                usedSwFallbackRef.current = true;
                loadFullBlobFallback(activeSessionRef.current);
              }
            }}
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            className="w-full h-full object-contain pointer-events-none select-none bg-black"
          />

          {/* Transparent Interaction Shield */}
          <div
            onClick={handleStageTap}
            onDoubleClick={toggleFullscreen}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              flashShieldNotice("Save Video As & direct download are disabled.");
            }}
            onDragStart={(e) => e.preventDefault()}
            className="absolute inset-0 z-10 cursor-pointer"
          >
            {/* Initial Stream Startup / Rebuffering Indicator */}
            {isWaitingMedia && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40 pointer-events-none">
                <div className="flex flex-col items-center gap-2 px-4 py-3 rounded-2xl bg-black/70 border border-white/15 backdrop-blur-md">
                  <Loader2 className="w-7 h-7 animate-spin text-[#7eb840]" />
                  <span className="text-[11px] font-medium text-stone-200">
                    Buffering encrypted stream...
                  </span>
                </div>
              </div>
            )}

            {/* Auto-Muted / Tap for Sound & Native Fullscreen Pill */}
            {needsUnmuteGesture && (
              <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleStageTap();
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#7eb840] hover:bg-[#6da335] text-stone-950 font-bold text-xs shadow-2xl transition animate-pulse"
                >
                  <Volume2 className="w-4 h-4" />
                  Tap for Sound &amp; Fullscreen
                </button>
              </div>
            )}

            {/* Center Play Badge when paused */}
            {!isPlaying && !isWaitingMedia && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/25">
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
            className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 sm:px-6 pt-10 pb-4 transition-opacity duration-200 ${
              showControls || !isPlaying ? "opacity-100" : "opacity-0 pointer-events-none"
            }`}
          >
            {/* Seek Bar with Buffered Overlay */}
            <div className="relative w-full h-1.5 mb-3 flex items-center">
              <div className="absolute inset-0 rounded-full bg-white/20 overflow-hidden pointer-events-none">
                <div
                  className="h-full bg-white/35 transition-all duration-300"
                  style={{ width: `${bufferedPercent}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.1}
                value={currentTime}
                onChange={handleSeek}
                className="relative w-full h-1.5 accent-[#7eb840] cursor-pointer bg-transparent"
              />
            </div>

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
  );
}
