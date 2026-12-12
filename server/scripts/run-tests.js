#!/usr/bin/env node
// Runs every check in server/tests/unit and prints PASS / FAIL with a summary.
//
//   npm test                      all checks (from the project folder)
//   npm test -- chat late         only files whose name contains "chat" or "late"
//   npm run test:security         the database tests (needs TEST_MONGODB_URI)
//
// The checks use stand-ins for MongoDB, email and phone alerts, so they never
// touch a real database or send anything. The command exits with code 1 when
// any check fails, so it can stop a deploy or a CI run.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(__dirname, '..', 'tests', 'unit');
const filters = process.argv.slice(2).map((word) => word.toLowerCase());
const files = fs.readdirSync(dir)
  .filter((name) => name.endsWith('.test.js'))
  .filter((name) => !filters.length || filters.some((word) => name.toLowerCase().includes(word)))
  .sort();

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const green = (text) => paint('32', text);
const red = (text) => paint('31', text);
const dim = (text) => paint('2', text);
const bold = (text) => paint('1', text);
const TIME_LIMIT_MS = 120000;
// The checks never use real services: drop database, email, upload, phone-alert
// and admin-code settings that may be set in this terminal.
const REAL_SERVICE_SETTINGS = /^(MONGODB_URI|TEST_MONGODB_URI|ADMIN_ACCESS_CODE|VAPID_.*|CLOUDINARY_.*|SMTP_.*|RESEND_.*|BREVO_.*|SENDGRID_.*|MAIL_.*|EMAIL_.*|GOOGLE_CLIENT_.*|JWT_SECRET|AUTH_LOG_HMAC_SECRET|AUTH_RATE_LIMIT|CLAIM_RATE_LIMIT)$/;
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !REAL_SERVICE_SETTINGS.test(key)));

function runFile(name) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(dir, name)], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...childEnv, NODE_ENV: 'test', NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const timer = setTimeout(() => { output += `\nStopped after ${TIME_LIMIT_MS / 1000} seconds.`; child.kill(); }, TIME_LIMIT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      const lines = output.split(/\r?\n/);
      const checks = lines.filter((line) => /^(ok|PASS)\s/.test(line)).map((line) => line.replace(/^(ok|PASS)\s+/, ''));
      resolve({ name, passed: code === 0, checks, output, seconds: (Date.now() - started) / 1000 });
    });
  });
}

(async () => {
  if (!files.length) {
    console.log(red(`No test files match: ${filters.join(', ')}`));
    process.exit(1);
  }
  console.log(bold(`\nSalbarKain checks: ${files.length} ${files.length === 1 ? 'file' : 'files'}\n`));
  const results = [];
  for (const name of files) {
    const result = await runFile(name);
    results.push(result);
    const label = name.replace(/\.test\.js$/, '');
    console.log(`${result.passed ? green('PASS') : red('FAIL')}  ${bold(label)} ${dim(`(${result.checks.length} checks, ${result.seconds.toFixed(1)}s)`)}`);
    for (const check of result.checks) console.log(`      ${green('✓')} ${check}`);
    if (!result.passed) {
      // Show what went wrong: the last lines of the file's output.
      const tail = result.output.trim().split(/\r?\n/).filter((line) => !/^(ok|PASS)\s/.test(line)).slice(-15);
      console.log(red('      ✗ failed here:'));
      for (const line of tail) console.log(red(`        ${line}`));
    }
  }
  const failed = results.filter((result) => !result.passed);
  const checks = results.reduce((sum, result) => sum + result.checks.length, 0);
  console.log('\n' + '-'.repeat(48));
  console.log(`Files:  ${green(`${results.length - failed.length} passed`)}${failed.length ? `, ${red(`${failed.length} failed`)}` : ''}  (${results.length} total)`);
  console.log(`Checks: ${checks} passed${failed.length ? ' (a failed file stops at its first failing check)' : ''}`);
  if (failed.length) console.log(red(`Failed: ${failed.map((result) => result.name.replace(/\.test\.js$/, '')).join(', ')}`));
  console.log(failed.length ? red(bold('RESULT: FAIL')) : green(bold('RESULT: ALL PASSED')));
  process.exit(failed.length ? 1 : 0);
})();
