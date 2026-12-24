// Sign-in with Cognito: authorization code with PKCE.
// The access token is kept in memory only. sessionStorage holds just what is
// needed to finish a sign-in that is under way, and is cleared afterwards.
//
// On a device the user trusts, localStorage holds the refresh token, so they
// stay signed in for 30 days.

const COGNITO = `https://${import.meta.env.VITE_COGNITO_DOMAIN}`;
const CLIENT_ID: string = import.meta.env.VITE_COGNITO_CLIENT_ID;
const APP = window.location.origin;
const PENDING = 'coo.sign-in';
const TRUSTED = 'coo.trusted-device';

let accessToken = '';
let refreshToken = '';

export const getToken = () => accessToken;

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** Go to the Cognito sign-in page. The browser leaves this page. */
export async function signIn(): Promise<void> {
  const verifier = random();
  const state = random();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  // After signing in, return to the same filters or file.
  const url = new URL(window.location.href);
  for (const name of ['code', 'state', 'error', 'error_description']) url.searchParams.delete(name);
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, returnTo: url.pathname + url.search }));

  window.location.assign(`${COGNITO}/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: APP,
    scope: 'openid',
    state,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
  })}`);
}

export const isTrusted = () => localStorage.getItem(TRUSTED) !== null;

/** Stay signed in on this device, until signing out or for 30 days. */
export const trustDevice = () => localStorage.setItem(TRUSTED, refreshToken);

/** Get a new access token on a trusted device. False if the user must sign in. */
async function refresh(): Promise<boolean> {
  const stored = localStorage.getItem(TRUSTED);
  if (!stored) return false;
  const response = await requestTokens({ grant_type: 'refresh_token', refresh_token: stored });
  if (response.ok) {
    accessToken = (await response.json()).access_token;
    return true;
  }
  if (response.status !== 400) throw new Error('Sign-in failed'); // Cognito is unwell; the token may still be good
  localStorage.removeItem(TRUSTED);
  return false;
}

/** Call when the access token has expired. False when the browser is on its way to the sign-in page. */
export async function renew(): Promise<boolean> {
  if (await refresh()) return true;
  await signIn();
  return false;
}

const requestTokens = (values: Record<string, string>) =>
  fetch(`${COGNITO}/oauth2/token`, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT_ID, ...values }) });

/** Sign out, and stop trusting this device. */
export async function signOut(): Promise<void> {
  const token = localStorage.getItem(TRUSTED) ?? refreshToken;
  localStorage.removeItem(TRUSTED);
  accessToken = '';
  // Best effort: the answer can't be read from another address, and signing out must work offline too.
  await fetch(`${COGNITO}/oauth2/revoke`, {
    method: 'POST', mode: 'no-cors', body: new URLSearchParams({ token, client_id: CLIENT_ID }),
  }).catch(() => {});
  window.location.assign(`${COGNITO}/logout?${new URLSearchParams({ client_id: CLIENT_ID, logout_uri: APP })}`);
}

/**
 * Run once when the page loads. True when signed in; false when the browser is
 * on its way to the sign-in page. Throws if a sign-in failed, rather than
 * trying again by itself, which could loop.
 */
export async function start(): Promise<boolean> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (!code && !params.has('error')) return renew();

  const pending = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null');
  sessionStorage.removeItem(PENDING);
  window.history.replaceState(null, '', pending?.returnTo ?? '/');
  if (!code || !pending || pending.state !== params.get('state')) throw new Error('Sign-in failed');

  const response = await requestTokens({
    grant_type: 'authorization_code', redirect_uri: APP, code, code_verifier: pending.verifier,
  });
  if (!response.ok) throw new Error('Sign-in failed');
  const tokens = await response.json();
  accessToken = tokens.access_token;
  refreshToken = tokens.refresh_token;
  return true;
}
