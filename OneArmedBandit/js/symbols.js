/* OneArmedBandit — Custom Vector Slot Symbols, 5-Payline Evaluator & Outcome Generator
 * Pure arcade spectacle — strictly zero currency, zero money references.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.BanditSymbols = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  var SYMBOLS = [
    { id: 'seven', name: 'Flaming 777', tier: 5, weight: 2, feverWeight: 6, color: '#ff2a5f', accent: '#ffd700' },
    { id: 'diamond', name: 'Prismatic Diamond', tier: 4, weight: 3, feverWeight: 7, color: '#38bdf8', accent: '#e0f2fe' },
    { id: 'crown', name: 'Royal Crown', tier: 4, weight: 4, feverWeight: 7, color: '#fbbf24', accent: '#fef08a' },
    { id: 'wild', name: 'Supernova Wild', tier: 3, weight: 3, feverWeight: 7, color: '#c084fc', accent: '#f3e8ff', isWild: true },
    { id: 'bell', name: 'Golden Bell', tier: 3, weight: 6, feverWeight: 8, color: '#f59e0b', accent: '#fde68a' },
    { id: 'clover', name: 'Emerald Clover', tier: 2, weight: 8, feverWeight: 8, color: '#10b981', accent: '#a7f3d0' },
    { id: 'watermelon', name: 'Neon Melon', tier: 2, weight: 9, feverWeight: 6, color: '#f43f5e', accent: '#4ade80' },
    { id: 'cherry', name: 'Electric Cherries', tier: 1, weight: 10, feverWeight: 5, color: '#ef4444', accent: '#fca5a5' }
  ];

  var PAYLINES = [
    { id: 'center', name: 'Mitte', rows: [1, 1, 1], color: '#ffd700' },
    { id: 'top', name: 'Oben', rows: [0, 0, 0], color: '#38bdf8' },
    { id: 'bottom', name: 'Unten', rows: [2, 2, 2], color: '#34d399' },
    { id: 'diagDown', name: 'Diagonale ↘', rows: [0, 1, 2], color: '#f472b6' },
    { id: 'diagUp', name: 'Diagonale ↗', rows: [2, 1, 0], color: '#a78bfa' }
  ];

  var TIER_TITLES = {
    0: '',
    1: 'SWEET SPARK!',
    2: 'NEON COMBO!',
    3: 'SUPER FLASH!',
    4: 'MEGA SPECTACLE!',
    5: '777 GRAND JACKPOT!'
  };

  var FEVER_GAINS = {
    0: 20,
    1: 28,
    2: 35,
    3: 45,
    4: 60,
    5: 100
  };

  var SYMBOL_MAP = {};
  for (var i = 0; i < SYMBOLS.length; i++) {
    SYMBOL_MAP[SYMBOLS[i].id] = SYMBOLS[i];
  }

  function getSymbolById(id) {
    return SYMBOL_MAP[id] || null;
  }

  /* ------------------------------------------------------------------------
   * High-Craft Glossy Multi-Layered Inline SVG Art (viewBox="0 0 120 120")
   * ------------------------------------------------------------------------ */

  function renderSymbolSVG(id, opts) {
    var options = opts || {};
    var sym = getSymbolById(id) || SYMBOLS[0];
    var cls = options.className ? ' class="' + String(options.className) + '"' : '';
    var sizeAttrs = '';
    if (options.size) {
      var s = Number(options.size);
      if (s > 0) {
        sizeAttrs = ' width="' + s + '" height="' + s + '"';
      }
    }
    var open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"' + sizeAttrs + cls + ' role="img" aria-label="' + sym.name + '">';
    var body = '';

    switch (sym.id) {
      case 'seven':
        body =
          '<defs>' +
            '<radialGradient id="bs-seven-aura" cx="50%" cy="54%" r="50%">' +
              '<stop offset="0%" stop-color="#ff2a5f" stop-opacity="0.52"/>' +
              '<stop offset="60%" stop-color="#ff7b00" stop-opacity="0.22"/>' +
              '<stop offset="100%" stop-color="#ff2a5f" stop-opacity="0"/>' +
            '</radialGradient>' +
            '<linearGradient id="bs-seven-flame" x1="0%" y1="100%" x2="0%" y2="0%">' +
              '<stop offset="0%" stop-color="#ff1e56"/>' +
              '<stop offset="50%" stop-color="#ff7b00"/>' +
              '<stop offset="100%" stop-color="#ffe600"/>' +
            '</linearGradient>' +
            '<linearGradient id="bs-seven-fill" x1="15%" y1="10%" x2="85%" y2="95%">' +
              '<stop offset="0%" stop-color="#fff3b0"/>' +
              '<stop offset="22%" stop-color="#ff4d6d"/>' +
              '<stop offset="62%" stop-color="#e11d48"/>' +
              '<stop offset="100%" stop-color="#7f1d1d"/>' +
            '</linearGradient>' +
            '<linearGradient id="bs-seven-gold" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#fffbeb"/>' +
              '<stop offset="35%" stop-color="#ffd700"/>' +
              '<stop offset="70%" stop-color="#d97706"/>' +
              '<stop offset="100%" stop-color="#fef08a"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="60" cy="62" r="54" fill="url(#bs-seven-aura)"/>' +
          /* Stylized arcade flame crown */
          '<path d="M22 86 C14 68,20 44,30 34 C28 46,35 48,38 34 C42 20,52 10,60 6 C58 20,66 24,72 12 C80 24,86 38,83 48 C90 42,96 34,96 26 C106 44,106 68,94 86 Z" fill="url(#bs-seven-flame)" opacity="0.88"/>' +
          /* Flanking twin 7s for 777 depth */
          '<g opacity="0.92" transform="translate(-17,6) rotate(-9 45 65) scale(0.72)">' +
            '<path d="M26 24 H86 L82 42 L52 98 H33 L62 42 H24 Z" fill="#9f1239" stroke="url(#bs-seven-gold)" stroke-width="4" stroke-linejoin="round"/>' +
          '</g>' +
          '<g opacity="0.92" transform="translate(38,6) rotate(9 65 65) scale(0.72)">' +
            '<path d="M26 24 H86 L82 42 L52 98 H33 L62 42 H24 Z" fill="#9f1239" stroke="url(#bs-seven-gold)" stroke-width="4" stroke-linejoin="round"/>' +
          '</g>' +
          /* Center hero 7 drop shadow + metallic body */
          '<path d="M26 25 H96 L90 46 L56 106 H34 L67 46 H23 Z" fill="#3b0618" opacity="0.65" transform="translate(0,4)"/>' +
          '<path d="M26 22 H96 L90 43 L56 104 H34 L67 43 H23 Z" fill="url(#bs-seven-fill)" stroke="url(#bs-seven-gold)" stroke-width="5" stroke-linejoin="round"/>' +
          /* Inner specular bevel & gloss highlight */
          '<path d="M30 27 H89 L86 37 H29 Z" fill="#ffffff" opacity="0.46"/>' +
          '<path d="M76 42 L48 96 H40 L69 42 Z" fill="#ffd700" opacity="0.34"/>' +
          /* Star sparkles */
          '<path d="M96 18 L99 25 L106 28 L99 31 L96 38 L93 31 L86 28 L93 25 Z" fill="#fffbeb"/>' +
          '<path d="M20 20 L22 25 L27 27 L22 29 L20 34 L18 29 L13 27 L18 25 Z" fill="#ffd700"/>';
        break;

      case 'diamond':
        body =
          '<defs>' +
            '<radialGradient id="bs-dia-aura" cx="50%" cy="50%" r="50%">' +
              '<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.55"/>' +
              '<stop offset="70%" stop-color="#0284c7" stop-opacity="0.18"/>' +
              '<stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>' +
            '</radialGradient>' +
            '<linearGradient id="bs-dia-top" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#ffffff"/>' +
              '<stop offset="55%" stop-color="#bae6fd"/>' +
              '<stop offset="100%" stop-color="#38bdf8"/>' +
            '</linearGradient>' +
            '<linearGradient id="bs-dia-left" x1="0%" y1="0%" x2="90%" y2="100%">' +
              '<stop offset="0%" stop-color="#7dd3fc"/>' +
              '<stop offset="100%" stop-color="#0284c7"/>' +
            '</linearGradient>' +
            '<linearGradient id="bs-dia-mid" x1="50%" y1="0%" x2="50%" y2="100%">' +
              '<stop offset="0%" stop-color="#e0f2fe"/>' +
              '<stop offset="50%" stop-color="#38bdf8"/>' +
              '<stop offset="100%" stop-color="#0369a1"/>' +
            '</linearGradient>' +
            '<linearGradient id="bs-dia-right" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#38bdf8"/>' +
              '<stop offset="100%" stop-color="#1e3a8a"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="60" cy="60" r="53" fill="url(#bs-dia-aura)"/>' +
          /* Outer silhouette shadow */
          '<polygon points="34,24 86,24 106,48 60,105 14,48" fill="#082f49" opacity="0.55" transform="translate(0,4)"/>' +
          /* Crown facets */
          '<polygon points="34,22 86,22 76,46 44,46" fill="url(#bs-dia-top)"/>' +
          '<polygon points="34,22 44,46 14,46" fill="#7dd3fc"/>' +
          '<polygon points="86,22 106,46 76,46" fill="#0ea5e9"/>' +
          '<polygon points="34,22 60,22 44,46" fill="#ffffff" opacity="0.55"/>' +
          /* Pavilion facets */
          '<polygon points="14,46 44,46 60,103" fill="url(#bs-dia-left)"/>' +
          '<polygon points="44,46 76,46 60,103" fill="url(#bs-dia-mid)"/>' +
          '<polygon points="76,46 106,46 60,103" fill="url(#bs-dia-right)"/>' +
          /* Internal prism reflection & crisp facet lines */
          '<polygon points="44,46 60,46 60,103" fill="#ffffff" opacity="0.24"/>' +
          '<polygon points="34,22 86,22 106,46 60,103 14,46" fill="none" stroke="#e0f2fe" stroke-width="3" stroke-linejoin="round"/>' +
          '<polyline points="14,46 106,46" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.85"/>' +
          '<polyline points="34,22 44,46 60,103 76,46 86,22" fill="none" stroke="#bae6fd" stroke-width="1.6" opacity="0.85"/>' +
          /* Glints */
          '<path d="M28 14 L31 21 L38 24 L31 27 L28 34 L25 27 L18 24 L25 21 Z" fill="#ffffff"/>' +
          '<path d="M95 58 L97 63 L102 65 L97 67 L95 72 L93 67 L88 65 L93 63 Z" fill="#e0f2fe"/>';
        break;

      case 'crown':
        body =
          '<defs>' +
            '<radialGradient id="bs-crn-aura" cx="50%" cy="54%" r="50%">' +
              '<stop offset="0%" stop-color="#fbbf24" stop-opacity="0.5"/>' +
              '<stop offset="100%" stop-color="#fbbf24" stop-opacity="0"/>' +
            '</radialGradient>' +
            '<linearGradient id="bs-crn-gold" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#fef9c3"/>' +
              '<stop offset="30%" stop-color="#fbbf24"/>' +
              '<stop offset="68%" stop-color="#d97706"/>' +
              '<stop offset="100%" stop-color="#fde047"/>' +
            '</linearGradient>' +
            '<linearGradient id="bs-crn-velvet" x1="0%" y1="0%" x2="0%" y2="100%">' +
              '<stop offset="0%" stop-color="#fb7185"/>' +
              '<stop offset="50%" stop-color="#e11d48"/>' +
              '<stop offset="100%" stop-color="#881337"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="60" cy="60" r="52" fill="url(#bs-crn-aura)"/>' +
          /* Velvet royal cushion */
          '<path d="M26 78 C22 46,42 30,60 30 C78 30,98 46,94 78 Z" fill="url(#bs-crn-velvet)"/>' +
          /* Main crown body */
          '<path d="M16 40 L35 64 L60 26 L85 64 L104 40 L95 86 H25 Z" fill="url(#bs-crn-gold)" stroke="#fef08a" stroke-width="3" stroke-linejoin="round"/>' +
          /* Specular gold sheen */
          '<path d="M23 47 L36 64 L60 31 L60 84 H28 Z" fill="#ffffff" opacity="0.22"/>' +
          /* Base royal band */
          '<rect x="23" y="82" width="74" height="16" rx="5" fill="url(#bs-crn-gold)" stroke="#fef9c3" stroke-width="2.5"/>' +
          '<line x1="27" y1="86" x2="93" y2="86" stroke="#ffffff" stroke-width="1.8" opacity="0.6"/>' +
          /* Spire finials */
          '<circle cx="16" cy="37" r="5.5" fill="#fef08a" stroke="#d97706" stroke-width="2"/>' +
          '<circle cx="60" cy="22" r="7" fill="#fffbeb" stroke="#d97706" stroke-width="2.2"/>' +
          '<circle cx="104" cy="37" r="5.5" fill="#fef08a" stroke="#d97706" stroke-width="2"/>' +
          /* Inset gems: center ruby diamond, side sapphire & emerald */
          '<polygon points="60,56 68,67 60,78 52,67" fill="#ff2a5f" stroke="#fff1f2" stroke-width="1.8"/>' +
          '<polygon points="60,58 65,66 60,67" fill="#ffffff" opacity="0.6"/>' +
          '<circle cx="38" cy="90" r="4.5" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1.4"/>' +
          '<circle cx="60" cy="90" r="4.8" fill="#ff2a5f" stroke="#ffe4e6" stroke-width="1.4"/>' +
          '<circle cx="82" cy="90" r="4.5" fill="#10b981" stroke="#d1fae5" stroke-width="1.4"/>' +
          /* Sparkle */
          '<path d="M60 6 L62 12 L68 14 L62 16 L60 22 L58 16 L52 14 L58 12 Z" fill="#ffffff"/>';
        break;

      case 'wild':
        body =
          '<defs>' +
            '<radialGradient id="bs-wld-aura" cx="50%" cy="50%" r="52%">' +
              '<stop offset="0%" stop-color="#f0abfc" stop-opacity="0.72"/>' +
              '<stop offset="55%" stop-color="#9333ea" stop-opacity="0.32"/>' +
              '<stop offset="100%" stop-color="#c084fc" stop-opacity="0"/>' +
            '</radialGradient>' +
            '<linearGradient id="bs-wld-star" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#fde047"/>' +
              '<stop offset="48%" stop-color="#e879f9"/>' +
              '<stop offset="100%" stop-color="#7e22ce"/>' +
            '</linearGradient>' +
            '<linearGradient id="bs-wld-badge" x1="0%" y1="0%" x2="0%" y2="100%">' +
              '<stop offset="0%" stop-color="#4c1d95"/>' +
              '<stop offset="50%" stop-color="#2e1065"/>' +
              '<stop offset="100%" stop-color="#581c87"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="60" cy="60" r="56" fill="url(#bs-wld-aura)"/>' +
          /* 12-ray supernova starburst */
          '<polygon points="60,6 69,36 96,15 81,43 113,44 86,60 113,76 81,77 96,105 69,84 60,114 51,84 24,105 39,77 7,76 34,60 7,44 39,43 24,15 51,36" fill="url(#bs-wld-star)" stroke="#fef08a" stroke-width="2" stroke-linejoin="round"/>' +
          /* Orbital plasma ring */
          '<circle cx="60" cy="60" r="38" fill="none" stroke="#f5d0fe" stroke-width="2.5" opacity="0.85"/>' +
          /* Beveled neon WILD emblem plate */
          '<rect x="11" y="42" width="98" height="36" rx="11" fill="url(#bs-wld-badge)" stroke="#fde047" stroke-width="3.2"/>' +
          '<rect x="14" y="45" width="92" height="14" rx="7" fill="#ffffff" opacity="0.16"/>' +
          /* Crisp geometric vector WILD lettering (font-independent) */
          '<g fill="#fffbeb" stroke="#f0abfc" stroke-width="0.6">' +
            /* W */
            '<path d="M19 50 H24 L27 64 L30 52 H34 L37 64 L40 50 H45 L40 70 H35 L32 58 L29 70 H24 Z"/>' +
            /* I */
            '<rect x="49" y="50" width="6" height="20" rx="1"/>' +
            /* L */
            '<path d="M60 50 H66 V65 H75 V70 H60 Z"/>' +
            /* D */
            '<path d="M79 50 H89 C96 50,100 54,100 60 C100 66,96 70,89 70 H79 Z M85 55 V65 H88.5 C92 65,94 63,94 60 C94 57,92 55,88.5 55 Z"/>' +
          '</g>';
        break;

      case 'bell':
        body =
          '<defs>' +
            '<radialGradient id="bs-bel-aura" cx="50%" cy="54%" r="50%">' +
              '<stop offset="0%" stop-color="#f59e0b" stop-opacity="0.48"/>' +
              '<stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>' +
            '</radialGradient>' +
            '<linearGradient id="bs-bel-gold" x1="10%" y1="20%" x2="90%" y2="80%">' +
              '<stop offset="0%" stop-color="#b45309"/>' +
              '<stop offset="28%" stop-color="#fbbf24"/>' +
              '<stop offset="48%" stop-color="#fffbeb"/>' +
              '<stop offset="72%" stop-color="#f59e0b"/>' +
              '<stop offset="100%" stop-color="#92400e"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="60" cy="60" r="52" fill="url(#bs-bel-aura)"/>' +
          /* Acoustic chime arcs */
          '<path d="M18 46 C12 56,12 68,18 78" fill="none" stroke="#fde68a" stroke-width="3" stroke-linecap="round" opacity="0.8"/>' +
          '<path d="M102 46 C108 56,108 68,102 78" fill="none" stroke="#fde68a" stroke-width="3" stroke-linecap="round" opacity="0.8"/>' +
          '<g transform="rotate(-7 60 58)">' +
            /* Crown mount ring */
            '<circle cx="60" cy="20" r="8" fill="none" stroke="#fde68a" stroke-width="4.5"/>' +
            /* Clapper sphere */
            '<circle cx="60" cy="94" r="10" fill="#d97706" stroke="#fef3c7" stroke-width="2.5"/>' +
            '<circle cx="57" cy="92" r="3.2" fill="#ffffff" opacity="0.7"/>' +
            /* Main liberty bell dome & flared skirt */
            '<path d="M60 24 C40 24,33 38,31 60 C29 73,22 81,19 85 H101 C98 81,91 73,89 60 C87 38,80 24,60 24 Z" fill="url(#bs-bel-gold)" stroke="#fef3c7" stroke-width="2.8" stroke-linejoin="round"/>' +
            /* Flared rim lip */
            '<rect x="17" y="82" width="86" height="9" rx="4.5" fill="url(#bs-bel-gold)" stroke="#fffbeb" stroke-width="2"/>' +
            /* Glossy vertical highlight stripe */
            '<path d="M52 30 C46 36,43 52,41 76 H49 C50 53,53 37,57 30 Z" fill="#ffffff" opacity="0.48"/>' +
            /* Liberty crack / accent detail */
            '<path d="M70 54 L66 64 L71 71 L68 81" fill="none" stroke="#78350f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.65"/>' +
          '</g>' +
          '<path d="M92 22 L94 27 L99 29 L94 31 L92 36 L90 31 L85 29 L90 27 Z" fill="#fffbeb"/>';
        break;

      case 'clover':
        body =
          '<defs>' +
            '<radialGradient id="bs-clv-aura" cx="50%" cy="50%" r="50%">' +
              '<stop offset="0%" stop-color="#10b981" stop-opacity="0.48"/>' +
              '<stop offset="100%" stop-color="#10b981" stop-opacity="0"/>' +
            '</radialGradient>' +
            '<linearGradient id="bs-clv-leaf" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#6ee7b7"/>' +
              '<stop offset="45%" stop-color="#10b981"/>' +
              '<stop offset="100%" stop-color="#065f46"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="60" cy="58" r="52" fill="url(#bs-clv-aura)"/>' +
          /* Curved emerald stem */
          '<path d="M60 62 C61 80,68 94,80 105" fill="none" stroke="#10b981" stroke-width="6.5" stroke-linecap="round"/>' +
          '<path d="M60 62 C61 80,68 94,80 105" fill="none" stroke="#a7f3d0" stroke-width="2.2" stroke-linecap="round"/>' +
          /* 4 heart leaves */
          '<path d="M60 56 C48 38,34 18,48 14 C56 12,60 20,60 25 C60 20,64 12,72 14 C86 18,72 38,60 56 Z" fill="url(#bs-clv-leaf)" stroke="#a7f3d0" stroke-width="2.4"/>' +
          '<path d="M60 56 C48 74,34 94,48 98 C56 100,60 92,60 87 C60 92,64 100,72 98 C86 94,72 74,60 56 Z" fill="url(#bs-clv-leaf)" stroke="#a7f3d0" stroke-width="2.4"/>' +
          '<path d="M60 56 C42 44,22 30,18 44 C16 52,24 56,29 56 C24 56,16 60,18 68 C22 82,42 68,60 56 Z" fill="url(#bs-clv-leaf)" stroke="#a7f3d0" stroke-width="2.4"/>' +
          '<path d="M60 56 C78 44,98 30,102 44 C104 52,96 56,91 56 C96 56,104 60,102 68 C98 82,78 68,60 56 Z" fill="url(#bs-clv-leaf)" stroke="#a7f3d0" stroke-width="2.4"/>' +
          /* Leaf veins & gloss */
          '<line x1="60" y1="28" x2="60" y2="84" stroke="#d1fae5" stroke-width="2" opacity="0.7"/>' +
          '<line x1="32" y1="56" x2="88" y2="56" stroke="#d1fae5" stroke-width="2" opacity="0.7"/>' +
          '<ellipse cx="50" cy="24" rx="5" ry="3" transform="rotate(-25 50 24)" fill="#ffffff" opacity="0.42"/>' +
          '<ellipse cx="28" cy="46" rx="5" ry="3" transform="rotate(-25 28 46)" fill="#ffffff" opacity="0.42"/>' +
          /* Golden center dew jewel */
          '<circle cx="60" cy="56" r="7.5" fill="#ffd700" stroke="#fffbeb" stroke-width="2.2"/>' +
          '<circle cx="58" cy="54" r="2.3" fill="#ffffff"/>';
        break;

      case 'watermelon':
        body =
          '<defs>' +
            '<radialGradient id="bs-mel-aura" cx="50%" cy="56%" r="50%">' +
              '<stop offset="0%" stop-color="#f43f5e" stop-opacity="0.45"/>' +
              '<stop offset="100%" stop-color="#4ade80" stop-opacity="0"/>' +
            '</radialGradient>' +
            '<linearGradient id="bs-mel-rind" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#4ade80"/>' +
              '<stop offset="55%" stop-color="#16a34a"/>' +
              '<stop offset="100%" stop-color="#065f46"/>' +
            '</linearGradient>' +
            '<linearGradient id="bs-mel-flesh" x1="30%" y1="10%" x2="70%" y2="95%">' +
              '<stop offset="0%" stop-color="#fda4af"/>' +
              '<stop offset="35%" stop-color="#f43f5e"/>' +
              '<stop offset="100%" stop-color="#be123c"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="60" cy="60" r="52" fill="url(#bs-mel-aura)"/>' +
          '<g transform="rotate(-14 60 60)">' +
            /* Outer emerald rind semi-circle */
            '<path d="M12 46 A48 48 0 0 0 108 46 Z" fill="url(#bs-mel-rind)" stroke="#86efac" stroke-width="2.8" stroke-linejoin="round"/>' +
            /* White-mint inner pith */
            '<path d="M19 46 A41 41 0 0 0 101 46 Z" fill="#dcfce7"/>' +
            /* Juicy neon crimson flesh */
            '<path d="M24 46 A36 36 0 0 0 96 46 Z" fill="url(#bs-mel-flesh)"/>' +
            /* Top slice gloss highlight */
            '<path d="M26 50 H94 A34 10 0 0 1 26 50 Z" fill="#ffffff" opacity="0.34"/>' +
            /* Seeds */
            '<ellipse cx="43" cy="60" rx="2.7" ry="4.5" transform="rotate(20 43 60)" fill="#1e1b4b"/>' +
            '<ellipse cx="60" cy="66" rx="2.7" ry="4.5" fill="#1e1b4b"/>' +
            '<ellipse cx="77" cy="60" rx="2.7" ry="4.5" transform="rotate(-20 77 60)" fill="#1e1b4b"/>' +
            '<ellipse cx="51" cy="74" rx="2.4" ry="4" transform="rotate(10 51 74)" fill="#1e1b4b"/>' +
            '<ellipse cx="69" cy="74" rx="2.4" ry="4" transform="rotate(-10 69 74)" fill="#1e1b4b"/>' +
          '</g>' +
          '<path d="M92 24 L94 29 L99 31 L94 33 L92 38 L90 33 L85 31 L90 29 Z" fill="#bbf7d0"/>';
        break;

      case 'cherry':
      default:
        body =
          '<defs>' +
            '<radialGradient id="bs-chr-aura" cx="50%" cy="60%" r="50%">' +
              '<stop offset="0%" stop-color="#ef4444" stop-opacity="0.46"/>' +
              '<stop offset="100%" stop-color="#ef4444" stop-opacity="0"/>' +
            '</radialGradient>' +
            '<radialGradient id="bs-chr-berry" cx="35%" cy="32%" r="65%">' +
              '<stop offset="0%" stop-color="#fecaca"/>' +
              '<stop offset="28%" stop-color="#ef4444"/>' +
              '<stop offset="75%" stop-color="#b91c1c"/>' +
              '<stop offset="100%" stop-color="#450a0a"/>' +
            '</radialGradient>' +
            '<linearGradient id="bs-chr-leaf" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#86efac"/>' +
              '<stop offset="100%" stop-color="#15803d"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="60" cy="64" r="52" fill="url(#bs-chr-aura)"/>' +
          /* Twin stems */
          '<path d="M38 66 C38 42,50 26,64 16" fill="none" stroke="#4ade80" stroke-width="4.5" stroke-linecap="round"/>' +
          '<path d="M80 72 C82 48,74 30,64 16" fill="none" stroke="#22c55e" stroke-width="4.5" stroke-linecap="round"/>' +
          /* Vibrant leaf */
          '<path d="M64 16 C78 10,98 16,102 30 C86 36,72 30,64 16 Z" fill="url(#bs-chr-leaf)" stroke="#bbf7d0" stroke-width="2" stroke-linejoin="round"/>' +
          '<path d="M66 17 C78 21,88 24,98 29" fill="none" stroke="#dcfce7" stroke-width="1.6"/>' +
          /* Right cherry */
          '<circle cx="80" cy="80" r="22" fill="url(#bs-chr-berry)" stroke="#fca5a5" stroke-width="2.2"/>' +
          '<path d="M70 68 A13 9 0 0 1 84 65" fill="none" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round" opacity="0.82"/>' +
          /* Left foreground cherry */
          '<circle cx="40" cy="76" r="24" fill="url(#bs-chr-berry)" stroke="#fecaca" stroke-width="2.4"/>' +
          '<path d="M29 63 A14 10 0 0 1 45 60" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round" opacity="0.88"/>' +
          '<circle cx="28" cy="72" r="2.3" fill="#ffffff" opacity="0.8"/>' +
          /* Electric spark accent */
          '<path d="M58 43 L53 53 H60 L55 63 L66 51 H59 Z" fill="#fef08a"/>';
        break;
    }

    return open + body + '</svg>';
  }

  /* ------------------------------------------------------------------------
   * Direct Synchronous Canvas 2D Vector Renderer + Offscreen Sprite Cache
   * ------------------------------------------------------------------------ */

  var SPRITE_CACHE = {};
  var BLUR_CACHE = {};

  function roundedRectPath(ctx, x, y, w, h, r) {
    var rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function drawStarSparkle(ctx, x, y, outerR, innerR, fillStyle) {
    ctx.save();
    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    for (var k = 0; k < 8; k++) {
      var angle = (k * Math.PI) / 4;
      var r = k % 2 === 0 ? outerR : innerR;
      var px = x + Math.cos(angle) * r;
      var py = y + Math.sin(angle) * r;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /* Renders normalized 120x120 coordinates [0..120, 0..120] directly onto ctx */
  function paintSymbolVector120(ctx, id) {
    var sym = getSymbolById(id) || SYMBOLS[0];
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    /* Ambient radial aura */
    var aura = ctx.createRadialGradient(60, 60, 6, 60, 60, 54);
    aura.addColorStop(0, sym.color + '78');
    aura.addColorStop(0.65, sym.color + '22');
    aura.addColorStop(1, sym.color + '00');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(60, 60, 54, 0, Math.PI * 2);
    ctx.fill();

    if (sym.id === 'seven') {
      /* Stylized arcade flames behind 777 */
      var flameG = ctx.createLinearGradient(60, 92, 60, 8);
      flameG.addColorStop(0, '#ff1e56');
      flameG.addColorStop(0.5, '#ff7b00');
      flameG.addColorStop(1, '#ffe600');
      ctx.fillStyle = flameG;
      ctx.beginPath();
      ctx.moveTo(22, 86);
      ctx.bezierCurveTo(14, 66, 20, 44, 31, 33);
      ctx.bezierCurveTo(29, 45, 36, 46, 40, 32);
      ctx.bezierCurveTo(44, 18, 53, 11, 60, 7);
      ctx.bezierCurveTo(58, 20, 66, 23, 73, 12);
      ctx.bezierCurveTo(81, 24, 86, 38, 83, 47);
      ctx.bezierCurveTo(90, 41, 95, 34, 96, 26);
      ctx.bezierCurveTo(106, 44, 105, 68, 94, 86);
      ctx.closePath();
      ctx.fill();

      var drawSingleSeven = function (tx, ty, rot, sc, mainHero) {
        ctx.save();
        ctx.translate(tx, ty);
        ctx.rotate(rot);
        ctx.scale(sc, sc);

        if (mainHero) {
          ctx.fillStyle = 'rgba(35, 4, 16, 0.65)';
          ctx.beginPath();
          ctx.moveTo(26, 27);
          ctx.lineTo(96, 27);
          ctx.lineTo(90, 48);
          ctx.lineTo(56, 108);
          ctx.lineTo(34, 108);
          ctx.lineTo(67, 48);
          ctx.lineTo(23, 48);
          ctx.closePath();
          ctx.fill();
        }

        var bodyG = ctx.createLinearGradient(25, 20, 90, 104);
        bodyG.addColorStop(0, mainHero ? '#fff3b0' : '#fda4af');
        bodyG.addColorStop(0.25, '#ff2a5f');
        bodyG.addColorStop(0.68, '#be123c');
        bodyG.addColorStop(1, '#4c0519');

        var rimG = ctx.createLinearGradient(20, 20, 96, 104);
        rimG.addColorStop(0, '#fffbeb');
        rimG.addColorStop(0.4, '#ffd700');
        rimG.addColorStop(0.75, '#d97706');
        rimG.addColorStop(1, '#fef08a');

        ctx.fillStyle = bodyG;
        ctx.strokeStyle = rimG;
        ctx.lineWidth = mainHero ? 5 : 4.2;
        ctx.beginPath();
        ctx.moveTo(26, 22);
        ctx.lineTo(96, 22);
        ctx.lineTo(90, 43);
        ctx.lineTo(56, 104);
        ctx.lineTo(34, 104);
        ctx.lineTo(67, 43);
        ctx.lineTo(23, 43);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (mainHero) {
          ctx.fillStyle = 'rgba(255,255,255,0.48)';
          ctx.beginPath();
          ctx.moveTo(30, 27);
          ctx.lineTo(89, 27);
          ctx.lineTo(86, 36);
          ctx.lineTo(28, 36);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = 'rgba(255,215,0,0.36)';
          ctx.beginPath();
          ctx.moveTo(76, 42);
          ctx.lineTo(48, 97);
          ctx.lineTo(40, 97);
          ctx.lineTo(68, 42);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      };

      drawSingleSeven(-4, 15, -0.15, 0.68, false);
      drawSingleSeven(44, 5, 0.15, 0.68, false);
      drawSingleSeven(0, 0, 0, 1, true);
      drawStarSparkle(ctx, 96, 26, 10, 3.2, '#fffbeb');
      drawStarSparkle(ctx, 21, 27, 7, 2.4, '#ffd700');

    } else if (sym.id === 'diamond') {
      /* Shadow */
      ctx.fillStyle = 'rgba(8, 47, 73, 0.55)';
      ctx.beginPath();
      ctx.moveTo(34, 26);
      ctx.lineTo(86, 26);
      ctx.lineTo(106, 50);
      ctx.lineTo(60, 107);
      ctx.lineTo(14, 50);
      ctx.closePath();
      ctx.fill();

      /* Table facet */
      var topG = ctx.createLinearGradient(34, 22, 86, 46);
      topG.addColorStop(0, '#ffffff');
      topG.addColorStop(0.55, '#bae6fd');
      topG.addColorStop(1, '#38bdf8');
      ctx.fillStyle = topG;
      ctx.beginPath();
      ctx.moveTo(34, 22);
      ctx.lineTo(86, 22);
      ctx.lineTo(76, 46);
      ctx.lineTo(44, 46);
      ctx.closePath();
      ctx.fill();

      /* Left & right upper facets */
      ctx.fillStyle = '#7dd3fc';
      ctx.beginPath();
      ctx.moveTo(34, 22);
      ctx.lineTo(44, 46);
      ctx.lineTo(14, 46);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#0ea5e9';
      ctx.beginPath();
      ctx.moveTo(86, 22);
      ctx.lineTo(106, 46);
      ctx.lineTo(76, 46);
      ctx.closePath();
      ctx.fill();

      /* Pavilion left, center, right */
      var leftG = ctx.createLinearGradient(14, 46, 60, 103);
      leftG.addColorStop(0, '#7dd3fc');
      leftG.addColorStop(1, '#0284c7');
      ctx.fillStyle = leftG;
      ctx.beginPath();
      ctx.moveTo(14, 46);
      ctx.lineTo(44, 46);
      ctx.lineTo(60, 103);
      ctx.closePath();
      ctx.fill();

      var midG = ctx.createLinearGradient(60, 46, 60, 103);
      midG.addColorStop(0, '#e0f2fe');
      midG.addColorStop(0.5, '#38bdf8');
      midG.addColorStop(1, '#0369a1');
      ctx.fillStyle = midG;
      ctx.beginPath();
      ctx.moveTo(44, 46);
      ctx.lineTo(76, 46);
      ctx.lineTo(60, 103);
      ctx.closePath();
      ctx.fill();

      var rightG = ctx.createLinearGradient(76, 46, 96, 103);
      rightG.addColorStop(0, '#38bdf8');
      rightG.addColorStop(1, '#1e3a8a');
      ctx.fillStyle = rightG;
      ctx.beginPath();
      ctx.moveTo(76, 46);
      ctx.lineTo(106, 46);
      ctx.lineTo(60, 103);
      ctx.closePath();
      ctx.fill();

      /* Inner prism gleam */
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.moveTo(44, 46);
      ctx.lineTo(60, 46);
      ctx.lineTo(60, 103);
      ctx.closePath();
      ctx.fill();

      /* Facet lines & rim */
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(34, 22);
      ctx.lineTo(86, 22);
      ctx.lineTo(106, 46);
      ctx.lineTo(60, 103);
      ctx.lineTo(14, 46);
      ctx.closePath();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(14, 46);
      ctx.lineTo(106, 46);
      ctx.moveTo(34, 22);
      ctx.lineTo(44, 46);
      ctx.lineTo(60, 103);
      ctx.lineTo(76, 46);
      ctx.lineTo(86, 22);
      ctx.stroke();

      drawStarSparkle(ctx, 28, 23, 10, 3, '#ffffff');
      drawStarSparkle(ctx, 95, 65, 7, 2.2, '#e0f2fe');

    } else if (sym.id === 'crown') {
      /* Velvet dome */
      var velG = ctx.createLinearGradient(60, 30, 60, 82);
      velG.addColorStop(0, '#fb7185');
      velG.addColorStop(0.5, '#e11d48');
      velG.addColorStop(1, '#881337');
      ctx.fillStyle = velG;
      ctx.beginPath();
      ctx.moveTo(26, 78);
      ctx.bezierCurveTo(22, 46, 42, 30, 60, 30);
      ctx.bezierCurveTo(78, 30, 98, 46, 94, 78);
      ctx.closePath();
      ctx.fill();

      /* Gold crown body */
      var goldG = ctx.createLinearGradient(16, 24, 104, 96);
      goldG.addColorStop(0, '#fef9c3');
      goldG.addColorStop(0.32, '#fbbf24');
      goldG.addColorStop(0.68, '#d97706');
      goldG.addColorStop(1, '#fde047');

      ctx.fillStyle = goldG;
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(16, 40);
      ctx.lineTo(35, 64);
      ctx.lineTo(60, 26);
      ctx.lineTo(85, 64);
      ctx.lineTo(104, 40);
      ctx.lineTo(95, 86);
      ctx.lineTo(25, 86);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      /* Left gloss sheen */
      ctx.fillStyle = 'rgba(255,255,255,0.24)';
      ctx.beginPath();
      ctx.moveTo(22, 46);
      ctx.lineTo(36, 64);
      ctx.lineTo(60, 31);
      ctx.lineTo(60, 84);
      ctx.lineTo(27, 84);
      ctx.closePath();
      ctx.fill();

      /* Base royal band */
      roundedRectPath(ctx, 23, 82, 74, 16, 5);
      ctx.fillStyle = goldG;
      ctx.fill();
      ctx.strokeStyle = '#fef9c3';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      /* Spire pearls */
      var pearls = [[16, 37, 5.5], [60, 22, 7], [104, 37, 5.5]];
      for (var p = 0; p < pearls.length; p++) {
        ctx.beginPath();
        ctx.arc(pearls[p][0], pearls[p][1], pearls[p][2], 0, Math.PI * 2);
        ctx.fillStyle = '#fffbeb';
        ctx.fill();
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      /* Center diamond ruby */
      ctx.fillStyle = '#ff2a5f';
      ctx.strokeStyle = '#fff1f2';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(60, 55);
      ctx.lineTo(68, 66);
      ctx.lineTo(60, 77);
      ctx.lineTo(52, 66);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      /* Band jewels */
      var bandGems = [[38, '#38bdf8'], [60, '#ff2a5f'], [82, '#10b981']];
      for (var g = 0; g < bandGems.length; g++) {
        ctx.beginPath();
        ctx.arc(bandGems[g][0], 90, 4.4, 0, Math.PI * 2);
        ctx.fillStyle = bandGems[g][1];
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      drawStarSparkle(ctx, 60, 13, 8, 2.5, '#ffffff');

    } else if (sym.id === 'wild') {
      /* 12-point supernova starburst */
      var starG = ctx.createLinearGradient(12, 12, 108, 108);
      starG.addColorStop(0, '#fde047');
      starG.addColorStop(0.5, '#e879f9');
      starG.addColorStop(1, '#7e22ce');
      ctx.fillStyle = starG;
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      var rays = 20;
      for (var rIdx = 0; rIdx < rays; rIdx++) {
        var ang = (rIdx * Math.PI * 2) / rays - Math.PI / 2;
        var rad = rIdx % 2 === 0 ? 54 : 28;
        var rx = 60 + Math.cos(ang) * rad;
        var ry = 60 + Math.sin(ang) * rad;
        if (rIdx === 0) ctx.moveTo(rx, ry);
        else ctx.lineTo(rx, ry);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      /* Orbital ring */
      ctx.beginPath();
      ctx.arc(60, 60, 38, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(245, 208, 254, 0.9)';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      /* Beveled neon WILD emblem */
      var plateG = ctx.createLinearGradient(60, 42, 60, 78);
      plateG.addColorStop(0, '#5b21b6');
      plateG.addColorStop(0.5, '#2e1065');
      plateG.addColorStop(1, '#6b21a8');
      roundedRectPath(ctx, 11, 42, 98, 36, 11);
      ctx.fillStyle = plateG;
      ctx.fill();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3.2;
      ctx.stroke();

      roundedRectPath(ctx, 14, 45, 92, 13, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fill();

      /* Geometric vector WILD lettering */
      ctx.fillStyle = '#fffbeb';
      /* W */
      ctx.beginPath();
      ctx.moveTo(19, 50); ctx.lineTo(24, 50); ctx.lineTo(27, 64);
      ctx.lineTo(30, 52); ctx.lineTo(34, 52); ctx.lineTo(37, 64);
      ctx.lineTo(40, 50); ctx.lineTo(45, 50); ctx.lineTo(40, 70);
      ctx.lineTo(35, 70); ctx.lineTo(32, 58); ctx.lineTo(29, 70);
      ctx.lineTo(24, 70);
      ctx.closePath();
      ctx.fill();
      /* I */
      ctx.fillRect(49, 50, 6, 20);
      /* L */
      ctx.beginPath();
      ctx.moveTo(60, 50); ctx.lineTo(66, 50); ctx.lineTo(66, 65);
      ctx.lineTo(75, 65); ctx.lineTo(75, 70); ctx.lineTo(60, 70);
      ctx.closePath();
      ctx.fill();
      /* D */
      ctx.beginPath();
      ctx.moveTo(79, 50); ctx.lineTo(89, 50);
      ctx.bezierCurveTo(96, 50, 100, 54, 100, 60);
      ctx.bezierCurveTo(100, 66, 96, 70, 89, 70);
      ctx.lineTo(79, 70);
      ctx.closePath();
      ctx.moveTo(85, 55); ctx.lineTo(85, 65); ctx.lineTo(88.5, 65);
      ctx.bezierCurveTo(92, 65, 94, 63, 94, 60);
      ctx.bezierCurveTo(94, 57, 92, 55, 88.5, 55);
      ctx.closePath();
      ctx.fill('evenodd');

    } else if (sym.id === 'bell') {
      /* Acoustic chime arcs */
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.82)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(30, 62, 18, Math.PI * 0.72, Math.PI * 1.28);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(90, 62, 18, -Math.PI * 0.28, Math.PI * 0.28);
      ctx.stroke();

      ctx.save();
      ctx.translate(60, 58);
      ctx.rotate(-0.12);
      ctx.translate(-60, -58);

      /* Top loop */
      ctx.beginPath();
      ctx.arc(60, 20, 7.5, 0, Math.PI * 2);
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 4.2;
      ctx.stroke();

      /* Clapper */
      ctx.beginPath();
      ctx.arc(60, 94, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#d97706';
      ctx.fill();
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      var bellG = ctx.createLinearGradient(22, 30, 98, 84);
      bellG.addColorStop(0, '#b45309');
      bellG.addColorStop(0.28, '#fbbf24');
      bellG.addColorStop(0.48, '#fffbeb');
      bellG.addColorStop(0.72, '#f59e0b');
      bellG.addColorStop(1, '#92400e');

      ctx.fillStyle = bellG;
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(60, 24);
      ctx.bezierCurveTo(40, 24, 33, 38, 31, 60);
      ctx.bezierCurveTo(29, 73, 22, 81, 19, 85);
      ctx.lineTo(101, 85);
      ctx.bezierCurveTo(98, 81, 91, 73, 89, 60);
      ctx.bezierCurveTo(87, 38, 80, 24, 60, 24);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      roundedRectPath(ctx, 17, 82, 86, 9, 4.5);
      ctx.fillStyle = bellG;
      ctx.fill();
      ctx.strokeStyle = '#fffbeb';
      ctx.lineWidth = 2;
      ctx.stroke();

      /* Specular strip */
      ctx.fillStyle = 'rgba(255,255,255,0.46)';
      ctx.beginPath();
      ctx.moveTo(52, 30);
      ctx.bezierCurveTo(46, 38, 43, 53, 41, 77);
      ctx.lineTo(49, 77);
      ctx.bezierCurveTo(50, 54, 53, 38, 57, 30);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
      drawStarSparkle(ctx, 92, 27, 8, 2.5, '#fffbeb');

    } else if (sym.id === 'clover') {
      /* Curved stem */
      ctx.beginPath();
      ctx.moveTo(60, 62);
      ctx.bezierCurveTo(61, 80, 68, 94, 80, 105);
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 6.5;
      ctx.stroke();
      ctx.strokeStyle = '#a7f3d0';
      ctx.lineWidth = 2;
      ctx.stroke();

      var leafG = ctx.createLinearGradient(22, 18, 96, 96);
      leafG.addColorStop(0, '#6ee7b7');
      leafG.addColorStop(0.48, '#10b981');
      leafG.addColorStop(1, '#065f46');

      for (var lf = 0; lf < 4; lf++) {
        ctx.save();
        ctx.translate(60, 56);
        ctx.rotate((lf * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-12, -18, -26, -38, -12, -42);
        ctx.bezierCurveTo(-4, -44, 0, -36, 0, -31);
        ctx.bezierCurveTo(0, -36, 4, -44, 12, -42);
        ctx.bezierCurveTo(26, -38, 12, -18, 0, 0);
        ctx.closePath();
        ctx.fillStyle = leafG;
        ctx.fill();
        ctx.strokeStyle = '#a7f3d0';
        ctx.lineWidth = 2.3;
        ctx.stroke();

        ctx.strokeStyle = 'rgba(209, 250, 229, 0.72)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(0, -6);
        ctx.lineTo(0, -28);
        ctx.stroke();

        ctx.fillStyle = 'rgba(255,255,255,0.36)';
        ctx.beginPath();
        ctx.ellipse(-9, -31, 4.5, 2.5, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      /* Golden dew center */
      ctx.beginPath();
      ctx.arc(60, 56, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd700';
      ctx.fill();
      ctx.strokeStyle = '#fffbeb';
      ctx.lineWidth = 2.2;
      ctx.stroke();

    } else if (sym.id === 'watermelon') {
      ctx.save();
      ctx.translate(60, 60);
      ctx.rotate(-0.24);
      ctx.translate(-60, -60);

      var rindG = ctx.createLinearGradient(12, 46, 108, 96);
      rindG.addColorStop(0, '#4ade80');
      rindG.addColorStop(0.55, '#16a34a');
      rindG.addColorStop(1, '#065f46');

      ctx.beginPath();
      ctx.arc(60, 46, 48, 0, Math.PI, false);
      ctx.closePath();
      ctx.fillStyle = rindG;
      ctx.fill();
      ctx.strokeStyle = '#86efac';
      ctx.lineWidth = 2.8;
      ctx.stroke();

      /* White-mint inner pith */
      ctx.beginPath();
      ctx.arc(60, 46, 41, 0, Math.PI, false);
      ctx.closePath();
      ctx.fillStyle = '#dcfce7';
      ctx.fill();

      /* Crimson neon flesh */
      var fleshG = ctx.createLinearGradient(60, 46, 60, 84);
      fleshG.addColorStop(0, '#fda4af');
      fleshG.addColorStop(0.38, '#f43f5e');
      fleshG.addColorStop(1, '#be123c');
      ctx.beginPath();
      ctx.arc(60, 46, 36, 0, Math.PI, false);
      ctx.closePath();
      ctx.fillStyle = fleshG;
      ctx.fill();

      /* Wet gloss bar */
      ctx.fillStyle = 'rgba(255,255,255,0.32)';
      ctx.fillRect(28, 48, 64, 5);

      /* Seeds */
      var seeds = [[43, 60, 0.3], [60, 66, 0], [77, 60, -0.3], [51, 74, 0.15], [69, 74, -0.15]];
      ctx.fillStyle = '#1e1b4b';
      for (var sd = 0; sd < seeds.length; sd++) {
        ctx.save();
        ctx.translate(seeds[sd][0], seeds[sd][1]);
        ctx.rotate(seeds[sd][2]);
        ctx.beginPath();
        ctx.ellipse(0, 0, 2.6, 4.4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      drawStarSparkle(ctx, 92, 30, 7.5, 2.4, '#bbf7d0');

    } else {
      /* Electric Cherries */
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(38, 66);
      ctx.bezierCurveTo(38, 42, 50, 26, 64, 16);
      ctx.stroke();

      ctx.strokeStyle = '#22c55e';
      ctx.beginPath();
      ctx.moveTo(80, 72);
      ctx.bezierCurveTo(82, 48, 74, 30, 64, 16);
      ctx.stroke();

      /* Leaf */
      var chrLeafG = ctx.createLinearGradient(64, 14, 102, 32);
      chrLeafG.addColorStop(0, '#86efac');
      chrLeafG.addColorStop(1, '#15803d');
      ctx.fillStyle = chrLeafG;
      ctx.strokeStyle = '#bbf7d0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(64, 16);
      ctx.bezierCurveTo(78, 10, 98, 16, 102, 30);
      ctx.bezierCurveTo(86, 36, 72, 30, 64, 16);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      var drawCherryBerry = function (bx, by, br) {
        var bG = ctx.createRadialGradient(bx - br * 0.32, by - br * 0.32, br * 0.1, bx, by, br);
        bG.addColorStop(0, '#fecaca');
        bG.addColorStop(0.28, '#ef4444');
        bG.addColorStop(0.76, '#b91c1c');
        bG.addColorStop(1, '#450a0a');
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fillStyle = bG;
        ctx.fill();
        ctx.strokeStyle = '#fecaca';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        /* Gloss arc */
        ctx.beginPath();
        ctx.arc(bx - br * 0.12, by - br * 0.12, br * 0.58, Math.PI * 1.1, Math.PI * 1.58);
        ctx.strokeStyle = 'rgba(255,255,255,0.86)';
        ctx.lineWidth = 3.6;
        ctx.stroke();
      };

      drawCherryBerry(80, 80, 22);
      drawCherryBerry(40, 76, 24);

      /* Tiny electric bolt between stems */
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.moveTo(58, 43);
      ctx.lineTo(53, 53);
      ctx.lineTo(60, 53);
      ctx.lineTo(55, 63);
      ctx.lineTo(66, 51);
      ctx.lineTo(59, 51);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  function getCachedSprite(id, pxSize) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    var bucket = Math.max(32, Math.min(384, Math.round(pxSize / 8) * 8));
    var key = id + '@' + bucket;
    if (SPRITE_CACHE[key]) return SPRITE_CACHE[key];

    var off = document.createElement('canvas');
    off.width = bucket;
    off.height = bucket;
    var octx = off.getContext && off.getContext('2d');
    if (!octx) return null;

    var scale = bucket / 120;
    octx.save();
    octx.scale(scale, scale);
    paintSymbolVector120(octx, id);
    octx.restore();

    SPRITE_CACHE[key] = off;
    return off;
  }

  function getCachedBlurSprite(id, pxSize) {
    var base = getCachedSprite(id, pxSize);
    if (!base) return null;
    var bw = base.width;
    var bh = Math.round(base.height * 1.9);
    var key = id + '@blur@' + bw;
    if (BLUR_CACHE[key]) return BLUR_CACHE[key];

    var off = document.createElement('canvas');
    off.width = bw;
    off.height = bh;
    var octx = off.getContext && off.getContext('2d');
    if (!octx) return null;

    var sym = getSymbolById(id) || SYMBOLS[0];
    /* Vertical neon streak core */
    var streak = octx.createLinearGradient(bw * 0.5, 0, bw * 0.5, bh);
    streak.addColorStop(0, sym.color + '00');
    streak.addColorStop(0.22, sym.color + '66');
    streak.addColorStop(0.5, sym.accent + 'aa');
    streak.addColorStop(0.78, sym.color + '66');
    streak.addColorStop(1, sym.color + '00');
    octx.fillStyle = streak;
    octx.fillRect(bw * 0.16, 0, bw * 0.68, bh);

    /* Multi-tap vertical motion blur stamps */
    var taps = [-0.36, -0.22, -0.1, 0, 0.1, 0.22, 0.36];
    var weights = [0.14, 0.22, 0.34, 0.5, 0.34, 0.22, 0.14];
    var centerOffset = (bh - bw) * 0.5;
    for (var t = 0; t < taps.length; t++) {
      octx.globalAlpha = weights[t];
      octx.drawImage(base, 0, centerOffset + taps[t] * bw * 0.9);
    }

    BLUR_CACHE[key] = off;
    return off;
  }

  function drawSymbolToCanvas(ctx, id, cx, cy, size, opts) {
    if (!ctx || size <= 0) return;
    var options = opts || {};
    var sym = getSymbolById(id) || SYMBOLS[0];
    var blur = Number(options.blur) || 0;
    var highlight = options.highlight;
    var dim = options.dim;
    var alpha = options.alpha !== undefined ? Number(options.alpha) : 1;
    var now = options.time !== undefined ? Number(options.time) : (typeof performance !== 'undefined' ? performance.now() : 0);

    var dprScale = 1;
    if (ctx.getTransform) {
      var tr = ctx.getTransform();
      if (tr && tr.a) dprScale = Math.abs(tr.a);
    }
    var targetPx = size * dprScale;

    ctx.save();
    if (dim) {
      var dimFactor = typeof dim === 'number' ? Math.max(0.15, 1 - dim) : 0.45;
      alpha *= dimFactor;
    }
    ctx.globalAlpha *= Math.max(0, Math.min(1, alpha));

    var pulseScale = 1;
    if (highlight) {
      var hAmt = typeof highlight === 'number' ? highlight : 1;
      var wave = 0.5 + 0.5 * Math.sin(now * 0.0085);
      pulseScale = 1 + 0.09 * hAmt * (0.45 + 0.55 * wave);

      /* Radiant neon halo & aura rings behind highlighted winning symbol */
      var haloR = size * (0.56 + 0.06 * wave);
      var haloColor = options.haloColor || sym.accent || sym.color;
      var haloGrad = ctx.createRadialGradient(cx, cy, size * 0.12, cx, cy, haloR * 1.22);
      haloGrad.addColorStop(0, haloColor + 'aa');
      haloGrad.addColorStop(0.55, sym.color + '66');
      haloGrad.addColorStop(1, sym.color + '00');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR * 1.22, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = haloColor;
      ctx.lineWidth = Math.max(2, size * 0.032);
      ctx.beginPath();
      ctx.arc(cx, cy, haloR * 0.92, 0, Math.PI * 2);
      ctx.stroke();
    }

    var drawSize = size * pulseScale;

    if (blur > 0.04) {
      var blurAmt = Math.min(1, blur);
      var blurSprite = getCachedBlurSprite(sym.id, targetPx);
      var crispSprite = getCachedSprite(sym.id, targetPx);

      if (blurSprite && crispSprite) {
        var streakH = drawSize * (1.15 + 0.85 * blurAmt);
        ctx.save();
        ctx.globalAlpha *= Math.min(1, 0.45 + 0.55 * blurAmt);
        ctx.drawImage(blurSprite, cx - drawSize * 0.5, cy - streakH * 0.5, drawSize, streakH);
        ctx.restore();

        if (blurAmt < 0.82) {
          ctx.save();
          ctx.globalAlpha *= (1 - blurAmt * 0.85);
          ctx.drawImage(crispSprite, cx - drawSize * 0.5, cy - drawSize * 0.5, drawSize, drawSize);
          ctx.restore();
        }
      } else {
        /* Fallback direct vector motion streak (e.g. non-DOM mock canvas) */
        var sFactor = drawSize / 120;
        ctx.save();
        ctx.translate(cx - drawSize * 0.5, cy - drawSize * 0.5);
        ctx.scale(sFactor, sFactor * (1 + 0.45 * blurAmt));
        paintSymbolVector120(ctx, sym.id);
        ctx.restore();
      }
    } else {
      var sprite = getCachedSprite(sym.id, targetPx);
      if (sprite) {
        ctx.drawImage(sprite, cx - drawSize * 0.5, cy - drawSize * 0.5, drawSize, drawSize);
      } else {
        var directScale = drawSize / 120;
        ctx.save();
        ctx.translate(cx - drawSize * 0.5, cy - drawSize * 0.5);
        ctx.scale(directScale, directScale);
        paintSymbolVector120(ctx, sym.id);
        ctx.restore();
      }
    }

    ctx.restore();
  }

  /* ------------------------------------------------------------------------
   * 5-Payline Arcade Win Evaluator
   * ------------------------------------------------------------------------ */

  function evaluatePayline(grid, payline) {
    var rows = payline.rows;
    var s0 = grid[0][rows[0]];
    var s1 = grid[1][rows[1]];
    var s2 = grid[2][rows[2]];

    /* 1. Check 3-of-a-kind (with 'wild' substituting for any symbol) */
    if (s0 === 'wild' && s1 === 'wild' && s2 === 'wild') {
      return {
        paylineId: payline.id,
        name: payline.name,
        rows: rows.slice(),
        symbolId: 'wild',
        tier: 5,
        color: payline.color,
        isFullLine: true
      };
    }

    var baseId = null;
    var trio = [s0, s1, s2];
    for (var i = 0; i < 3; i++) {
      if (trio[i] !== 'wild') {
        baseId = trio[i];
        break;
      }
    }

    if (baseId && getSymbolById(baseId)) {
      var allMatch =
        (s0 === baseId || s0 === 'wild') &&
        (s1 === baseId || s1 === 'wild') &&
        (s2 === baseId || s2 === 'wild');
      if (allMatch) {
        var baseSym = getSymbolById(baseId);
        var fullTier = baseId === 'seven' ? 5 : baseSym.tier;
        return {
          paylineId: payline.id,
          name: payline.name,
          rows: rows.slice(),
          symbolId: baseId,
          tier: fullTier,
          color: payline.color,
          isFullLine: true
        };
      }
    }

    /* 2. Check partial 2-column spark match on 'seven' or 'cherry' (with 'wild' allowed) */
    var sparkCandidates = ['seven', 'cherry'];
    for (var c = 0; c < sparkCandidates.length; c++) {
      var target = sparkCandidates[c];
      var col0Ok = s0 === target || s0 === 'wild';
      var col1Ok = s1 === target || s1 === 'wild';
      var hasTarget = s0 === target || s1 === target;
      if (col0Ok && col1Ok && hasTarget) {
        return {
          paylineId: payline.id,
          name: payline.name,
          rows: rows.slice(),
          symbolId: target,
          tier: 1,
          color: payline.color,
          isFullLine: false
        };
      }
    }

    return null;
  }

  function evaluateGrid(grid) {
    if (!Array.isArray(grid) || grid.length < 3) {
      return {
        isWin: false,
        tier: 0,
        title: '',
        subtitle: '',
        winningLines: [],
        winningCells: [],
        matchedSymbols: [],
        feverGain: FEVER_GAINS[0]
      };
    }

    var winningLines = [];
    var cellSeen = {};
    var winningCells = [];
    var symbolSeen = {};
    var matchedSymbols = [];
    var fullLineCount = 0;
    var hasJackpotLine = false;

    for (var i = 0; i < PAYLINES.length; i++) {
      var res = evaluatePayline(grid, PAYLINES[i]);
      if (res) {
        winningLines.push(res);
        if (res.isFullLine) {
          fullLineCount++;
          if (res.symbolId === 'seven' || res.symbolId === 'wild') {
            hasJackpotLine = true;
          }
        }
        var maxCols = res.isFullLine ? 3 : 2;
        for (var col = 0; col < maxCols; col++) {
          var row = res.rows[col];
          var cKey = col + ':' + row;
          if (!cellSeen[cKey]) {
            cellSeen[cKey] = true;
            winningCells.push({ col: col, row: row });
          }
        }
        if (!symbolSeen[res.symbolId]) {
          symbolSeen[res.symbolId] = true;
          matchedSymbols.push(res.symbolId);
        }
      }
    }

    if (winningLines.length === 0) {
      return {
        isWin: false,
        tier: 0,
        title: '',
        subtitle: '',
        winningLines: [],
        winningCells: [],
        matchedSymbols: [],
        feverGain: FEVER_GAINS[0]
      };
    }

    var tier = 0;
    for (var w = 0; w < winningLines.length; w++) {
      if (winningLines[w].tier > tier) {
        tier = winningLines[w].tier;
      }
    }

    if (fullLineCount >= 3) {
      tier = Math.min(5, tier + 2);
    } else if (fullLineCount === 2) {
      tier = Math.min(5, tier + 1);
    }
    if (hasJackpotLine) {
      tier = 5;
    }

    var title = TIER_TITLES[tier] || TIER_TITLES[1];
    var parts = [];
    for (var p = 0; p < winningLines.length; p++) {
      var wl = winningLines[p];
      var symObj = getSymbolById(wl.symbolId);
      var countPrefix = wl.isFullLine ? '3× ' : '2× ';
      parts.push(countPrefix + (symObj ? symObj.name : wl.symbolId) + ' (' + wl.name + ')');
    }
    var subtitle = parts.slice(0, 3).join(' · ');
    if (parts.length > 3) {
      subtitle += ' +' + (parts.length - 3) + ' Linien';
    }

    return {
      isWin: true,
      tier: tier,
      title: title,
      subtitle: subtitle,
      winningLines: winningLines,
      winningCells: winningCells,
      matchedSymbols: matchedSymbols,
      feverGain: FEVER_GAINS[tier] || FEVER_GAINS[1]
    };
  }

  /* ------------------------------------------------------------------------
   * Near-Miss Detector & Arcade-Generous Outcome Generator
   * ------------------------------------------------------------------------ */

  function computeIsNearMiss(grid) {
    for (var i = 0; i < PAYLINES.length; i++) {
      var rows = PAYLINES[i].rows;
      var sym0 = getSymbolById(grid[0][rows[0]]);
      var sym1 = getSymbolById(grid[1][rows[1]]);
      if (!sym0 || !sym1) continue;
      if (sym0.isWild && sym1.isWild) return true;
      if (sym0.isWild && sym1.tier >= 3) return true;
      if (sym1.isWild && sym0.tier >= 3) return true;
      if (sym0.id === sym1.id && sym0.tier >= 3) return true;
    }
    return false;
  }

  function pickWeightedSymbolId(feverMode) {
    var total = 0;
    for (var i = 0; i < SYMBOLS.length; i++) {
      total += feverMode ? SYMBOLS[i].feverWeight : SYMBOLS[i].weight;
    }
    var roll = Math.random() * total;
    var acc = 0;
    for (var j = 0; j < SYMBOLS.length; j++) {
      acc += feverMode ? SYMBOLS[j].feverWeight : SYMBOLS[j].weight;
      if (roll < acc) return SYMBOLS[j].id;
    }
    return SYMBOLS[SYMBOLS.length - 1].id;
  }

  function randomGrid(feverMode) {
    var g = [[], [], []];
    for (var col = 0; col < 3; col++) {
      for (var row = 0; row < 3; row++) {
        g[col][row] = pickWeightedSymbolId(feverMode);
      }
    }
    return g;
  }

  /* Guaranteed non-winning base grid from distinct low/mid non-wild symbols */
  function createCleanNonWinningGrid() {
    /* Carefully arranged so NO payline matches 3-of-a-kind AND col0/col1 never match cherry or seven */
    var templates = [
      [
        ['clover', 'watermelon', 'bell'],
        ['watermelon', 'bell', 'clover'],
        ['cherry', 'clover', 'watermelon']
      ],
      [
        ['bell', 'clover', 'watermelon'],
        ['clover', 'watermelon', 'cherry'],
        ['watermelon', 'cherry', 'bell']
      ],
      [
        ['watermelon', 'bell', 'cherry'],
        ['clover', 'watermelon', 'bell'],
        ['bell', 'cherry', 'clover']
      ]
    ];
    var pick = templates[Math.floor(Math.random() * templates.length)];
    return [pick[0].slice(), pick[1].slice(), pick[2].slice()];
  }

  function craftForcedNearMissGrid() {
    var g = createCleanNonWinningGrid();
    /* Col 0 & Col 1 land 'seven' on center row 1; Col 2 lands 'seven' visibly on row 0 or 2 */
    g[0][1] = 'seven';
    g[1][1] = 'seven';
    var offRow = Math.random() < 0.5 ? 0 : 2;
    var otherRow = offRow === 0 ? 2 : 0;
    g[2][offRow] = 'seven';
    g[2][1] = 'bell';
    g[2][otherRow] = 'diamond';
    /* Ensure diagonals [0,1,2] and [2,1,0] cannot accidentally complete 3 sevens */
    g[0][0] = 'crown';
    g[0][2] = 'clover';
    g[1][0] = 'watermelon';
    g[1][2] = 'diamond';
    return g;
  }

  function craftForcedTierGrid(targetTier) {
    var payline = PAYLINES[Math.floor(Math.random() * PAYLINES.length)];

    /* Try randomized organic grids with target line injected first */
    for (var attempt = 0; attempt < 80; attempt++) {
      var g = createCleanNonWinningGrid();
      var p = attempt < 40 ? payline : PAYLINES[attempt % PAYLINES.length];

      if (targetTier === 1) {
        if (attempt % 2 === 0) {
          g[0][p.rows[0]] = 'cherry';
          g[1][p.rows[1]] = 'cherry';
          g[2][p.rows[2]] = 'cherry';
        } else {
          g[0][p.rows[0]] = 'cherry';
          g[1][p.rows[1]] = 'cherry';
          g[2][p.rows[2]] = 'bell';
        }
      } else if (targetTier === 2) {
        var t2Sym = attempt % 2 === 0 ? 'clover' : 'watermelon';
        g[0][p.rows[0]] = t2Sym;
        g[1][p.rows[1]] = t2Sym;
        g[2][p.rows[2]] = t2Sym;
      } else if (targetTier === 3) {
        g[0][p.rows[0]] = 'bell';
        g[1][p.rows[1]] = attempt % 3 === 0 ? 'wild' : 'bell';
        g[2][p.rows[2]] = 'bell';
      } else if (targetTier === 4) {
        var t4Sym = attempt % 2 === 0 ? 'diamond' : 'crown';
        g[0][p.rows[0]] = t4Sym;
        g[1][p.rows[1]] = attempt % 4 === 0 ? 'wild' : t4Sym;
        g[2][p.rows[2]] = t4Sym;
      } else if (targetTier === 5) {
        /* Always feature blazing 777 across center (or multi-line 777) */
        g[0][1] = 'seven';
        g[1][1] = 'seven';
        g[2][1] = 'seven';
        if (attempt % 3 === 0) {
          g[0][0] = 'diamond';
          g[1][0] = 'crown';
          g[2][0] = 'wild';
        }
      }

      if (evaluateGrid(g).tier === targetTier) {
        return g;
      }
    }

    /* Deterministic exact fallback per tier */
    var fallback = [
      ['clover', 'watermelon', 'bell'],
      ['watermelon', 'bell', 'clover'],
      ['cherry', 'clover', 'watermelon']
    ];
    if (targetTier === 1) {
      fallback[0][1] = 'cherry';
      fallback[1][1] = 'cherry';
      fallback[2][1] = 'cherry';
    } else if (targetTier === 2) {
      fallback[0][1] = 'clover';
      fallback[1][1] = 'clover';
      fallback[2][1] = 'clover';
    } else if (targetTier === 3) {
      fallback[0][1] = 'bell';
      fallback[1][1] = 'bell';
      fallback[2][1] = 'bell';
    } else if (targetTier === 4) {
      fallback[0][1] = 'diamond';
      fallback[1][1] = 'diamond';
      fallback[2][1] = 'diamond';
    } else {
      fallback[0][1] = 'seven';
      fallback[1][1] = 'seven';
      fallback[2][1] = 'seven';
    }
    return fallback;
  }

  function generateOutcome(opts) {
    var options = opts || {};
    var feverMode = Boolean(options.feverMode);
    var forcedNearMiss = Boolean(options.forcedNearMiss);
    var hasForcedTier =
      options.forcedTier !== null &&
      options.forcedTier !== undefined &&
      options.forcedTier !== '' &&
      !Number.isNaN(Number(options.forcedTier));

    if (forcedNearMiss) {
      var nmGrid = craftForcedNearMissGrid();
      return {
        grid: nmGrid,
        isNearMiss: computeIsNearMiss(nmGrid)
      };
    }

    if (hasForcedTier) {
      var tierNum = Math.max(1, Math.min(5, Math.round(Number(options.forcedTier))));
      var forcedGrid = craftForcedTierGrid(tierNum);
      return {
        grid: forcedGrid,
        isNearMiss: computeIsNearMiss(forcedGrid)
      };
    }

    /* Natural arcade-generous spin: ~45% win rate normally, ~78% in Fever Overdrive */
    var targetWinRate = feverMode ? 0.78 : 0.45;
    var wantWin = Math.random() < targetWinRate;
    var candidate = null;

    for (var tries = 0; tries < 36; tries++) {
      var g = randomGrid(feverMode);
      var ev = evaluateGrid(g);
      if (ev.isWin === wantWin) {
        candidate = g;
        break;
      }
    }

    if (!candidate) {
      if (wantWin) {
        var tierRoll = Math.random();
        var naturalTier = feverMode
          ? (tierRoll < 0.14 ? 5 : tierRoll < 0.34 ? 4 : tierRoll < 0.62 ? 3 : 2)
          : (tierRoll < 0.04 ? 5 : tierRoll < 0.14 ? 4 : tierRoll < 0.32 ? 3 : tierRoll < 0.64 ? 2 : 1);
        candidate = craftForcedTierGrid(naturalTier);
      } else {
        /* Add occasional thrilling natural near-miss on non-winning spins */
        if (Math.random() < 0.22) {
          candidate = createCleanNonWinningGrid();
          var teaseSym = Math.random() < 0.5 ? 'diamond' : 'crown';
          candidate[0][1] = teaseSym;
          candidate[1][1] = teaseSym;
          candidate[2][0] = teaseSym;
        } else {
          candidate = createCleanNonWinningGrid();
        }
      }
    }

    return {
      grid: candidate,
      isNearMiss: computeIsNearMiss(candidate)
    };
  }

  return {
    SYMBOLS: SYMBOLS,
    PAYLINES: PAYLINES,
    TIER_TITLES: TIER_TITLES,
    getSymbolById: getSymbolById,
    renderSymbolSVG: renderSymbolSVG,
    drawSymbolToCanvas: drawSymbolToCanvas,
    evaluateGrid: evaluateGrid,
    generateOutcome: generateOutcome
  };
});
