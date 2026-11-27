"use client";
// Deck source: one of the host's own playlists (FEATURE_PLAYLIST_DECK).
// Spotify only lets this app read playlists the user owns or collaborates on,
// so others' playlists are hidden; a pasted link to one gets a clear message.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/app/components/ui";
import { myPlaylists, parsePlaylistId, type PlaylistSummary } from "@/lib/spotify/api";
import { beginLogin, hasScopes, logout } from "@/lib/spotify/auth";
import { buildDeckFromPlaylist, type DeckProgress } from "@/lib/spotify/deck";
import { SpotifyApiError } from "@/lib/spotify/errors";
import { PLAYLIST_SCOPES } from "@/lib/config";
import type { Card } from "@/lib/game/types";

export function PlaylistPicker({
  profileId,
  onBuilt,
}: {
  profileId: string | null;
  onBuilt: (deck: Card[], note: string) => void;
}) {
  const [allPlaylists, setAllPlaylists] = useState<PlaylistSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [progress, setProgress] = useState<DeckProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // If the host switches deck source mid-build, drop the result.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  if (!hasScopes(PLAYLIST_SCOPES)) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-white/60">
          Reading your playlists needs one more Spotify permission. Reconnect to grant it.
        </p>
        <Button
          variant="ghost"
          className="w-full"
          onClick={() => {
            logout();
            beginLogin();
          }}
        >
          Reconnect Spotify
        </Button>
      </div>
    );
  }

  async function loadPlaylists() {
    setError(null);
    setBusy(true);
    try {
      setAllPlaylists(await myPlaylists());
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  async function build(id: string) {
    setError(null);
    setBusy(true);
    try {
      let detail: string | undefined; // e.g. "3 years corrected…" (original-year)
      const { deck, total } = await buildDeckFromPlaylist(id, (p) => {
        setProgress(p);
        detail = p.detail ?? detail;
      });
      if (!mounted.current) return;
      if (deck.length === 0) {
        throw new Error(total === 0 ? "That playlist is empty." : "None of that playlist's tracks can be used.");
      }
      const notes = [total > deck.length ? `kept ${deck.length} of ${total} tracks` : "", detail ?? ""];
      onBuilt(deck, notes.filter(Boolean).join(" · "));
    } catch (e) {
      setProgress(null);
      if (e instanceof SpotifyApiError && e.status === 404) {
        setError("That playlist couldn't be found — check the link.");
      } else if (e instanceof SpotifyApiError && e.status === 403) {
        setError(
          "Spotify only lets this app read playlists you own or collaborate on. " +
            "In the Spotify app, add the songs to a playlist of your own, then pick that.",
        );
      } else {
        setError(String(e instanceof Error ? e.message : e));
      }
    } finally {
      setBusy(false);
    }
  }

  const linkId = parsePlaylistId(link);
  // Only playlists Spotify will let us read the songs of (derived on render,
  // so it's right even if the profile loaded after the list).
  const playlists =
    allPlaylists?.filter((p) => p.collaborative || (!!profileId && p.ownerId === profileId)) ?? null;
  const hiddenCount = (allPlaylists?.length ?? 0) - (playlists?.length ?? 0);

  return (
    <div className="space-y-3">
      {playlists === null ? (
        <Button variant="ghost" className="w-full" onClick={loadPlaylists} disabled={busy}>
          {busy ? "Loading…" : "Show my playlists"}
        </Button>
      ) : (
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {playlists.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                setSelected(p.id);
                setLink("");
              }}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${
                selected === p.id ? "bg-accent/20 ring-1 ring-accent" : "bg-white/5"
              }`}
            >
              {p.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.image} alt="" className="h-8 w-8 rounded object-cover" />
              ) : (
                <span className="h-8 w-8 rounded bg-white/10" />
              )}
              <span className="flex-1 truncate">{p.name}</span>
              {p.total !== null && <span className="text-xs text-white/40">{p.total}</span>}
            </button>
          ))}
          {playlists.length === 0 && (
            <p className="text-sm text-white/40">No playlists of your own found.</p>
          )}
          {hiddenCount > 0 && (
            <p className="text-xs text-white/40">
              {hiddenCount} followed playlist{hiddenCount === 1 ? "" : "s"} hidden — Spotify only
              shares the songs of playlists you own or collaborate on.
            </p>
          )}
        </div>
      )}
      <input
        value={link}
        onChange={(e) => {
          setLink(e.target.value);
          setSelected(null);
        }}
        placeholder="…or paste a playlist link"
        className="w-full rounded-lg bg-white/10 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent"
      />
      {link && !linkId && <p className="text-xs text-yellow-300">That doesn&apos;t look like a playlist link.</p>}
      <Button
        className="w-full"
        disabled={busy || !(selected ?? linkId)}
        onClick={() => build((selected ?? linkId)!)}
      >
        {progress ? `${progress.stage} — ${progress.count}` : "Build deck from playlist"}
      </Button>
      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
