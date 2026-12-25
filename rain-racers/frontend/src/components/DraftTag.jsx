// On a series that is not public yet: only admins get to see it at all, and
// this reminds them that nobody else does.
export default function DraftTag({ className = "" }) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border border-amber-400/60 bg-bg/80 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-amber-300 ${className}`}
      title="Only admins see this series. Make it public under Admin → Series & seasons."
    >
      Not public yet
    </span>
  );
}
