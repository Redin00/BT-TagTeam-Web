const STORAGE_SETTINGS_KEY = 'bt_web_settings_v1';
const STORAGE_AUDIO_KEY = 'bt_web_audio_v1';
const STORAGE_TOUCH_KEY = 'bt_web_touch_v1';
const STORAGE_GRAPHICS_KEY = 'bt_web_graphics_v1';

export const GRAPHICS_PRESETS = Object.freeze({
  performance: Object.freeze({
    scale4: 4,
    tagLite: true,
    tagFlat: true,
    frameSkip: true,
    fxOff: 112,
    smoothMotion: 0,
    smooth2d: true,
    glow: 10,
    glare: 10,
    sharpBlur: false,
    hudLayout: 0,
  }),
  balanced: Object.freeze({
    scale4: 6,
    tagLite: false,
    tagFlat: false,
    frameSkip: true,
    fxOff: 112,
    smoothMotion: 0,
    smooth2d: true,
    glow: 20,
    glare: 15,
    sharpBlur: true,
    hudLayout: 0,
  }),
  quality: Object.freeze({
    scale4: 8,
    tagLite: false,
    tagFlat: false,
    frameSkip: true,
    fxOff: 0,
    smoothMotion: 0,
    smooth2d: true,
    glow: 25,
    glare: 15,
    sharpBlur: true,
    hudLayout: 0,
  }),
});

export const DEFAULT_GRAPHICS = Object.freeze({
  ...GRAPHICS_PRESETS.quality,
  wide: true,
  miniHud: false,
});

export function graphicsToFxOff(heavyFx) {
  return heavyFx ? 0 : (16 | 32 | 64);
}

export function sanitizeRoomCode(raw) {
  return String(raw || '')
    .replace(/[^0-9]/g, '')
    .slice(0, 6);
}

export async function fetchEnvDefaults() {
  const candidates = ['/config.json', '/harness/config.json'];
  for (const url of candidates) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const json = await res.json();
      if (json && typeof json === 'object') {
        return {
          cdnBaseUrl: String(json.cdnBaseUrl || '').trim().replace(/\/+$/, ''),
          netServiceUrl: String(json.netServiceUrl || 'http://localhost:8787').trim().replace(/\/+$/, ''),
        };
      }
    } catch {
      // Try next endpoint
    }
  }
  return {
    cdnBaseUrl: '',
    netServiceUrl: 'http://localhost:8787',
  };
}

export function loadStoredSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStoredSettings(next) {
  try {
    localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify({ playerName: next?.playerName || 'Warrior' }));
  } catch {
    // Ignore quota errors
  }
}

export function loadAudioSettings() {
  const defaults = { master: 0.9, bgm: 0.75, sfx: 0.9, muted: false };
  try {
    const raw = localStorage.getItem(STORAGE_AUDIO_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      master: clamp01(parsed.master, defaults.master),
      bgm: clamp01(parsed.bgm, defaults.bgm),
      sfx: clamp01(parsed.sfx, defaults.sfx),
      muted: Boolean(parsed.muted),
    };
  } catch {
    return defaults;
  }
}

export function saveAudioSettings(audio) {
  try {
    localStorage.setItem(STORAGE_AUDIO_KEY, JSON.stringify(audio));
  } catch {
    // Ignore quota errors
  }
}

export function loadTouchPreference() {
  try {
    const val = localStorage.getItem(STORAGE_TOUCH_KEY);
    if (val === 'on' || val === 'off' || val === 'auto') return val;
  } catch {
    // Ignore
  }
  return 'auto';
}

export function saveTouchPreference(mode) {
  try {
    localStorage.setItem(STORAGE_TOUCH_KEY, mode);
  } catch {
    // Ignore
  }
}

export function resolveTouchEnabled(mode) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches;
  return Boolean(coarse || window.innerWidth < 900);
}

const ALLOWED_SCALES = new Set([4, 5, 6, 7, 8, 12]);

export function loadGraphicsSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_GRAPHICS_KEY);
    if (!raw) return { ...DEFAULT_GRAPHICS };
    const parsed = JSON.parse(raw);
    const s4 = Number(parsed?.scale4);
    let fxOff = Number.isInteger(parsed?.fxOff) ? parsed.fxOff & 255 : null;
    if (fxOff === null) {
      fxOff = typeof parsed?.heavyFx === 'boolean' ? graphicsToFxOff(parsed.heavyFx) : DEFAULT_GRAPHICS.fxOff;
    }
    const glowRaw = Number(parsed?.glow);
    const glareRaw = Number(parsed?.glare);
    const hud = Number(parsed?.hudLayout);
    // Upgrade legacy 60/60 (or 40/40 performance) untouched glare/glow defaults to the reduced non-blinding defaults.
    const isLegacyV1 = parsed?.v !== 2;
    let glow = Number.isFinite(glowRaw) ? Math.max(0, Math.min(200, Math.round(glowRaw))) : DEFAULT_GRAPHICS.glow;
    let glare = Number.isFinite(glareRaw) ? Math.max(0, Math.min(200, Math.round(glareRaw))) : DEFAULT_GRAPHICS.glare;
    if (isLegacyV1 && ((glow === 60 && glare === 60) || (glow === 40 && glare === 40))) {
      glow = parsed?.tagLite ? GRAPHICS_PRESETS.performance.glow : DEFAULT_GRAPHICS.glow;
      glare = parsed?.tagLite ? GRAPHICS_PRESETS.performance.glare : DEFAULT_GRAPHICS.glare;
    }
    return {
      v: 2,
      scale4: ALLOWED_SCALES.has(s4) ? s4 : DEFAULT_GRAPHICS.scale4,
      tagLite: typeof parsed?.tagLite === 'boolean' ? parsed.tagLite : DEFAULT_GRAPHICS.tagLite,
      tagFlat: typeof parsed?.tagFlat === 'boolean' ? parsed.tagFlat : DEFAULT_GRAPHICS.tagFlat,
      frameSkip: typeof parsed?.frameSkip === 'boolean' ? parsed.frameSkip : DEFAULT_GRAPHICS.frameSkip,
      fxOff,
      smoothMotion: parsed?.smoothMotion ? 1 : 0,
      smooth2d: typeof parsed?.smooth2d === 'boolean' ? parsed.smooth2d : DEFAULT_GRAPHICS.smooth2d,
      glow,
      glare,
      sharpBlur: typeof parsed?.sharpBlur === 'boolean' ? parsed.sharpBlur : DEFAULT_GRAPHICS.sharpBlur,
      hudLayout: hud === 0 || hud === 1 || hud === 2 ? hud : DEFAULT_GRAPHICS.hudLayout,
      wide: typeof parsed?.wide === 'boolean' ? parsed.wide : DEFAULT_GRAPHICS.wide,
      miniHud: Boolean(parsed?.miniHud),
    };
  } catch {
    return { ...DEFAULT_GRAPHICS };
  }
}

export function saveGraphicsSettings(gfx) {
  try {
    localStorage.setItem(STORAGE_GRAPHICS_KEY, JSON.stringify({ ...gfx, v: 2 }));
  } catch {
    // Ignore quota errors
  }
}

function clamp01(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}
