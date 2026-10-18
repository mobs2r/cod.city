// steamid64: 7656119 followed by 10 digits. Shared with the admin suite.

const STEAM64 = /^7656119[0-9]{10}$/;

export function steamIdOf(value) {
  const text = String(value ?? '').trim();
  return STEAM64.test(text) ? text : '';
}
