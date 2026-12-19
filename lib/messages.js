// Decide qué avisos recibe cada persona en cada horario
const TEAM = { eduardo: 'Eduardo', belen: 'Belén', matias: 'Matías', francisca: 'Francisca' };
const DIRECTOR = 'eduardo';
const MAX_INDIVIDUAL = 4;

const n = (c, s, p) => `${c} ${c === 1 ? s : p}`;

function chileNow(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

const slotFor = hour => (hour < 11 ? 'manana' : hour < 15 ? 'mediodia' : 'tarde');

const daysLate = (due, today) => Math.round((Date.parse(due) - Date.parse(today)) / -864e5);

function buildMessages(tasks, clientNames, today, slot) {
  const open = tasks.filter(t => t.status !== 'done');
  const out = {};
  const client = t => clientNames[t.client] || t.client || 'Sin cliente';
  const counts = {};

  for (const uid of Object.keys(TEAM)) {
    const mine = open.filter(t => t.owner === uid);
    const late = mine.filter(t => t.due && t.due < today).sort((a, b) => (a.due < b.due ? -1 : 1));
    const now = mine.filter(t => t.due === today);
    const rest = mine.filter(t => !t.due || t.due > today);
    const urgent = late.length + now.length;
    counts[uid] = { late: late.length, now: now.length, open: mine.length };
    const msgs = [];

    // Mañana: resumen de todo lo pendiente. Mediodía y tarde: solo si queda algo urgente.
    if (urgent || (slot === 'manana' && mine.length)) {
      const parts = [];
      if (late.length) parts.push(n(late.length, 'atrasada', 'atrasadas'));
      if (now.length) parts.push(`${now.length} para hoy`);
      const title = urgent
        ? `🚨 ${TEAM[uid]}: ${parts.join(' y ')}`
        : `📋 ${TEAM[uid]}: ${n(mine.length, 'tarea pendiente', 'tareas pendientes')}`;
      const list = [...late, ...now, ...(slot === 'manana' ? rest : [])];
      const body = list.slice(0, 5).map(t => `• ${t.title} (${client(t)})`).join('\n') +
        (list.length > 5 ? `\n…y ${list.length - 5} más` : '');
      msgs.push({ title, body, tag: 'resumen', url: '/', badge: urgent });
    }
    // Además, un aviso propio por cada tarea atrasada
    for (const t of late.slice(0, MAX_INDIVIDUAL)) {
      const d = daysLate(t.due, today);
      msgs.push({
        title: `🔴 Atrasada hace ${n(d, 'día', 'días')}`,
        body: `${t.title} · ${client(t)}\nComplétala o cambia la fecha.`,
        tag: `tarea-${t.id}`, url: `/?tarea=${encodeURIComponent(t.id)}`, badge: urgent
      });
    }
    if (msgs.length) out[uid] = msgs;
  }

  // Resumen del equipo para dirección, mañana y tarde
  if (slot !== 'mediodia') {
    const lines = Object.keys(TEAM)
      .filter(u => u !== DIRECTOR && (counts[u].late || counts[u].now))
      .map(u => `• ${TEAM[u]}: ${n(counts[u].late, 'atrasada', 'atrasadas')}, ${counts[u].now} para hoy`);
    if (lines.length) {
      (out[DIRECTOR] = out[DIRECTOR] || []).push({
        title: '👥 Pendientes del equipo', body: lines.join('\n'), tag: 'equipo', url: '/',
        badge: counts[DIRECTOR].late + counts[DIRECTOR].now
      });
    }
  }
  return out;
}

module.exports = { TEAM, chileNow, slotFor, buildMessages };
