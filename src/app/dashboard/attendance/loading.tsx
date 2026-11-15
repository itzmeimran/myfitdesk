export default function AttendanceLoading() {
  return <div role="status" aria-label="Loading attendance" className="flex animate-pulse flex-col gap-6 motion-reduce:animate-none">
    <div className="h-20 w-60 bg-sand" /><div className="h-80 border border-line bg-sand/40" /><div className="h-72 border border-line bg-sand/40" />
  </div>;
}
