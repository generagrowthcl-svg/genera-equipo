// Busca en la web de un cliente los datos para rellenar su ficha. Solo para el equipo con sesión iniciada.
const { teamUser } = require('../lib/session');
const { cleanUrl, readSite } = require('../lib/site');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  try {
    if (!(await teamUser(req))) return res.status(401).json({ error: 'Inicia sesión' });
  } catch (e) {
    console.error('client-info', e.message);
    return res.status(500).json({ error: 'No se pudo buscar. Intenta de nuevo.' });
  }
  const url = cleanUrl(req.body?.url);
  if (!url) return res.status(400).json({ error: 'Esa dirección web no es válida.' });
  try {
    return res.json(await readSite(url));
  } catch (e) {
    console.error('client-info', url.hostname, e.message);
    return res.status(422).json({ error: 'No pude leer esa web. Revisa la dirección o completa la ficha a mano.' });
  }
};
