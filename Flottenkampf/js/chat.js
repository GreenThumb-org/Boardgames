// Flottenkampf Chat Parser & Privacy-Safe Router
// Supports:
//   - Normal text       -> Public chat (all players)
//   - /team <msg>       -> Team chat (teammates only in 2v2)
//   - /party <msg>      -> Alias for /team
//   - /msg <Name> <msg> -> Private whisper to one player
// Zero DOM dependencies so Node can unit-test directly.

import { MODES, areAllies, getTeamForSeat } from './engine.js';

export const MAX_CHAT_LEN = 220;

/**
 * Parses a raw chat line into { kind: 'public'|'team'|'whisper'|'error', targetQuery?, text?, error? }.
 */
export function parseChatInput(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { kind: 'error', error: '' };

  if (trimmed.startsWith('/')) {
    const firstSpace = trimmed.indexOf(' ');
    const cmd = (firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)).toLowerCase();
    const rest = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();

    if (cmd === '/team' || cmd === '/party' || cmd === '/t' || cmd === '/p') {
      if (!rest) return { kind: 'error', error: 'Bitte gib eine Team-Nachricht ein (z.B. /team Greif D4 an!).' };
      return { kind: 'team', text: rest.slice(0, MAX_CHAT_LEN) };
    }

    if (cmd === '/msg' || cmd === '/w' || cmd === '/whisper') {
      if (!rest) return { kind: 'error', error: 'Nutzung: /msg <Spielername> <Nachricht>' };
      const sep = rest.indexOf(' ');
      if (sep === -1) return { kind: 'error', error: 'Bitte gib nach dem Namen eine Nachricht ein.' };
      const targetQuery = rest.slice(0, sep).trim();
      const msgText = rest.slice(sep + 1).trim();
      if (!targetQuery || !msgText) {
        return { kind: 'error', error: 'Nutzung: /msg <Spielername> <Nachricht>' };
      }
      return { kind: 'whisper', targetQuery, text: msgText.slice(0, MAX_CHAT_LEN) };
    }

    return {
      kind: 'error',
      error: `Unbekannter Befehl "${cmd}". Verfügbar: /team, /party, /msg <Name> <Text>`
    };
  }

  return { kind: 'public', text: trimmed.slice(0, MAX_CHAT_LEN) };
}

function findPlayerByQuery(players, query) {
  const q = String(query || '').toLowerCase();
  if (!q) return null;

  // 1. Exact case-insensitive match
  const exact = players.find((p) => String(p.name || '').toLowerCase() === q);
  if (exact) return exact;

  // 2. Prefix match (e.g. "Ben" matches "Benny" or "Admiral" matches "Admiral Ben")
  const prefixes = players.filter((p) => String(p.name || '').toLowerCase().startsWith(q));
  if (prefixes.length === 1) return prefixes[0];

  return null;
}

/**
 * Routes a raw chat message from `senderSeat` across `players` (`[{ seat, name }]`) in `mode`.
 * Returns:
 *   { ok: true, recipients: number[], entry: { channel, fromSeat, fromName, toSeat?, toName?, text } }
 * or:
 *   { ok: false, error: string }
 */
export function routeChatMessage(raw, senderSeat, players, mode) {
  const sender = players.find((p) => p.seat === senderSeat);
  if (!sender) return { ok: false, error: 'Absender nicht gefunden.' };

  const parsed = parseChatInput(raw);
  if (parsed.kind === 'error') {
    return { ok: false, error: parsed.error };
  }

  if (parsed.kind === 'public') {
    return {
      ok: true,
      recipients: players.map((p) => p.seat),
      entry: {
        channel: 'public',
        fromSeat: sender.seat,
        fromName: sender.name,
        text: parsed.text
      }
    };
  }

  if (parsed.kind === 'team') {
    if (mode !== MODES.TEAMS) {
      return {
        ok: false,
        error: 'Team-Chat (/team, /party) ist nur im 2v2-Modus verfügbar. Nutze /msg <Name> <Text>.'
      };
    }
    const allies = players.filter((p) => areAllies(sender.seat, p.seat, mode, players)).map((p) => p.seat);
    return {
      ok: true,
      recipients: allies,
      entry: {
        channel: 'team',
        fromSeat: sender.seat,
        fromTeam: getTeamForSeat(sender.seat, mode, players),
        fromName: sender.name,
        text: parsed.text
      }
    };
  }

  if (parsed.kind === 'whisper') {
    const target = findPlayerByQuery(players, parsed.targetQuery);
    if (!target) {
      return {
        ok: false,
        error: `Spieler "${parsed.targetQuery}" nicht gefunden.`
      };
    }
    if (target.seat === sender.seat) {
      return {
        ok: false,
        error: 'Du kannst dir nicht selbst eine Privatnachricht schicken.'
      };
    }
    return {
      ok: true,
      recipients: [sender.seat, target.seat],
      entry: {
        channel: 'whisper',
        fromSeat: sender.seat,
        fromName: sender.name,
        toSeat: target.seat,
        toName: target.name,
        text: parsed.text
      }
    };
  }

  return { ok: false, error: 'Unbekannter Chat-Typ.' };
}
