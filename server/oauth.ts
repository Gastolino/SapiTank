/**
 * The services an owner links by OAuth, and what the server reads from each.
 * Every service asks for the narrowest scope that gives the fish what it takes:
 *
 *  - Spotify: recently played tracks (user-read-recently-played), read as when
 *    each play began and how long its track is. Titles never leave this file.
 *  - Gmail: the inbox's unread count (gmail.labels), read from the INBOX
 *    label. This scope cannot open a message, a subject or a sender.
 *  - Google Calendar: the owner's busy blocks for a day (calendar.freebusy),
 *    which carry no titles, places or guests.
 *
 * A refresh token is kept sealed in the links table; access tokens live only in
 * memory, for their hour.
 */

export type OAuthService = 'spotify' | 'gmail' | 'calendar';
export const OAUTH_SERVICES: OAuthService[] = ['spotify', 'gmail', 'calendar'];

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export interface Provider {
  service: OAuthService;
  authorize: string;
  token: string;
  scope: string;
  /** Extra parameters for the authorize URL. */
  extra: Record<string, string>;
  /** Spotify takes the client's credentials in a Basic header; Google in the form. */
  basicAuth: boolean;
  /** Where a refresh token is revoked when the owner unlinks, if the provider offers it. */
  revoke?: (token: string) => string;
}

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
/** Google returns a refresh token only with offline access, and again for a second link only when it asks for consent. */
const GOOGLE_EXTRA = { access_type: 'offline', prompt: 'consent' };
const googleRevoke = (t: string) => `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t)}`;

export const PROVIDERS: Record<OAuthService, Provider> = {
  spotify: {
    service: 'spotify',
    authorize: 'https://accounts.spotify.com/authorize',
    token: 'https://accounts.spotify.com/api/token',
    scope: 'user-read-recently-played',
    extra: {},
    basicAuth: true,
  },
  gmail: {
    service: 'gmail',
    authorize: GOOGLE_AUTH,
    token: GOOGLE_TOKEN,
    scope: 'https://www.googleapis.com/auth/gmail.labels',
    extra: GOOGLE_EXTRA,
    basicAuth: false,
    revoke: googleRevoke,
  },
  calendar: {
    service: 'calendar',
    authorize: GOOGLE_AUTH,
    token: GOOGLE_TOKEN,
    scope: 'https://www.googleapis.com/auth/calendar.freebusy',
    extra: GOOGLE_EXTRA,
    basicAuth: false,
    revoke: googleRevoke,
  },
};

export const isOAuthService = (s: string): s is OAuthService => (OAUTH_SERVICES as string[]).includes(s);

export const authorizeUrl = (p: Provider, client: OAuthClient, redirectUri: string, state: string): string =>
  `${p.authorize}?${new URLSearchParams({ client_id: client.clientId, response_type: 'code', redirect_uri: redirectUri, scope: p.scope, state, ...p.extra })}`;

/** Asks the provider's token endpoint, with the client's credentials where the provider wants them. */
export const tokenRequest = async (f: typeof fetch, p: Provider, client: OAuthClient, form: Record<string, string>): Promise<Response> => {
  const body = new URLSearchParams(p.basicAuth ? form : { ...form, client_id: client.clientId, client_secret: client.clientSecret });
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (p.basicAuth) headers.authorization = `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')}`;
  return f(p.token, { method: 'POST', headers, body: body.toString() });
};

/** One play: when it began, in milliseconds since 1970, and its track's length. */
export interface Play {
  at: number;
  ms: number;
}

/** Spotify's recently played list, as plays; the titles and artists are dropped here. */
export const readPlays = async (f: typeof fetch, access: string): Promise<Play[] | null> => {
  const res = await f('https://api.spotify.com/v1/me/player/recently-played?limit=50', { headers: { authorization: `Bearer ${access}` } });
  if (!res.ok) return null;
  const j = (await res.json()) as { items?: { played_at?: string; track?: { duration_ms?: number } }[] };
  return (j.items ?? [])
    .map((i) => ({ at: Date.parse(i.played_at ?? ''), ms: Number(i.track?.duration_ms) }))
    .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.ms) && p.ms > 0);
};

/** The number of unread conversations in the inbox, as Gmail counts them. */
export const readUnread = async (f: typeof fetch, access: string): Promise<number | null> => {
  const res = await f('https://gmail.googleapis.com/gmail/v1/users/me/labels/INBOX', { headers: { authorization: `Bearer ${access}` } });
  if (!res.ok) return null;
  const j = (await res.json()) as { threadsUnread?: number; messagesUnread?: number };
  const n = j.threadsUnread ?? j.messagesUnread;
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
};

/** A busy block, in milliseconds since 1970. */
export interface Busy {
  start: number;
  end: number;
}

/** The longest span the board asks about: a day and a half covers any owner's day in any time zone. */
export const BUSY_SPAN_MAX = 36 * 3_600_000;

/** The owner's busy blocks on their primary calendar between two times. */
export const readBusy = async (f: typeof fetch, access: string, from: number, to: number): Promise<Busy[] | null> => {
  const res = await f('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
    body: JSON.stringify({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), items: [{ id: 'primary' }] }),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { calendars?: Record<string, { busy?: { start?: string; end?: string }[] }> };
  return clipBusy(
    (j.calendars?.primary?.busy ?? []).map((b) => ({ start: Date.parse(b.start ?? ''), end: Date.parse(b.end ?? '') })),
    from,
    to,
  );
};

/** Keeps whole blocks inside the span, in order, at most fifty. */
export const clipBusy = (blocks: Busy[], from: number, to: number): Busy[] =>
  blocks
    .filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start)
    .map((b) => ({ start: Math.max(from, b.start), end: Math.min(to, b.end) }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start)
    .slice(0, 50);
