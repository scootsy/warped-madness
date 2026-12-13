export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'x-wm': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Can’t reach the server. Check your connection.');
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = data as { error?: string; code?: string } | null;
    throw new ApiError(res.status, d?.error ?? `Request failed (${res.status})`, d?.code);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T = { ok: true }>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  patch: <T = { ok: true }>(url: string, body: unknown) => request<T>('PATCH', url, body),
  del: <T = { ok: true }>(url: string) => request<T>('DELETE', url),
};

/** Proxied, cached artwork (same origin, so it can be drawn to canvas). */
export function artSrc(template: string | null | undefined, size = 300): string | null {
  if (!template) return null;
  return `/api/art?u=${encodeURIComponent(template)}&s=${size}`;
}
/** Straight from Apple, for throwaway search results. */
export function directArt(template: string | null | undefined, size = 120): string | null {
  if (!template) return null;
  return template.replace('{w}', String(size)).replace('{h}', String(size));
}

export function absoluteUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}

/** Copy text even where the clipboard API is missing (plain HTTP on the LAN). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

/** Share sheet when available, otherwise copy. Returns what happened. */
export async function shareOrCopy(title: string, url: string): Promise<'shared' | 'copied' | 'failed'> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'shared';
    }
  }
  return (await copyText(url)) ? 'copied' : 'failed';
}

export function uid(): string {
  if (window.crypto && 'randomUUID' in window.crypto && window.isSecureContext) return window.crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
