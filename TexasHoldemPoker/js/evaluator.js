// TexasHoldemPoker – Official 5-to-7 Card Hand Evaluator & German Formatter
// Pure ES module (zero DOM dependencies, isomorphic for browser & Node unit tests)

export const SUITS = ['s', 'h', 'd', 'c']; // Spades (Pik), Hearts (Herz), Diamonds (Karo), Clubs (Kreuz)
export const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

const RANK_CHAR_TO_NUM = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  'T': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14
};

const NUM_TO_RANK_CHAR = {
  2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9',
  10: 'T', 11: 'J', 12: 'Q', 13: 'K', 14: 'A'
};

export const RANK_DISPLAY = {
  2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9',
  10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A'
};

export const RANK_NAME_DE = {
  2: 'Zwei', 3: 'Drei', 4: 'Vier', 5: 'Fünf', 6: 'Sechs', 7: 'Sieben',
  8: 'Acht', 9: 'Neun', 10: 'Zehn', 11: 'Bube', 12: 'Dame', 13: 'König', 14: 'Ass'
};

export const RANK_PLURAL_DE = {
  2: 'Zweien', 3: 'Dreien', 4: 'Vieren', 5: 'Fünfen', 6: 'Sechsen', 7: 'Siebenen',
  8: 'Achten', 9: 'Neunen', 10: 'Zehnen', 11: 'Buben', 12: 'Damen', 13: 'Könige', 14: 'Asse'
};

export const SUIT_NAME_DE = {
  s: 'Pik',
  h: 'Herz',
  d: 'Karo',
  c: 'Kreuz'
};

export const HAND_CATEGORIES = [
  { id: 0, name: 'Höchste Karte', en: 'High Card', example: 'A♠ K♦ 9♣ 6♥ 3♠' },
  { id: 1, name: 'Ein Paar', en: 'One Pair', example: 'Q♠ Q♥ J♦ 8♣ 4♠' },
  { id: 2, name: 'Zwei Paare', en: 'Two Pair', example: 'K♠ K♦ 10♥ 10♣ A♠' },
  { id: 3, name: 'Drilling', en: 'Three of a Kind', example: '9♠ 9♥ 9♦ A♣ 7♠' },
  { id: 4, name: 'Straße', en: 'Straight', example: '10♠ 9♦ 8♥ 7♣ 6♠' },
  { id: 5, name: 'Flush', en: 'Flush', example: 'A♥ J♥ 9♥ 6♥ 3♥' },
  { id: 6, name: 'Full House', en: 'Full House', example: 'A♠ A♥ A♦ K♣ K♠' },
  { id: 7, name: 'Vierling', en: 'Four of a Kind', example: 'J♠ J♥ J♦ J♣ A♠' },
  { id: 8, name: 'Straight Flush', en: 'Straight Flush', example: '9♠ 8♠ 7♠ 6♠ 5♠' },
  { id: 9, name: 'Royal Flush', en: 'Royal Flush', example: 'A♠ K♠ Q♠ J♠ 10♠' }
];

export function createDeck() {
  const deck = [];
  for (const s of SUITS) {
    for (const r of RANKS) {
      deck.push(NUM_TO_RANK_CHAR[r] + s);
    }
  }
  return deck;
}

