#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const BANDIT_DIR = path.resolve(__dirname, '..');
const ROOT_DIR = path.resolve(BANDIT_DIR, '..');

let passed = 0;
let failed = 0;
const failures = [];

function assert(condition, message) {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    failures.push(message);
    console.error(`  [FAIL] ${message}`);
  }
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

/* -------------------------------------------------------------------------- */
/* 1. File Existence, Non-Empty & JS Syntax Verification                      */
/* -------------------------------------------------------------------------- */
section('1. File Existence, Hub Registration & Syntax Check');

const REQUIRED_FILES = [
  'index.html',
  'style.css',
  'card.js',
  'js/symbols.js',
  'js/reels.js',
  'js/vfx.js',
  'js/audio.js',
  'js/app.js'
];

const fileContents = Object.create(null);

for (const rel of REQUIRED_FILES) {
  const fullPath = path.join(BANDIT_DIR, rel);
  const exists = fs.existsSync(fullPath);
  assert(exists, `Required file exists: OneArmedBandit/${rel}`);
  if (exists) {
    const content = fs.readFileSync(fullPath, 'utf8');
    fileContents[rel] = content;
    assert(content.trim().length > 50, `File is non-empty (>50 chars): OneArmedBandit/${rel}`);

    if (rel.endsWith('.js')) {
      try {
        new vm.Script(content, { filename: `OneArmedBandit/${rel}` });
        assert(true, `Valid JS syntax: OneArmedBandit/${rel}`);
      } catch (err) {
        assert(false, `JS syntax error in OneArmedBandit/${rel}: ${err.message}`);
      }
    }
  }
}

const rootIndexPath = path.join(ROOT_DIR, 'index.html');
assert(fs.existsSync(rootIndexPath), 'Root hub index.html exists');
if (fs.existsSync(rootIndexPath)) {
  const rootHtml = fs.readFileSync(rootIndexPath, 'utf8');
  assert(rootHtml.includes('OneArmedBandit'), "Root index.html contains 'OneArmedBandit'");
}

/* -------------------------------------------------------------------------- */
/* 2. BanditSymbols Unit Tests                                                */
/* -------------------------------------------------------------------------- */
section('2. BanditSymbols Unit Tests');

let BanditSymbols = null;
const symbolsPath = path.join(BANDIT_DIR, 'js/symbols.js');
if (fs.existsSync(symbolsPath)) {
  try {
    BanditSymbols = require(symbolsPath);
    if (!BanditSymbols || !Array.isArray(BanditSymbols.SYMBOLS)) {
      const sandbox = { window: {}, globalThis: {} };
      vm.runInNewContext(fileContents['js/symbols.js'], sandbox);
      BanditSymbols = sandbox.window.BanditSymbols || sandbox.globalThis.BanditSymbols;
    }
  } catch (err) {
    assert(false, `Failed to load js/symbols.js in Node: ${err.message}`);
  }
}

assert(Boolean(BanditSymbols), 'BanditSymbols module exports cleanly for Node tests');

