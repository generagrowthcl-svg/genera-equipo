// Guarda cada dispositivo de la persona y, si se pide, le manda un aviso de prueba
const admin = require('firebase-admin');
const webpush = require('web-push');
const { validSubscription, deviceId, PUSH_OPTIONS } = require('../lib/push');
const { TEAM } = require('../lib/messages');

function initFirebase() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  return admin.firestore();
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const { subscription, test } = req.body || {};
  if (!validSubscription(subscription)) return res.status(400).json({ error: 'Datos no válidos' });

  try {
    const db = initFirebase();
    // La persona sale de su sesión, no de lo que diga el navegador
    const idToken = (req.headers.authorization || '').replace(/^Bearer /, '');
    const user = await admin.auth().verifyIdToken(idToken).catch(() => null);
    if (!user?.equipo || !Object.hasOwn(TEAM, user.uid)) return res.status(401).json({ error: 'Inicia sesión' });
    const userId = user.uid;
    const id = deviceId(subscription.endpoint);
    const col = db.collection('push_subscriptions');
    const del = admin.firestore.FieldValue.delete();
    const snap = await col.get();
    const batch = db.batch();
    // Un teléfono pertenece a una sola persona: si cambió de usuario, se quita del anterior
    snap.docs.filter(d => d.id !== userId).forEach(d => {
      const upd = {};
      if (d.data().devices?.[id]) upd[`devices.${id}`] = del;
      if (d.data().subscription?.endpoint === subscription.endpoint) upd.subscription = del;
      if (Object.keys(upd).length) batch.update(d.ref, upd);
    });
    const now = new Date().toISOString();
    batch.set(col.doc(userId), { userId, updatedAt: now, devices: { [id]: { subscription, updatedAt: now } } }, { merge: true });
    await batch.commit();

    if (test) {
      webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
      await webpush.sendNotification(subscription, JSON.stringify({
        title: `✅ ${TEAM[userId]}, los avisos funcionan`,
        body: 'Así te van a llegar tus tareas pendientes.', tag: 'prueba', url: '/'
      }), PUSH_OPTIONS);
    }
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'No se pudo activar el aviso' });
  }
};
