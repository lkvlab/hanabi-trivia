// API tro choi — toan bo cau hoi, dap an va cham diem nam o day (server).
// Frontend khong bao gio nhan dap an dung.
const crypto = require('crypto');

const QS = [
  { q: "Tên gọi Hanabi mang ý nghĩa gì trong tiếng Nhật?", o: ["Pháo hoa", "Ánh bình minh", "Bông tuyết"], a: 0 },
  { q: "Bốn sắc màu nào tạo nên bộ sưu tập Hanabi?", o: ["Đỏ rượu, tím, vàng đồng, đen", "Đỏ kẹo, hồng đào, trắng sữa, xanh băng", "Cam, xanh lá, trắng, tím"], a: 1 },
  { q: "Bình Hanabi giữ nhiệt bao lâu?", o: ["2 giờ", "4 giờ", "6 giờ"], a: 2 },
  { q: "Bộ sưu tập Hanabi ra mắt tại đâu?", o: ["AEON Mall Bình Tân", "AEON Mall Tân Phú", "Vincom Đồng Khởi"], a: 1 },
  { q: "Sự kiện ra mắt Hanabi diễn ra vào ngày nào?", o: ["11–12.11", "19–20.12", "24–25.12"], a: 1 }
];

const GS_URL = process.env.GS_URL || '';
const GS_KEY = process.env.GS_KEY || '';
const SECRET = process.env.TOKEN_SECRET || '';
const MAX_AGE = 3 * 60 * 60 * 1000;

function b64(s) { return Buffer.from(s, 'utf8').toString('base64url'); }
function sign(payload) {
  const body = b64(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return body + '.' + mac;
}
function verify(tok) {
  const parts = String(tok || '').split('.');
  if (parts.length !== 2) return null;
  const mac = crypto.createHmac('sha256', SECRET).update(parts[0]).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(parts[1]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch (e) { return null; }
}
function normPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.indexOf('84') === 0) d = '0' + d.slice(2);
  return /^0(3|5|7|8|9)\d{8}$/.test(d) ? d : '';
}
async function gs(action, data) {
  const r = await fetch(GS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ action, key: GS_KEY }, data || {}))
  });
  return r.json();
}
function question(i) {
  return { no: i + 1, total: QS.length, text: QS[i].q, options: QS[i].o };
}
function safePlayer(p) {
  return { phone: String(p.phone || ''), status: p.status || 'playing' };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  if (!GS_URL || !GS_KEY || !SECRET) return res.status(500).json({ ok: false, error: 'server_config' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};

  try {
    if (b.action === 'ping') return res.status(200).json({ ok: true });

    if (b.action === 'start') {
      const phone = normPhone(b.phone);
      if (!phone) return res.status(200).json({ ok: false, error: 'invalid_phone' });
      const r = await gs('register', { phone });
      if (!r || !r.ok) return res.status(200).json({ ok: false, error: (r && r.error) || 'network' });
      const st = r.player.status;
      if (st === 'claimed') return res.status(200).json({ ok: false, error: 'already_claimed' });
      if (st === 'won') return res.status(200).json({ ok: true, done: true, player: safePlayer(r.player) });
      const token = sign({ p: phone, i: 0, w: 0, t: Date.now() });
      return res.status(200).json({ ok: true, token, question: question(0) });
    }

    if (b.action === 'answer') {
      const s = verify(b.token);
      if (!s || Date.now() - s.t > MAX_AGE) return res.status(200).json({ ok: false, error: 'bad_token' });
      const i = Number(s.i);
      if (!(i >= 0 && i < QS.length)) return res.status(200).json({ ok: false, error: 'bad_token' });
      const Q = QS[i];
      const choice = Number(b.choice);
      if (!(choice >= 0 && choice < Q.o.length)) return res.status(200).json({ ok: false, error: 'bad_choice' });

      if (choice !== Q.a) {
        return res.status(200).json({ ok: true, correct: false, token: sign({ p: s.p, i: i, w: s.w + 1, t: s.t }) });
      }
      const next = i + 1;
      if (next < QS.length) {
        return res.status(200).json({ ok: true, correct: true, token: sign({ p: s.p, i: next, w: s.w, t: s.t }), question: question(next) });
      }
      // Tra ket qua ngay, ghi Sheet o buoc 'finish' chay nen -> man cuoi khong bi cho
      const ftoken = sign({ p: s.p, i: QS.length, w: s.w, t: s.t, f: 1 });
      return res.status(200).json({ ok: true, correct: true, done: true, ftoken, player: { phone: s.p, status: 'won' } });
    }

    if (b.action === 'finish') {
      const s = verify(b.token);
      if (!s || s.f !== 1 || s.i !== QS.length || Date.now() - s.t > MAX_AGE) return res.status(200).json({ ok: false, error: 'bad_token' });
      let r = await gs('complete', { phone: s.p, wrong: s.w });
      if (!r || !r.ok) r = await gs('complete', { phone: s.p, wrong: s.w });
      return res.status(200).json({ ok: !!(r && r.ok), error: r && r.error });
    }

    return res.status(200).json({ ok: false, error: 'unknown_action' });
  } catch (e) {
    return res.status(200).json({ ok: false, error: 'network' });
  }
};
