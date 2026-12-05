/** The browser's side of passkeys, shared by the pages: making one, using one, and showing recovery codes. */
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { ApiError, api } from './api';

export const passkeysWork = (): boolean => browserSupportsWebAuthn();

/** A name for a passkey that says where it was made, such as IPHONE or MAC. */
const deviceName = (): string => {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac OS X|Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Passkey';
};

/** Makes a passkey on this device for the signed-in owner; the first one comes with recovery codes. */
export const makePasskey = async (): Promise<{ codes?: string[] }> => {
  const optionsJSON = await api<Parameters<typeof startRegistration>[0]['optionsJSON']>('/api/passkey/register/options', { method: 'POST' });
  const response = await startRegistration({ optionsJSON });
  return api<{ ok: true; codes?: string[] }>('/api/passkey/register/verify', { method: 'POST', body: { response, name: deviceName() } });
};

/** Asks the device for a passkey: the signed-in owner's, or, from the landing page, any this device holds for the site. */
export const usePasskey = async (): Promise<void> => {
  const optionsJSON = await api<Parameters<typeof startAuthentication>[0]['optionsJSON']>('/api/passkey/login/options', { method: 'POST' });
  const response = await startAuthentication({ optionsJSON });
  await api('/api/passkey/login/verify', { method: 'POST', body: { response } });
};

/** What went wrong, in the owner's terms. */
export const passkeyTrouble = (err: unknown): string => {
  const name = (err as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return 'The passkey was not used. Try again when you are ready.';
  if (name === 'InvalidStateError') return 'This device already has a passkey for your tank.';
  if (err instanceof ApiError && err.code === 'unknown_passkey') return 'That passkey does not belong to this tank.';
  if (err instanceof ApiError && err.code === 'reauth') return 'Confirm with your passkey first.';
  return 'That did not work. Try again in a moment.';
};

/** Fills a panel with recovery codes, and a button that copies them. */
export const showCodes = (list: HTMLElement, codes: string[], copy: HTMLButtonElement): void => {
  list.replaceChildren(
    ...codes.map((c) => {
      const p = document.createElement('p');
      p.textContent = c;
      p.style.margin = '0';
      return p;
    }),
  );
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Copy them by hand';
    }
  };
};
