import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  } from "lucide-react";
import {
  AUTH_CHANGED_EVENT,
  AUTH_EXPIRED_EVENT,
  api,
  errorMessage,
  fetchMe,
  getAccessToken,
  getQuerySession,
  isAuthSuccess,
  loginWithCode,
  deleteFiles,
  describeDeleteFailures,
  logout,
  libraryFirstPageQuery,
} from "./lib/api";
import type { AuthResult, Role, User } from "./lib/api";
import { useAppStore, useRole, useUser } from "./lib/store";
import { clearLoginTheme, resetThemeToDark } from "./lib/homePrefs";
import { CentreLoader } from "./components/loaders/CentreLoader";
import { ConnectionError } from "./components/ConnectionError";
import { LoginScreen } from "./components/login/LoginScreen";
// U1.3.7: the library and the player load after sign-in, so the sign-in screen does not download them.
const FileBrowser = lazy(() => import("./components/FileBrowser"));
const MediaPlayer = lazy(() => import("./components/MediaPlayer"));
const GlobalContextMenu = lazy(() => import("./components/GlobalContextMenu"));
const DeleteConfirmModal = lazy(() => import("./components/DeleteConfirmModal"));
import type { LoginCooldown } from "./components/login/cooldown";
import { COPY, failureCopy, isTransientFailure } from "./components/login/loginText";

// "transition": W6.2.1, the centre loader between a successful sign-in and the home screen.
// U2.2.2 (decision O-3): the transition lasts at least 650 ms and ends when the library is ready.
// If the library is not ready within SIGN_IN_READY_CAP_MS, the transition ends anyway and the library shows its own state.
const BOOT_MINIMUM_MS = 650;
const SIGN_IN_READY_CAP_MS = 10_000;
const SIGN_OUT_MINIMUM_MS = 450;
const OFFLINE_MESSAGE = "You are offline. Connect to the internet, then try again.";
type BootState = "loading" | "login" | "transition" | "ready" | "error";

async function waitForMinimumBoot(startedAt: number): Promise<void> {
  const remaining = BOOT_MINIMUM_MS - (Date.now() - startedAt);
  if (remaining > 0) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, remaining));
  }
}

/** Loads what the library screen needs: its code chunk and the first page of files. Never rejects. */
async function prepareLibrary(queryClient: QueryClient): Promise<void> {
  await Promise.allSettled([
    import("./components/FileBrowser"),
    queryClient.prefetchQuery(libraryFirstPageQuery()),
  ]);
}

/** Resolves when the promise settles or after `ms`, whichever comes first (the timer is cleared). */
function settleWithin(work: Promise<void>, ms: number): Promise<void> {
  let timer: number | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = window.setTimeout(resolve, ms);
  });
  return Promise.race([work, cap]).finally(() => window.clearTimeout(timer));
}

function roleFromResponse(data: unknown): Role {
  const value = data as { role?: unknown; user?: { role?: unknown } } | null;
  const role = value?.user?.role ?? value?.role;
  return role === "admin" || role === "guest" ? role : "unknown";
}

function clearCodeFromUrl(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("code");
  window.history.replaceState(
    window.history.state,
    document.title,
    `${url.pathname}${url.search}${url.hash}`,
  );
}

class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Hearth crashed:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#070b0b] p-6 text-[#e8f1ef]">
        <section className="max-w-md rounded-2xl border border-[#1a2524] bg-[#0e1514] p-6">
          <AlertTriangle className="mb-4 h-8 w-8 text-rose-400" />
          <h1 className="text-xl font-bold">This screen hit a problem</h1>
          <p className="mt-2 text-sm text-[#9db6b1]">
            Your library is safe. Reload Hearth to try again.
          </p>
          <button
            className="mt-5 rounded-xl bg-[#1d4ed8] px-5 py-3 font-bold text-white transition-colors hover:bg-[#2563eb] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#60a5fa]/50"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </section>
      </main>
    );
  }
}

