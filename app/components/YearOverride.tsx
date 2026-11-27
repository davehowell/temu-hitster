"use client";
import { useState } from "react";
import { Button } from "@/app/components/ui";

// Direct year entry for when album.release_date is wrong (re-releases etc.).
export function YearOverride({ year, onSet }: { year: number; onSet: (y: number) => void }) {
  const [val, setVal] = useState(String(year));
  const commit = () => {
    const n = parseInt(val, 10);
    if (Number.isFinite(n) && n !== year) onSet(n);
  };
  return (
    <div className="flex items-center gap-2 text-sm text-white/60">
      <span>Actual year:</span>
      <input
        type="number"
        inputMode="numeric"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onBlur={commit}
        className="w-20 rounded bg-white/10 px-2 py-1 text-center text-white outline-none focus:ring-2 focus:ring-accent"
      />
      <Button variant="ghost" className="px-3 py-1 text-sm" onClick={commit}>
        Fix
      </Button>
    </div>
  );
}
