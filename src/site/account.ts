/** The account page ("ME" in the tank): the fish's mind, the owner's Claude key, linked services and safety. */
import { $, ApiError, api, notice } from './api';

interface Me {
  email: string;
  mind: 'subscription' | 'own_key' | null;
  subscription: { status: string | null; until: number | null; available: boolean };
  key: { hint: string | null; checkedAt: number | null; ok: boolean | null } | null;
  freshUntil: number;
  sessions: number;
}

interface Service {
  id: string;
  label: string;
  platform: 'web' | 'iphone';
  available: boolean;
  enabled: boolean;
}

let me: Me | null = null;

const q = new URLSearchParams(location.search);
const said: Record<string, string> = {
  subscribed: 'Thank you. Your fish has a mind from now on.',
  spotify: 'Spotify is linked.',
  failed: 'Linking did not work. Try again in a moment.',
  declined: 'Linking was cancelled.',
};
if (q.get('subscribed')) notice(said.subscribed);
const link = q.get('link');
if (link && said[link]) notice(said[link]);

const when = (ms: number): string =>
  new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Handles what every call can answer: signed out, or a change that needs a fresh sign-in. Returns whether it did. */
const handled = (err: unknown): boolean => {
  if (!(err instanceof ApiError)) return false;
  if (err.status === 401) {
    location.href = '/?signin=1';
    return true;
  }
  if (err.code === 'reauth') {
    $('reauth').hidden = false;
    $('reauth').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return true;
  }
  return false;
};

const toStripe = async (path: string): Promise<void> => {
  try {
    location.href = (await api<{ url: string }>(path, { method: 'POST' })).url;
  } catch (err) {
    if (!handled(err)) notice('Stripe could not be reached. Try again in a moment.');
  }
};

async function showMe(): Promise<void> {
  try {
    me = await api<Me>('/api/me');
  } catch (err) {
    if (!handled(err)) notice('Your account could not be loaded. Reload the page.');
    return;
  }
  $('who').textContent = `Signed in as ${me.email}`;
  const sub = me.subscription;
  $('mind-status').textContent =
    me.mind === 'own_key'
      ? 'Your fish has a mind. It asks with your own Claude key.'
      : me.mind === 'subscription'
        ? `Your fish has a mind through your subscription${sub.until ? `, paid until ${when(sub.until)}` : ''}.`
        : 'No mind yet. Your fish lives and grows all the same; its wishes stay closed.';
  $('subscribe').hidden = !sub.available || me.mind === 'subscription';
  $('manage').hidden = !sub.available || !sub.status;
  $('billing-off').hidden = sub.available;

  const k = me.key;
  $('key-saved').hidden = !k;
  $('key-remove').hidden = !k;
  $('key-save').textContent = k ? 'Replace the key' : 'Save the key';
  if (k) {
    $('key-hint').textContent = `Key ending ${k.hint ?? '????'}`;
    $('key-state').textContent = k.ok === true ? 'Connected' : k.ok === false ? 'Refused' : 'Not checked';
    $('key-checked').textContent =
      k.ok === false
        ? 'Anthropic refused this key. Save a new one.'
        : k.checkedAt
          ? `Anthropic accepted it on ${when(k.checkedAt)}. Press it to check again.`
          : 'Press it to check it with Anthropic.';
  } else $('key-checked').textContent = 'No key saved.';
  $('sessions').textContent = me.sessions === 1 ? 'You are signed in on this device only.' : `You are signed in on ${me.sessions} devices.`;
}

async function showLinks(): Promise<void> {
  let services: Service[];
  try {
    services = (await api<{ services: Service[] }>('/api/links')).services;
  } catch (err) {
    handled(err);
    return;
  }
  const rows = services.map((s) => {
    const b = document.createElement('button');
    b.type = 'button';
    const name = document.createElement('span');
    name.textContent = s.label;
    const v = document.createElement('span');
    v.className = 'v';
    b.append(name, v);
    if (s.id === 'presence') {
      v.textContent = 'Always';
      b.disabled = true;
    } else if (s.platform === 'iphone') {
      v.textContent = 'iPhone app';
      b.disabled = true;
    } else if (!s.available) {
      v.textContent = 'Not open yet';
      b.disabled = true;
    } else {
      v.textContent = s.enabled ? 'On' : 'Off';
      b.addEventListener('click', () => void toggle(s, b));
    }
    return b;
  });
  $('links').replaceChildren(...rows);
}