function HearthApp() {
  const queryClient = useQueryClient();
  const role = useRole();
  const user = useUser();
  const {
    setUser,
    setRole,
    clearAuth,
    addToast,
    deleteConfirm,
    closeDeleteConfirm,
  } = useAppStore();
  const [boot, setBoot] = useState<BootState>("loading");
  const [bootError, setBootError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const signingOutRef = useRef(false);
  // Absolute deadline of a server rate limit (U1.2.1). Stays valid across remounts: once it has passed it does nothing.
  const [loginCooldown, setLoginCooldown] = useState<LoginCooldown | null>(null);
  const deepLinkLogin = useMutation<AuthResult, Error, string>({
    mutationFn: loginWithCode,
    retry: false,
  });
  const { mutateAsync: mutateDeepLink } = deepLinkLogin;
  const deleteFilesMutation = useMutation({
    mutationFn: (ids: number[]) => deleteFiles(ids),
  });
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const hydrateAfterLogin = useCallback(async () => {
    const session = getQuerySession();
    const me = await fetchMe();
    if (session !== getQuerySession()) return;
    if (!me || (me.role !== "admin" && me.role !== "guest")) {
      clearAuth();
      throw new Error(COPY.verifyAccount);
    }
    setUser(me);
    setRole(me.role);
    resetThemeToDark(); // O-40: every login starts in dark
    clearLoginTheme();
    setLoginError(null);
    setBootError(null);
    // W6.2.1 (design: centre-pin): the loader shows while the home screen is prepared, then the
    // toast confirms the sign-in. The login screen unmounts here, so the loader must come from App.
    setBoot("transition");
    const startedAt = Date.now();
    await settleWithin(prepareLibrary(queryClient), SIGN_IN_READY_CAP_MS);
    await waitForMinimumBoot(startedAt);
    if (session !== getQuerySession()) return;
    setBoot("ready");
    addToast(COPY.welcome, "success");
  }, [addToast, clearAuth, queryClient, setRole, setUser]);

  const checkSession = useCallback(async () => {
    const startedAt = Date.now();
    setBoot("loading");
    setBootError(null);
    const session = getQuerySession();
    if (!getAccessToken()) {
      clearAuth();
      await waitForMinimumBoot(startedAt);
      setBoot("login");
      return;
    }
    try {
      // A short timeout for the first request: an unreachable server shows the retry panel in
      // about 10 seconds, not after the client's 30-second default.
      const { data } = await api.get("/auth/me", { timeout: BOOT_TIMEOUT_MS });
      if (session !== getQuerySession()) return;
      const actualRole = roleFromResponse(data);
      if (actualRole === "unknown") {
        clearAuth();
        await waitForMinimumBoot(startedAt);
        setBoot("login");
        return;
      }
      const source = data as { user?: User } & User;
      const identity = source.user ?? source;
      if (!identity) {
        clearAuth();
        await waitForMinimumBoot(startedAt);
        setBoot("login");
        return;
      }
      setUser({ ...identity, role: actualRole });
      setRole(actualRole);
      await waitForMinimumBoot(startedAt);
      if (session === getQuerySession()) setBoot("ready");
    } catch (error) {
      if (session !== getQuerySession()) return;
      if ((error as { response?: { status?: number } })?.response?.status === 401) {
        clearAuth();
        await waitForMinimumBoot(startedAt);
        setBoot("login");
      } else {
        // U2.2.3: offline gets its own message; the single action is "Try again" (checkSession).
        setBootError(
          typeof navigator !== "undefined" && navigator.onLine === false
            ? OFFLINE_MESSAGE
            : errorMessage(error, "Could not reach the server."),
        );
        await waitForMinimumBoot(startedAt);
        setBoot("error");
      }
    }
  }, [clearAuth, setRole, setUser]);

  const handleSignOut = useCallback(async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    const startedAt = Date.now();
    resetThemeToDark(); // O-40: logout starts the next session in dark
    clearLoginTheme(); // O-42: the sign-in screen starts light again
    setSigningOut(true);

    try {
      await logout();
    } catch (error) {
      console.error("Unexpected sign-out failure:", error);
    } finally {
      const remaining = SIGN_OUT_MINIMUM_MS - (Date.now() - startedAt);
      if (remaining > 0) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, remaining));
      }
      signingOutRef.current = false;
      setSigningOut(false);
      setLoginError(null);
      if (!getAccessToken()) setBoot("login");
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    if (code === null) {
      void checkSession();
      return;
    }

    clearCodeFromUrl();
    setBoot("loading");
    void mutateDeepLink(code)
      .then(async (result) => {
        if (!isAuthSuccess(result)) {
          if (result.error === "RATE_LIMITED") {
            // The sign-in screen shows the countdown from this deadline; no text is stored here (U1.2.1).
            const seconds = Math.max(1, Math.ceil(result.retry_after_seconds));
            setLoginCooldown({ until: Date.now() + seconds * 1000, seconds });
            setLoginError(null);
          } else if (isTransientFailure(result)) {
            // The code may still be valid: say the server could not be reached, not that the code expired (U1.2.2).
            setLoginError(failureCopy(result, "family"));
          } else {
            setLoginError(COPY.deepLinkExpired);
          }
          setBoot("login");
          return;
        }
        try {
          await hydrateAfterLogin();
        } catch (error) {
          setLoginError(errorMessage(error, COPY.verifySession));
          setBoot("login");
        }
      })
      .catch(() => {
        clearAuth();
        setLoginError(COPY.noSession);
        setBoot("login");
      });
  }, [checkSession, clearAuth, mutateDeepLink, hydrateAfterLogin]);

  useEffect(() => {
    const onAuthExpired = () => {
      setBoot("login");
      setLoginError(null);
    };
    const onAuthChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ authenticated?: boolean; external?: boolean }>).detail;
      if (detail?.external && detail.authenticated) {
        void checkSession();
      } else if (!detail?.authenticated) {
        setBoot("login");
        setLoginError(null);
      }
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
    window.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
      window.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
    };
  }, [checkSession]);

  const confirmFile = deleteConfirm.file;
  const deleteSelected = useCallback(async () => {
    if (!confirmFile || deleting) return false;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteFilesMutation.mutateAsync([confirmFile.id]);
      await queryClient.invalidateQueries();
      if (res.deleted.includes(confirmFile.id)) {
        window.dispatchEvent(
          new CustomEvent("hearth:file-deleted", {
            detail: { fileId: confirmFile.id },
          }),
        );
        addToast("Deleted — removed from Telegram too", "success");
        closeDeleteConfirm();
        return true;
      } else {
        setDeleteError(describeDeleteFailures(res, new Map([[confirmFile.id, confirmFile.file_name]])));
        return false;
      }
    } catch (error) {
      setDeleteError(
        errorMessage(error, "Could not delete this file. Check the connection and try again."),
      );
      return false;
    } finally {
      setDeleting(false);
    }
  }, [addToast, closeDeleteConfirm, confirmFile, deleteFilesMutation, deleting, queryClient]);

  if (signingOut) {
    return (
      <main className="min-h-screen bg-[var(--boot-bg)]">
        <CentreLoader open title="Logging out..." sub="Ending this session" progress />
      </main>
    );
  }

  if (boot === "loading") {
    /* Keep Home's preparation copy; unauthenticated login boot shows only Loading... */
    return (
      <main className="min-h-screen bg-[var(--boot-bg)]">
        {getAccessToken() ? (
          <CentreLoader open title="Opening Hearth" sub="Preparing your library" progress />
        ) : (
          <CentreLoader open title="Loading..." />
        )}
      </main>
    );
  }
  if (boot === "transition") {
    /* W6.2.1: the design's PIN-to-home transition (centre-pin), with progress. Copy: COPY.transitionTitle. */
    return (
      <main className="min-h-screen bg-[var(--boot-bg)]">
        <CentreLoader open title={COPY.transitionTitle} sub={COPY.transitionSub} progress />
      </main>
    );
  }
  if (boot === "error") {
    return <ConnectionError message={bootError ?? "Could not reach the server."} onRetry={() => void checkSession()} />;
  }
  if (boot === "login" || !user) {
    return (
      <LoginScreen
        initialError={loginError}
        initialCooldown={loginCooldown}
        onSignedIn={hydrateAfterLogin}
      />
    );
  }

  return (
    <div key={getQuerySession()} data-hearth-app data-role={role} className="relative min-h-screen bg-[var(--boot-bg)] text-[var(--boot-ink)]">
      {/* U2.8.6: each lazy part has its own boundary. Before, the player's chunk held back the whole
          home screen (React keeps a Suspense subtree on its fallback until every child has loaded). */}
      <Suspense fallback={<CentreLoader open title="Opening Hearth" sub="Preparing your library" progress />}>
        <FileBrowser onSignOut={handleSignOut} />
      </Suspense>
      <Suspense fallback={null}>
        <MediaPlayer />
      </Suspense>
      <Suspense fallback={null}>
        <GlobalContextMenu />
        {deleteConfirm.isOpen && confirmFile && (
          <DeleteConfirmModal
            type="file"
            name={confirmFile.file_name}
            count={1}
            busy={deleting}
            onConfirm={deleteSelected}
            error={deleteError}
            onClose={() => {
              setDeleteError(null);
              closeDeleteConfirm();
            }}
          />
        )}
      </Suspense>
      <div className="sr-only" aria-live="polite">
        {user?.first_name ? `Signed in as ${user.first_name}` : ""}
      </div>
    </div>
  );
}

const BOOT_TIMEOUT_MS = 10_000;

export default function App() {
  return (
    <ErrorBoundary>
      <HearthApp />
    </ErrorBoundary>
  );
}
