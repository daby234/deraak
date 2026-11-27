export default function Loading() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-4" role="status">
        <div
          className="w-14 h-14 rounded-2xl bg-primary/12 border border-primary/35 flex items-center justify-center text-3xl animate-pulse shadow-[0_0_40px_-12px] shadow-primary/40"
          aria-hidden
        >
          🛡️
        </div>
        <div className="flex items-center gap-2 text-muted-foreground">
          <span
            className="w-4 h-4 rounded-full border-2 border-primary/30 border-t-primary animate-spin"
            aria-hidden
          />
          <span className="text-sm font-medium">جارٍ تجهيز درعك…</span>
        </div>
      </div>
    </div>
  );
}
