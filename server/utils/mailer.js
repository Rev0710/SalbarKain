const nodemailer = require('nodemailer');
const httpError = require('./httpError');

// Three ways to send email, chosen by which settings are present (first match wins):
//
// 1. Gmail API (GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET + GMAIL_REFRESH_TOKEN):
//    sends as your Gmail account over HTTPS, so it works on Render's free plan,
//    which blocks the SMTP ports. See server/docs/GOOGLE_SETUP.md.
// 2. Brevo (BREVO_API_KEY): also HTTPS.
// 3. Gmail SMTP (SMTP_USER + SMTP_PASS): works on your own PC and on paid hosting.
//
// With neither, a local development server prints the code to its console;
// a production server refuses, so codes are never written to hosted logs.
// The sender comes from MAIL_FROM, or SMTP_FROM, e.g. "SalbarKain <salbarkain@gmail.com>".

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const SEND_TIMEOUT_MS = 15000;

function senderText() {
  return (process.env.MAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER || '').trim().replace(/^['"]|['"]$/g, '').trim();
}

function parseSender(value) {
  const match = value.match(/^(.*)<\s*([^<>\s]+@[^<>\s]+)\s*>$/);
  if (match) return { name: match[1].trim().replace(/^"|"$/g, '') || 'SalbarKain', email: match[2].trim() };
  return /^[^\s@]+@[^\s@]+$/.test(value) ? { name: 'SalbarKain', email: value } : null;
}

function brevoSettings() {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const sender = parseSender(senderText());
  return apiKey && sender ? { apiKey, sender } : null;
}

function gmailApiSettings() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GMAIL_REFRESH_TOKEN?.trim();
  if (!clientId || !clientSecret || !refreshToken) return null;
  const sender = parseSender(senderText()) || null;
  return { clientId, clientSecret, refreshToken, sender };
}

function smtpSettings() {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!user || !pass) return null;
  return {
    from: senderText() || user,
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

function emailConfigured() {
  return Boolean(gmailApiSettings() || brevoSettings() || smtpSettings());
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function deliveryFailed(code, extra = {}) {
  // Error codes only; never the recipient, the message or the API key.
  console.error('Email delivery failed:', { code, ...extra });
  return httpError(503, 'EMAIL_DELIVERY_FAILED', 'The email could not be sent right now. Try again in a few minutes.');
}

// Access tokens last about an hour; reuse one until shortly before it expires.
let cachedAccessToken = { value: '', expiresAt: 0 };

async function gmailAccessToken({ clientId, clientSecret, refreshToken }) {
  if (cachedAccessToken.value && Date.now() < cachedAccessToken.expiresAt - 60000) return cachedAccessToken.value;
  let response;
  try {
    response = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    throw deliveryFailed(error.name === 'TimeoutError' ? 'GOOGLE_TOKEN_TIMEOUT' : 'GOOGLE_UNREACHABLE');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    // invalid_grant: the refresh token expired or was revoked (for example, the
    // Google project was still in Testing). Make a new one with the setup guide.
    throw deliveryFailed(body.error === 'invalid_grant' ? 'GMAIL_REFRESH_TOKEN_INVALID' : 'GOOGLE_TOKEN_REJECTED', { status: response.status });
  }
  cachedAccessToken = { value: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
  return cachedAccessToken.value;
}

// Header values must not contain line breaks, or a crafted value could add headers.
const oneLine = (value) => String(value).replace(/[\r\n]+/g, ' ').trim();
const encodeWord = (value) => `=?UTF-8?B?${Buffer.from(oneLine(value), 'utf8').toString('base64')}?=`;
const base64Lines = (value) => Buffer.from(value, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');

function mimeMessage({ from, to, subject, text, html }) {
  const boundary = `salbarkain-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return [
    `From: ${from.name ? `${encodeWord(from.name)} ` : ''}<${oneLine(from.email)}>`,
    `To: <${oneLine(to)}>`,
    `Subject: ${encodeWord(subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

async function sendWithGmailApi(settings, { to, subject, text, html }) {
  const accessToken = await gmailAccessToken(settings);
  // Gmail sends as the account that authorised the app; MAIL_FROM/SMTP_FROM only sets the display name.
  const from = settings.sender || { name: 'SalbarKain', email: 'me' };
  const raw = Buffer.from(mimeMessage({
    from, to, subject, text,
    html: html || `<div style="font-family:Arial,sans-serif;color:#0F172A;line-height:1.5">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`,
  }), 'utf8').toString('base64url');
  let response;
  try {
    response = await fetch(GMAIL_SEND_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    throw deliveryFailed(error.name === 'TimeoutError' ? 'GMAIL_API_TIMEOUT' : 'GMAIL_API_UNREACHABLE');
  }
  if (!response.ok) {
    if (response.status === 401) cachedAccessToken = { value: '', expiresAt: 0 };
    const body = await response.json().catch(() => ({}));
    throw deliveryFailed('GMAIL_API_REJECTED', { status: response.status, reason: body?.error?.status });
  }
}

async function sendWithBrevo({ apiKey, sender }, { to, subject, text, html }) {
  let response;
  try {
    response = await fetch(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender,
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html || `<div style="font-family:Arial,sans-serif;color:#0F172A;line-height:1.5">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    throw deliveryFailed(error.name === 'TimeoutError' ? 'BREVO_TIMEOUT' : 'BREVO_UNREACHABLE');
  }
  if (!response.ok) {
    let code = 'BREVO_REJECTED';
    try { code = (await response.json())?.code || code; } catch { /* body was not JSON */ }
    throw deliveryFailed(code, { status: response.status });
  }
}

async function sendWithSmtp({ from, transport }, { to, subject, text, html }) {
  try {
    await nodemailer.createTransport(transport).sendMail({ from, to, subject, text, html });
  } catch (error) {
    throw deliveryFailed(error.code || 'SMTP_SEND_FAILED');
  }
}

async function sendMail({ to, subject, text, html, devPreview }) {
  const gmailApi = gmailApiSettings();
  if (gmailApi) {
    await sendWithGmailApi(gmailApi, { to, subject, text, html });
    return { sent: true, via: 'gmail-api' };
  }
  const brevo = brevoSettings();
  if (brevo) {
    await sendWithBrevo(brevo, { to, subject, text, html });
    return { sent: true, via: 'brevo' };
  }
  const smtp = smtpSettings();
  if (smtp) {
    await sendWithSmtp(smtp, { to, subject, text, html });
    return { sent: true, via: 'smtp' };
  }
  if (process.env.NODE_ENV === 'production') {
    throw httpError(503, 'EMAIL_NOT_CONFIGURED', 'Email is not set up on this server yet. Contact the SalbarKain team.');
  }
  console.info(`[DEV EMAIL to ${to}] ${subject}${devPreview ? ` — ${devPreview}` : ''}`);
  return { sent: false, devLogged: true };
}

module.exports = { sendMail, emailConfigured };
