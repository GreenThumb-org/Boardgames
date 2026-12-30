// Ultimate GreenThumb – GitHub Community Maps Loader & Publisher
// Supports:
//  1) Live loading all `.json` maps in `UltimateGreenThumb/maps/` via GitHub Contents API
//     (with `./maps/manifest.json` fallback when offline or rate-limited)
//  2) Direct commit to GitHub via GitHub Contents REST API using a user-supplied PAT (stored only in localStorage)
//  3) 1-Click zero-token GitHub Web-Commit URL (`github.com/<owner>/<repo>/new/<branch>/...`)
//  4) Local browser storage (`localStorage`) + JSON File Export / Import

import { normalizeMapData, serializeMapForGitHub } from './maps.js';

const LOCAL_MAPS_KEY = 'ugt_local_maps_v1';
const GITHUB_PAT_KEY = 'ugt_github_pat_v1';
const GITHUB_REPO_OVERRIDE_KEY = 'ugt_github_repo_v1';

export const DEFAULT_GITHUB_CONFIG = {
  owner: 'GreenThumb-org',
  repo: 'Boardgames',
  branch: 'main',
  mapsDir: 'UltimateGreenThumb/maps'
};

export function detectRepoConfig() {
  try {
    const saved = localStorage.getItem(GITHUB_REPO_OVERRIDE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed?.owner && parsed?.repo) {
        return {
          owner: String(parsed.owner).trim(),
          repo: String(parsed.repo).trim(),
          branch: String(parsed.branch || 'main').trim(),
          mapsDir: DEFAULT_GITHUB_CONFIG.mapsDir
        };
      }
    }
  } catch (_) {}

  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname || '';
    const parts = (window.location.pathname || '').split('/').filter(Boolean);
    if (host.endsWith('.github.io')) {
      const owner = host.slice(0, -'.github.io'.length);
      const repo = parts[0] && parts[0] !== 'UltimateGreenThumb' ? parts[0] : DEFAULT_GITHUB_CONFIG.repo;
      if (owner) {
        return {
          owner,
          repo,
          branch: 'main',
          mapsDir: DEFAULT_GITHUB_CONFIG.mapsDir
        };
      }
    }
  }
  return { ...DEFAULT_GITHUB_CONFIG };
}

export function saveRepoOverride(cfg) {
  try {
    if (!cfg || !cfg.owner || !cfg.repo) {
      localStorage.removeItem(GITHUB_REPO_OVERRIDE_KEY);
      return;
    }
    localStorage.setItem(GITHUB_REPO_OVERRIDE_KEY, JSON.stringify({
      owner: String(cfg.owner).trim(),
      repo: String(cfg.repo).trim(),
      branch: String(cfg.branch || 'main').trim()
    }));
  } catch (_) {}
}

export function slugifyMapFilename(name) {
  const base = String(name || 'custom-map')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return (base || 'garten-map') + '.json';
}

export function getSavedGitHubToken() {
  try {
    return localStorage.getItem(GITHUB_PAT_KEY) || '';
  } catch (_) {
    return '';
  }
}

export function setSavedGitHubToken(token) {
  try {
    const clean = String(token || '').trim();
    if (clean) localStorage.setItem(GITHUB_PAT_KEY, clean);
    else localStorage.removeItem(GITHUB_PAT_KEY);
  } catch (_) {}
}

// ---------- Local Custom Maps ----------

export function loadLocalMaps() {
  try {
    const raw = localStorage.getItem(LOCAL_MAPS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.map((m) => normalizeMapData(m, 'local'));
  } catch (_) {
    return [];
  }
}

export function saveLocalMap(mapData) {
  const clean = normalizeMapData({ ...mapData, source: 'local' }, 'local');
  const existing = loadLocalMaps();
  const idx = existing.findIndex((m) => m.id === clean.id || m.name.toLowerCase() === clean.name.toLowerCase());
  if (idx >= 0) existing[idx] = clean;
  else existing.unshift(clean);
  try {
    localStorage.setItem(LOCAL_MAPS_KEY, JSON.stringify(existing));
  } catch (_) {}
  return clean;
}

export function deleteLocalMap(mapId) {
  const next = loadLocalMaps().filter((m) => m.id !== mapId);
  try {
    localStorage.setItem(LOCAL_MAPS_KEY, JSON.stringify(next));
  } catch (_) {}
  return next;
}

// ---------- UTF-8 Base64 Helper for GitHub Contents API ----------

export function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

// ---------- Live Fetch from GitHub Repo `UltimateGreenThumb/maps/` ----------

export async function fetchGitHubMaps(customCfg) {
  const cfg = customCfg || detectRepoConfig();
  const maps = [];
  const seenIds = new Set();

  // 1. Try live GitHub Contents API first so newly pushed maps appear immediately
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${cfg.mapsDir}?ref=${encodeURIComponent(cfg.branch)}`;
  try {
    const headers = { Accept: 'application/vnd.github+json' };
    const pat = getSavedGitHubToken();
    if (pat) headers.Authorization = `Bearer ${pat}`;

    const res = await fetch(apiUrl, { headers, cache: 'no-store' });
    if (res.ok) {
      const entries = await res.json();
      if (Array.isArray(entries)) {
        const jsonFiles = entries.filter(
          (e) => e && e.type === 'file' && typeof e.name === 'string' && e.name.endsWith('.json') && e.name !== 'manifest.json'
        );
        const fetched = await Promise.all(
          jsonFiles.map(async (entry) => {
            try {
              const rawUrl = entry.download_url || `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${cfg.branch}/${cfg.mapsDir}/${entry.name}`;
              const r = await fetch(rawUrl, { cache: 'no-store' });
              if (!r.ok) return null;
              const data = await r.json();
              const norm = normalizeMapData({ ...data, id: data.id || `gh_${entry.name.replace(/\.json$/i, '')}`, source: 'github' }, 'github');
              norm.githubFile = entry.name;
              norm.githubHtmlUrl = entry.html_url || `https://github.com/${cfg.owner}/${cfg.repo}/blob/${cfg.branch}/${cfg.mapsDir}/${entry.name}`;
              return norm;
            } catch (_) {
              return null;
            }
          })
        );
        for (const m of fetched) {
          if (m && !seenIds.has(m.id)) {
            seenIds.add(m.id);
            maps.push(m);
          }
        }
        if (maps.length > 0) return maps;
      }
    }
  } catch (_) {
    // Fall through to static manifest fallback
  }

  // 2. Fallback: local/static `./maps/manifest.json` shipped in the folder
  try {
    const manRes = await fetch('./maps/manifest.json', { cache: 'no-cache' });
    if (manRes.ok) {
      const list = await manRes.json();
      const files = Array.isArray(list?.files) ? list.files : [];
      for (const file of files) {
        if (!file || file === 'manifest.json') continue;
        try {
          const r = await fetch(`./maps/${file}`, { cache: 'no-cache' });
          if (!r.ok) continue;
          const data = await r.json();
          const norm = normalizeMapData({ ...data, source: 'github' }, 'github');
          norm.githubFile = file;
          if (!seenIds.has(norm.id)) {
            seenIds.add(norm.id);
            maps.push(norm);
          }
        } catch (_) {}
      }
    }
  } catch (_) {}

  return maps;
}

