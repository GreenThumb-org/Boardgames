/* GreenThumbGames – Shared Menu & Invite-Link Helpers
 * Used by games with custom lobbies so [Code kopieren], [Link kopieren],
 * and ?code=XXXXX URL auto-fill behave identically across all 17 games.
 */
(function (global) {
  'use strict';

  function copyText(text, btn, doneLabel) {
    if (!text) return;
    const label = doneLabel || 'Kopiert!';
    const flash = () => {
      if (!btn) return;
      const old = btn.dataset.origLabel || btn.textContent;
      btn.dataset.origLabel = old;
      btn.textContent = label;
      clearTimeout(btn._gtCopyTimer);
      btn._gtCopyTimer = setTimeout(() => { btn.textContent = old; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(flash, () => window.prompt('Zum Kopieren:', text));
    } else {
      window.prompt('Zum Kopieren:', text);
    }
  }

  function inviteUrl(code) {
    const clean = String(code || '').trim().toUpperCase();
    return location.origin + location.pathname + '?code=' + encodeURIComponent(clean);
  }

  function bindCopyLink(btnOrId, getCode) {
    const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
    if (!btn) return;
    btn.addEventListener('click', () => {
      const code = typeof getCode === 'function' ? getCode() : '';
      const clean = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (!clean || clean === '-----') return;
      copyText(inviteUrl(clean), btn, 'Link kopiert!');
    });
  }

  function readUrlCode() {
    const raw = new URLSearchParams(location.search).get('code');
    if (!raw) return '';
    return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  }

  function prefillCodeFromUrl(inputOrId, onFound) {
    const code = readUrlCode();
    if (!code) return '';
    const el = typeof inputOrId === 'string' ? document.getElementById(inputOrId) : inputOrId;
    if (el) {
      el.value = code;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (typeof onFound === 'function') onFound(code);
    return code;
  }

  global.GTMenu = { copyText, inviteUrl, bindCopyLink, readUrlCode, prefillCodeFromUrl };
})(window);
