import { useEffect, useRef } from "react";
import { RefreshCw, WifiOff } from "lucide-react";

export function ConnectionError({
  message,
  onRetry,
  title = "Connection problem",
  variant = "page",
}: {
  message: string;
  onRetry: () => void;
  title?: string;
  variant?: "page" | "inline";
}) {
  const retryRef = useRef<HTMLButtonElement>(null);
  const inline = variant === "inline";

  useEffect(() => {
    retryRef.current?.focus();
  }, []);

  const panel = (
    <section
      role="alert"
      aria-labelledby="connection-error-title"
      aria-describedby="connection-error-message connection-error-note"
      className={`relative w-full overflow-hidden rounded-3xl border border-[#3b222b] bg-[#0e1514] px-5 py-6 text-left shadow-[0_24px_70px_-24px_rgba(0,0,0,0.9),0_0_40px_-24px_rgba(244,63,94,0.45)] sm:px-7 sm:py-7 ${
        inline ? "mx-auto my-10 max-w-2xl" : "max-w-lg"
      }`}
    >
      <span
        className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#f43f5e] via-[#fb7185] to-[#f43f5e]"
        aria-hidden="true"
      />
      <div className="flex items-start gap-4">
        <span
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#f43f5e]/35 bg-[#f43f5e]/10 text-[#fb7185]"
          aria-hidden="true"
        >
          <WifiOff className="h-6 w-6" strokeWidth={2} />
        </span>
        <div className="min-w-0 pt-0.5">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#fb7185]">
            Hearth status
          </p>
          <h1 id="connection-error-title" className="mt-1 text-xl font-bold tracking-tight text-[#f8fafc] sm:text-2xl">
            {title}
          </h1>
        </div>
      </div>
      <p id="connection-error-message" className="mt-5 text-sm leading-relaxed text-[#cbd5e1]">
        {message}
      </p>
      <p id="connection-error-note" className="mt-2 text-sm leading-relaxed text-[#94a3b8]">
        Your files are safe. Nothing was changed.
      </p>
      <button
        ref={retryRef}
        type="button"
        onClick={onRetry}
        className="mt-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#1d4ed8] px-5 py-3 font-bold text-white transition-colors hover:bg-[#2563eb] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#60a5fa]/50 active:scale-[0.98] sm:w-auto"
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        Try again
      </button>
    </section>
  );

  return inline ? (
    panel
  ) : (
    <main className="flex min-h-screen items-center justify-center bg-[#070b0b] p-5 text-[#e8f1ef] sm:p-6">
      {panel}
    </main>
  );
}
