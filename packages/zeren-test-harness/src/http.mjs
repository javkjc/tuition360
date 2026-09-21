// Generic authenticated-request construction. Knows nothing about which
// header carries an identity token, what a valid path looks like for any
// particular application, or how the token itself was produced — those are
// supplied by the caller.

/**
 * Builds a function that constructs a `Request` carrying a fresh identity
 * token on the header the caller names.
 * @param {object} options
 * @param {string} options.baseUrl - Origin every request is built against (e.g. `"https://app.example.invalid"`).
 * @param {string} options.authHeaderName - Header the identity token is carried on (e.g. Tuition360's `"Cf-Access-Jwt-Assertion"`).
 * @param {() => Promise<string>} options.tokenProvider - Produces a fresh token for each request.
 * @param {string} [options.originHeaderValue] - `Origin` header value for non-GET requests, when the application enforces same-origin mutation checks.
 */
export function createAuthenticatedRequestFactory({ baseUrl, authHeaderName, tokenProvider, originHeaderValue }) {
  return async function requestAs(method, path, body) {
    const token = await tokenProvider();
    const headers = { [authHeaderName]: token, "Content-Type": "application/json" };
    if (method !== "GET" && originHeaderValue) headers.Origin = originHeaderValue;
    return new Request(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  };
}
