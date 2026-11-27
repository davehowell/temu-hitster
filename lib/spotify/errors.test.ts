import { describe, expect, it } from "vitest";
import { SpotifyApiError, isUnavailable } from "./errors";

describe("isUnavailable", () => {
  it("is true for 403/404 on data endpoints", () => {
    expect(isUnavailable(new SpotifyApiError(403, "/artists?ids=x", ""))).toBe(true);
    expect(isUnavailable(new SpotifyApiError(404, "/artists/x/top-tracks", ""))).toBe(true);
  });

  it("is false for player endpoints and other statuses", () => {
    expect(isUnavailable(new SpotifyApiError(404, "/me/player/play", "NO_ACTIVE_DEVICE"))).toBe(false);
    expect(isUnavailable(new SpotifyApiError(500, "/artists?ids=x", ""))).toBe(false);
    expect(isUnavailable(new Error("nope"))).toBe(false);
  });
});
