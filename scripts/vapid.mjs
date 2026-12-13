// Generates a VAPID key pair. Run: node scripts/vapid.mjs
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
const b64url = (b) => Buffer.from(b).toString("base64url");
console.log("VAPID_PUBLIC (put in wrangler.toml [vars]):\n" + b64url(pub));
console.log("\nVAPID_PRIVATE_JWK (npx wrangler secret put VAPID_PRIVATE_JWK):\n" + JSON.stringify(jwk));
