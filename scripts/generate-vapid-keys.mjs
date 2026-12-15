// Generates the VAPID key pair for push notifications.
// Usage: npm run vapid
// Prints the public key (goes in wrangler.jsonc) and the private key (goes in a secret).
import { webcrypto as crypto } from "node:crypto";

const b64url = (buf) => Buffer.from(buf).toString("base64url");

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicRaw = await crypto.subtle.exportKey("raw", pair.publicKey);
const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);

console.log("\n1) Put this in wrangler.jsonc as VAPID_PUBLIC_KEY:\n");
console.log(b64url(publicRaw));
console.log("\n2) Run `npx wrangler secret put VAPID_PRIVATE_JWK` and paste this whole line:\n");
console.log(JSON.stringify(privateJwk));
console.log("\nKeep the private key secret. If you ever change these keys, existing subscribers must turn alerts on again.\n");
