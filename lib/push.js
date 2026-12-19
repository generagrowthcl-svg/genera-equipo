// Utilidades compartidas por api/notify.js y api/subscribe.js
const crypto = require('crypto');

// Solo servicios push reales: evita que alguien use la API para llamar a otras direcciones
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^web\.push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/
];

function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some(r => r.test(u.hostname)) &&
      typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string';
  } catch { return false; }
}

const deviceId = endpoint => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 24);

// Junta los dispositivos nuevos con la suscripción única del formato antiguo
function listDevices(doc) {
  const out = {};
  if (doc?.subscription?.endpoint) out[deviceId(doc.subscription.endpoint)] = doc.subscription;
  for (const [id, d] of Object.entries(doc?.devices || {})) if (d?.subscription?.endpoint) out[id] = d.subscription;
  return out;
}

// urgency high: el teléfono lo muestra al momento aunque esté en ahorro de batería
const PUSH_OPTIONS = { TTL: 6 * 3600, urgency: 'high', timeout: 10000 };

module.exports = { validSubscription, deviceId, listDevices, PUSH_OPTIONS };
