// Cambia el código personal por una sesión de Firebase que queda guardada en el dispositivo
const admin = require('firebase-admin');
const { TEAM } = require('../lib/messages');
const { checkCode, reserveTry, readAccess } = require('../lib/access');

function initFirebase() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  return admin.firestore();
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  // Si la variable quedó mal pegada en Vercel, avisar sin mostrar su contenido en los registros
  const access = readAccess(process.env.TEAM_ACCESS, Object.keys(TEAM));
  if (!access) {
    console.error('login: TEAM_ACCESS no es válida');
    return res.status(500).json({ error: 'El ingreso no está bien configurado. Avísale a Eduardo.' });
  }
  const { userId, code } = req.body || {};
  if (!Object.hasOwn(TEAM, userId || '') || typeof code !== 'string') return res.status(400).json({ error: 'Datos no válidos' });
  try {
    const db = initFirebase();
    const ref = db.collection('login_attempts').doc(userId);
    const allowed = await db.runTransaction(async tx => {
      const r = reserveTry((await tx.get(ref)).data(), Date.now());
      if (r.ok) tx.set(ref, r.next);
      return r.ok;
    });
    if (!allowed) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
    if (!checkCode(code, access[userId])) return res.status(401).json({ error: 'Código incorrecto' });
    await ref.delete();
    return res.json({ token: await admin.auth().createCustomToken(userId, { equipo: true }) });
  } catch (e) {
    console.error('login', e.message);
    return res.status(500).json({ error: 'No se pudo entrar. Intenta de nuevo.' });
  }
};
