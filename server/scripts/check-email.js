// Diagnoses why password-reset emails can't be sent.
// Run from the server folder:  node scripts/check-email.js
// It never prints the password or sends an email; it only tests the connection and login.
require('dotenv').config();
const dns = require('node:dns').promises;
const net = require('node:net');
const tls = require('node:tls');
const nodemailer = require('nodemailer');

const HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const user = (process.env.SMTP_USER || '').trim();
const pass = process.env.SMTP_PASS || '';

function line(label, value) { console.log(`${label.padEnd(28)} ${value}`); }

function tcp(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: HOST, port, timeout: 8000 });
    socket.on('connect', () => { socket.destroy(); resolve('open'); });
    socket.on('timeout', () => { socket.destroy(); resolve('timed out'); });
    socket.on('error', (error) => resolve(`error ${error.code}`));
    // Antivirus or firewall software sometimes closes the connection without an error.
    socket.on('close', () => resolve('closed by something on this PC'));
  });
}

function tlsHandshake() {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: HOST, port: 465, servername: HOST, timeout: 8000 });
    socket.on('secureConnect', () => {
      const issuer = socket.getPeerCertificate()?.issuer || {};
      socket.end();
      resolve({ ok: true, issuer: [issuer.O, issuer.CN].filter(Boolean).join(' / ') || 'unknown' });
    });
    socket.on('timeout', () => { socket.destroy(); resolve({ ok: false, error: 'timed out' }); });
    socket.on('error', (error) => resolve({ ok: false, error: `${error.code || ''} ${error.message}`.trim() }));
    socket.on('close', () => resolve({ ok: false, error: 'connection closed by something on this PC' }));
  });
}

async function login(port) {
  try {
    await nodemailer.createTransport({ host: HOST, port, secure: port === 465, auth: { user, pass: pass.trim() }, connectionTimeout: 10000, greetingTimeout: 10000 }).verify();
    return { ok: true };
  } catch (error) {
    return { ok: false, code: error.code, message: error.message };
  }
}

// Keeps the check running until every test has answered, even if a connection
// is dropped silently.
const keepAlive = setInterval(() => {}, 1000);
process.on('exit', (code) => { if (code === 0 && !finished) console.log('\nThe check stopped early: a connection was dropped without an error. Avast or a firewall is the likely cause.'); });
let finished = false;

(async () => {
  console.log('\nSalbarKain email check\n');
  line('Computer clock', new Date().toString());
  line('SMTP_USER', user ? user.replace(/^(.{2}).*(@.*)$/, '$1***$2') : 'MISSING');
  line('SMTP_PASS', pass ? `${pass.trim().length} characters${/\s/.test(pass.trim()) ? ' (HAS SPACES, remove them)' : ''}` : 'MISSING');
  line('SMTP_PORT / SMTP_SECURE', `${process.env.SMTP_PORT || '587 (default)'} / ${process.env.SMTP_SECURE || 'false (default)'}`);

  let found = true;
  try { line('Gmail server address', (await dns.lookup(HOST)).address); } catch (error) { found = false; line('Gmail server address', `NOT FOUND (${error.code})`); }
  const port465 = await tcp(465);
  const port587 = await tcp(587);
  line('Port 465 reachable', port465);
  line('Port 587 reachable', port587);
  const handshake = await tlsHandshake();
  line('Secure handshake (465)', handshake.ok ? `OK, certificate from ${handshake.issuer}` : `FAILED: ${handshake.error}`);
  const on465 = await login(465);
  line('Gmail login on 465', on465.ok ? 'OK' : `FAILED: ${on465.code} ${on465.message}`);
  const on587 = await login(587);
  line('Gmail login on 587', on587.ok ? 'OK' : `FAILED: ${on587.code} ${on587.message}`);

  console.log('\nWhat this means:');
  if (!user || !pass) console.log('- SMTP_USER or SMTP_PASS is missing from server/.env.');
  else if (!found) console.log('- This PC cannot look up smtp.gmail.com. Check that the internet connection works.');
  else if (port465 !== 'open' && port587 !== 'open') console.log('- Both Gmail email ports are blocked for Node. If Avast is installed, untick its Mail Shield "Scan outbound emails (SMTP)"\n  or pause Avast for 10 minutes; otherwise allow node.exe in your firewall, or try your phone hotspot.');
  else if (on465.ok || on587.ok) {
    const port = on465.ok ? 465 : 587;
    console.log(`- Email works. Use SMTP_PORT=${port} and SMTP_SECURE=${port === 465} in server/.env, then restart the backend.`);
  } else if ([on465, on587].some((r) => r.code === 'EAUTH')) {
    console.log('- The connection works but Gmail rejected the login. SMTP_PASS must be a 16-character app password');
    console.log('  created on the same Gmail account as SMTP_USER (myaccount.google.com/apppasswords).');
  } else if (port465 !== 'open' || port587 !== 'open' || /closed by/.test(handshake.error || '')) {
    console.log('- Something on this PC is closing email connections. With Avast installed, untick Menu > Settings >');
    console.log('  Protection > Core Shields > Mail Shield > "Scan outbound emails (SMTP)", or pause Avast for 10 minutes and run this again.');
  } else if (handshake.ok && !/google/i.test(handshake.issuer)) {
    console.log(`- Something on this PC is intercepting email connections ("${handshake.issuer}").`);
    console.log('  Turn off your antivirus "Mail Shield", "Email protection" or "SSL scanning" and run this again.');
  } else {
    console.log('- Gmail is reachable but the secure connection is being cut off before login.');
    console.log('  Usually your antivirus or your Wi-Fi network. Try your phone hotspot, or pause the antivirus, and run this again.');
  }
  console.log('');
  finished = true;
  clearInterval(keepAlive);
})();
