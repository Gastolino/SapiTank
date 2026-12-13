/** The landing page: the empty tank, the sign-in form, or a way back in for an owner already signed in. */
import { $, ApiError, api, notice } from './api';
import { runEmptyTank } from './emptyTank';
import { passkeyTrouble, usePasskey } from './passkeyClient';

runEmptyTank($<HTMLCanvasElement>('tank'));

const q = new URLSearchParams(location.search);
if (q.get('link') === 'expired') notice('That link has expired or was used. Ask for a new one.');
else if (q.get('signin')) notice('Sign in to visit your tank.');
else if (q.get('deleted')) notice('Your account and your tank are deleted.');

void api<{ email: string; level: number }>('/api/me').then(
  (me) => {
    $('who').textContent = me.email;
    $('signed-in').hidden = false;
    $('signin').hidden = true;
    // A browser that followed an email link but has not passed the passkey goes back to finish.
    $('in-rows').hidden = me.level < 2;
    $('halfway').hidden = me.level >= 2;
  },
  () => undefined,
);

$('passkey-button').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('passkey-button');
  button.disabled = true;
  try {
    await usePasskey();
    location.href = '/tank';
  } catch (err) {
    notice(passkeyTrouble(err));
  } finally {
    button.disabled = false;
  }
});

$('about-button').addEventListener('click', () => {
  const about = $('about');
  about.hidden = !about.hidden;
  $('about-button').setAttribute('aria-expanded', String(!about.hidden));
  $('about-button').classList.toggle('on', !about.hidden);
});

$('signin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $<HTMLInputElement>('email').value.trim();
  const button = $('signin-form').querySelector('button')!;
  button.disabled = true;
  try {
    const r = await api<{ ok: boolean; review?: boolean }>('/api/auth/request', { method: 'POST', body: { email } });
    if (r.review) {
      // App Review's account: the code in the review notes stands in for the email link.
      $('review-form').hidden = false;
      $<HTMLInputElement>('review-code').focus();
      notice('Enter the review code.');
      return;
    }
    notice(`A link is on its way to ${email}. It works once, for fifteen minutes.`);
  } catch (err) {
    const code = err instanceof ApiError ? err.code : '';
    notice(
      code === 'bad_email'
        ? 'That address does not look right.'
        : code === 'too_many'
          ? 'Too many links asked for. Use the newest one, or wait a while.'
          : 'The email could not be sent. Try again in a few minutes.',
    );
  } finally {
    button.disabled = false;
  }
});

$('review-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api<{ next: string }>('/api/auth/review', {
      method: 'POST',
      body: { email: $<HTMLInputElement>('email').value.trim(), code: $<HTMLInputElement>('review-code').value },
    });
    location.href = r.next;
  } catch (err) {
    notice(err instanceof ApiError && err.code === 'too_many' ? 'Too many tries. Wait an hour.' : 'That code is not right.');
  }
});
