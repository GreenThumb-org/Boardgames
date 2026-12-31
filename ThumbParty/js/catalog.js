// ThumbParty – Dynamic Repo-Game Discovery & Player-Count Filter
// Automatically detects all sibling games in the repository via their `card.js`
// (directory listing -> GitHub API -> localStorage cache -> fallback list),
// parses their supported player counts, and filters by active player count & disabled list.

const IGNORE_DIRS = new Set(['shared', 'node_modules', '.git', '.github', '.vscode', '.agents', 'ThumbParty']);
const CACHE_KEY = 'gt_discovered_game_folders_v1';
const DEFAULT_REPO = { owner: 'GreenThumb-org', repo: 'Boardgames' };
const FALLBACK_FOLDERS = [
  '3ManChess', 'AmoungThumb', 'ArchitectVsRunner', 'Battleship', 'Bausteine', 'Blackjack',
  'ChessVSCheckers', 'Flottenkampf', 'FuchsUndHenne', 'MegaChess', 'MenschAergereDichNicht', 'PaiSho', 'Pascheln',
  'PlanetForge', 'PosePop', 'PrismDuel', 'SlowRoads',
  'Stack', 'StickBrawl', 'TableHockey', 'TexasHoldemPoker', 'TrickyTowers', 'Ubongo', 'UltimateGreenThumb', 'UltimateTTT', 'VierGewinnt3D', 'VoxelBlade'
];

// Active discovered catalog (populated dynamically at runtime, or via setCatalogGames in tests)
export let MINIGAMES = [];

/**
 * Parses `{ minPlayers, maxPlayers }` from a card.js object.
 */
export function parsePlayerRange(card) {
  if (Number.isFinite(card?.minPlayers) && Number.isFinite(card?.maxPlayers)) {
    return { minPlayers: Number(card.minPlayers), maxPlayers: Number(card.maxPlayers) };
  }
  const text = String(card?.badge || '') + ' ' + String(card?.description || '');
  const range = text.match(/(\d+)\s*[–-]\s*(\d+)\s*Spieler/i);
  if (range) {
    return { minPlayers: Number(range[1]), maxPlayers: Number(range[2]) };
  }
  const exact = text.match(/(\d+)\s*Spieler/i);
  if (exact) {
    const n = Number(exact[1]);
    return { minPlayers: n, maxPlayers: n };
  }
  return { minPlayers: 2, maxPlayers: 4 };
}

function normalizeCardToGame(card) {
  const folder = String(card.folder || '').trim();
  const { minPlayers, maxPlayers } = parsePlayerRange(card);
  const plainDesc = String(card.description || '').replace(/<[^>]+>/g, '');
  return {
    id: folder,
    folder,
    href: '../' + (card.href || (folder + '/index.html')),
    title: card.title || folder,
    desc: plainDesc,
    badge: String(card.badge || `${minPlayers}–${maxPlayers} Spieler`).replace(/&middot;/g, '·'),
    icon: card.icon || 'fa-solid fa-gamepad',
    color: card.accent || card.c1 || '#cde291',
    c1: card.c1 || '#2c7a5b',
    c2: card.c2 || '#103024',
    minPlayers,
    maxPlayers
  };
}

export function setCatalogGames(games) {
  MINIGAMES = (games || []).map((g) => (g.minPlayers ? g : normalizeCardToGame(g)));
  return MINIGAMES;
}

export function getAllGames() {
  return MINIGAMES;
}

export function getMinigameById(id) {
  return MINIGAMES.find((g) => g.id === id) || null;
}

export function isGameEligibleForCount(game, playerCount) {
  const n = Math.max(1, Number(playerCount) || 1);
  return n >= game.minPlayers && n <= game.maxPlayers;
}

export function getEligibleMinigames(playerCount, playedSet = new Set(), disabledSet = new Set()) {
  return MINIGAMES.filter((g) =>
    isGameEligibleForCount(g, playerCount) &&
    !playedSet.has(g.id) &&
    !disabledSet.has(g.id)
  );
}

export function pickVoteOptions(playerCount, playedSet = new Set(), count = 3, rng = Math.random, disabledSet = new Set()) {
  const pool = getEligibleMinigames(playerCount, playedSet, disabledSet).slice();
  const picked = [];
  while (pool.length > 0 && picked.length < count) {
    const idx = Math.floor(rng() * pool.length);
    picked.push(pool.splice(idx, 1)[0]);
  }
  return picked;
}

function filterFolders(names) {
  const out = [];
  const seen = new Set();
  for (const raw of names || []) {
    const name = String(raw || '').replace(/^\/+|\/+$/g, '');
    if (!name || name.startsWith('.') || name.includes('/') || IGNORE_DIRS.has(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

function detectGitHubRepo() {
  const host = (typeof window !== 'undefined' && window.location.hostname) || '';
  const parts = ((typeof window !== 'undefined' && window.location.pathname) || '').split('/').filter(Boolean);
  if (host.endsWith('.github.io')) {
    const owner = host.slice(0, -'.github.io'.length);
    const repo = parts[0] || DEFAULT_REPO.repo;
    if (owner) return { owner, repo };
  }
  return DEFAULT_REPO;
}

async function discoverFolders() {
  if (typeof window === 'undefined') return FALLBACK_FOLDERS;

  // 1. Live directory listing on parent folder (local dev servers)
  if (window.location.protocol !== 'file:') {
    try {
      const res = await fetch('../', { cache: 'no-cache' });
      if (res.ok) {
        const html = await res.text();
        if (!html.includes('id="games-grid"')) {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const dirs = Array.from(doc.querySelectorAll('a[href]'))
            .map((a) => a.getAttribute('href') || '')
            .filter((href) => href.endsWith('/') && !href.startsWith('/') && !href.startsWith('..') && !href.includes('://'))
            .map((href) => decodeURIComponent(href.slice(0, -1)));
          const found = filterFolders(dirs);
          if (found.length > 0) return found;
        }
      }
    } catch {}
  }

  // 2. GitHub API (GitHub Pages & localhost)
  try {
    const { owner, repo } = detectGitHubRepo();
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/`;
    const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.ok) {
      const items = await res.json();
      if (Array.isArray(items)) {
        const found = filterFolders(items.filter((i) => i && i.type === 'dir').map((i) => i.name));
        if (found.length > 0) return found;
      }
    }
  } catch {}

  // 3. Cached folder list or fallback
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const cached = filterFolders(raw ? JSON.parse(raw) : []);
    if (cached.length > 0) return cached;
  } catch {}

  return FALLBACK_FOLDERS;
}

function loadCardScript(folder) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = `../${encodeURIComponent(folder)}/card.js`;
    s.async = false;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

/**
 * Discovers all games in the repo and loads their card.js metadata.
 */
export async function discoverRepoGames() {
  if (typeof window === 'undefined') return MINIGAMES;
  const collected = new Map();
  const prevRegister = window.registerGameCard;
  window.registerGameCard = (card) => {
    if (!card || !card.folder || card.folder === 'ThumbParty') return;
    collected.set(card.folder, normalizeCardToGame(card));
  };

  const folders = await discoverFolders();
  await Promise.all(folders.map((f) => loadCardScript(f)));

  if (prevRegister) window.registerGameCard = prevRegister;
  else delete window.registerGameCard;

  const sorted = Array.from(collected.values()).sort((a, b) =>
    a.title.localeCompare(b.title, 'de')
  );
  MINIGAMES = sorted;
  return MINIGAMES;
}
