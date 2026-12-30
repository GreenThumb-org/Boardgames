/* Echo Chess – Gestochen scharfe SVG-Schachfiguren (Staunton-inspiriert) */
(function (global) {
  'use strict';

  const PIECE_NAMES = {
    K: 'König',
    Q: 'Dame',
    R: 'Turm',
    B: 'Läufer',
    N: 'Springer',
    P: 'Bauer'
  };

  function getPieceSvg(color, type, isEcho) {
    const isWhite = color === 'w';
    const fill = isEcho
      ? (isWhite ? '#fbbf24' : '#38bdf8')
      : (isWhite ? '#f8f5ee' : '#1b2029');
    const stroke = isEcho
      ? (isWhite ? '#fef3c7' : '#bae6fd')
      : (isWhite ? '#1b2029' : '#d8dee9');
    const detail = isEcho
      ? (isWhite ? '#fffbeb' : '#e0f2fe')
      : (isWhite ? '#334155' : '#94a3b8');

    let body = '';
    switch (type) {
      case 'P':
        body = `
          <circle cx="22.5" cy="13.5" r="5" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
          <path d="M17.5 19.5c2 2.2 8 2.2 10 0-1.2 4.5-1.2 8.5 2.5 12.5H15c3.7-4 3.7-8 2.5-12.5z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
          <rect x="12" y="32" width="21" height="4.5" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
        `;
        break;
      case 'R':
        body = `
          <path d="M12 10h5v4h3.5v-4h4v4H28v-4h5v7.5l-3 2.5v11l3 2.5v3H12v-3l3-2.5V20l-3-2.5z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
          <line x1="15" y1="20" x2="30" y2="20" stroke="${detail}" stroke-width="1.4"/>
          <line x1="15" y1="31" x2="30" y2="31" stroke="${detail}" stroke-width="1.4"/>
        `;
        break;
      case 'N':
        body = `
          <path d="M14 36.5h18v-3l-2.5-2.5c2-4 3-9.5 1.5-14.5-1-3.5-4-6-8-6.5l-2.5-3.5-1.5 3.5c-2.5.8-4.5 2.8-5.5 5.5l-2.5 3.8c-.6 1 .2 2.2 1.3 2.2l4.2-.6c1-.1 1.8.8 1.5 1.8-.9 3-2.6 6-5.5 8.8l1.5 5.5z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
          <circle cx="18.5" cy="15.5" r="1.2" fill="${detail}"/>
          <path d="M23.5 12.5c3 1.5 4.8 4.8 4.5 9.5" fill="none" stroke="${detail}" stroke-width="1.4" stroke-linecap="round"/>
        `;
        break;
      case 'B':
        body = `
          <circle cx="22.5" cy="8.5" r="2.3" fill="${fill}" stroke="${stroke}" stroke-width="1.7"/>
          <path d="M22.5 11.5c-5.2 3.2-7.5 8-5.5 14.5l-2 4.5h15l-2-4.5c2-6.5-.3-11.3-5.5-14.5z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
          <line x1="19.5" y1="19" x2="25.5" y2="19" stroke="${detail}" stroke-width="1.5" stroke-linecap="round"/>
          <line x1="22.5" y1="16" x2="22.5" y2="22" stroke="${detail}" stroke-width="1.5" stroke-linecap="round"/>
          <path d="M12.5 36.5c3.2-2.2 6.5-2.8 10-2.8s6.8.6 10 2.8l-1.5-5.5H14z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
        `;
        break;
      case 'Q':
        body = `
          <circle cx="9.5" cy="14" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
          <circle cx="16" cy="10.5" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
          <circle cx="22.5" cy="9" r="2.2" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
          <circle cx="29" cy="10.5" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
          <circle cx="35.5" cy="14" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
          <path d="M10.5 16.5l4.5 14h15l4.5-14-6 6-3-10-3 10-3-10-3 10z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
          <path d="M13 30.5h19l1.2 5.8H11.8z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
          <line x1="14.5" y1="33.5" x2="30.5" y2="33.5" stroke="${detail}" stroke-width="1.3"/>
        `;
        break;
      case 'K':
        body = `
          <line x1="22.5" y1="5.5" x2="22.5" y2="12.5" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>
          <line x1="19" y1="8.5" x2="26" y2="8.5" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>
          <path d="M22.5 13c-3.5-2.2-10-1.5-10.5 5.2-.3 4.2 2.4 7.8 4.8 11.3h11.4c2.4-3.5 5.1-7.1 4.8-11.3-.5-6.7-7-7.4-10.5-5.2z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
          <line x1="22.5" y1="13" x2="22.5" y2="29.5" stroke="${detail}" stroke-width="1.4"/>
          <rect x="12.5" y="29.5" width="20" height="6.8" rx="2.2" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
          <line x1="14.5" y1="33" x2="30.5" y2="33" stroke="${detail}" stroke-width="1.3"/>
        `;
        break;
      default:
        break;
    }

    const cls = isEcho ? 'piece-svg echo-svg' : 'piece-svg';
    return `<svg class="${cls}" viewBox="0 0 45 45" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  global.EchoPieces = {
    PIECE_NAMES,
    getPieceSvg
  };
})(window);
