import React from 'react';
import { CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';

export const JobProgressToast: React.FC = () => {
  const { jobs, dismissJob, toast } = useStudioStore();
  const jobList = Object.values(jobs);

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2 max-w-sm pointer-events-none">
      {toast && (
        <div className="pointer-events-auto px-3.5 py-2 rounded-xl bg-[#181c24]/95 border border-amber-500/35 text-xs font-medium text-amber-100 shadow-2xl">
          {toast}
        </div>
      )}

      {jobList.map((job) => {
        const pct = Math.round(job.progress * 100);
        return (
          <div
            key={job.id}
            className="pointer-events-auto w-80 p-3.5 rounded-xl bg-[#151821]/95 backdrop-blur-xl border border-white/12 shadow-2xl space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {job.status === 'running' || job.status === 'queued' ? (
                  <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                ) : job.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span className="text-xs font-semibold text-zinc-100 truncate">{job.label}</span>
              </div>
              {(job.status === 'completed' || job.status === 'failed') && (
                <button
                  onClick={() => dismissJob(job.id)}
                  className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="text-[11px] text-zinc-400">{job.message}</div>

            {(job.status === 'running' || job.status === 'queued') && (
              <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-400 to-orange-500 transition-all duration-300"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
