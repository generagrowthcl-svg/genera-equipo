// Lee la web pública de un cliente y saca logo, redes y contacto para rellenar su ficha
const http = require('http'), https = require('https'), dns = require('dns'), net = require('net'), zlib = require('zlib');

const MAX_BYTES = 2 * 1024 * 1024;
const UA = 'Mozilla/5.0 (compatible; FichaCliente/1.0)';

// Nunca conectarse a direcciones internas: la URL la escribe una persona
const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) blocked.addSubnet(a, p, 'ipv4');
const isPublic = (ip, family) => family === 4 ? !blocked.check(ip, 'ipv4')
  : /^[23]/.test(ip) && !/^(2002|2001:0{0,3}:|2001:db8)/i.test(ip); // solo IPv6 global, sin túneles a IPv4

function safeLookup(host, opts, cb) {
  dns.lookup(host, { all: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || !list.every(x => isPublic(x.address, x.family))) return cb(new Error('Dirección no permitida'));
    opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
}

function cleanUrl(raw) {
  let s = String(raw || '').trim();
  if (!s || s.length > 500) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    const ok = /^https?:$/.test(u.protocol) && !u.port && !u.username && !u.password &&
      /\.[a-z][a-z0-9-]+$/i.test(u.hostname) && !net.isIP(u.hostname);
    return ok ? u : null;
  } catch { return null; }
}