async function toggle(s: Service, b: HTMLButtonElement): Promise<void> {
  b.disabled = true;
  try {
    if (s.enabled) await api(`/api/links/${s.id}`, { method: 'DELETE' });
    else if (s.id === 'spotify') {
      location.href = '/api/links/spotify/start';
      return;
    } else if (s.id === 'weather') {
      // Only a rounded place is kept on the server: enough for the weather, not enough to find a house.
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { maximumAge: 3_600_000, timeout: 15_000 }),
      );
      await api('/api/links/weather', { method: 'PUT', body: { enabled: true, lat: pos.coords.latitude, lon: pos.coords.longitude } });
    }
    await showLinks();
  } catch (err) {
    if (!handled(err)) notice(s.id === 'weather' ? 'Your browser did not share where you are, so the weather stays off.' : 'That did not work. Try again.');
    b.disabled = false;
  }
}

$('subscribe').addEventListener('click', () => void toStripe('/api/billing/checkout'));
$('manage').addEventListener('click', () => void toStripe('/api/billing/portal'));

$('key-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('key');
  const button = $<HTMLButtonElement>('key-save');
  button.disabled = true;
  notice('Checking the key with Anthropic...');
  try {
    await api('/api/key', { method: 'PUT', body: { key: input.value } });
    input.value = '';
    notice('The key is connected. Your fish asks with it from now on.');
    await showMe();
  } catch (err) {
    if (handled(err)) notice('');
    else {
      const code = err instanceof ApiError ? err.code : '';
      notice(
        code === 'bad_key'
          ? 'That does not look like a Claude key. A key starts with sk-ant-.'
          : code === 'key_refused'
            ? 'Anthropic refused that key. Check it in the Claude Console and paste it again.'
            : 'Anthropic could not be reached to check the key. Try again in a minute.',
      );
    }
  } finally {
    button.disabled = false;
  }
});

$('key-check').addEventListener('click', async () => {
  notice('Checking the key with Anthropic...');
  try {
    const r = await api<{ ok: boolean }>('/api/key/check', { method: 'POST' });
    notice(r.ok ? 'Anthropic accepted the key. It is connected.' : 'Anthropic refused the key. Save a new one.');
    await showMe();
  } catch (err) {
    if (!handled(err)) notice('Anthropic could not be reached. Try again in a minute.');
  }
});

$('key-remove').addEventListener('click', async () => {
  if (!confirm('Remove the key? Your fish cannot ask anything until a new key or a subscription gives it a mind.')) return;
  try {
    await api('/api/key', { method: 'DELETE' });
    notice('The key is removed from the server.');
    await showMe();
  } catch (err) {
    handled(err);
  }
});

$('reauth-send').addEventListener('click', async () => {
  if (!me) return;
  try {
    await api('/api/auth/request', { method: 'POST', body: { email: me.email, next: '/account' } });
    notice(`A link is on its way to ${me.email}. It brings you back here.`);
    $('reauth').hidden = true;
  } catch {
    notice('The email could not be sent. Try again in a few minutes.');
  }
});

$('signout-all').addEventListener('click', async () => {
  if (!confirm('Sign out on every device, this one included?')) return;
  await api('/api/auth/logout-all', { method: 'POST' }).catch(() => undefined);
  location.href = '/';
});

$('reset').addEventListener('click', async () => {
  if (!confirm('Empty the tank? The fish and everything in it will be gone, and a new egg will rest on the gravel.')) return;
  try {
    await api('/api/tank', { method: 'DELETE' });
    location.href = '/tank';
  } catch (err) {
    handled(err);
  }
});

$('delete').addEventListener('click', async () => {
  if (!confirm('Delete your account? Your tank, your fish and everything the server keeps for you will be deleted. This cannot be undone.')) return;
  try {
    await api('/api/me', { method: 'DELETE' });
    location.href = '/?deleted=1';
  } catch (err) {
    if (!handled(err)) notice('The account could not be deleted. Try again in a moment.');
  }
});

$('signout').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  location.href = '/';
});

void showMe();
void showLinks();
