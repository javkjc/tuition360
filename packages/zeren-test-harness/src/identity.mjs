// Generic test-identity JWT/JWKS plumbing. Understands the generic concept
// of "a signed identity token verified against a JWKS endpoint" — it does
// not know what claims an application's identity provider requires, what
// header carries the token, or anything about @zeren/reusable-auth's
// internals. A consuming application supplies its own issuer, audience,
// and claim shape (see scripts/perf/harness.mjs for Tuition360's adapter).
import { generateKeyPair, SignJWT, exportJWK } from "jose";

/** Generates a fresh RS256 keypair for one test run's identity provider. */
export async function generateTestKeyPair() {
  return generateKeyPair("RS256");
}

/**
 * Signs a test identity token.
 * @param {CryptoKey} privateKey
 * @param {object} options
 * @param {Record<string, unknown>} options.claims - Application-defined claims (e.g. `{ email }`).
 * @param {string} options.issuer
 * @param {string} options.audience
 * @param {number} [options.issuedAt] - Unix seconds; defaults to a fixed past timestamp for deterministic tests.
 * @param {number} [options.expiresAt] - Unix seconds; defaults to a far-future timestamp so tokens never expire mid-suite.
 */
export async function signTestIdentityToken(privateKey, { claims = {}, issuer, audience, issuedAt = 1700000000, expiresAt = 4102444800 }) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAt)
    .sign(privateKey);
}

/**
 * Monkeypatches `globalThis.fetch` so a request to `jwksUrl` resolves to a
 * JWKS document exposing `publicKey`, and every other request passes
 * through unchanged. Needed because some route handlers verify tokens
 * against a real, injectable key set while others fall back to fetching a
 * remote JWKS endpoint — this makes both paths resolve to the same test key
 * without forking route dispatch by handler.
 * @returns {() => void} a function that restores the original `fetch`.
 */
export async function mockJwksEndpoint(jwksUrl, publicKey) {
  const jwk = await exportJWK(publicKey);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === jwksUrl) {
      return new Response(JSON.stringify({ keys: [{ ...jwk, alg: "RS256", use: "sig" }] }), { headers: { "content-type": "application/json" } });
    }
    return realFetch(input, init);
  };
  return () => { globalThis.fetch = realFetch; };
}