// ---------- Save Map directly to GitHub via Contents REST API ----------

export async function commitMapToGitHub(mapData, options = {}) {
  const cfg = options.repoConfig || detectRepoConfig();
  const token = String(options.token ?? getSavedGitHubToken()).trim();
  if (!token) {
    throw new Error('Kein GitHub Personal Access Token angegeben. Nutze ein Token mit Contents:Read/Write oder den 1-Klick Web-Commit.');
  }

  const filename = slugifyMapFilename(mapData.name);
  const prepared = normalizeMapData({
    ...mapData,
    id: `gh_${filename.replace(/\.json$/i, '')}`,
    source: 'github'
  }, 'github');
  const jsonText = serializeMapForGitHub(prepared);
  const contentB64 = encodeUtf8Base64(jsonText);

  const path = `${cfg.mapsDir}/${filename}`;
  const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${path}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json'
  };

  // Check if file already exists to grab its `sha` for clean update
  let existingSha = null;
  try {
    const getRes = await fetch(`${url}?ref=${encodeURIComponent(cfg.branch)}`, { headers, cache: 'no-store' });
    if (getRes.ok) {
      const existing = await getRes.json();
      if (existing && existing.sha) existingSha = existing.sha;
    }
  } catch (_) {}

  const body = {
    message: `${existingSha ? 'Update' : 'Add'} UltimateGreenThumb map: ${prepared.name} (by ${prepared.author})`,
    content: contentB64,
    branch: cfg.branch
  };
  if (existingSha) body.sha = existingSha;

  const putRes = await fetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body)
  });

  if (!putRes.ok) {
    let detail = `HTTP ${putRes.status}`;
    try {
      const errJson = await putRes.json();
      if (errJson?.message) detail = errJson.message;
    } catch (_) {}
    throw new Error(`GitHub-Upload fehlgeschlagen (${detail}). Prüfe Token-Rechte (Contents: Read & Write) für ${cfg.owner}/${cfg.repo}.`);
  }

  const result = await putRes.json();
  return {
    filename,
    map: prepared,
    htmlUrl: result?.content?.html_url || `https://github.com/${cfg.owner}/${cfg.repo}/blob/${cfg.branch}/${path}`,
    commitUrl: result?.commit?.html_url || ''
  };
}

// ---------- Zero-Token 1-Click GitHub Web Commit URL ----------

export function buildGitHubWebCreateUrl(mapData, customCfg) {
  const cfg = customCfg || detectRepoConfig();
  const filename = slugifyMapFilename(mapData.name);
  const prepared = normalizeMapData({
    ...mapData,
    id: `gh_${filename.replace(/\.json$/i, '')}`,
    source: 'github'
  }, 'github');
  const jsonText = serializeMapForGitHub(prepared);

  // Keep URL under browser ~7.5KB safety limit; if larger, pass compact JSON or clipboard note
  const compactIfNeeded = jsonText.length > 5200 ? JSON.stringify(prepared) + '\n' : jsonText;
  const encodedValue = encodeURIComponent(compactIfNeeded);
  const baseUrl = `https://github.com/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/new/${encodeURIComponent(cfg.branch)}/${cfg.mapsDir}`;

  if (encodedValue.length <= 6800) {
    return {
      url: `${baseUrl}?filename=${encodeURIComponent(filename)}&value=${encodedValue}`,
      filename,
      jsonText,
      usedClipboardOnly: false
    };
  }
  return {
    url: `${baseUrl}?filename=${encodeURIComponent(filename)}`,
    filename,
    jsonText,
    usedClipboardOnly: true
  };
}
