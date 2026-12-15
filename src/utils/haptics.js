/**
 * haptics.js — Qurilma vibratsiyasi (Sozlamalar ↔ SplashVideo ↔ TestPage).
 *
 * Yagona manba: avval SettingsPage `zehin-vibration` ga yozardi, SplashVideo
 * esa `iqro-vibration` dan o'qirdi — tugmani o'chirish hech qachon ishlamasdi.
 */

const VIBRATION_KEY = 'zehin-vibration';
const LEGACY_VIBRATION_KEY = 'iqro-vibration';

export function isVibrationEnabled() {
  try {
    const val = localStorage.getItem(VIBRATION_KEY) ?? localStorage.getItem(LEGACY_VIBRATION_KEY);
    return val !== 'off';
  } catch {
    return true;
  }
}

export function setVibrationEnabled(enabled) {
  try {
    localStorage.setItem(VIBRATION_KEY, enabled ? 'on' : 'off');
    localStorage.removeItem(LEGACY_VIBRATION_KEY);
  } catch { /* private rejim */ }
}

export function vibrate(pattern = 15) {
  if (!isVibrationEnabled()) return false;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
  try {
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}
