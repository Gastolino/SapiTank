/** The landing page: the sign-in form, or a way back to the tank for an owner already signed in. */
import { $, api, notice } from './api';

const q = new URLSearchParams(location.search);
if (q.get('link') === 'expired') notice('That link has expired or was already used. Ask for a new one below.');
else if (q.get('signin')) notice('Sign in to visit your tank.');
else if (q.get('deleted')) notice('Your account and your tank are deleted.');

void api<{ email: string }>('/api/me').then(
  (me) => {
    $('who').textContent = me.email;
    $('signed-in').hidden = false;
    $('signin').hidden = true;
    $('nav-in').hidden = false;
  },
  () => undefined,
);

$('signin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $<HTMLInputElement>('email').value.trim();
  const button = $('signin-form').querySelector('button')!;
  button.disabled = true;
  try {
    await api('/api/auth/request', { method: 'POST', body: { email } });
    notice(`A link is on its way to ${email}. It works once, within fifteen minutes.`);
  } catch {
    notice('That address does not look right. Check it and try again.');
  } finally {
    button.disabled = false;
  }
});