if (BanditSymbols) {
  const EXPECTED_SYMBOL_IDS = [
    'seven',
    'diamond',
    'crown',
    'wild',
    'bell',
    'clover',
    'watermelon',
    'cherry'
  ];

  assert(
    Array.isArray(BanditSymbols.SYMBOLS) && BanditSymbols.SYMBOLS.length === 8,
    `BanditSymbols.SYMBOLS has 8 symbols (found ${BanditSymbols.SYMBOLS ? BanditSymbols.SYMBOLS.length : 0})`
  );

  for (const expectedId of EXPECTED_SYMBOL_IDS) {
    const sym = typeof BanditSymbols.getSymbolById === 'function'
      ? BanditSymbols.getSymbolById(expectedId)
      : (BanditSymbols.SYMBOLS || []).find((s) => s.id === expectedId);
    assert(Boolean(sym && sym.id === expectedId), `Symbol '${expectedId}' exists via getSymbolById`);
    if (sym) {
      assert(typeof sym.name === 'string' && sym.name.length > 0, `Symbol '${expectedId}' has name`);
      assert(Number.isFinite(sym.tier) && sym.tier >= 1 && sym.tier <= 5, `Symbol '${expectedId}' has valid tier 1..5`);
      assert(Number.isFinite(sym.weight) && sym.weight > 0, `Symbol '${expectedId}' has positive weight`);
      assert(Number.isFinite(sym.feverWeight) && sym.feverWeight > 0, `Symbol '${expectedId}' has positive feverWeight`);
    }

    const svg = typeof BanditSymbols.renderSymbolSVG === 'function'
      ? BanditSymbols.renderSymbolSVG(expectedId)
      : '';
    assert(
      typeof svg === 'string' && svg.trim().startsWith('<svg') && svg.includes('</svg>'),
      `renderSymbolSVG('${expectedId}') returns a valid <svg>...</svg> string`
    );
    assert(
      /<(path|circle|rect|polygon|ellipse|g|linearGradient|radialGradient)\b/i.test(svg),
      `renderSymbolSVG('${expectedId}') uses custom vector geometry`
    );
  }

  const wildSym = BanditSymbols.getSymbolById && BanditSymbols.getSymbolById('wild');
  assert(Boolean(wildSym && wildSym.isWild === true), "Symbol 'wild' has isWild === true");

  const EXPECTED_PAYLINES = {
    center: [1, 1, 1],
    top: [0, 0, 0],
    bottom: [2, 2, 2],
    diagDown: [0, 1, 2],
    diagUp: [2, 1, 0]
  };

  assert(
    Array.isArray(BanditSymbols.PAYLINES) && BanditSymbols.PAYLINES.length === 5,
    `BanditSymbols.PAYLINES has 5 paylines (found ${BanditSymbols.PAYLINES ? BanditSymbols.PAYLINES.length : 0})`
  );

  for (const [plId, rows] of Object.entries(EXPECTED_PAYLINES)) {
    const line = (BanditSymbols.PAYLINES || []).find((p) => p.id === plId);
    assert(
      Boolean(line && Array.isArray(line.rows) && line.rows.join(',') === rows.join(',')),
      `Payline '${plId}' matches rows [${rows.join(', ')}]`
    );
  }

  /* Non-winning grid test */
  const missGrid = [
    ['clover', 'bell', 'crown'],
    ['watermelon', 'clover', 'diamond'],
    ['cherry', 'watermelon', 'bell']
  ];
  const missEval = BanditSymbols.evaluateGrid(missGrid);
  assert(missEval && missEval.isWin === false && missEval.tier === 0, 'Non-matching grid evaluates to isWin:false, tier:0');
  assert(missEval && missEval.feverGain === 20, `Miss grid grants feverGain 20 (got ${missEval && missEval.feverGain})`);

  /* Individual payline evaluation across all 5 lines */
  for (const [plId, rows] of Object.entries(EXPECTED_PAYLINES)) {
    const base = [
      ['clover', 'bell', 'crown'],
      ['watermelon', 'clover', 'diamond'],
      ['cherry', 'watermelon', 'bell']
    ];
    base[0][rows[0]] = 'bell';
    base[1][rows[1]] = 'bell';
    base[2][rows[2]] = 'bell';
    const res = BanditSymbols.evaluateGrid(base);
    assert(
      Boolean(res && res.isWin && res.winningLines.some((wl) => wl.paylineId === plId && wl.symbolId === 'bell')),
      `evaluateGrid detects 3-of-a-kind 'bell' on payline '${plId}'`
    );
  }

  /* Partial 2-column Tier 1 spark win */
  const partialCherryGrid = [
    ['clover', 'cherry', 'crown'],
    ['watermelon', 'cherry', 'diamond'],
    ['bell', 'clover', 'watermelon']
  ];
  const partialEval = BanditSymbols.evaluateGrid(partialCherryGrid);
  assert(
    Boolean(partialEval && partialEval.isWin && partialEval.tier >= 1),
    'evaluateGrid grants Tier 1 spark win for 2-column cherry match on col 0 & col 1'
  );

  /* Wild substitution */
  const wildSubGrid = [
    ['clover', 'diamond', 'crown'],
    ['watermelon', 'wild', 'clover'],
    ['cherry', 'diamond', 'bell']
  ];
  const wildSubEval = BanditSymbols.evaluateGrid(wildSubGrid);
  assert(
    Boolean(
      wildSubEval &&
      wildSubEval.isWin &&
      wildSubEval.tier >= 4 &&
      wildSubEval.winningLines.some((wl) => wl.paylineId === 'center' && wl.symbolId === 'diamond')
    ),
    "Wild substitutes cleanly for 'diamond' on center payline at Tier 4"
  );

  /* Multi-line tier boost: 1 line clover = Tier 2, 2 lines clover = Tier 3, 3 lines clover = Tier 4 */
  const oneLineClover = [
    ['clover', 'bell', 'crown'],
    ['clover', 'watermelon', 'diamond'],
    ['clover', 'cherry', 'bell']
  ];
  const twoLineClover = [
    ['clover', 'bell', 'clover'],
    ['clover', 'watermelon', 'clover'],
    ['clover', 'cherry', 'clover']
  ];
  const threeLineClover = [
    ['clover', 'clover', 'clover'],
    ['clover', 'clover', 'clover'],
    ['clover', 'clover', 'clover']
  ];
  const eval1 = BanditSymbols.evaluateGrid(oneLineClover);
  const eval2 = BanditSymbols.evaluateGrid(twoLineClover);
  const eval3 = BanditSymbols.evaluateGrid(threeLineClover);
  assert(eval1 && eval1.tier === 2, `1 full line of clover -> tier 2 (got ${eval1 && eval1.tier})`);
  assert(eval2 && eval2.tier === 3, `2 full lines of clover -> boosted tier 3 (got ${eval2 && eval2.tier})`);
  assert(eval3 && eval3.tier >= 4, `3+ full lines of clover -> boosted tier >=4 (got ${eval3 && eval3.tier})`);

  /* Tier 5 Jackpots: 777 and triple wild */
  const sevenJackpotGrid = [
    ['clover', 'seven', 'crown'],
    ['watermelon', 'seven', 'diamond'],
    ['cherry', 'seven', 'bell']
  ];
  const sevenEval = BanditSymbols.evaluateGrid(sevenJackpotGrid);
  assert(
    Boolean(sevenEval && sevenEval.isWin && sevenEval.tier === 5 && sevenEval.feverGain === 100),
    `Triple 'seven' evaluates to Tier 5 Jackpot with feverGain 100 (got tier=${sevenEval && sevenEval.tier})`
  );

  const wildJackpotGrid = [
    ['clover', 'wild', 'crown'],
    ['watermelon', 'wild', 'diamond'],
    ['cherry', 'wild', 'bell']
  ];
  const wildJackpotEval = BanditSymbols.evaluateGrid(wildJackpotGrid);
  assert(
    Boolean(
      wildJackpotEval &&
      wildJackpotEval.isWin &&
      wildJackpotEval.tier === 5 &&
      wildJackpotEval.winningLines.some((wl) => wl.symbolId === 'wild')
    ),
    "Triple 'wild' evaluates to Tier 5 Jackpot with symbolId 'wild'"
  );

  /* Forced tiers 1..5 */
  for (let t = 1; t <= 5; t += 1) {
    let allMatched = true;
    for (let trial = 0; trial < 5; trial += 1) {
      const out = BanditSymbols.generateOutcome({ forcedTier: t });
      const ev = out && out.grid ? BanditSymbols.evaluateGrid(out.grid) : null;
      if (!ev || ev.tier !== t) {
        allMatched = false;
        break;
      }
    }
    assert(allMatched, `generateOutcome({ forcedTier: ${t} }) consistently yields exact tier ${t}`);
  }

  /* Forced near-miss */
  let nearMissOk = true;
  for (let trial = 0; trial < 5; trial += 1) {
    const nmOut = BanditSymbols.generateOutcome({ forcedNearMiss: true });
    if (!nmOut || nmOut.isNearMiss !== true || !Array.isArray(nmOut.grid) || nmOut.grid.length !== 3) {
      nearMissOk = false;
      break;
    }
  }
  assert(nearMissOk, 'generateOutcome({ forcedNearMiss: true }) consistently returns isNearMiss === true');
}

