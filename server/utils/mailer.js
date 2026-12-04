const nodemailer = require('nodemailer');
const httpError = require('./httpError');

function smtpSettings() {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!user || !pass) return null;
  return {
    from: process.env.SMTP_FROM?.trim() || user,
    transport: {
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 587,
      secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
      auth: { user, pass },
      // Give up quickly when a network or antivirus blocks the mail server,
      // instead of hanging for minutes.
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    },
  };
}

// Sends one email. Without SMTP settings, a local development server prints a
// redacted notice plus `devPreview` (for example a one-time code) to its own
// console so the flow can be tested; a production server refuses instead, so
// codes are never written to hosted logs.
async function sendMail({ to, subject, text, devPreview }) {
  const settings = smtpSettings();
  if (!settings) {
    if (process.env.NODE_ENV === 'production') {
      throw httpError(503, 'EMAIL_NOT_CONFIGURED', 'Email is not set up on this server yet. Contact the SalbarKain team.');
    }
    console.info(`[DEV EMAIL to ${to}] ${subject}${devPreview ? ` — ${devPreview}` : ''}`);
    return { sent: false, devLogged: true };
  }
  try {
    await nodemailer.createTransport(settings.transport).sendMail({ from: settings.from, to, subject, text });
    return { sent: true, devLogged: false };
  } catch (error) {
    console.error('Email delivery failed:', { code: error.code || 'SMTP_SEND_FAILED' });
    throw httpError(503, 'EMAIL_DELIVERY_FAILED', 'The email could not be sent right now. Try again in a few minutes.');
  }
}

function emailConfigured() {
  return Boolean(smtpSettings());
}

module.exports = { sendMail, emailConfigured };
