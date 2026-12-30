/* GreenThumbGames – FileDrop / ThumbDrop
 * Zero-Backend Browser File & Folder Collector + Streaming/Compressed ZIP Packager
 * Exposes window.FDZip
 */
(function (global) {
  'use strict';

  const MAX_SHA256_BYTES = 134217728; // 128 MB
  const MAX_FFLATE_BYTES = 33554432;  // 32 MB
  const CRC_CHUNK_BYTES = 2097152;    // 2 MB per chunk for streaming CRC-32
  const UINT16_MAX = 0xFFFF;
  const UINT32_MAX = 0xFFFFFFFF;

  const UTF8_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

  /* ---------- Precomputed IEEE 802.3 CRC-32 Table ---------- */
  const CRC32_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function encodeUtf8(str) {
    const s = String(str || '');
    if (UTF8_ENCODER) return UTF8_ENCODER.encode(s);
    const unescaped = unescape(encodeURIComponent(s));
    const out = new Uint8Array(unescaped.length);
    for (let i = 0; i < unescaped.length; i++) out[i] = unescaped.charCodeAt(i);
    return out;
  }

  function crc32Update(crcState, bytes) {
    let c = crcState;
    for (let i = 0, len = bytes.length; i < len; i++) {
      c = CRC32_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return c;
  }

  function getCrypto() {
    if (global && global.crypto && global.crypto.subtle) return global.crypto;
    if (typeof crypto !== 'undefined' && crypto && crypto.subtle) return crypto;
    return null;
  }

  function readBlobAsArrayBuffer(blob) {
    if (blob && typeof blob.arrayBuffer === 'function') {
      return blob.arrayBuffer();
    }
    return new Promise((resolve, reject) => {
      if (typeof FileReader === 'undefined') {
        reject(new Error('Blob kann in dieser Umgebung nicht gelesen werden.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('Lesefehler beim Verarbeiten der Datei.'));
      reader.readAsArrayBuffer(blob);
    });
  }

  /* ---------- Path & Filename Sanitization ---------- */

  function cleanSegment(seg) {
    const s = String(seg || '').replace(/[\x00-\x1F\x7F]/g, '').trim();
    if (!s || s === '.' || s === '..') return '';
    return s;
  }

  function normalizePath(rawPath) {
    if (!rawPath) return '';
    const parts = String(rawPath)
      .replace(/\\/g, '/')
      .split('/');
    const cleaned = [];
    for (let i = 0; i < parts.length; i++) {
      const seg = cleanSegment(parts[i]);
      if (seg) cleaned.push(seg);
    }
    return cleaned.join('/');
  }

  function sanitizeZipFilename(rawName) {
    let base = String(rawName || '')
      .replace(/[\x00-\x1F\x7F<>:"/\\|?*]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim();
    base = base.replace(/(\.zip)+$/i, '').replace(/^[.\s]+|[.\s]+$/g, '');
    if (!base) {
      base = 'ThumbDrop-' + new Date().toISOString().slice(0, 10);
    }
    return base + '.zip';
  }

  function deduplicateEntries(entries) {
    const used = new Set();
    const result = [];

    for (let i = 0; i < entries.length; i++) {
      const item = entries[i];
      if (!item || !item.file) continue;

      let basePath = normalizePath(item.path || item.file.name || ('datei-' + (i + 1)));
      if (!basePath) basePath = 'datei-' + (i + 1);

      let candidate = basePath;
      if (used.has(candidate)) {
        const slashIdx = basePath.lastIndexOf('/');
        const dirPrefix = slashIdx >= 0 ? basePath.slice(0, slashIdx + 1) : '';
        const fileName = slashIdx >= 0 ? basePath.slice(slashIdx + 1) : basePath;
        const dotIdx = fileName.lastIndexOf('.');
        const stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
        const ext = dotIdx > 0 ? fileName.slice(dotIdx) : '';

        let n = 2;
        while (used.has(candidate)) {
          candidate = dirPrefix + stem + ' (' + n + ')' + ext;
          n++;
        }
      }

      used.add(candidate);
      result.push({ file: item.file, path: candidate });
    }

    return result;
  }

  /* ---------- 1. formatBytes ---------- */

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    if (n < 1024) return Math.round(n) + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(2) + ' MB';
    if (n < 1099511627776) return (n / 1073741824).toFixed(2) + ' GB';
    return (n / 1099511627776).toFixed(2) + ' TB';
  }

  /* ---------- 2. sha256 ---------- */

  async function sha256(blob) {
    if (!blob || typeof blob.size !== 'number' || blob.size < 0 || blob.size > MAX_SHA256_BYTES) {
      return '';
    }
    const cryptoObj = getCrypto();
    if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.subtle.digest !== 'function') {
      return '';
    }
    try {
      const ab = await readBlobAsArrayBuffer(blob);
      const digest = await cryptoObj.subtle.digest('SHA-256', ab);
      const view = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < view.length; i++) {
        hex += view[i].toString(16).padStart(2, '0');
      }
      return hex;
    } catch (_) {
      return '';
    }
  }

  /* ---------- 3. collectFromDataTransfer ---------- */

  function readFileEntry(fileEntry) {
    return new Promise((resolve) => {
      try {
        fileEntry.file(
          (file) => resolve(file || null),
          () => resolve(null)
        );
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function readAllDirectoryEntries(dirEntry) {
    const all = [];
    if (!dirEntry || typeof dirEntry.createReader !== 'function') return all;
    const reader = dirEntry.createReader();

    while (true) {
      const batch = await new Promise((resolve) => {
        try {
          reader.readEntries(
            (entries) => resolve(Array.isArray(entries) ? entries : []),
            () => resolve([])
          );
        } catch (_) {
          resolve([]);
        }
      });
      if (!batch || batch.length === 0) break;
      for (let i = 0; i < batch.length; i++) {
        if (batch[i]) all.push(batch[i]);
      }
    }
    return all;
  }

  async function traverseEntry(entry, parentPath, outEntries, rawFallbackFile) {
    if (!entry) return;
    const seg = cleanSegment(entry.name);

    if (entry.isFile) {
      let file = await readFileEntry(entry);
      if (!file && rawFallbackFile && typeof rawFallbackFile.size === 'number') {
        file = rawFallbackFile;
      }
      if (!file) return;
      const relPath = normalizePath(
        parentPath
          ? (parentPath + '/' + (seg || file.name))
          : (seg || file.name)
      );
      if (!relPath) return;
      outEntries.push({ file, path: relPath });
      return;
    }

    if (entry.isDirectory) {
      const dirName = seg || 'Ordner';
      const nextPrefix = parentPath ? (parentPath + '/' + dirName) : dirName;
      const children = await readAllDirectoryEntries(entry);
      children.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      for (let i = 0; i < children.length; i++) {
        await traverseEntry(children[i], nextPrefix, outEntries, null);
      }
    }
  }

  async function collectFromDataTransfer(dataTransfer) {
    if (!dataTransfer) {
      return { entries: [], rootFolderName: null, isDirectory: false };
    }

    // CRITICAL: Synchronously snapshot DataTransferItemList handles AND fallback Files
    // BEFORE the first await / microtask boundary, because browsers wipe dataTransfer.items!
    const syncHandleItems = [];
    const syncLooseFiles = [];
    const topDirNames = [];
    let sawDirectoryHandle = false;

    if (dataTransfer.items && dataTransfer.items.length > 0) {
      const itemsSnapshot = Array.from(dataTransfer.items);
      for (let i = 0; i < itemsSnapshot.length; i++) {
        const item = itemsSnapshot[i];
        if (!item) continue;
        if (item.kind && item.kind !== 'file') continue;

        let entry = null;
        if (typeof item.webkitGetAsEntry === 'function') {
          try { entry = item.webkitGetAsEntry(); } catch (_) { entry = null; }
        } else if (typeof item.getAsEntry === 'function') {
          try { entry = item.getAsEntry(); } catch (_) { entry = null; }
        }

        let rawFile = null;
        if (typeof item.getAsFile === 'function') {
          try { rawFile = item.getAsFile(); } catch (_) { rawFile = null; }
        }

        if (entry) {
          syncHandleItems.push({ entry, rawFile });
          if (entry.isDirectory) {
            sawDirectoryHandle = true;
            topDirNames.push(cleanSegment(entry.name) || 'Ordner');
          }
        } else if (rawFile) {
          syncLooseFiles.push(rawFile);
        }
      }
    }

    const fallbackFiles = dataTransfer.files ? Array.from(dataTransfer.files) : [];

    // Now async traversal is safe
    const collected = [];

    if (syncHandleItems.length > 0) {
      for (let i = 0; i < syncHandleItems.length; i++) {
        const { entry, rawFile } = syncHandleItems[i];
        await traverseEntry(entry, '', collected, rawFile);
      }
      for (let i = 0; i < syncLooseFiles.length; i++) {
        const f = syncLooseFiles[i];
        const p = normalizePath((f && f.webkitRelativePath) || (f && f.name));
        if (f && p) collected.push({ file: f, path: p });
      }
    } else {
      const sourceFiles = syncLooseFiles.length > 0 ? syncLooseFiles : fallbackFiles;
      for (let i = 0; i < sourceFiles.length; i++) {
        const f = sourceFiles[i];
        if (!f) continue;
        const p = normalizePath(f.webkitRelativePath || f.name);
        if (p) collected.push({ file: f, path: p });
      }
    }

    // Fallback if non-directory webkitGetAsEntry failed completely even though files exist
    if (!sawDirectoryHandle && collected.length === 0 && fallbackFiles.length > 0) {
      for (let i = 0; i < fallbackFiles.length; i++) {
        const f = fallbackFiles[i];
        if (!f) continue;
        const p = normalizePath(f.webkitRelativePath || f.name);
        if (p) collected.push({ file: f, path: p });
      }
    }

    const hasNestedPaths = collected.some((e) => e.path.includes('/'));
    const isDirectory = Boolean(sawDirectoryHandle || hasNestedPaths);

    let rootFolderName = null;
    if (isDirectory) {
      if (topDirNames.length === 1) {
        rootFolderName = topDirNames[0];
      } else if (topDirNames.length > 1) {
        rootFolderName = 'Ordner-Paket';
      } else {
        const roots = new Set();
        for (let i = 0; i < collected.length; i++) {
          const p = collected[i].path;
          const idx = p.indexOf('/');
          if (idx > 0) roots.add(p.slice(0, idx));
        }
        if (roots.size === 1) {
          rootFolderName = Array.from(roots)[0];
        } else if (roots.size > 1) {
          rootFolderName = 'Ordner-Paket';
        } else {
          rootFolderName = 'Ordner';
        }
      }
    }

    return {
      entries: collected,
      rootFolderName,
      isDirectory
    };
  }

  /* ---------- 4. collectFromInput ---------- */

  async function collectFromInput(fileList, isFolderInput) {
    const files = fileList ? Array.from(fileList) : [];
    const entries = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file) continue;
      const raw = (file.webkitRelativePath && String(file.webkitRelativePath).trim())
        ? file.webkitRelativePath
        : file.name;
      const path = normalizePath(raw);
      if (!path) continue;
      entries.push({ file, path });
    }

    const isDirectory = Boolean(isFolderInput || entries.some((e) => e.path.includes('/')));
    let rootFolderName = null;

    if (isDirectory) {
      const firstSegments = new Set();
      for (let i = 0; i < entries.length; i++) {
        const p = entries[i].path;
        const slashIdx = p.indexOf('/');
        if (slashIdx > 0) {
          firstSegments.add(p.slice(0, slashIdx));
        }
      }
      if (firstSegments.size === 1) {
        rootFolderName = Array.from(firstSegments)[0];
      } else if (firstSegments.size > 1) {
        rootFolderName = 'Ordner-Paket';
      } else if (entries.length > 0) {
        rootFolderName = 'Ordner';
      }
    }

    return {
      entries,
      rootFolderName,
      isDirectory
    };
  }

  /* ---------- ZIP Helpers (DOS Time, Little-Endian Writers, Streaming CRC-32) ---------- */

  function toDosDateTime(timestampMs) {
    const d = new Date(Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : Date.now());
    const year = Math.max(1980, Math.min(2107, d.getFullYear()));
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const hours = d.getHours();
    const minutes = d.getMinutes();
    const seconds = d.getSeconds();

    const dosTime = ((hours & 0x1F) << 11) | ((minutes & 0x3F) << 5) | ((seconds >> 1) & 0x1F);
    const dosDate = (((year - 1980) & 0x7F) << 9) | ((month & 0x0F) << 5) | (day & 0x1F);
    return { dosTime, dosDate };
  }

  function writeUint64LE(view, offset, value) {
    const lo = (value >>> 0);
    const hi = Math.floor(value / 4294967296) >>> 0;
    view.setUint32(offset, lo, true);
    view.setUint32(offset + 4, hi, true);
  }

  async function computeBlobCrc32(file, onChunkBytes) {
    const total = Number(file.size) || 0;
    let crc = 0xFFFFFFFF;

    if (total === 0) {
      return 0;
    }

    if (typeof file.slice === 'function') {
      let offset = 0;
      while (offset < total) {
        const end = Math.min(total, offset + CRC_CHUNK_BYTES);
        const slice = file.slice(offset, end);
        const ab = await readBlobAsArrayBuffer(slice);
        const chunk = new Uint8Array(ab);
        crc = crc32Update(crc, chunk);
        offset += chunk.byteLength;
        if (onChunkBytes) onChunkBytes(chunk.byteLength);
        if (chunk.byteLength === 0) break; // safety guard against broken slice mock
      }
      return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    if (typeof file.stream === 'function') {
      const reader = file.stream().getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        crc = crc32Update(crc, chunk);
        if (onChunkBytes) onChunkBytes(chunk.byteLength);
      }
      return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    const ab = await readBlobAsArrayBuffer(file);
    const chunk = new Uint8Array(ab);
    crc = crc32Update(crc, chunk);
    if (onChunkBytes) onChunkBytes(chunk.byteLength);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  /* ---------- Built-in Pure-JS Streaming STORE (Method 0) ZIP Builder ---------- */

  async function buildStreamingStoreZip(entries, totalBytes, reportProgress) {
    const blobParts = [];
    const cdParts = [];
    let currentOffset = 0;
    let processedBytes = 0;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const file = entry.file;
      const fileSize = Number(file.size) || 0;

      let nameBytes = encodeUtf8(entry.path);
      if (nameBytes.byteLength > UINT16_MAX) {
        nameBytes = nameBytes.slice(0, UINT16_MAX);
      }

      const statusLabel = 'Verpacke Datei ' + (i + 1) + ' von ' + entries.length + '…';
      reportProgress(
        totalBytes > 0 ? Math.min(0.92, (processedBytes / totalBytes) * 0.9) : Math.min(0.92, (i / entries.length) * 0.9),
        statusLabel
      );

      const crc32 = await computeBlobCrc32(file, (chunkLen) => {
        processedBytes += chunkLen;
        if (totalBytes > 0) {
          reportProgress(Math.min(0.92, (processedBytes / totalBytes) * 0.9), statusLabel);
        }
      });

      const { dosTime, dosDate } = toDosDateTime(file.lastModified);
      const localHeaderOffset = currentOffset;
      const fileNeedsZip64 = fileSize >= UINT32_MAX;
      const cdNeedsZip64 = fileNeedsZip64 || localHeaderOffset >= UINT32_MAX;

      // Local File Header (0x04034b50)
      let localExtraLen = 0;
      if (fileNeedsZip64) localExtraLen = 20; // 0x0001 (2B) + size 16 (2B) + uncomp (8B) + comp (8B)

      const localHeader = new Uint8Array(30 + nameBytes.byteLength + localExtraLen);
      const lView = new DataView(localHeader.buffer);
      lView.setUint32(0, 0x04034b50, true);
      lView.setUint16(4, fileNeedsZip64 ? 45 : 20, true); // version needed (2.0 or 4.5)
      lView.setUint16(6, 0x0800, true);                   // EFS UTF-8 filename flag
      lView.setUint16(8, 0, true);                        // STORE (method 0)
      lView.setUint16(10, dosTime, true);
      lView.setUint16(12, dosDate, true);
      lView.setUint32(14, crc32, true);
      lView.setUint32(18, fileNeedsZip64 ? UINT32_MAX : fileSize, true);
      lView.setUint32(22, fileNeedsZip64 ? UINT32_MAX : fileSize, true);
      lView.setUint16(26, nameBytes.byteLength, true);
      lView.setUint16(28, localExtraLen, true);
      localHeader.set(nameBytes, 30);

      if (fileNeedsZip64) {
        const exOff = 30 + nameBytes.byteLength;
        lView.setUint16(exOff, 0x0001, true);
        lView.setUint16(exOff + 2, 16, true);
        writeUint64LE(lView, exOff + 4, fileSize);
        writeUint64LE(lView, exOff + 12, fileSize);
      }

      // Zero full-file RAM duplication: push header + File/Blob reference directly!
      blobParts.push(localHeader);
      if (fileSize > 0) {
        blobParts.push(file);
      }
      currentOffset += localHeader.byteLength + fileSize;

      // Central Directory Header (0x02014b50)
      let cdExtraDataLen = 0;
      if (fileNeedsZip64) cdExtraDataLen += 16;
      if (localHeaderOffset >= UINT32_MAX) cdExtraDataLen += 8;
      const cdExtraTotalLen = cdExtraDataLen > 0 ? (4 + cdExtraDataLen) : 0;

      const cdHeader = new Uint8Array(46 + nameBytes.byteLength + cdExtraTotalLen);
      const cView = new DataView(cdHeader.buffer);
      cView.setUint32(0, 0x02014b50, true);
      cView.setUint16(4, cdNeedsZip64 ? 45 : 20, true);   // version made by (DOS/standard -> readable perms everywhere)
      cView.setUint16(6, cdNeedsZip64 ? 45 : 20, true);   // version needed
      cView.setUint16(8, 0x0800, true);                   // EFS UTF-8 filename flag
      cView.setUint16(10, 0, true);                       // STORE (method 0)
      cView.setUint16(12, dosTime, true);
      cView.setUint16(14, dosDate, true);
      cView.setUint32(16, crc32, true);
      cView.setUint32(20, fileNeedsZip64 ? UINT32_MAX : fileSize, true);
      cView.setUint32(24, fileNeedsZip64 ? UINT32_MAX : fileSize, true);
      cView.setUint16(28, nameBytes.byteLength, true);
      cView.setUint16(30, cdExtraTotalLen, true);
      cView.setUint16(32, 0, true);                       // file comment length
      cView.setUint16(34, 0, true);                       // disk number start
      cView.setUint16(36, 0, true);                       // internal file attributes
      cView.setUint32(38, 0, true);                       // external file attributes
      cView.setUint32(42, localHeaderOffset >= UINT32_MAX ? UINT32_MAX : localHeaderOffset, true);
      cdHeader.set(nameBytes, 46);

      if (cdExtraTotalLen > 0) {
        let p = 46 + nameBytes.byteLength;
        cView.setUint16(p, 0x0001, true);
        cView.setUint16(p + 2, cdExtraDataLen, true);
        p += 4;
        if (fileNeedsZip64) {
          writeUint64LE(cView, p, fileSize);
          writeUint64LE(cView, p + 8, fileSize);
          p += 16;
        }
        if (localHeaderOffset >= UINT32_MAX) {
          writeUint64LE(cView, p, localHeaderOffset);
        }
      }

      cdParts.push(cdHeader);
    }

    const cdOffset = currentOffset;
    let cdSize = 0;
    for (let i = 0; i < cdParts.length; i++) {
      blobParts.push(cdParts[i]);
      cdSize += cdParts[i].byteLength;
    }

    const entryCount = entries.length;
    const needsZip64Eocd = (entryCount >= UINT16_MAX) || (cdSize >= UINT32_MAX) || (cdOffset >= UINT32_MAX);

    if (needsZip64Eocd) {
      const zip64EocdOffset = cdOffset + cdSize;

      // ZIP64 End of Central Directory Record (0x06064b50, 56 bytes)
      const z64Eocd = new Uint8Array(56);
      const z64View = new DataView(z64Eocd.buffer);
      z64View.setUint32(0, 0x06064b50, true);
      writeUint64LE(z64View, 4, 44);
      z64View.setUint16(12, 45, true);
      z64View.setUint16(14, 45, true);
      z64View.setUint32(16, 0, true);
      z64View.setUint32(20, 0, true);
      writeUint64LE(z64View, 24, entryCount);
      writeUint64LE(z64View, 32, entryCount);
      writeUint64LE(z64View, 40, cdSize);
      writeUint64LE(z64View, 48, cdOffset);
      blobParts.push(z64Eocd);

      // ZIP64 End of Central Directory Locator (0x07064b50, 20 bytes)
      const z64Loc = new Uint8Array(20);
      const locView = new DataView(z64Loc.buffer);
      locView.setUint32(0, 0x07064b50, true);
      locView.setUint32(4, 0, true);
      writeUint64LE(locView, 8, zip64EocdOffset);
      locView.setUint32(16, 1, true);
      blobParts.push(z64Loc);
    }

    // End of Central Directory Record (0x06054b50, 22 bytes)
    const eocd = new Uint8Array(22);
    const eView = new DataView(eocd.buffer);
    eView.setUint32(0, 0x06054b50, true);
    eView.setUint16(4, 0, true);
    eView.setUint16(6, 0, true);
    eView.setUint16(8, entryCount >= UINT16_MAX ? UINT16_MAX : entryCount, true);
    eView.setUint16(10, entryCount >= UINT16_MAX ? UINT16_MAX : entryCount, true);
    eView.setUint32(12, cdSize >= UINT32_MAX ? UINT32_MAX : cdSize, true);
    eView.setUint32(16, cdOffset >= UINT32_MAX ? UINT32_MAX : cdOffset, true);
    eView.setUint16(20, 0, true);
    blobParts.push(eocd);

    reportProgress(0.96, 'ZIP-Archiv wird finalisiert…');
    return new Blob(blobParts, { type: 'application/zip' });
  }

  /* ---------- Optional fflate DEFLATE Compression (<= 32 MB) ---------- */

  async function buildFflateZip(entries, totalBytes, fflateLib, reportProgress) {
    const zippable = {};
    let readSoFar = 0;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const file = entry.file;
      reportProgress(
        totalBytes > 0 ? Math.min(0.55, (readSoFar / totalBytes) * 0.55) : Math.min(0.55, (i / entries.length) * 0.55),
        'Lese Datei ' + (i + 1) + ' von ' + entries.length + '…'
      );
      const ab = await readBlobAsArrayBuffer(file);
      const u8 = new Uint8Array(ab);
      readSoFar += u8.byteLength;
      const mtime = (file.lastModified && Number.isFinite(file.lastModified))
        ? new Date(file.lastModified)
        : new Date();
      Object.defineProperty(zippable, entry.path, {
        value: [u8, { level: 6, mtime }],
        enumerable: true,
        configurable: true,
        writable: true
      });
    }

    reportProgress(0.65, 'Komprimiere ZIP-Archiv…');

    const zippedBytes = await new Promise((resolve, reject) => {
      try {
        fflateLib.zip(zippable, { level: 6 }, (err, out) => {
          if (err || !out) {
            reject(err || new Error('fflate compression failed'));
            return;
          }
          resolve(out);
        });
      } catch (err) {
        reject(err);
      }
    });

    reportProgress(0.96, 'ZIP-Archiv wird finalisiert…');
    return new Blob([zippedBytes], { type: 'application/zip' });
  }

  /* ---------- 5. preparePayload ---------- */

  async function preparePayload(selection, opts) {
    const options = opts || {};

    if (!selection || !Array.isArray(selection.entries) || selection.entries.length === 0) {
      if (selection && selection.isDirectory) {
        throw new Error('Der ausgewählte Ordner enthält keine Dateien zum Teilen.');
      }
      throw new Error('Keine Dateien zum Teilen ausgewählt. Bitte wähle mindestens eine Datei oder einen Ordner aus.');
    }

    const reportProgress = (fraction, statusText) => {
      if (typeof options.onProgress === 'function') {
        const clamped = Math.max(0, Math.min(1, Number(fraction) || 0));
        try { options.onProgress(clamped, statusText || ''); } catch (_) {}
      }
    };

    // Single-file fast path
    if (!selection.isDirectory && selection.entries.length === 1 && !options.forceZip) {
      const single = selection.entries[0];
      const file = single && single.file;
      if (!file) {
        throw new Error('Die ausgewählte Datei konnte nicht gelesen werden.');
      }
      reportProgress(0.5, 'Prüfsumme wird berechnet…');
      const digest = await sha256(file);
      reportProgress(1, 'Datei bereit');
      return {
        blob: file,
        name: file.name || single.path || 'datei.bin',
        size: Number(file.size) || 0,
        mime: file.type || 'application/octet-stream',
        isArchive: false,
        fileCount: 1,
        summary: '1 Datei',
        sha256: digest
      };
    }

    // Archive (.zip) path
    const entries = deduplicateEntries(selection.entries);
    if (entries.length === 0) {
      throw new Error('Keine gültigen Dateien zum Verpacken gefunden.');
    }

    const rawBaseName =
      (options.archiveName && String(options.archiveName).trim()) ||
      (selection.rootFolderName && String(selection.rootFolderName).trim()) ||
      ('ThumbDrop-' + new Date().toISOString().slice(0, 10));
    const zipName = sanitizeZipFilename(rawBaseName);

    let totalBytes = 0;
    for (let i = 0; i < entries.length; i++) {
      totalBytes += Number(entries[i].file.size) || 0;
    }

    reportProgress(0.02, 'ZIP-Archiv wird vorbereitet…');

    const fflateLib = (global && global.fflate) || (typeof window !== 'undefined' && window.fflate) || null;
    const canUseFflate = Boolean(
      !options.forceStore &&
      totalBytes <= MAX_FFLATE_BYTES &&
      entries.length < UINT16_MAX &&
      fflateLib &&
      typeof fflateLib.zip === 'function'
    );

    let zipBlob = null;
    if (canUseFflate) {
      try {
        zipBlob = await buildFflateZip(entries, totalBytes, fflateLib, reportProgress);
      } catch (_) {
        // Fallback seamlessly to zero-dependency streaming STORE builder
        zipBlob = null;
      }
    }

    if (!zipBlob) {
      zipBlob = await buildStreamingStoreZip(entries, totalBytes, reportProgress);
    }

    reportProgress(0.98, 'Prüfsumme wird berechnet…');
    const digest = await sha256(zipBlob);
    reportProgress(1, 'ZIP-Archiv bereit');

    const summary = selection.isDirectory
      ? ('Ordner · ' + entries.length + ' Dateien')
      : (entries.length + ' Dateien (ZIP)');

    return {
      blob: zipBlob,
      name: zipName,
      size: zipBlob.size,
      mime: 'application/zip',
      isArchive: true,
      fileCount: entries.length,
      summary,
      sha256: digest
    };
  }

  const FDZip = {
    formatBytes,
    sha256,
    collectFromDataTransfer,
    collectFromInput,
    preparePayload
  };

  if (global) {
    global.FDZip = FDZip;
  }
  if (typeof window !== 'undefined') {
    window.FDZip = FDZip;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FDZip;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
