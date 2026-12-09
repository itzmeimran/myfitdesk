export function UnreadIndicator({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`block size-2 shrink-0 rounded-full bg-accent motion-safe:animate-pulse ${className}`} />;
}
