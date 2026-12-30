// Robotic Greenthumb – Save/Load & JSON Import/Export Storage
// Pure ES Module (works in browser with localStorage and Node.js with in-memory fallback)

import { GAME_VERSION } from './constants.js';

export const STORAGE_KEY = 'gt_rg_saves_v1';
const MAX_SAVE_SLOTS = 24;

let memoryStore = null;

function hasLocalStorage() {
  try {
    return typeof globalThis !== 'undefined' &&
      typeof globalThis.localStorage !== 'undefined' &&
      globalThis.localStorage !== null &&
      typeof globalThis.localStorage.getItem === 'function';
  } catch (_) {
    return false;
  }
}

function readRawStore() {
  if (hasLocalStorage()) {
    try {
      return globalThis.localStorage.getItem(STORAGE_KEY);
    } catch (_) {
      // Fallback to in-memory if localStorage throws (e.g., SecurityError)
    }
  }
  return memoryStore;
}

function writeRawStore(jsonStr) {
  memoryStore = jsonStr;
  if (hasLocalStorage()) {
    try {
      globalThis.localStorage.setItem(STORAGE_KEY, jsonStr);
      return true;
    } catch (_) {
      return false;
    }
  }
  return true;
}

function readAllSlots() {
  const raw = readRawStore();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item === 'object' && typeof item.id === 'string' && item.state && typeof item.state === 'object');
  } catch (_) {
    return [];
  }
}

function writeAllSlots(slots) {
  const trimmed = slots
    .slice()
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
    .slice(0, MAX_SAVE_SLOTS);
  return writeRawStore(JSON.stringify(trimmed));
}

function cloneData(val) {
  try {
    return JSON.parse(JSON.stringify(val));
  } catch (_) {
    return null;
  }
}

function makeSlotId() {
  const rand = Math.random().toString(36).slice(2, 8);
  return `rg_${Date.now().toString(36)}_${rand}`;
}

