/** The account page: the fish's mind (subscription or own key), linked services, starting over and deleting. */
import { $, ApiError, api, notice } from './api';

interface Me {
  email: string;
  mind: 'subscription' | 'own_key' | null;
  subscription: { status: string | null; until: number | null; available: boolean };
  ownKey: boolean;
}

interface Service {
  id: string;
  label: string;
  platform: 'web' | 'iphone';
  available: boolean;
  enabled: boolean;
}

const q = new URLSearchParams(location.search);
const said: Record<string, string> = {
  subscribed: 'Thank you. Your fish has a mind from now on; it may take a minute to show here.',
  spotify: 'Spotify is linked.',
  failed: 'Linking did not work. Try again in a moment.',
  declined: 'Linking was cancelled.',
};
if (q.get('subscribed')) notice(said.subscribed);
const link = q.get('link');
if (link && said[link]) notice(said[link]);

const day = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

const signedOut = (err: unknown): boolean => {
  if (err instanceof ApiError && err.status === 401) {
    location.href = '/?signin=1';
    return true;
  }
  return false;
};

/** Sends the owner to a page Stripe hosts, for paying or for managing what they pay. */
const toStripe = async (path: string): Promise<void> => {
  try {
    const r = await api<{ url: string }>(path, { method: 'POST' });
    location.href = r.url;
  } catch (err) {
    if (!signedOut(err)) notice('Stripe could not be reached. Try again in a moment.');
  }
};

async function showMe(): Promise<void> {
  let me: Me;
  try {
    me = await api<Me>('/api/me');
  } catch (err) {
    if (!signedOut(err)) notice('Your account could not be loaded. Reload the page to try again.');
    return;
  }
  $('who').textContent = `Signed in as ${me.email}.`;
  const sub = me.subscription;
  const subscribed = me.mind === 'subscription';
  $('mind-status').textContent = subscribed
    ? `Your fish has a mind through your subscription${sub.until ? `, paid until ${day(sub.until)}` : ''}.`
    : me.mind === 'own_key'
      ? 'Your fish has a mind through your own Claude key.'
      : 'Your fish has no mind yet. It lives and grows all the same; its wishes stay closed until it has one.';
  $('subscribe').hidden = !sub.available || subscribed;
  $('manage').hidden = !sub.available || !sub.status;
  $('billing-off').hidden = sub.available;
  $('key-remove').hidden = !me.ownKey;
  $<HTMLInputElement>('key').placeholder = me.ownKey ? 'A key is saved. Paste a new one to replace it.' : 'sk-ant-...';
}

async function showLinks(): Promise<void> {
  let services: Service[];
  try {
    services = (await api<{ services: Service[] }>('/api/links')).services;
  } catch (err) {
    signedOut(err);
    return;
  }
  const list = $('links');
  list.replaceChildren();
  for (const s of services) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = s.label;
    li.append(name);
    const act = document.createElement('span');
    if (s.id === 'presence') act.textContent = 'Always on';
    else if (s.platform === 'iphone') {
      act.textContent = 'In the iPhone app';
      act.className = 'dim';
    } else if (!s.available) {
      act.textContent = 'Not open yet';
      act.className = 'dim';
    } else {
      const b = document.createElement('button');
      b.className = s.enabled ? 'quiet' : '';
      b.textContent = s.enabled ? 'Unlink' : 'Link';
      b.addEventListener('click', () => void toggle(s, b));
      act.append(b);
    }
    li.append(act);
    list.append(li);
  }
}

async function toggle(s: Service, b: HTMLButtonElement): Promise<void> {
  b.disabled = true;
  try {
    if (s.enabled) {
      await api(`/api/links/${s.id}`, { method: 'DELETE' });
    } else if (s.id === 'spotify') {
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
    if (!signedOut(err)) notice(s.id === 'weather' ? 'Your browser did not share where you are, so the weather stays unlinked.' : 'That did not work. Try again in a moment.');
    b.disabled = false;
  }
}

$('subscribe').addEventListener('click', () => void toStripe('/api/billing/checkout'));
$('manage').addEventListener('click', () => void toStripe('/api/billing/portal'));

$('key-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('key');
  try {
    await api('/api/key', { method: 'PUT', body: { key: input.value } });
    input.value = '';
    notice('Your key is saved. Your fish asks with it from now on.');
    await showMe();
  } catch (err) {
    if (!signedOut(err)) notice('That does not look like a Claude key. A key starts with sk-ant-.');
  }
});

$('key-remove').addEventListener('click', async () => {
  try {
    await api('/api/key', { method: 'DELETE' });
    notice('Your key is removed from the server.');
    await showMe();
  } catch (err) {
    signedOut(err);
  }
});

$('reset').addEventListener('click', async () => {
  if (!confirm('Empty the tank? The fish and everything in the tank will be gone, and a new egg will rest on the gravel.')) return;
  try {
    await api('/api/tank', { method: 'DELETE' });
    location.href = '/tank';
  } catch (err) {
    signedOut(err);
  }
});

$('delete').addEventListener('click', async () => {
  if (!confirm('Delete your account? Your tank, your fish and everything the server keeps for you will be deleted. This cannot be undone.')) return;
  try {
    await api('/api/me', { method: 'DELETE' });
    location.href = '/?deleted=1';
  } catch (err) {
    if (!signedOut(err)) notice('The account could not be deleted. Try again in a moment.');
  }
});

$('signout').addEventListener('click', async (e) => {
  e.preventDefault();
  await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  location.href = '/';
});

void showMe();
void showLinks();
