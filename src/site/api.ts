/** Small helpers the site's pages share: calling the server and finding elements. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

/** Calls the server with the owner's session cookie and returns the JSON it answers with. */
export const api = async <T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: unknown };
  if (!res.ok) throw new ApiError(res.status, typeof json.error === 'string' ? json.error : `http_${res.status}`);
  return json;
};

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

/** Shows a short message in the page's notice line, or clears it. */
export const notice = (text: string): void => {
  $('notice').textContent = text;
};