function sanitizeSlotName(name) {
  const cleaned = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 48);
  return cleaned || `Save ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function sanitizeFilename(name) {
  const slug = String(name || 'save')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `robotic-greenthumb-${slug || 'save'}.json`;
}

function extractMeta(state) {
  if (!state || typeof state !== 'object') {
    return { mode: '1v1', mapSize: 'medium', tick: 0, players: 2 };
  }
  return {
    mode: typeof state.mode === 'string' ? state.mode : (state.settings?.mode || '1v1'),
    mapSize: typeof state.mapSize === 'string' ? state.mapSize : (state.settings?.mapSize || state.map?.sizeId || 'medium'),
    tick: Number.isFinite(Number(state.tick)) ? Math.floor(Number(state.tick)) : 0,
    players: Array.isArray(state.players) ? state.players.length : (state.mode === '2v2' ? 4 : 2)
  };
}

/**
 * Lists all saved game slots sorted newest-first (metadata only, without heavy state payloads).
 */
export function listSaves() {
  return readAllSlots()
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
    .map((slot) => ({
      id: slot.id,
      name: slot.name,
      version: slot.version || GAME_VERSION,
      savedAt: slot.savedAt || 0,
      meta: slot.meta ? { ...slot.meta } : extractMeta(slot.state)
    }));
}

/**
 * Saves a serialized simulation state into localStorage (or in-memory fallback).
 * Returns the created save entry summary `{ id, name, version, savedAt, meta }`.
 */
export function saveSlot(name, serializedState) {
  if (!serializedState || typeof serializedState !== 'object') {
    throw new Error('Cannot save: serializedState must be a non-null object.');
  }
  const clonedState = cloneData(serializedState);
  if (!clonedState) {
    throw new Error('Cannot save: serializedState could not be serialized to JSON.');
  }

  const slot = {
    id: makeSlotId(),
    name: sanitizeSlotName(name),
    version: Number(clonedState.version) || GAME_VERSION,
    savedAt: Date.now(),
    meta: extractMeta(clonedState),
    state: clonedState
  };

  const slots = readAllSlots();
  slots.unshift(slot);
  writeAllSlots(slots);

  return {
    id: slot.id,
    name: slot.name,
    version: slot.version,
    savedAt: slot.savedAt,
    meta: { ...slot.meta }
  };
}

/**
 * Loads a full saved slot by id, returning `{ id, name, version, savedAt, meta, state }` or `null`.
 */
export function loadSlot(id) {
  if (!id || typeof id !== 'string') return null;
  const slots = readAllSlots();
  const found = slots.find((s) => s.id === id);
  if (!found) return null;
  return cloneData(found);
}

/**
 * Deletes a saved slot by id. Returns `true` if a slot was removed, `false` otherwise.
 */
export function deleteSlot(id) {
  if (!id || typeof id !== 'string') return false;
  const slots = readAllSlots();
  const next = slots.filter((s) => s.id !== id);
  if (next.length === slots.length) return false;
  writeAllSlots(next);
  return true;
}

/**
 * Exports a serialized state as a formatted JSON envelope and triggers a browser `.json` file download.
 * Returns the generated JSON string.
 */
export function exportSaveJson(name, serializedState) {
  if (!serializedState || typeof serializedState !== 'object') {
    throw new Error('Cannot export: serializedState must be a non-null object.');
  }
  const cleanName = sanitizeSlotName(name);
  const envelope = {
    game: 'RoboticGreenthumb',
    version: Number(serializedState.version) || GAME_VERSION,
    name: cleanName,
    savedAt: Date.now(),
    meta: extractMeta(serializedState),
    state: serializedState
  };
  const jsonString = JSON.stringify(envelope, null, 2);

  if (
    typeof document !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    try {
      const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = sanitizeFilename(cleanName);
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try { document.body.removeChild(a); } catch (_) {}
        try { URL.revokeObjectURL(url); } catch (_) {}
      }, 250);
    } catch (_) {
      // Non-fatal in restricted environments; caller still receives jsonString
    }
  }

  return jsonString;
}

/**
 * Parses and validates an imported save JSON string (or object).
 * Returns `{ name, version, savedAt, meta, state }` or throws a descriptive Error.
 */
export function parseImportedSave(jsonString) {
  let parsed = null;
  if (typeof jsonString === 'string') {
    try {
      parsed = JSON.parse(jsonString);
    } catch (err) {
      throw new Error('Invalid save file: malformed JSON.');
    }
  } else if (jsonString && typeof jsonString === 'object') {
    parsed = cloneData(jsonString);
  } else {
    throw new Error('Invalid save file: expected JSON string.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid save file: root payload must be a JSON object.');
  }

  // Reject files explicitly tagged for a different game
  if (parsed.game && parsed.game !== 'RoboticGreenthumb') {
    throw new Error(`Unsupported save file: belongs to "${parsed.game}", expected "RoboticGreenthumb".`);
  }

  // Accept either wrapped envelope ({ version, state }) or raw serialized state
  const isEnvelope = parsed.state && typeof parsed.state === 'object' && !Array.isArray(parsed.state);
  const state = isEnvelope ? parsed.state : parsed;

  const version = Number(isEnvelope ? (parsed.version ?? state.version) : state.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new Error('Invalid save file: missing or invalid version number.');
  }
  if (version > GAME_VERSION) {
    throw new Error(`Incompatible save version v${version} (this build supports up to v${GAME_VERSION}).`);
  }

  // Basic structural validation of the simulation state
  const hasCoreStructure = Boolean(
    state &&
    typeof state === 'object' &&
    (
      state.map ||
      state.tiles ||
      Array.isArray(state.buildings) ||
      Array.isArray(state.players) ||
      typeof state.tick === 'number'
    )
  );
  if (!hasCoreStructure) {
    throw new Error('Invalid save file: missing Robotic Greenthumb game state fields.');
  }

  return {
    name: sanitizeSlotName(isEnvelope ? parsed.name : 'Imported Save'),
    version,
    savedAt: Number(parsed.savedAt) || Date.now(),
    meta: isEnvelope && parsed.meta ? { ...extractMeta(state), ...parsed.meta } : extractMeta(state),
    state
  };
}
