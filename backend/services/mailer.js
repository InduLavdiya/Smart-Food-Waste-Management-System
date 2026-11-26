/**
 * Sends e-mail through SMTP when SMTP_HOST is configured (any provider: Gmail app password, Brevo, Mailtrap, ...).
 * Without SMTP the message is printed to the backend console so the project still works locally with no paid service.
 */
const nodemailer = require('nodemailer');
const config = require('../config');

let transport;
const smtpConfigured = () => !!config.mail.host;
function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: config.mail.host, port: config.mail.port, secure: config.mail.secure,
      auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
      connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000,
      tls: config.mail.allowSelfSigned ? { rejectUnauthorized: false } : undefined,
    });
  }
  return transport;
}
const resetTransport = () => { transport = undefined; };

/** @returns {Promise<{delivered:boolean, via:'smtp'|'console'}>} */
async function sendMail({ to, subject, text, html }) {
  if (!smtpConfigured()) {
    console.log(`\n[mail:console] SMTP is not configured, so this e-mail was NOT sent.\n  To: ${to}\n  Subject: ${subject}\n  ${text.replace(/\n/g, '\n  ')}\n`);
    return { delivered: false, via: 'console' };
  }
  await getTransport().sendMail({ from: config.mail.from, to, subject, text, html });
  return { delivered: true, via: 'smtp' };
}
module.exports = { sendMail, smtpConfigured, resetTransport };