/* -------------------------------------------------------------------------- */
/* 3. Zero-Currency Static Audit                                              */
/* -------------------------------------------------------------------------- */
section('3. Strict Zero-Currency Static Audit');

const HARD_CURRENCY_CHARS = /[\u20ac\u00a3\u00a5\u00a2]|&(euro|pound|yen|cent|dollar);|&#(36|162|163|165|8364);/i;
const FORBIDDEN_WORDS_RE = /\b(coins?|credits?|cash|wager|bet|bets|betting|balance|payout|payouts|bankroll)\b/i;

function stripHtmlCommentsAndScripts(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
}

function extractHtmlVisibleAndLabels(html) {
  const clean = stripHtmlCommentsAndScripts(html);
  const chunks = [];
  const attrRe = /\b(?:title|aria-label|placeholder|alt)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let m;
  while ((m = attrRe.exec(clean)) !== null) {
    chunks.push(m[1] != null ? m[1] : m[2]);
  }
  const textOnly = clean.replace(/<[^>]+>/g, ' ');
  chunks.push(textOnly);
  return chunks.join(' ');
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/**
 * Extracts all JS string literals and template literal static text chunks
 * (excluding JS comments, regex literals, and `${...}` template expression interpolations).
 */
function extractJsStringChunks(jsSource) {
  const chunks = [];
  let i = 0;
  const n = jsSource.length;
  let lastNonWsChar = '';
  let lastWord = '';

  const REGEX_PRECEDING_CHARS = new Set([
    '', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';',
    '+', '-', '*', '%', '<', '>', '~', '^'
  ]);
  const REGEX_PRECEDING_WORDS = new Set([
    'return', 'typeof', 'void', 'case', 'throw', 'delete', 'in', 'of', 'yield', 'await'
  ]);

  function canStartRegex() {
    if (REGEX_PRECEDING_CHARS.has(lastNonWsChar)) return true;
    if (REGEX_PRECEDING_WORDS.has(lastWord)) return true;
    return false;
  }

  function skipRegexLiteral() {
    i += 1; // skip opening '/'
    let inCharClass = false;
    while (i < n) {
      const ch = jsSource[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '\n') {
        i += 1;
        break;
      }
      if (ch === '[') {
        inCharClass = true;
        i += 1;
        continue;
      }
      if (ch === ']' && inCharClass) {
        inCharClass = false;
        i += 1;
        continue;
      }
      if (ch === '/' && !inCharClass) {
        i += 1;
        while (i < n && /[a-z]/i.test(jsSource[i])) i += 1;
        break;
      }
      i += 1;
    }
    lastNonWsChar = '/';
    lastWord = '';
  }

  function scanCodeSegment(stopAtClosingBrace) {
    let braceDepth = stopAtClosingBrace ? 1 : 0;
    while (i < n) {
      const ch = jsSource[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === '/' && jsSource[i + 1] === '/') {
        i += 2;
        while (i < n && jsSource[i] !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && jsSource[i + 1] === '*') {
        i += 2;
        while (i < n && !(jsSource[i] === '*' && jsSource[i + 1] === '/')) i += 1;
        i += 2;
        continue;
      }
      if (ch === '/' && canStartRegex()) {
        skipRegexLiteral();
        continue;
      }
      if (ch === "'" || ch === '"') {
        chunks.push(readQuotedString(ch));
        lastNonWsChar = ch;
        lastWord = '';
        continue;
      }
      if (ch === '`') {
        i += 1;
        readTemplateText();
        lastNonWsChar = '`';
        lastWord = '';
        continue;
      }
      if (stopAtClosingBrace) {
        if (ch === '{') {
          braceDepth += 1;
          lastNonWsChar = '{';
          lastWord = '';
          i += 1;
          continue;
        }
        if (ch === '}') {
          braceDepth -= 1;
          i += 1;
          if (braceDepth === 0) return;
          lastNonWsChar = '}';
          lastWord = '';
          continue;
        }
      }
      if (/[A-Za-z_$]/.test(ch)) {
        const start = i;
        i += 1;
        while (i < n && /[A-Za-z0-9_$]/.test(jsSource[i])) i += 1;
        lastWord = jsSource.slice(start, i);
        lastNonWsChar = jsSource[i - 1];
        continue;
      }
      lastNonWsChar = ch;
      lastWord = '';
      i += 1;
    }
  }

  function readTemplateText() {
    let buf = '';
    while (i < n) {
      const ch = jsSource[i];
      if (ch === '\\') {
        buf += jsSource.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '`') {
        i += 1;
        chunks.push(buf);
        return;
      }
      if (ch === '$' && jsSource[i + 1] === '{') {
        chunks.push(buf);
        buf = '';
        i += 2;
        lastNonWsChar = '{';
        lastWord = '';
        scanCodeSegment(true);
        continue;
      }
      buf += ch;
      i += 1;
    }
    chunks.push(buf);
  }

  function readQuotedString(quote) {
    i += 1;
    let buf = '';
    while (i < n) {
      const ch = jsSource[i];
      if (ch === '\\') {
        buf += jsSource.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === quote) {
        i += 1;
        return buf;
      }
      buf += ch;
      i += 1;
    }
    return buf;
  }

  scanCodeSegment(false);
  return chunks;
}

for (const rel of REQUIRED_FILES) {
  const src = fileContents[rel];
  if (!src) continue;

  if (rel === 'index.html') {
    const visibleHtml = extractHtmlVisibleAndLabels(src);
    assert(!HARD_CURRENCY_CHARS.test(visibleHtml), `Zero non-dollar currency symbols in OneArmedBandit/${rel}`);
    assert(!/\$/.test(visibleHtml), `Zero '$' currency symbols in OneArmedBandit/${rel}`);
    const wordHit = visibleHtml.match(FORBIDDEN_WORDS_RE);
    assert(!wordHit, `Zero forbidden currency/gambling words in OneArmedBandit/${rel}${wordHit ? ` (found '${wordHit[0]}')` : ''}`);
  } else if (rel === 'style.css') {
    const cleanCss = stripCssComments(src).replace(/\$=/g, ' ');
    assert(!HARD_CURRENCY_CHARS.test(cleanCss), `Zero currency symbols in OneArmedBandit/${rel}`);
    assert(!/\$/.test(cleanCss), `Zero '$' currency symbols in OneArmedBandit/${rel}`);
    const cssStrings = [];
    const contentRe = /content\s*:\s*(?:"([^"]*)"|'([^']*)')/gi;
    let m;
    while ((m = contentRe.exec(cleanCss)) !== null) {
      cssStrings.push(m[1] != null ? m[1] : m[2]);
    }
    const cssTextJoined = cssStrings.join(' ');
    const wordHit = cssTextJoined.match(FORBIDDEN_WORDS_RE);
    assert(!wordHit, `Zero forbidden currency words in CSS content strings of OneArmedBandit/${rel}`);
  } else if (rel.endsWith('.js')) {
    const uncommented = src
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ');
    assert(!HARD_CURRENCY_CHARS.test(uncommented), `Zero non-dollar currency symbols in OneArmedBandit/${rel}`);

    const stringChunks = extractJsStringChunks(src);
    let dollarViolation = null;
    let wordViolation = null;
    for (const chunk of stringChunks) {
      const sanitizedChunk = chunk.replace(/\$=/g, ' ');
      if (!dollarViolation && /\$/.test(sanitizedChunk)) {
        dollarViolation = chunk.slice(0, 60);
      }
      if (!wordViolation) {
        const hit = chunk.match(FORBIDDEN_WORDS_RE);
        if (hit) {
          wordViolation = `${hit[0]} in "${chunk.slice(0, 60)}"`;
        }
      }
    }
    assert(!dollarViolation, `Zero literal '$' currency usage in OneArmedBandit/${rel}${dollarViolation ? ` (found in "${dollarViolation}")` : ''}`);
    assert(!wordViolation, `Zero forbidden currency/gambling words in OneArmedBandit/${rel}${wordViolation ? ` (found ${wordViolation})` : ''}`);
  }
}

/* -------------------------------------------------------------------------- */
/* 4. DOM & Module API Contract Check                                         */
/* -------------------------------------------------------------------------- */
section('4. DOM IDs, Script Order & Module API Contract Check');

const REQUIRED_DOM_IDS = [
  'vfx-bg-canvas',
  'vfx-fg-canvas',
  'btn-turbo',
  'btn-showtime-menu',
  'btn-mute',
  'icon-mute',
  'bandit-stage',
  'bandit-cabinet',
  'marquee-bulbs',
  'marquee-banner-text',
  'marquee-sub-text',
  'reel-window',
  'reels-stage',
  'payline-overlay',
  'lever-assembly',
  'lever-arm',
  'lever-knob',
  'fever-meter-fill',
  'fever-status-text',
  'btn-spin',
  'stat-spins',
  'stat-streak',
  'stat-best-tier',
  'trophy-grid',
  'showtime-drawer',
  'btn-trigger-fever',
  'win-banner-overlay',
  'win-tier-badge',
  'win-title',
  'win-combos-list'
];

const indexHtml = fileContents['index.html'] || '';
for (const id of REQUIRED_DOM_IDS) {
  const idRe = new RegExp(`\\bid\\s*=\\s*["']${id.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}["']`);
  assert(idRe.test(indexHtml), `OneArmedBandit/index.html contains #${id}`);
}

for (let t = 1; t <= 5; t += 1) {
  const tierAttrRe = new RegExp(`\\bdata-force-tier\\s*=\\s*["']${t}["']`);
  assert(tierAttrRe.test(indexHtml), `OneArmedBandit/index.html contains [data-force-tier="${t}"]`);
}
assert(/\bdata-force-nearmiss\b/.test(indexHtml), 'OneArmedBandit/index.html contains [data-force-nearmiss]');

const EXPECTED_SCRIPT_ORDER = [
  'js/symbols.js',
  'js/audio.js',
  'js/vfx.js',
  'js/reels.js',
  'js/app.js'
];

let lastScriptPos = -1;
for (const scriptSrc of EXPECTED_SCRIPT_ORDER) {
  const scriptRe = new RegExp(`<script\\b[^>]*\\bsrc\\s*=\\s*["']${scriptSrc.replace('.', '\\.')}(?:\\?[^"']*)?["']`, 'i');
  const match = scriptRe.exec(indexHtml);
  assert(Boolean(match), `OneArmedBandit/index.html loads <script src="${scriptSrc}">`);
  if (match) {
    assert(match.index > lastScriptPos, `Script ${scriptSrc} loads in required dependency order`);
    lastScriptPos = match.index;
  }
}

/* Verify card.js registers OneArmedBandit properly */
if (fileContents['card.js']) {
  let registeredCard = null;
  const cardSandbox = {
    window: {
      registerGameCard: (cfg) => {
        registeredCard = cfg;
      }
    }
  };
  try {
    vm.runInNewContext(fileContents['card.js'], cardSandbox);
  } catch (err) {
    assert(false, `card.js execution failed: ${err.message}`);
  }
  assert(
    Boolean(registeredCard && registeredCard.folder === 'OneArmedBandit' && registeredCard.category === 'party'),
    "card.js registers folder: 'OneArmedBandit' under category: 'party'"
  );
}

/* Verify browser global API surfaces in lightweight mock DOM VM */
function createMockBrowserContext() {
  const makeMockCtx2D = () => new Proxy({}, {
    get(_target, prop) {
      if (prop === 'measureText') return () => ({ width: 24 });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop: () => {} });
      }
      return () => {};
    },
    set() {
      return true;
    }
  });

  const makeEl = (tag = 'div') => ({
    tagName: String(tag).toUpperCase(),
    style: { setProperty: () => {}, removeProperty: () => {} },
    dataset: {},
    classList: {
      add: () => {},
      remove: () => {},
      toggle: () => {},
      contains: () => false
    },
    children: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    removeChild: () => {},
    setAttribute: () => {},
    getAttribute: () => null,
    hasAttribute: () => false,
    removeAttribute: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 100, top: 100, right: 400, bottom: 300, width: 300, height: 200, x: 100, y: 100 }),
    getContext: () => makeMockCtx2D(),
    width: 300,
    height: 300,
    innerHTML: '',
    textContent: ''
  });

  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    localStorage: {
      getItem: () => null,
      setItem: () => {}
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    performance: { now: () => Date.now() },
    matchMedia: () => ({ matches: false, addEventListener: () => {} })
  };

  const doc = {
    readyState: 'loading',
    body: makeEl('body'),
    documentElement: makeEl('html'),
    activeElement: null,
    getElementById: () => makeEl('div'),
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    querySelector: () => makeEl('div'),
    querySelectorAll: () => [],
    addEventListener: () => {}
  };

  win.document = doc;
  const ctx = {
    window: win,
    globalThis: win,
    self: win,
    document: doc,
    localStorage: win.localStorage,
    performance: win.performance,
    ResizeObserver: win.ResizeObserver,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    WeakMap,
    Promise,
    JSON,
    RegExp,
    Error,
    Proxy,
    console
  };
  return ctx;
}

