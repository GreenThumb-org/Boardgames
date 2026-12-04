/* Skud Pai Sho – Tile visual registry, handcrafted default SVG art,
 * localStorage custom overrides, repo asset resolution, and ZIP exporter.
 */
(function (global) {
  'use strict';

  const E = global.PaiShoEngine;
  const PREF_CUSTOM_KEY = 'paisho.useCustomDesigns.v1';
  const LOCAL_TILES_KEY = 'paisho.customTiles.v1';

  const TILE_ORDER = [
    'R3', 'R4', 'R5',
    'W3', 'W4', 'W5',
    'LOTUS', 'ORCHID',
    'ROCK', 'WHEEL', 'KNOTWEED', 'BOAT'
  ];

  // Crisp 100x100 centered SVG artwork for each of the 12 tile types.
  function svgUri(bg, body) {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<circle cx="50" cy="50" r="49" fill="' + bg + '"/>' +
      body +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function petalRing(count, rx, ry, dist, fill, stroke, rotOffset) {
    let out = '';
    for (let i = 0; i < count; i++) {
      const a = (360 / count) * i + (rotOffset || 0);
      out += '<ellipse cx="50" cy="' + (50 - dist) + '" rx="' + rx + '" ry="' + ry +
        '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.4" transform="rotate(' + a + ' 50 50)"/>';
    }
    return out;
  }

  const DEFAULT_ART = {
    R3: svgUri('#f9efe2',
      '<circle cx="50" cy="50" r="34" fill="#a81d2a" opacity="0.14"/>' +
      petalRing(6, 12, 16, 16, '#c82838', '#78101c', 0) +
      petalRing(5, 9, 12, 10, '#e34857', '#78101c', 18) +
      '<circle cx="50" cy="50" r="9" fill="#f3b63a" stroke="#78101c" stroke-width="1.5"/>' +
      '<path d="M46 50a4 4 0 1 1 8 0a3 3 0 1 1-6 0" fill="none" stroke="#78101c" stroke-width="1.4"/>'
    ),
    R4: svgUri('#f9efe2',
      petalRing(12, 5.5, 19, 18, '#c9342d', '#7c1715', 0) +
      petalRing(10, 4.5, 13, 12, '#ec6340', '#7c1715', 18) +
      '<circle cx="50" cy="50" r="8" fill="#ffd25a" stroke="#7c1715" stroke-width="1.4"/>'
    ),
    R5: svgUri('#f9efe2',
      petalRing(5, 15, 18, 17, '#b5284c', '#631026', -18) +
      petalRing(5, 7, 10, 10, '#eb6b8c', '#631026', 18) +
      '<circle cx="50" cy="50" r="6" fill="#fff0b8" stroke="#631026" stroke-width="1.3"/>' +
      '<circle cx="46" cy="43" r="1.5" fill="#631026"/><circle cx="54" cy="43" r="1.5" fill="#631026"/><circle cx="50" cy="40" r="1.5" fill="#631026"/>'
    ),
    W3: svgUri('#243a31',
      '<circle cx="50" cy="50" r="34" fill="#d9ece2" opacity="0.14"/>' +
      petalRing(5, 9, 18, 16, '#fcfaf2', '#527060', -18) +
      '<circle cx="50" cy="50" r="8" fill="#e6c35c" stroke="#527060" stroke-width="1.4"/>'
    ),
    W4: svgUri('#243a31',
      petalRing(6, 8, 21, 16, '#f6f3ea', '#4a6858', 0) +
      petalRing(6, 2.5, 11, 10, '#dbe9df', '#4a6858', 30) +
      '<circle cx="50" cy="50" r="6.5" fill="#e8b84b" stroke="#4a6858" stroke-width="1.3"/>'
    ),
    W5: svgUri('#243a31',
      petalRing(8, 10, 17, 15, '#e6f5ea', '#386352', 22.5) +
      petalRing(4, 9, 12, 9, '#ffffff', '#386352', 45) +
      '<circle cx="50" cy="50" r="7" fill="#77c79d" stroke="#2c5143" stroke-width="1.5"/>'
    ),
    LOTUS: svgUri('#1b2e26',
      '<circle cx="50" cy="50" r="36" fill="none" stroke="#e4b94a" stroke-width="2" stroke-dasharray="4 3"/>' +
      petalRing(8, 9, 20, 17, '#fdfaf0', '#b89132', 22.5) +
      petalRing(8, 6, 13, 10, '#fff4cf', '#b89132', 0) +
      '<circle cx="50" cy="50" r="7.5" fill="#e4b94a" stroke="#7d5d14" stroke-width="1.4"/>'
    ),
    ORCHID: svgUri('#271c33',
      petalRing(5, 11, 19, 16, '#a56bd9', '#3f1e5c', 0) +
      '<ellipse cx="50" cy="60" rx="12" ry="11" fill="#d9a1ff" stroke="#3f1e5c" stroke-width="1.5"/>' +
      '<circle cx="50" cy="49" r="7" fill="#ffd86b" stroke="#3f1e5c" stroke-width="1.4"/>'
    ),
    ROCK: svgUri('#232926',
      '<path d="M22 68 L30 38 L48 28 L68 35 L78 68 Z" fill="#8b948e" stroke="#181c1a" stroke-width="2"/>' +
      '<path d="M30 68 L42 46 L58 42 L72 68 Z" fill="#6a736d" stroke="#181c1a" stroke-width="1.6"/>' +
      '<path d="M40 34 L48 28 L59 33" fill="none" stroke="#c3ccc6" stroke-width="2" stroke-linecap="round"/>'
    ),
    WHEEL: svgUri('#2f2419',
      '<circle cx="50" cy="50" r="28" fill="none" stroke="#e3b659" stroke-width="5"/>' +
      '<circle cx="50" cy="50" r="9" fill="#e3b659" stroke="#593f14" stroke-width="1.8"/>' +
      '<path d="M50 22 V78 M22 50 H78 M30 30 L70 70 M70 30 L30 70" stroke="#e3b659" stroke-width="3.2"/>'
    ),
    KNOTWEED: svgUri('#192a20',
      '<circle cx="50" cy="50" r="30" fill="#234532" opacity="0.5"/>' +
      '<path d="M26 68 C30 42, 66 56, 72 30" fill="none" stroke="#64b878" stroke-width="5" stroke-linecap="round"/>' +
      '<path d="M28 32 C48 48, 52 54, 72 68" fill="none" stroke="#8ad99b" stroke-width="4.5" stroke-linecap="round"/>' +
      '<circle cx="38" cy="42" r="4" fill="#9de8af"/><circle cx="62" cy="58" r="4" fill="#9de8af"/><circle cx="62" cy="36" r="3.5" fill="#9de8af"/>'
    ),
    BOAT: svgUri('#182a38',
      '<path d="M20 58 Q50 74 80 58 L70 68 Q50 78 30 68 Z" fill="#c9884c" stroke="#472a12" stroke-width="1.8"/>' +
      '<path d="M26 56 L74 56 L66 64 L34 64 Z" fill="#e0a467" stroke="#472a12" stroke-width="1.5"/>' +
      '<path d="M50 24 L50 56" stroke="#f5e7cb" stroke-width="2.6"/>' +
      '<path d="M50 25 L70 49 L50 51 Z" fill="#f7f1e3" stroke="#7d6f56" stroke-width="1.4"/>' +
      '<path d="M22 76 Q36 71 50 76 Q64 81 78 76" fill="none" stroke="#6bc5e8" stroke-width="2.5" stroke-linecap="round"/>'
    )
  };

  /* ---------- Preferences & Local Overrides ---------- */

  function getUseCustom() {
    try {
      const saved = global.localStorage.getItem(PREF_CUSTOM_KEY);
      if (saved === '0') return false;
      if (saved === '1') return true;
      return true; // enabled by default so repo/local custom friend tiles appear automatically
    } catch (e) {
      return true;
    }
  }

  function setUseCustom(val) {
    try {
      global.localStorage.setItem(PREF_CUSTOM_KEY, val ? '1' : '0');
    } catch (e) {}
  }

  function getLocalOverrides() {
    try {
      const raw = global.localStorage.getItem(LOCAL_TILES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveLocalOverrides(map) {
    try {
      global.localStorage.setItem(LOCAL_TILES_KEY, JSON.stringify(map));
      return true;
    } catch (e) {
      return false;
    }
  }

  function setLocalTile(tileId, dataUrl) {
    const map = getLocalOverrides();
    map[tileId] = dataUrl;
    return saveLocalOverrides(map);
  }

  function clearLocalTile(tileId) {
    const map = getLocalOverrides();
    delete map[tileId];
    return saveLocalOverrides(map);
  }

  function clearAllLocalTiles() {
    try {
      global.localStorage.removeItem(LOCAL_TILES_KEY);
    } catch (e) {}
  }

  function getRepoCustomSrc(tileId) {
    const def = E.TILE_DEFS[tileId];
    const cfg = global.PAISHO_CUSTOM_TILES;
    if (!def || !cfg || typeof cfg !== 'object') return '';
    const rel = cfg[def.slug];
    if (typeof rel !== 'string') return '';
    const trimmed = rel.trim();
    if (!trimmed) return '';
    if (/^(data:|https?:|\/|\.\.?\/)/.test(trimmed)) return trimmed;
    return 'assets/custom/' + trimmed;
  }

  function getTileVisual(tileId, preferCustom) {
    const useCustom = typeof preferCustom === 'boolean' ? preferCustom : getUseCustom();
    const defUrl = DEFAULT_ART[tileId] || '';
    if (!useCustom) {
      return { src: defUrl, fallbackSrc: defUrl, source: 'default', isCustom: false };
    }

    const localMap = getLocalOverrides();
    if (typeof localMap[tileId] === 'string' && localMap[tileId]) {
      return { src: localMap[tileId], fallbackSrc: defUrl, source: 'local', isCustom: true };
    }

    const repoSrc = getRepoCustomSrc(tileId);
    if (repoSrc) {
      return { src: repoSrc, fallbackSrc: defUrl, source: 'repo', isCustom: true };
    }

    return { src: defUrl, fallbackSrc: defUrl, source: 'default', isCustom: false };
  }

  function getCustomStats() {
    const localMap = getLocalOverrides();
    let localCount = 0;
    let repoCount = 0;
    let activeCount = 0;
    for (let i = 0; i < TILE_ORDER.length; i++) {
      const id = TILE_ORDER[i];
      const hasLocal = !!(localMap[id]);
      const hasRepo = !!getRepoCustomSrc(id);
      if (hasLocal) localCount++;
      if (hasRepo) repoCount++;
      if (hasLocal || hasRepo) activeCount++;
    }
    return { total: TILE_ORDER.length, localCount, repoCount, activeCount };
  }

  /* ---------- Image Cropper & GitHub Pack ZIP Exporter ---------- */

  function cropImageToSquareDataUrl(file, size) {
    const targetSize = size || 256;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Unsupported image format.'));
        img.onload = () => {
          const minSide = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
          const sx = Math.floor(((img.naturalWidth || img.width) - minSide) / 2);
          const sy = Math.floor(((img.naturalHeight || img.height) - minSide) / 2);

          const canvas = document.createElement('canvas');
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);

          let dataUrl = canvas.toDataURL('image/webp', 0.86);
          if (!dataUrl.startsWith('data:image/webp')) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.86);
          }
          resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function buildConfigJsText(slugMap) {
    const lines = [
      '// Map any of the 12 tile slugs to image files placed in PaiSho/assets/custom/.',
      'window.PAISHO_CUSTOM_TILES = {'
    ];
    for (let i = 0; i < TILE_ORDER.length; i++) {
      const def = E.TILE_DEFS[TILE_ORDER[i]];
      const val = (slugMap && slugMap[def.slug]) ? String(slugMap[def.slug]).replace(/'/g, "\\'") : '';
      const comma = i < TILE_ORDER.length - 1 ? ',' : '';
      lines.push('  ' + def.slug + ": '" + val + "'" + comma);
    }
    lines.push('};', '');
    return lines.join('\n');
  }

  function dataUrlToBytes(dataUrl) {
    const comma = dataUrl.indexOf(',');
    const meta = dataUrl.slice(5, comma);
    const mime = meta.split(';')[0] || 'image/png';
    const b64 = dataUrl.slice(comma + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const ext = mime === 'image/webp' ? 'webp' : (mime === 'image/jpeg' ? 'jpg' : 'png');
    return { bytes, ext };
  }

  // CRC32 + STORE-only uncompressed ZIP builder (no external libraries required)
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildZipBlob(entries) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;

    for (let i = 0; i < entries.length; i++) {
      const nameBytes = enc.encode(entries[i].name);
      const data = entries[i].data;
      const crc = crc32(data);

      const lh = new ArrayBuffer(30 + nameBytes.length);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true);      // STORE
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      new Uint8Array(lh, 30).set(nameBytes);

      parts.push(new Uint8Array(lh), data);

      const ch = new ArrayBuffer(46 + nameBytes.length);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nameBytes);

      central.push(new Uint8Array(ch));
      offset += 30 + nameBytes.length + data.length;
    }

    let cdSize = 0;
    for (let i = 0; i < central.length; i++) cdSize += central[i].length;

    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob(parts.concat(central, [new Uint8Array(eocd)]), { type: 'application/zip' });
  }

  function createExportPack() {
    const localMap = getLocalOverrides();
    const repoCfg = (global.PAISHO_CUSTOM_TILES && typeof global.PAISHO_CUSTOM_TILES === 'object')
      ? global.PAISHO_CUSTOM_TILES
      : {};
    const slugMap = {};
    const entries = [];

    for (let i = 0; i < TILE_ORDER.length; i++) {
      const id = TILE_ORDER[i];
      const def = E.TILE_DEFS[id];
      if (localMap[id]) {
        const parsed = dataUrlToBytes(localMap[id]);
        const fname = def.slug + '.' + parsed.ext;
        slugMap[def.slug] = fname;
        entries.push({ name: fname, data: parsed.bytes });
      } else {
        slugMap[def.slug] = (typeof repoCfg[def.slug] === 'string') ? repoCfg[def.slug] : '';
      }
    }

    entries.push({ name: 'config.js', data: new TextEncoder().encode(buildConfigJsText(slugMap)) });
    return buildZipBlob(entries);
  }

  global.PaiShoTiles = {
    TILE_ORDER,
    DEFAULT_ART,
    getUseCustom,
    setUseCustom,
    getLocalOverrides,
    setLocalTile,
    clearLocalTile,
    clearAllLocalTiles,
    getRepoCustomSrc,
    getTileVisual,
    getCustomStats,
    cropImageToSquareDataUrl,
    buildConfigJsText,
    createExportPack
  };
})(window);
