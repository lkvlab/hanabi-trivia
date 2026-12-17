// API nhan vien — PIN chi duoc kiem tra o server, ket qua tra ve la mot token ky bang HMAC.
const crypto = require('crypto');

const GS_URL = process.env.GS_URL || '';
const GS_KEY = process.env.GS_KEY || '';
const SECRET = process.env.TOKEN_SECRET || '';
const MAX_AGE = 14 * 60 * 60 * 1000;

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const mac = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return body + '.' + mac;
}
function verify(tok) {
  const parts = String(tok || '').split('.');
  if (parts.length !== 2) return null;
  const mac = crypto.createHmac('sha256', SECRET).update(parts[0]).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(parts[1]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!p || p.r !== 'staff' || Date.now() - p.t > MAX_AGE) return null;
  return p;
}
async function gs(action, data) {
  const r = await fetch(GS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ action, key: GS_KEY }, data || {}))
  });
  return r.json();
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  if (!GS_URL || !GS_KEY || !SECRET) return res.status(500).json({ ok: false, error: 'server_config' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};

  try {
    if (b.action === 'login') {
      const pin = String(b.pin || '').trim();
      if (!pin) return res.status(200).json({ ok: false, error: 'wrong_pin' });
      // Goi song song cho nhanh: kiem tra PIN va lay danh sach cung luc
      const [who, list] = await Promise.all([gs('pin', { pin }), gs('list', {})]);
      if (!who || !who.ok) return res.status(200).json({ ok: false, error: (who && who.error) || 'wrong_pin' });
      return res.status(200).json({
        ok: true,
        staff: who.staff,
        token: sign({ r: 'staff', s: who.staff, t: Date.now() }),
        players: (list && list.ok && list.players) || []
      });
    }

    const me = verify(b.token);
    if (!me) return res.status(200).json({ ok: false, error: 'forbidden' });

    if (b.action === 'list') {
      const r = await gs('list', {});
      if (!r || !r.ok) return res.status(200).json({ ok: false, error: (r && r.error) || 'network' });
      return res.status(200).json({ ok: true, players: r.players || [] });
    }

    if (b.action === 'gifts') {
      const r = await gs('gifts', {});
      return res.status(200).json({ ok: true, gifts: (r && r.gifts) || [] });
    }

    if (b.action === 'claim') {
      const phone = String(b.phone || '').replace(/\D/g, '');
      if (!phone) return res.status(200).json({ ok: false, error: 'not_found' });
      const r = await gs('claimByPhone', { phone, staff: me.s, gift: String(b.gift || '') });
      if (!r || !r.ok) return res.status(200).json({ ok: false, error: (r && r.error) || 'network', player: r && r.player });
      return res.status(200).json({ ok: true, player: r.player });
    }

    return res.status(200).json({ ok: false, error: 'unknown_action' });
  } catch (e) {
    return res.status(200).json({ ok: false, error: 'network' });
  }
};
