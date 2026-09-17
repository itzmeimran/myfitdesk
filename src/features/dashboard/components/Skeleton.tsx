/** Shimmer skeleton primitives matching the design's loading state
 * (`.iy-sk` shimmer blocks) — used by each dashboard route's `loading.tsx`. */

export function SkelBlock({ className = "" }: { className?: string }) {
  return <span className={`skeleton-shimmer block ${className}`} />;
}

/** Same shape, tuned for a dark (`bg-ink`) card — e.g. the member-detail
 * header. */
export function SkelBlockDark({ className = "" }: { className?: string }) {
  return <span className={`skeleton-shimmer-dark block ${className}`} />;
}

export function SkelTileGrid() {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex min-h-[100px] flex-col gap-2 border-[1.5px] border-line p-3.5">
          <SkelBlock className="h-2 w-2/3" />
          <SkelBlock className="h-5 w-1/2" />
          <SkelBlock className="h-2 w-4/5" />
        </div>
      ))}
    </div>
  );
}

export function SkelRows({ count = 4 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-2.5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 border-[1.5px] border-line p-3">
          <SkelBlock className="h-[34px] w-[34px] flex-shrink-0" />
          <div className="flex flex-1 flex-col gap-1.5">
            <SkelBlock className="h-2.5 w-1/2" />
            <SkelBlock className="h-2 w-1/3" />
          </div>
          <SkelBlock className="h-2.5 w-12 flex-shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function SkelForm({ fields = 4 }: { fields?: number }) {
  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <SkelBlock className="h-2 w-1/3" />
      {Array.from({ length: fields }).map((_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <SkelBlock className="h-2 w-1/4" />
          <SkelBlock className="h-9 w-full" />
        </div>
      ))}
    </div>
  );
}
