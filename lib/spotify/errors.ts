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

// For *data* endpoints: true when Spotify says the endpoint isn't available
// to this app (e.g. removed for Development Mode apps), so the caller should
// fall back or skip. Not for player endpoints, where 403/404 mean "not
// Premium" / "no active device" rather than a missing endpoint.
export function isUnavailable(e: unknown): boolean {
  if (!(e instanceof SpotifyApiError)) return false;
  if (e.path.startsWith("/me/player")) return false;
  return e.status === 403 || e.status === 404;
}
