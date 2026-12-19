// Avisos push de tareas. Lo ejecuta Vercel Cron (ver vercel.json) todos los días.
const admin = require('firebase-admin');
const webpush = require('web-push');
const { listDevices, PUSH_OPTIONS } = require('../lib/push');
const { chileNow, slotFor, buildMessages } = require('../lib/messages');

function initFirebase() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  return admin.firestore();
}

module.exports = async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization === `Bearer ${secret}`; // así se identifica Vercel Cron
  const token = req.headers['x-cron-token'] || req.query.token;
  if (!secret || (!auth && token !== secret)) return res.status(401).json({ error: 'No autorizado' });

  let lock;
  try {
    const db = initFirebase();
    webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);

    const { date, hour } = chileNow();
    const slot = slotFor(hour);

    // Un solo envío por horario, aunque lo llamen dos servicios a la vez
    const ref = db.collection('notify_log').doc(`${date}-${slot}`);
    try {
      await ref.create({ startedAt: new Date().toISOString() });
      lock = ref;
    } catch (e) {
      if (e.code === 6) return res.json({ sent: 0, message: `Ya se envió: ${date} ${slot}` });
      throw e;
    }

    const [taskSnap, clientSnap, subSnap] = await Promise.all([
      db.collection('tasks').get(), db.collection('clients').get(), db.collection('push_subscriptions').get()
    ]);
    const names = { 'maldito-arroz': 'Maldito Arroz', 'cey-studio': 'CEY Studio', mirchi: 'Mirchi', 'inversiones-herrera': 'Inversiones Herrera', 'genera-growth': 'Genera Growth' };
    clientSnap.docs.forEach(d => { if (d.data().name) names[d.id] = d.data().name; });
    const paused = new Set(clientSnap.docs.filter(d => d.data().paused && !d.data().deleted).map(d => d.id));
    const tasks = taskSnap.docs.map(d => ({ ...d.data(), id: d.id })).filter(t => !paused.has(t.client));
    const messages = buildMessages(tasks, names, date, slot);

    const result = {};
    await Promise.all(subSnap.docs.map(async d => {
      const msgs = messages[d.id];
      if (!msgs) return;
      const r = (result[d.id] = { sent: 0, failed: 0, removed: 0 });
      await Promise.all(Object.entries(listDevices(d.data())).map(async ([id, sub]) => {
        for (const m of msgs) {
          try {
            await webpush.sendNotification(sub, JSON.stringify(m), PUSH_OPTIONS);
            r.sent++;
          } catch (e) {
            if (e.statusCode === 404 || e.statusCode === 410) {
              // El teléfono ya no existe para el servicio push: se borra solo ese
              const upd = { [`devices.${id}`]: admin.firestore.FieldValue.delete() };
              if (d.data().subscription?.endpoint === sub.endpoint) upd.subscription = admin.firestore.FieldValue.delete();
              await d.ref.update(upd);
              r.removed++;
              break;
            }
            r.failed++;
            console.error('push', d.id, e.statusCode, e.body || e.message);
          }
        }
      }));
    }));
    const noDevice = Object.keys(messages).filter(u => !result[u]);
    const sent = Object.values(result).reduce((a, r) => a + r.sent, 0);
    await ref.set({ finishedAt: new Date().toISOString(), sent, result, noDevice }, { merge: true });
    return res.json({ sent, slot, result, noDevice });
  } catch (e) {
    console.error(e);
    if (lock) await lock.delete().catch(() => {}); // permite reintentar
    return res.status(500).json({ error: 'No se pudieron enviar los avisos' });
  }
};
