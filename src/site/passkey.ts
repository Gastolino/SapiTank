/**
 * The passkey step, after an email link: a new owner makes their passkey and
 * sees their recovery codes; a returning owner confirms with theirs, or with a
 * recovery code if they lost it.
 */
import { $, ApiError, api, notice } from './api';
import { makePasskey, passkeysWork, passkeyTrouble, showCodes, usePasskey } from './passkeyClient';

const asked = new URLSearchParams(location.search).get('next');
const next = asked === '/account' ? '/account' : '/tank';

const show = (...ids: string[]) => {
  for (const id of ['make', 'use', 'recover', 'codes', 'again']) $(id).hidden = !ids.includes(id);
};

const showRecoveryCodes = (codes: string[]) => {
  showCodes($('code-list'), codes, $<HTMLButtonElement>('copy'));
  show('codes');
  notice('');
};

const run = async (button: HTMLButtonElement, work: () => Promise<void>) => {
  button.disabled = true;
  notice('');
  try {
    await work();
  } catch (err) {
    notice(passkeyTrouble(err));
  } finally {
    button.disabled = false;
  }
};

void (async () => {
  let me: { email: string; level: number; passkeys?: number };
  try {
    me = await api('/api/me');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) location.href = '/?signin=1';
    return;
  }
  if (me.level >= 2) {
    location.href = next;
    return;
  }
  $('who').textContent = `Signed in as ${me.email}`;
  if (!passkeysWork()) $('unsupported').hidden = false;
  if (!me.passkeys) show('make');
  else show('use', 'recover');
})();

$('make-button').addEventListener('click', (e) =>
  run(e.currentTarget as HTMLButtonElement, async () => {
    const r = await makePasskey();
    if (r.codes) showRecoveryCodes(r.codes);
    else location.href = next;
  }),
);

$('use-button').addEventListener('click', (e) =>
  run(e.currentTarget as HTMLButtonElement, async () => {
    await usePasskey();
    location.href = next;
  }),
);

$('recover-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('code');
  try {
    const r = await api<{ left: number }>('/api/recovery/use', { method: 'POST', body: { code: input.value } });
    input.value = '';
    show('again');
    notice(r.left === 1 ? 'One recovery code is left.' : `${r.left} recovery codes are left.`);
  } catch (err) {
    notice(err instanceof ApiError && err.code === 'too_many' ? 'Too many tries. Wait an hour, or use an email link again later.' : 'That code does not work. Check it and try again.');
  }
});

$('again-button').addEventListener('click', (e) =>
  run(e.currentTarget as HTMLButtonElement, async () => {
    await makePasskey();
    location.href = next;
  }),
);
$('later').addEventListener('click', () => (location.href = next));
$('saved').addEventListener('click', () => (location.href = next));
