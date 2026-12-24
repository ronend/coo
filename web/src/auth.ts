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
const LAST = 'coo.last-sign-in'; // a time, so a reload can skip coo's sign-in page
const COGNITO_SESSION = 60 * 60 * 1000;

let accessToken = '';
let refreshToken = ''; // only to cancel it when signing out

export const getToken = () => accessToken;

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** Go to the Cognito sign-in page. The browser leaves this page. */
export async function signIn(trust: boolean): Promise<void> {
  const verifier = random();
  const state = random();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  // After signing in, return to the same filters or file.
  const url = new URL(window.location.href);
  for (const name of ['code', 'state', 'error', 'error_description']) url.searchParams.delete(name);
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, trust, returnTo: url.pathname + url.search }));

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

/** Call when the access token has expired. False when the page is reloading to ask the user to sign in. */
export async function renew(): Promise<boolean> {
  if (await refresh()) return true;
  sessionStorage.removeItem(LAST);
  window.location.reload();
  return false;
}

const requestTokens = (values: Record<string, string>) =>
  fetch(`${COGNITO}/oauth2/token`, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT_ID, ...values }) });

/** Sign out, and stop trusting this device. */
export async function signOut(): Promise<void> {
  const token = localStorage.getItem(TRUSTED) ?? refreshToken;
  localStorage.removeItem(TRUSTED);
  sessionStorage.removeItem(LAST);
  accessToken = '';
  // Best effort: the answer can't be read from another address, and signing out must work offline too.
  await fetch(`${COGNITO}/oauth2/revoke`, {
    method: 'POST', mode: 'no-cors', body: new URLSearchParams({ token, client_id: CLIENT_ID }),
  }).catch(() => {});
  window.location.assign(`${COGNITO}/logout?${new URLSearchParams({ client_id: CLIENT_ID, logout_uri: APP })}`);
}

/**
 * Run once when the page loads. "leaving" means the browser is on its way to
 * Cognito. Throws if a sign-in failed, rather than trying again by itself,
 * which could loop.
 */
export async function start(): Promise<'signed-in' | 'signed-out' | 'leaving'> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (!code && !params.has('error')) {
    if (await refresh()) return 'signed-in';
    // Cognito still knows someone who signed in here within the hour, and won't ask.
    if (Date.now() - Number(sessionStorage.getItem(LAST)) > COGNITO_SESSION) {
      sessionStorage.removeItem(LAST);
      return 'signed-out';
    }
    await signIn(false);
    return 'leaving';
  }

  const pending = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null');
  sessionStorage.removeItem(PENDING);
  const last = sessionStorage.getItem(LAST);
  sessionStorage.removeItem(LAST); // set again below, if this works
  window.history.replaceState(null, '', pending?.returnTo ?? '/');
  if (!code || !pending || pending.state !== params.get('state')) throw new Error('Sign-in failed');

  const response = await requestTokens({
    grant_type: 'authorization_code', redirect_uri: APP, code, code_verifier: pending.verifier,
  });
  if (!response.ok) throw new Error('Sign-in failed');
  const tokens = await response.json();
  accessToken = tokens.access_token;
  refreshToken = tokens.refresh_token;
  // Cognito's hour isn't extended by a reload, so keep the first time.
  sessionStorage.setItem(LAST, last ?? String(Date.now()));
  if (pending.trust) localStorage.setItem(TRUSTED, refreshToken);
  return 'signed-in';
}
