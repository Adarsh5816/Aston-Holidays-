// Aston Protected Video Vault — In-Memory Progressive Range Decryptor SW
// Decrypts ephemeral AES-256-GCM / SHA-256 CTR chunks on demand as <video> requests byte ranges.
// Never persists decrypted media or keys to Cache Storage, IndexedDB, or localStorage.

const activeStreams = new Map();

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function sha256Bytes(data) {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function decryptChunk(encryptedBytes, session, chunkIndex) {
  if (session.cipher === "aes-256-gcm" && session.subtleKey && self.crypto && self.crypto.subtle) {
    const iv = encryptedBytes.slice(0, 12);
    const cipherPayload = encryptedBytes.slice(12);
    const plainBuffer = await self.crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      session.subtleKey,
      cipherPayload
    );
    return new Uint8Array(plainBuffer);
  }

  const out = new Uint8Array(encryptedBytes.length);
  const header = new Uint8Array(session.keyBytes.length + 8);
  header.set(session.keyBytes, 0);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(session.keyBytes.length, chunkIndex >>> 0, false);

  let offset = 0;
  let blockIndex = 0;
  while (offset < encryptedBytes.length) {
    headerView.setUint32(session.keyBytes.length + 4, blockIndex >>> 0, false);
    const keystream = sha256Bytes(header);
    const blockEnd = Math.min(offset + 32, encryptedBytes.length);
    for (let i = offset; i < blockEnd; i++) {
      out[i] = encryptedBytes[i] ^ keystream[i - offset];
    }
    offset = blockEnd;
    blockIndex++;
  }
  return out;
}

async function getPlainChunk(session, chunkIndex) {
  if (chunkIndex < 0 || chunkIndex >= session.totalChunks) {
    throw new Error("Chunk index out of range");
  }

  if (session.cache.has(chunkIndex)) {
    const existing = session.cache.get(chunkIndex);
    // Refresh LRU order
    session.cache.delete(chunkIndex);
    session.cache.set(chunkIndex, existing);
    return existing;
  }

  if (session.inFlight.has(chunkIndex)) {
    return session.inFlight.get(chunkIndex);
  }

  const promise = (async () => {
    const url = `/api/v1/videos/${encodeURIComponent(session.shareId)}/chunk?i=${chunkIndex}&t=${encodeURIComponent(session.ticket)}`;
    const res = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store"
    });
    if (!res.ok) {
      throw new Error(`Chunk ${chunkIndex} fetch failed (HTTP ${res.status})`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    const plain = await decryptChunk(buf, session, chunkIndex);

    // Bounded in-memory LRU cache (~32 chunks = 32 MB max)
    session.cache.set(chunkIndex, plain);
    if (session.cache.size > 32) {
      const oldestKey = session.cache.keys().next().value;
      if (oldestKey !== undefined) {
        session.cache.delete(oldestKey);
      }
    }
    return plain;
  })();

  session.inFlight.set(chunkIndex, promise);
  try {
    return await promise;
  } finally {
    session.inFlight.delete(chunkIndex);
  }
}

function prefetchNextChunk(session, currentIndex) {
  for (let offset = 1; offset <= 2; offset++) {
    const next = currentIndex + offset;
    if (next < session.totalChunks && !session.cache.has(next) && !session.inFlight.has(next)) {
      getPlainChunk(session, next).catch(() => {});
    }
  }
}

