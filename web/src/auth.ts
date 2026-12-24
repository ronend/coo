// Sign-in with Cognito, from coo's own form. The password and code go straight
// to Cognito and are never stored. A forgotten password and a new user's first
// sign-in use Cognito's own pages, which return here with a code (PKCE).
//
// Kept in the browser:
// - on a trusted device, in localStorage: the refresh token, good for 30 days
// - otherwise, in sessionStorage: the access token, for this tab and one hour
// - in sessionStorage, while on Cognito's pages: what is needed to come back

const COGNITO = `https://${import.meta.env.VITE_COGNITO_DOMAIN}`;
const COGNITO_API = 'https://cognito-idp.us-east-1.amazonaws.com/';
const CLIENT_ID: string = import.meta.env.VITE_COGNITO_CLIENT_ID;
const APP = window.location.origin;
const PENDING = 'coo.sign-in';
const TRUSTED = 'coo.trusted-device';
const SESSION = 'coo.session';

let accessToken = '';
let refreshToken = ''; // only to cancel it when signing out

export const getToken = () => accessToken;

function keep(access: string, refresh: string, trust: boolean): void {
  accessToken = access;
  refreshToken = refresh;
  if (trust) localStorage.setItem(TRUSTED, refresh);
  else sessionStorage.setItem(SESSION, access);
}

function forget(): void {
  localStorage.removeItem(TRUSTED);
  sessionStorage.removeItem(SESSION);
  accessToken = '';
}

// --- coo's form ---

/** A message to show. `restart` means the password is needed again. */
export class SignInError extends Error {
  constructor(message: string, readonly restart = false) {
    super(message);
  }
}

/** Asks for the authenticator code. Call it with the code to finish signing in. */
export type EnterCode = (code: string) => Promise<void>;

/** Check the password. Returns the next step, or nothing if the browser is leaving for Cognito's pages. */
export async function signIn(email: string, password: string, trust: boolean): Promise<EnterCode | void> {
  const first = await callCognito('InitiateAuth', {
    AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: password },
  });
  // Anything else is a first sign-in: choose a password and set up the authenticator app.
  if (first.ChallengeName !== 'SOFTWARE_TOKEN_MFA') return openCognito('/oauth2/authorize', trust);

  return async (code) => {
    const { AuthenticationResult: tokens } = await callCognito('RespondToAuthChallenge', {
      ChallengeName: 'SOFTWARE_TOKEN_MFA',
      Session: first.Session,
      ChallengeResponses: { USERNAME: email, SOFTWARE_TOKEN_MFA_CODE: code },
    });
    keep(tokens.AccessToken, tokens.RefreshToken, trust);
  };
}

async function callCognito(action: string, body: object) {
  const response = await fetch(COGNITO_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': `AWSCognitoIdentityProviderService.${action}`,
    },
    body: JSON.stringify({ ClientId: CLIENT_ID, ...body }),
  }).catch(() => {
    throw new SignInError("Can't reach the sign-in service. Check your connection and try again.");
  });
  const result = await response.json().catch(() => ({}));
  if (response.ok) return result;

  const problem = String(result.__type).split('#').pop();
  if (problem === 'CodeMismatchException') throw new SignInError('That code is wrong. Try the newest one.');
  if (problem === 'ExpiredCodeException') throw new SignInError('That code was already used. Wait for the next one.');
  if (problem === 'PasswordResetRequiredException') throw new SignInError('Your password must be reset. Use “Forgot your password?”.');
  if (problem === 'NotAuthorizedException') {
    if (/attempts/i.test(result.message)) throw new SignInError('Too many tries. Wait a few minutes and try again.', true);
    if (action === 'InitiateAuth') throw new SignInError('Wrong email or password.');
    throw new SignInError('That took too long. Enter your password again.', true);
  }
  if (/TooManyRequests|LimitExceeded/.test(problem!)) throw new SignInError('Too many tries. Wait a few minutes and try again.');
  throw new SignInError("Sign-in didn't work. Try again.", true);
}

// --- Cognito's pages ---

export const resetPassword = (trust: boolean) => openCognito('/forgotPassword', trust);

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

async function openCognito(page: string, trust: boolean): Promise<void> {
  const verifier = random();
  const state = random();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  // After signing in, return to the same filters or file.
  const returnTo = window.location.pathname + window.location.search;
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, trust, returnTo }));

  window.location.assign(`${COGNITO}${page}?${new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: APP,
    scope: 'openid',
    state,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
  })}`);
}

const requestTokens = (values: Record<string, string>) =>
  fetch(`${COGNITO}/oauth2/token`, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT_ID, ...values }) });

/** Finish a sign-in that Cognito's pages sent back. */
async function comeBack(params: URLSearchParams): Promise<void> {
  const pending = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null');
  sessionStorage.removeItem(PENDING);
  window.history.replaceState(null, '', pending?.returnTo ?? '/');
  const code = params.get('code');
  if (!code || !pending || pending.state !== params.get('state')) throw new Error('Sign-in failed');

  const response = await requestTokens({
    grant_type: 'authorization_code', redirect_uri: APP, code, code_verifier: pending.verifier,
  });
  if (!response.ok) throw new Error('Sign-in failed');
  const tokens = await response.json();
  keep(tokens.access_token, tokens.refresh_token, pending.trust);
}

// --- Staying signed in ---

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
  forget();
  window.location.reload();
  return false;
}

/** Run once when the page loads. True when signed in. Throws if a sign-in failed. */
export async function start(): Promise<boolean> {
  const params = new URLSearchParams(window.location.search);
  if (params.has('code') || params.has('error')) await comeBack(params);
  else if (!(await refresh())) accessToken = sessionStorage.getItem(SESSION) ?? '';
  return accessToken !== '';
}

/** Sign out, and stop trusting this device. */
export async function signOut(): Promise<void> {
  const token = localStorage.getItem(TRUSTED) ?? refreshToken;
  forget();
  // Best effort: the answer can't be read from another address, and signing out must work offline too.
  if (token) {
    await fetch(`${COGNITO}/oauth2/revoke`, {
      method: 'POST', mode: 'no-cors', body: new URLSearchParams({ token, client_id: CLIENT_ID }),
    }).catch(() => {});
  }
  // Ends the session Cognito's own pages may have.
  window.location.assign(`${COGNITO}/logout?${new URLSearchParams({ client_id: CLIENT_ID, logout_uri: APP })}`);
}