if (
  fileContents['js/symbols.js'] &&
  fileContents['js/audio.js'] &&
  fileContents['js/vfx.js'] &&
  fileContents['js/reels.js'] &&
  fileContents['js/app.js']
) {
  const browserCtx = createMockBrowserContext();
  for (const scriptRel of EXPECTED_SCRIPT_ORDER) {
    try {
      vm.runInNewContext(fileContents[scriptRel], browserCtx, { filename: scriptRel });
    } catch (err) {
      assert(false, `Runtime evaluation of ${scriptRel} in mock browser context failed: ${err.message}`);
    }
  }

  const w = browserCtx.window;
  assert(Boolean(w.BanditSymbols), 'window.BanditSymbols is registered');
  assert(Boolean(w.BanditAudio), 'window.BanditAudio is registered');
  assert(Boolean(w.BanditVFX), 'window.BanditVFX is registered');
  assert(Boolean(w.BanditReels), 'window.BanditReels is registered');
  assert(Boolean(w.BanditApp), 'window.BanditApp is registered');

  const REQUIRED_AUDIO_METHODS = [
    'unlock',
    'setMuted',
    'isMuted',
    'toggleMute',
    'setVolume',
    'playUiClick',
    'playLeverPull',
    'playLeverRelease',
    'startReelSpin',
    'playSpinTick',
    'playReelStop',
    'stopReelSpin',
    'startNearMissSuspense',
    'stopNearMissSuspense',
    'playFireworkBurst',
    'playFeverActivate',
    'setFeverLoop',
    'playWinFanfare',
    'stopFanfare'
  ];
  if (w.BanditAudio) {
    for (const fn of REQUIRED_AUDIO_METHODS) {
      assert(typeof w.BanditAudio[fn] === 'function', `BanditAudio.${fn} is a function`);
    }
  }

  const REQUIRED_VFX_METHODS = [
    'init',
    'setFeverMode',
    'setSpinState',
    'triggerLeverSparks',
    'triggerReelStopImpact',
    'startNearMissSpotlight',
    'stopNearMissSpotlight',
    'celebrateWin',
    'clearCelebration'
  ];
  if (w.BanditVFX) {
    for (const fn of REQUIRED_VFX_METHODS) {
      assert(typeof w.BanditVFX[fn] === 'function', `BanditVFX.${fn} is a function`);
    }
  }

  if (w.BanditReels) {
    assert(typeof w.BanditReels.create === 'function', 'BanditReels.create is a function');
  }

  if (w.BanditApp) {
    try {
      w.BanditApp.init();
      const s0 = w.BanditApp.getState();
      assert(s0 && s0.state === 'IDLE', 'BanditApp initializes cleanly into IDLE state');
      assert(s0 && Object.keys(s0.trophies).length === 8, 'BanditApp initializes 8 symbol trophy counters');

      const turboOn = w.BanditApp.toggleTurbo();
      assert(turboOn === true && w.BanditApp.getState().turbo === true, 'BanditApp.toggleTurbo() toggles turbo mode');
      w.BanditApp.toggleTurbo();

      const mutedOn = w.BanditApp.toggleMute();
      assert(typeof mutedOn === 'boolean', 'BanditApp.toggleMute() toggles audio mute state');
      w.BanditApp.toggleMute();

      w.BanditApp.triggerFever();
      const sf = w.BanditApp.getState();
      assert(sf.isFever === true && sf.feverSpinsLeft === 3 && sf.feverCharge === 100, 'BanditApp.triggerFever() activates 3 Fever Overdrive spins');
    } catch (err) {
      assert(false, `BanditApp integration smoke test threw an error: ${err.message}`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Final Summary                                                              */
/* -------------------------------------------------------------------------- */
console.log('\n--------------------------------------------------');
console.log(`OneArmedBandit Test Summary: ${passed} passed, ${failed} failed`);
console.log('--------------------------------------------------');

if (failed > 0) {
  process.exit(1);
}
process.exit(0);