async function handleStreamRequest(request, streamToken) {
  const session = activeStreams.get(streamToken);
  if (!session) {
    return new Response("Stream session expired", { status: 404 });
  }

  const totalSize = session.fileSize;
  const chunkSize = session.chunkSize;
  const mimeType = session.mimeType || "video/mp4";
  const rangeHeader = request.headers.get("range");

  const commonHeaders = {
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
    "X-Content-Type-Options": "nosniff"
  };

  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    if (!match) {
      return new Response("Invalid Range", {
        status: 416,
        headers: { "Content-Range": `bytes */${totalSize}` }
      });
    }

    const start = Number(match[1]);
    if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
      return new Response("Range Not Satisfiable", {
        status: 416,
        headers: { "Content-Range": `bytes */${totalSize}` }
      });
    }

    // Clamp open-ended ranges to at most 1 chunk so playback starts immediately without waiting for the entire file
    const requestedEnd = match[2] ? Number(match[2]) : start + chunkSize - 1;
    const end = Math.min(totalSize - 1, Math.max(start, requestedEnd), start + chunkSize - 1);
    const length = end - start + 1;

    const firstChunkIdx = Math.floor(start / chunkSize);
    const lastChunkIdx = Math.floor(end / chunkSize);

    const out = new Uint8Array(length);
    let writeOffset = 0;

    for (let idx = firstChunkIdx; idx <= lastChunkIdx; idx++) {
      const plain = await getPlainChunk(session, idx);
      const chunkStartByte = idx * chunkSize;
      const sliceStart = Math.max(0, start - chunkStartByte);
      const sliceEnd = Math.min(plain.length, end - chunkStartByte + 1);
      const sub = plain.subarray(sliceStart, sliceEnd);
      out.set(sub, writeOffset);
      writeOffset += sub.length;
    }

    // Warm next chunk in the background while the browser plays the current chunk
    prefetchNextChunk(session, lastChunkIdx);

    return new Response(out, {
      status: 206,
      headers: {
        ...commonHeaders,
        "Content-Range": `bytes ${start}-${end}/${totalSize}`,
        "Content-Length": String(length)
      }
    });
  }

  // Non-range fallback: stream chunks sequentially without waiting for all chunks
  let nextChunk = 0;
  let cancelled = false;
  const stream = new ReadableStream({
    async pull(controller) {
      if (cancelled || nextChunk >= session.totalChunks) {
        controller.close();
        return;
      }
      try {
        const idx = nextChunk++;
        const plain = await getPlainChunk(session, idx);
        prefetchNextChunk(session, idx);
        controller.enqueue(plain);
      } catch (err) {
        controller.error(err);
      }
    },
    cancel() {
      cancelled = true;
    }
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...commonHeaders,
      "Content-Length": String(totalSize)
    }
  });
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  const port = event.ports && event.ports[0];

  if (data.type === "REGISTER_STREAM") {
    (async () => {
      try {
        const keyBytes = base64ToUint8Array(data.keyB64);
        let subtleKey = null;
        if (data.cipher === "aes-256-gcm" && self.crypto && self.crypto.subtle) {
          subtleKey = await self.crypto.subtle.importKey(
            "raw",
            new Uint8Array(keyBytes),
            { name: "AES-GCM" },
            false,
            ["decrypt"]
          );
        }
        const sessionObj = {
          shareId: data.shareId,
          ticket: data.ticket,
          keyBytes,
          subtleKey,
          cipher: data.cipher,
          chunkSize: data.chunkSize,
          totalChunks: data.totalChunks,
          fileSize: data.fileSize,
          mimeType: data.mimeType,
          cache: new Map(),
          inFlight: new Map()
        };
        activeStreams.set(data.streamToken, sessionObj);
        // Immediately warm opening chunks in parallel before <video> fires its first Range request
        getPlainChunk(sessionObj, 0).catch(() => {});
        if (sessionObj.totalChunks > 1) {
          getPlainChunk(sessionObj, 1).catch(() => {});
        }
        if (port) port.postMessage({ ok: true });
      } catch (err) {
        if (port) port.postMessage({ ok: false, error: err && err.message ? err.message : "SW init failed" });
      }
    })();
    return;
  }

  if (data.type === "UNREGISTER_STREAM" && data.streamToken) {
    const sess = activeStreams.get(data.streamToken);
    if (sess) {
      sess.cache.clear();
      sess.inFlight.clear();
      activeStreams.delete(data.streamToken);
    }
  }
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const match = url.pathname.match(/^\/__vault_stream\/([a-zA-Z0-9_-]+)\//);
  if (!match) return;
  const streamToken = match[1];
  event.respondWith(handleStreamRequest(event.request, streamToken));
});
