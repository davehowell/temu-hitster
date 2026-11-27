// A failed Spotify Web API call. Carries the HTTP status so callers can branch
// on it (e.g. fall back when an endpoint is unavailable to this app with 403/404)
// instead of parsing message text.
export class SpotifyApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly body: string;

  constructor(status: number, path: string, body: string, message?: string) {
    super(message ?? `Spotify ${path} → ${status}${body ? `: ${body}` : ""}`);
    this.name = "SpotifyApiError";
    this.status = status;
    this.path = path;
    this.body = body;
  }
}

// True when Spotify says this endpoint isn't available to this app/user
// (removed for Development Mode apps, or not permitted), as opposed to a
// transient failure.
export function isUnavailable(e: unknown): boolean {
  return e instanceof SpotifyApiError && (e.status === 403 || e.status === 404);
}
