'use strict';
// TLS for production only. Point SSL_CERT_FILE / SSL_KEY_FILE at a certificate from a trusted CA
// (e.g. Let's Encrypt), or terminate HTTPS at a reverse proxy and leave HTTPS=0.
// No self-signed development certificate is generated: local development runs on plain http://localhost.
const fs = require('fs');

function loadCertificate() {
  const keyFile = process.env.SSL_KEY_FILE, certFile = process.env.SSL_CERT_FILE;
  if (!keyFile || !certFile) throw new Error('HTTPS=1 requires SSL_KEY_FILE and SSL_CERT_FILE (a CA-issued certificate)');
  return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile), source: certFile };
}

module.exports = { loadCertificate };
