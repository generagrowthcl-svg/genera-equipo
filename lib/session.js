// Firebase y sesión del equipo, compartidos por las funciones de api/
const admin = require('firebase-admin');
const { TEAM } = require('./messages');

async function teamUser(req) {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  const idToken = (req.headers.authorization || '').replace(/^Bearer /, '');
  const user = await admin.auth().verifyIdToken(idToken).catch(() => null);
  return user?.equipo && Object.hasOwn(TEAM, user.uid) ? user.uid : null;
}
module.exports = { teamUser };
