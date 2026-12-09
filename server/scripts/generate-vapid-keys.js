// Prints a new key pair for phone alerts (Web Push). Run once:
//   npm run vapid --workspace server
// Put both values in Render (and your own server/.env for local testing).
// Keep the private key secret; changing the keys signs everyone out of alerts.
const webpush = require('web-push');

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
console.log('Add these to the server environment (Render > Environment, and server/.env):\n');
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:your-team-email@example.com');
