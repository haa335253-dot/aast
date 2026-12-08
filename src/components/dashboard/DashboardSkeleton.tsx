interface DashboardSkeletonProps {
  label?: string;
}

export function DashboardSkeleton({ label }: DashboardSkeletonProps) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label={label || 'Loading dashboard'}>
      {/* Row 1: Hero Banner + 5 KPI Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
        <div className="xl:col-span-5 mcc-glass-card p-5 h-[126px] space-y-2.5">
          <div className="h-5 w-48 rounded bg-white/15" />
          <div className="h-3 w-64 rounded bg-white/10" />
        </div>
        <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="mcc-glass-card p-4 h-[126px] space-y-2.5">
              <div className="h-3 w-16 rounded bg-white/10" />
              <div className="h-6 w-14 rounded bg-white/20" />
              <div className="h-2.5 w-12 rounded bg-white/10" />
            </div>
          ))}
        </div>
      </div>

      {/* Row 2: 4 Analytics & Alert Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="mcc-glass-card p-4 h-56 space-y-3">
            <div className="h-4 w-32 rounded bg-white/15" />
            <div className="h-36 rounded-xl bg-white/[0.04]" />
          </div>
        ))}
      </div>

      {/* Row 3: Bottom Trio */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        <div className="mcc-glass-card p-4 h-36" />
        <div className="mcc-glass-card p-4 h-36" />
        <div className="mcc-glass-card p-4 h-36" />
      </div>
    </div>
  );
}