export function shuffleDeck(deck, rng = null) {
  const a = deck.slice();
  const nextInt = (max) => {
    if (typeof rng === 'function') return Math.floor(rng() * max);
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (c && typeof c.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      c.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = nextInt(i + 1);
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

export function parseCard(code) {
  if (!code || typeof code !== 'string' || code.length < 2 || code === '??') return null;
  const rChar = code[0].toUpperCase();
  const suit = code[1].toLowerCase();
  const rank = RANK_CHAR_TO_NUM[rChar];
  if (!rank || !SUITS.includes(suit)) return null;
  return { code: NUM_TO_RANK_CHAR[rank] + suit, rank, suit };
}

function encodeScore(category, tiebreakers) {
  // Base-15 positional encoding: category * 15^5 + t0*15^4 + t1*15^3 + t2*15^2 + t3*15 + t4
  // Max value = 9 * 759375 + ... < 7.6e6 (well inside safe 32-bit / IEEE-754 integers)
  let s = category;
  for (let i = 0; i < 5; i++) {
    s = s * 15 + (tiebreakers[i] || 0);
  }
  return s;
}

function formatHandLabelDe(category, tiebreakers) {
  switch (category) {
    case 9:
      return 'Royal Flush';
    case 8:
      return `Straight Flush (${RANK_NAME_DE[tiebreakers[0]]}-hoch)`;
    case 7:
      return `Vierling – ${RANK_PLURAL_DE[tiebreakers[0]]}`;
    case 6:
      return `Full House – ${RANK_PLURAL_DE[tiebreakers[0]]} über ${RANK_PLURAL_DE[tiebreakers[1]]}`;
    case 5:
      return `Flush (${RANK_NAME_DE[tiebreakers[0]]}-hoch)`;
    case 4:
      return `Straße (${RANK_NAME_DE[tiebreakers[0]]}-hoch)`;
    case 3:
      return `Drilling – ${RANK_PLURAL_DE[tiebreakers[0]]}`;
    case 2:
      return `Zwei Paare – ${RANK_PLURAL_DE[tiebreakers[0]]} & ${RANK_PLURAL_DE[tiebreakers[1]]}`;
    case 1:
      return `Ein Paar – ${RANK_PLURAL_DE[tiebreakers[0]]}`;
    default:
      return `Höchste Karte – ${RANK_NAME_DE[tiebreakers[0]]}`;
  }
}

/**
 * Evaluates an exact 5-card hand (array of parsed card objects).
 */
export function evaluate5Parsed(cards5) {
  const sorted = cards5.slice().sort((a, b) => b.rank - a.rank);
  const r0 = sorted[0].rank;
  const r1 = sorted[1].rank;
  const r2 = sorted[2].rank;
  const r3 = sorted[3].rank;
  const r4 = sorted[4].rank;

  const isFlush =
    sorted[0].suit === sorted[1].suit &&
    sorted[0].suit === sorted[2].suit &&
    sorted[0].suit === sorted[3].suit &&
    sorted[0].suit === sorted[4].suit;

  let isStraight = false;
  let straightHigh = 0;
  let orderedBest = sorted;

  if (r0 - r1 === 1 && r1 - r2 === 1 && r2 - r3 === 1 && r3 - r4 === 1) {
    isStraight = true;
    straightHigh = r0;
  } else if (r0 === 14 && r1 === 5 && r2 === 4 && r3 === 3 && r4 === 2) {
    // A-2-3-4-5 Wheel (5-high straight)
    isStraight = true;
    straightHigh = 5;
    orderedBest = [sorted[1], sorted[2], sorted[3], sorted[4], sorted[0]];
  }

  if (isFlush && isStraight) {
    const category = straightHigh === 14 ? 9 : 8;
    const tiebreakers = [straightHigh, 0, 0, 0, 0];
    return {
      category,
      categoryName: HAND_CATEGORIES[category].name,
      tiebreakers,
      score: encodeScore(category, tiebreakers),
      best5: orderedBest.map(c => c.code),
      labelDe: formatHandLabelDe(category, tiebreakers)
    };
  }

  // Group frequencies by rank
  const counts = new Map();
  for (const c of sorted) {
    counts.set(c.rank, (counts.get(c.rank) || 0) + 1);
  }

  // Sort groups by (count DESC, rank DESC)
  const groups = Array.from(counts.entries()).sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));
  const shape = groups.map(g => g[1]).join('');

  // Reorder best5 so primary groups come first (e.g. Trips then Pair in Full House)
  const groupOrderedCards = [];
  for (const [rk] of groups) {
    for (const c of sorted) {
      if (c.rank === rk) groupOrderedCards.push(c.code);
    }
  }

  if (shape === '41') {
    const tiebreakers = [groups[0][0], groups[1][0], 0, 0, 0];
    return {
      category: 7,
      categoryName: HAND_CATEGORIES[7].name,
      tiebreakers,
      score: encodeScore(7, tiebreakers),
      best5: groupOrderedCards,
      labelDe: formatHandLabelDe(7, tiebreakers)
    };
  }

  if (shape === '32') {
    const tiebreakers = [groups[0][0], groups[1][0], 0, 0, 0];
    return {
      category: 6,
      categoryName: HAND_CATEGORIES[6].name,
      tiebreakers,
      score: encodeScore(6, tiebreakers),
      best5: groupOrderedCards,
      labelDe: formatHandLabelDe(6, tiebreakers)
    };
  }

  if (isFlush) {
    const tiebreakers = [r0, r1, r2, r3, r4];
    return {
      category: 5,
      categoryName: HAND_CATEGORIES[5].name,
      tiebreakers,
      score: encodeScore(5, tiebreakers),
      best5: sorted.map(c => c.code),
      labelDe: formatHandLabelDe(5, tiebreakers)
    };
  }

  if (isStraight) {
    const tiebreakers = [straightHigh, 0, 0, 0, 0];
    return {
      category: 4,
      categoryName: HAND_CATEGORIES[4].name,
      tiebreakers,
      score: encodeScore(4, tiebreakers),
      best5: orderedBest.map(c => c.code),
      labelDe: formatHandLabelDe(4, tiebreakers)
    };
  }

  if (shape === '311') {
    const tiebreakers = [groups[0][0], groups[1][0], groups[2][0], 0, 0];
    return {
      category: 3,
      categoryName: HAND_CATEGORIES[3].name,
      tiebreakers,
      score: encodeScore(3, tiebreakers),
      best5: groupOrderedCards,
      labelDe: formatHandLabelDe(3, tiebreakers)
    };
  }

  if (shape === '221') {
    const tiebreakers = [groups[0][0], groups[1][0], groups[2][0], 0, 0];
    return {
      category: 2,
      categoryName: HAND_CATEGORIES[2].name,
      tiebreakers,
      score: encodeScore(2, tiebreakers),
      best5: groupOrderedCards,
      labelDe: formatHandLabelDe(2, tiebreakers)
    };
  }

  if (shape === '2111') {
    const tiebreakers = [groups[0][0], groups[1][0], groups[2][0], groups[3][0], 0];
    return {
      category: 1,
      categoryName: HAND_CATEGORIES[1].name,
      tiebreakers,
      score: encodeScore(1, tiebreakers),
      best5: groupOrderedCards,
      labelDe: formatHandLabelDe(1, tiebreakers)
    };
  }

  const tiebreakers = [r0, r1, r2, r3, r4];
  return {
    category: 0,
    categoryName: HAND_CATEGORIES[0].name,
    tiebreakers,
    score: encodeScore(0, tiebreakers),
    best5: sorted.map(c => c.code),
    labelDe: formatHandLabelDe(0, tiebreakers)
  };
}

/**
 * Evaluates 2 to 7 cards:
 * - For 5, 6, or 7 cards: checks all C(n, 5) <= 21 combinations and returns the highest-scoring 5-card hand.
 * - For 2 cards (Preflop hole cards): returns a clean preflop strength label (e.g. "Pocket-Paar – Asse" or "Ass-König suited").
 */
export function evaluateHand(cardCodes) {
  const parsed = [];
  for (const raw of cardCodes || []) {
    const c = typeof raw === 'string' ? parseCard(raw) : raw;
    if (c) parsed.push(c);
  }

  if (parsed.length < 2) return null;

  if (parsed.length < 5) {
    // Preflop helper (2–4 known cards)
    const sorted = parsed.slice().sort((a, b) => b.rank - a.rank);
    if (sorted.length === 2) {
      if (sorted[0].rank === sorted[1].rank) {
        return {
          category: 1,
          categoryName: 'Pocket-Paar',
          tiebreakers: [sorted[0].rank, 0, 0, 0, 0],
          score: encodeScore(1, [sorted[0].rank, 0, 0, 0, 0]),
          best5: sorted.map(c => c.code),
          labelDe: `Pocket-Paar – ${RANK_PLURAL_DE[sorted[0].rank]}`
        };
      }
      const suited = sorted[0].suit === sorted[1].suit;
      return {
        category: 0,
        categoryName: 'Starthand',
        tiebreakers: [sorted[0].rank, sorted[1].rank, 0, 0, 0],
        score: encodeScore(0, [sorted[0].rank, sorted[1].rank, 0, 0, 0]),
        best5: sorted.map(c => c.code),
        labelDe: `${RANK_NAME_DE[sorted[0].rank]}–${RANK_NAME_DE[sorted[1].rank]}${suited ? ' (gleichfarbig)' : ''}`
      };
    }
    return null;
  }

  const n = parsed.length;
  let best = null;

  // Exhaustive C(n, 5) search (at most 21 combinations for 7 cards -> ~2 microseconds)
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const candidate = evaluate5Parsed([parsed[a], parsed[b], parsed[c], parsed[d], parsed[e]]);
            if (!best || candidate.score > best.score) {
              best = candidate;
            }
          }
        }
      }
    }
  }

  return best;
}
