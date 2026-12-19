// Códigos personales: en Vercel solo se guarda su huella (variable TEAM_ACCESS), nunca el código
const crypto = require('crypto');
const MAX_TRIES = 5, LOCK_MS = 15 * 60 * 1000;

function hashCode(code, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(code, salt, 32).toString('hex')}`;
}
function checkCode(code, stored) {
  if (typeof code !== 'string' || !/^\d{8}$/.test(code) || typeof stored !== 'string') return false;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex'), b = crypto.scryptSync(code, salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// El intento se descuenta ANTES de revisar el código, para que no sirva probar muchos a la vez
function reserveTry(prev, now) {
  if (prev?.lockedUntil > now) return { ok: false };
  const tries = (prev?.lockedUntil ? 0 : prev?.tries || 0) + 1;
  return { ok: true, next: tries >= MAX_TRIES ? { tries, lockedUntil: now + LOCK_MS } : { tries, lockedUntil: 0 } };
}
function readAccess(raw, users) {
  try {
    const a = JSON.parse(raw);
    return users.every(u => /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(a[u])) ? a : null;
  } catch { return null; }
}
module.exports = { readAccess, hashCode, checkCode, reserveTry, MAX_TRIES, LOCK_MS };
