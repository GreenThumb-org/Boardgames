// Flottenkampf – Pure Rejoin & Roster Slot Management (Zero DOM deps, unit-testable)
// Allows disconnected players (by persistent client token or disconnected name) to rejoin
// their exact seat/team/fleet even while a match is actively running.

import { MAX_PLAYERS } from './engine.js';

/**
 * Resolves an incoming guest `hello` against the host's `roster`.
 * Returns:
 * - `{ action: 'rejoin', entry }` — matched existing seat (re-bound to `peerId`, `connected = true`)
 * - `{ action: 'join', entry }`   — brand-new player added to lobby
 * - `{ action: 'reject', reason }` — cannot join (match running for unknown player or room full)
 */
export function resolveGuestHello(roster, { peerId, token, name }, matchRunning) {
  const cleanName = String(name || '').trim().slice(0, 14);
  const cleanToken = typeof token === 'string' && token.trim() ? token.trim() : null;

  // 1. Exact peerId already in roster
  let existing = roster.find((r) => r.peerId === peerId);
  if (existing) {
    existing.connected = true;
    return { action: 'rejoin', entry: existing };
  }

  // 2. Persistent client token matches a guest seat (works even mid-match!)
  if (cleanToken) {
    existing = roster.find((r) => r.seat !== 0 && r.token && r.token === cleanToken);
    if (existing) {
      existing.peerId = peerId;
      existing.connected = true;
      if (cleanName) existing.name = cleanName;
      return { action: 'rejoin', entry: existing };
    }
  }

  // 3. Disconnected guest slot with matching name (case-insensitive) — allows rejoin from another tab/reload
  if (cleanName) {
    const low = cleanName.toLowerCase();
    existing = roster.find((r) => r.seat !== 0 && !r.connected && r.name.toLowerCase() === low);
    if (existing) {
      existing.peerId = peerId;
      existing.connected = true;
      if (cleanToken) existing.token = cleanToken;
      return { action: 'rejoin', entry: existing };
    }
  }

  // 4. Stranger trying to join
  if (matchRunning) {
    return { action: 'reject', reason: 'Spiel läuft bereits. Nutze deinen alten Namen/Browser zum Rejoinen.' };
  }
  if (roster.length >= MAX_PLAYERS) {
    return { action: 'reject', reason: 'Raum ist voll (max. 4).' };
  }

  const seat = roster.length;
  const t0 = roster.filter((r) => (r.team === 0 || r.team === 1 ? r.team : r.seat % 2) === 0).length;
  const t1 = roster.length - t0;
  const entry = {
    peerId,
    token: cleanToken,
    name: cleanName || `Kapitän ${seat + 1}`,
    seat,
    team: t0 <= t1 ? 0 : 1,
    connected: true
  };
  roster.push(entry);
  return { action: 'join', entry };
}

/**
 * Handles a guest `leave` event:
 * - During an active match (`matchRunning === true`): keeps their seat reserved (`connected = false`) so they can rejoin!
 * - In the lobby (`matchRunning === false`): removes them and re-indexes seats.
 */
export function resolveGuestLeave(roster, peerId, matchRunning) {
  const idx = roster.findIndex((r) => r.peerId === peerId);
  if (idx === -1 || idx === 0) return { changed: false, keptSeat: false, entry: null };

  const entry = roster[idx];
  if (matchRunning) {
    entry.connected = false;
    return { changed: true, keptSeat: true, entry };
  }

  roster.splice(idx, 1);
  roster.forEach((r, i) => { r.seat = i; });
  return { changed: true, keptSeat: false, entry };
}
