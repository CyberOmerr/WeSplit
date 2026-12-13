'use strict';
// Reads LOGIN-DETAILS.txt (shipped in the zip) so the accounts it lists exist on first start.
// The file is only used to *create* accounts that are missing; changing it later changes nothing.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'LOGIN-DETAILS.txt');

function read() {
  let text;
  try { text = fs.readFileSync(FILE, 'utf8'); } catch { return null; }
  const pick = (label) => {
    const m = text.match(new RegExp(`^\\s*${label}\\s*:\\s*(\\S+)\\s*$`, 'mi'));
    return m ? m[1] : null;
  };
  const okPw = (pw) => pw && pw.length >= 8 && pw.length <= 128 && /[A-Za-z]/.test(pw) && /\d/.test(pw);
  const okEmail = (e) => e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
  const admin = { email: pick('Admin email'), password: pick('Admin password') };
  const investor = { email: pick('Investor email'), password: pick('Investor password'), name: 'Demo Investor' };
  return {
    admin: okEmail(admin.email) && okPw(admin.password) ? admin : null,
    investor: okEmail(investor.email) && okPw(investor.password) ? investor : null,
  };
}

module.exports = { read, FILE };