// onlyHead: basta con saber qué tipo de archivo es (para comprobar logos)
function get(url, { deadline, onlyHead = false, hops = 4 }) {
  return new Promise((resolve, reject) => {
    const left = deadline - Date.now();
    if (left <= 0) return reject(new Error('Sin tiempo'));
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      lookup: safeLookup, agent: false,
      headers: { 'User-Agent': UA, Accept: onlyHead ? 'image/*' : 'text/html', 'Accept-Language': 'es-CL,es;q=0.9', 'Accept-Encoding': 'gzip, br' }
    });
    const timer = setTimeout(() => req.destroy(new Error('Sin tiempo')), Math.min(left, 6000));
    const done = f => v => { clearTimeout(timer); f(v); };
    const ok = done(resolve), fail = done(reject);
    req.on('error', fail);
    req.on('response', res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.destroy();
        let next; try { next = cleanUrl(new URL(res.headers.location, url).href); } catch {}
        if (!next || !hops) return fail(new Error('Redirección no válida'));
        clearTimeout(timer);
        return get(next, { deadline, onlyHead, hops: hops - 1 }).then(resolve, reject);
      }
      const type = String(res.headers['content-type'] || '').toLowerCase();
      if (res.statusCode !== 200) { res.destroy(); return fail(new Error('HTTP ' + res.statusCode)); }
      if (onlyHead) { res.destroy(); return ok({ url, type }); }
      if (!type.includes('html')) { res.destroy(); return fail(new Error('No es una página web')); }
      const enc = res.headers['content-encoding'];
      const body = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const parts = []; let size = 0, ended = false;
      const finish = () => {
        if (ended) return; ended = true;
        ok({ url, type, html: new TextDecoder(/charset=["']?(iso-8859-1|windows-1252)/.test(type) ? 'windows-1252' : 'utf-8').decode(Buffer.concat(parts)) });
      };
      body.on('data', c => { if (ended) return; size += c.length; parts.push(c); if (size > MAX_BYTES) { finish(); req.destroy(); } });
      body.on('end', finish);
      body.on('error', e => { if (!ended) fail(e); });
      if (body !== res) res.on('error', e => { if (!ended) fail(e); });
    });
  });
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü' };
const decode = s => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
const text = (s, max) => decode(String(s || '').slice(0, 5000)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// Recorridos con tope: una página rara o maliciosa no debe dejar pegado el servidor
const MAX_TAGS = 3000, MAX_ATTRS = 2000;
const TAG_END = /(?:"[^"]*"|'[^']*'|[^'">])*>/y;
const ATTR = /([a-z:_-][\w:.-]{0,40})\s{0,20}=\s{0,20}(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

function tags(html, name) {
  const out = [], open = new RegExp(`<${name}(?=[\\s/>])`, 'gi');
  for (let m; out.length < MAX_TAGS && (m = open.exec(html));) {
    const chunk = html.slice(open.lastIndex, open.lastIndex + MAX_ATTRS);
    TAG_END.lastIndex = 0;
    const raw = (TAG_END.exec(chunk) || [chunk])[0], a = {};
    for (const x of raw.matchAll(ATTR)) a[x[1].toLowerCase()] ??= decode(x[2] ?? x[3] ?? x[4]);
    out.push(a);
    open.lastIndex += raw.length;
  }
  return out;
}

// Quita (o entrega) los bloques entre dos marcas en una sola pasada
function blocks(html, start, end, each) {
  let out = '', pos = 0;
  for (let m; (start.lastIndex = pos, m = start.exec(html));) {
    end.lastIndex = start.lastIndex;
    const e = end.exec(html);
    out += html.slice(pos, m.index) + ' ';
    if (each) each(m[0], html.slice(start.lastIndex, e ? e.index : html.length));
    if (!e) return out;
    pos = end.lastIndex;
  }
  return out + html.slice(pos);
}

const SKIP = /^(p|reel|reels|explore|stories|share|sharer|sharer\.php|tr|plugins|dialog|login|accounts|tv|hashtag|profile\.php|groups|events|pages|people|watch|intent|embed|tag|discover|wix|shopify|wordpress|squarespace)$/i;

function findContacts(html, base) {
  const out = {};
  const links = tags(html, 'a').map(a => a.href).filter(Boolean);
  // También enlaces guardados en datos de la página (sameAs, configuración de Shopify, etc.)
  const loose = html.replace(/\\\//g, '/').match(/https?:\/\/(?:www\.)?(?:instagram|tiktok|facebook|wa|api\.whatsapp)\.(?:com|me)\/[^\s"'<>\\)]+/gi) || [];
  for (const h of [...links, ...loose.map(decode)]) {
    if (/^mailto:/i.test(h)) {
      let m; try { m = decodeURIComponent(h.slice(7).split('?')[0]).trim(); } catch { continue; }
      if (/^[^\s@,]+@[^\s@,]+\.[a-z]{2,}$/i.test(m)) out.email ??= m.toLowerCase();
      continue;
    }
    let u; try { u = new URL(h, base); } catch { continue; }
    const host = u.hostname.replace(/^(www|m|web|es-la|es)\./, ''), first = u.pathname.split('/').filter(Boolean)[0] || '';
    if (host === 'instagram.com' && /^[\w.]{2,30}$/.test(first) && !SKIP.test(first)) out.instagram ??= first;
    else if (host === 'tiktok.com' && /^@[\w.]{2,30}$/.test(first)) out.tiktok ??= first.slice(1);
    else if ((host === 'facebook.com' || host === 'fb.com') && /^[\w.-]{2,80}$/.test(first) && !SKIP.test(first)) out.facebook ??= first;
    else if (host === 'wa.me' || /^(api\.)?whatsapp\.com$/.test(host)) {
      const n = (host === 'wa.me' ? first : u.searchParams.get('phone') || '').replace(/\D/g, '');
      if (n.length >= 9 && n.length <= 15) out.whatsapp ??= n;
    }
  }
  return out;
}

function parseSite(html, base) {
  const clean = blocks(html, /<!--/g, /-->/g);
  const meta = {};
  for (const m of tags(clean, 'meta')) { const k = (m.property || m.name || '').toLowerCase(); if (k && m.content) meta[k] ??= m.content; }
  const ld = [];
  const walk = (x, d) => { if (x && typeof x === 'object' && d < 6) { if (!Array.isArray(x)) ld.push(x); Object.values(x).forEach(v => walk(v, d + 1)); } };
  let body = blocks(clean, /<script\b[^>]{0,2000}>/gi, /<\/script>/gi, (tag, code) => {
    if (/application\/ld\+json/i.test(tag)) try { walk(JSON.parse(code), 0); } catch {}
  });
  body = blocks(body, /<style\b[^>]{0,2000}>/gi, /<\/style>/gi);
  const org = ld.find(x => /Organization|Restaurant|LocalBusiness|Store|Corporation|Bakery/i.test([].concat(x['@type'] || '').join())) || {};
  const str = v => (typeof v === 'string' ? v : '');

  let rawTitle = '';
  blocks(body, /<title\b[^>]{0,500}>/gi, /<\/title>/gi, (tag, t) => { rawTitle ||= t; });
  const title = text(rawTitle, 120);
  const short = title.split(/\s+[|–—·•:-]\s+/).map(s => s.trim()).filter(Boolean);
  const generic = /^(inicio|home|bienvenidos?|página principal)$/i;
  const name = text(str(org.name) || meta['og:site_name'] || meta['application-name'] || short.find(s => !generic.test(s)), 60);

  const logos = [], add = v => {
    try {
      const u = new URL(String(v), base);
      if (u.protocol === 'http:') u.protocol = 'https:'; // la app es https y bloquearía la imagen
      if (cleanUrl(u.href) && u.href.length < 1000 && !logos.includes(u.href)) logos.push(u.href);
    } catch {}
  };
  const icons = tags(body, 'link').filter(l => l.href && /icon/i.test(l.rel || '') && !/mask/i.test(l.rel))
    .sort((a, b) => (/apple/i.test(b.rel) - /apple/i.test(a.rel)) || (parseInt(b.sizes) || 0) - (parseInt(a.sizes) || 0));
  if (icons[0]) add(icons[0].href);
  const ldLogo = [].concat(org.logo || [])[0]; if (ldLogo) add(str(ldLogo) || ldLogo.url);
  tags(body, 'img').filter(i => /logo/i.test([i.class, i.id, i.alt, i.src, i['data-src']].join(' '))).slice(0, 3)
    .forEach(i => { const s = [i.src, i['data-src'], i['data-lazy-src']].find(x => x && !x.startsWith('data:')); if (s) add(s); });
  if (icons[1]) add(icons[1].href);
  if (meta['og:image']) add(meta['og:image']);
  add('/favicon.ico');

  const color = /^#[0-9a-f]{6}$/i.test(meta['theme-color'] || '') ? meta['theme-color'].toUpperCase() : null;
  const lum = color && [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)).reduce((a, b) => a + b) / 3;
  const found = findContacts(clean, base);
  if (!found.email && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(str(org.email).replace(/^mailto:/, ''))) found.email = org.email.replace(/^mailto:/, '').toLowerCase();

  const contact = tags(body, 'a').map(a => a.href).filter(h => h && /contact/i.test(h) && !/^(mailto|tel|javascript):|^#/i.test(h))
    .map(h => { try { return cleanUrl(new URL(h, base).href); } catch { return null; } })
    .find(u => u && u.hostname === base.hostname && u.pathname !== base.pathname);

  return {
    logos: logos.slice(0, 7), contact,
    data: { name: name || null, notes: text(meta.description || meta['og:description'] || str(org.description), 400) || null,
      color: color && lum > 40 && lum < 215 ? color : null, ...found }
  };
}

async function readSite(url) {
  const deadline = Date.now() + 9000;
  const page = await get(url, { deadline });
  const { logos, contact, data } = parseSite(page.html, page.url);
  const [checked, extra] = await Promise.all([
    Promise.all(logos.map(l => get(new URL(l), { deadline, onlyHead: true }).then(r => (r.type.startsWith('image/') ? l : null), () => null))),
    contact && (!data.email || !data.whatsapp) ? get(contact, { deadline }).then(r => findContacts(r.html, r.url), () => ({})) : {}
  ]);
  return { ...extra, ...data, website: page.url.origin + (page.url.pathname === '/' ? '' : page.url.pathname), logos: checked.filter(Boolean).slice(0, 5) };
}

module.exports = { cleanUrl, isPublic, safeLookup, parseSite, readSite, get };
