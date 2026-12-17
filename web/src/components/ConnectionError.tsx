import { useEffect, useRef } from "react";
import { RefreshCw, WifiOff } from "lucide-react";

/*
 * Shown on the first screen when Hearth's server cannot be reached (site open).
 * It uses explicit colours, not home theme tokens, because it renders before the home screen
 * defines them. Retry is focused on arrival so a keyboard or TV remote user can press Enter.
 */
export function ConnectionError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    retryRef.current?.focus();
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#070b0b] p-6 text-[#e8f1ef]">
      <section
        role="alert"
        aria-labelledby="conn-title"
        className="w-full max-w-md rounded-2xl border border-[#1f3a37] bg-[#0e1514] px-6 py-8 text-center shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)] sm:px-8"
      >
        <div
          className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300"
          aria-hidden="true"
        >
          <WifiOff className="h-7 w-7" strokeWidth={2} />
        </div>
        <h1 id="conn-title" className="mt-5 text-2xl font-bold tracking-tight">
          Can’t reach Hearth
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-[#b4cbc6]">{message}</p>
        <ul className="mt-5 space-y-1.5 text-left text-sm text-[#9db6b1]">
          <li>• Check that this device is online.</li>
          <li>• If the problem continues, the server may be restarting. Wait a minute, then try again.</li>
        </ul>
        <button
          ref={retryRef}
          type="button"
          onClick={onRetry}
          className="mt-7 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#2dd4bf] px-6 py-3 font-bold text-[#04110f] transition hover:bg-[#5eead4] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#2dd4bf]/40 active:scale-[0.98] sm:w-auto"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </button>
      </section>
    </main>
  );
}
