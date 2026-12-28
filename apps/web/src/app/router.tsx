import {
  QueryClientProvider,
  useSuspenseQuery,
  type QueryClient
} from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  useParams,
  useRouter,
  type ErrorComponentProps,
  type RouterHistory
} from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { Toaster } from "sonner";

import { ApiError, describeError } from "../api/client";
import { meQuery, workspacesQuery } from "../api/queries";
import { safeReturnTo } from "../auth/return-to";
import { GithubConnectionPage } from "../pages/github/result";
import { SignInPage } from "../pages/sign-in";
import { Button, controlClass, secondaryClass } from "../ui/button";
import { MessagePage } from "../ui/message-page";
import { createQueryClient } from "./query-client";

// Loaded after sign-in, so the first page stays small.
const Shell = lazy(async () => ({
  default: (await import("./shell")).Shell
}));
const LandingPage = lazy(async () => ({
  default: (await import("../pages/landing/page")).LandingPage
}));
const OverviewPage = lazy(async () => ({
  default: (await import("../pages/overview")).OverviewPage
}));

const IncidentsPage = lazy(async () => ({
  default: (await import("../pages/incidents")).IncidentsPage
}));
const InvestigationPage = lazy(async () => ({
  default: (await import("../pages/investigation/page")).InvestigationPage
}));

const EndpointsPage = lazy(async () => ({
  default: (await import("../pages/endpoints/list")).EndpointsPage
}));
const EndpointPage = lazy(async () => ({
  default: (await import("../pages/endpoints/detail")).EndpointPage
}));

const GithubPage = lazy(async () => ({
  default: (await import("../pages/github/page")).GithubPage
}));

const loading = (
  <p role="status" className="p-8 text-ink-soft">
    Loading…
  </p>
);

const text = (value: unknown) =>
  typeof value === "string" ? value : undefined;

const homeLink = (
  <Link to="/" className={`${controlClass} ${secondaryClass}`}>
    Go to your workspace
  </Link>
);

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <>
      <Outlet />
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: "var(--raised)",
            color: "var(--ink)",
            borderColor: "var(--line)",
            fontFamily: "var(--font-sans)"
          }
        }}
      />
    </>
  ),
  notFoundComponent: () => (
    <MessagePage title="There’s no page here" action={homeLink}>
      <p>
        It has the perfect alibi: it was never here. The address may be
        mistyped, or the page may have moved.
      </p>
    </MessagePage>
  )
});

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(search.returnTo === undefined
      ? {}
      : { returnTo: safeReturnTo(search.returnTo) }),
    ...(search.expired ? { expired: true } : {}),
    ...(search.error ? { error: true } : {})
  }),
  component: function SignIn() {
    const search = signInRoute.useSearch();

    return (
      <SignInPage
        returnTo={search.returnTo ?? "/"}
        expired={search.expired ?? false}
        failed={search.error ?? false}
      />
    );
  }
});

const githubConnectionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/github/connection",
  validateSearch: (search: Record<string, unknown>) => ({
    status: text(search.status),
    error: text(search.error),
    sync: text(search.sync)
  }),
  component: function GithubConnection() {
    return <GithubConnectionPage {...githubConnectionRoute.useSearch()} />;
  }
});

const loadSession = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.ensureQueryData(meQuery),
    queryClient.ensureQueryData(workspacesQuery)
  ]);

const isSignedOut = (error: unknown) =>
  error instanceof ApiError && error.status === 401;

/** The public page, or the way into a workspace for someone signed in. */
const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async ({ context: { queryClient } }) => {
    let workspaces;

    try {
      [, workspaces] = await loadSession(queryClient);
    } catch (error) {
      if (isSignedOut(error)) return;
      throw error;
    }

    // The API lists the personal workspace first.
    const [first] = workspaces;

    throw first
      ? redirect({
          to: "/w/$workspaceId",
          params: { workspaceId: first.id },
          replace: true
        })
      : redirect({ to: "/no-workspace", replace: true });
  },
  pendingComponent: () => loading,
  component: () => (
    <Suspense fallback={null}>
      <LandingPage />
    </Suspense>
  )
});

/** Everything under this route needs a session. */
const signedInRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "signed-in",
  beforeLoad: async ({ context: { queryClient }, location }) => {
    try {
      await loadSession(queryClient);
    } catch (error) {
      if (isSignedOut(error)) {
        throw redirect({
          to: "/sign-in",
          search: { returnTo: safeReturnTo(location.href) }
        });
      }
      throw error;
    }
  },
  pendingComponent: () => loading,
  errorComponent: LoadFailed,
  component: function SignedIn() {
    const { data: me } = useSuspenseQuery(meQuery);
    const { data: workspaces } = useSuspenseQuery(workspacesQuery);
    const { workspaceId } = useParams({ strict: false });

    return (
      <Suspense fallback={loading}>
        <Shell
          me={me}
          workspaces={workspaces}
          current={workspaces.find(({ id }) => id === workspaceId)}
        />
      </Suspense>
    );
  }
});

const noWorkspaceRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: "/no-workspace",
  component: () => (
    <MessagePage standalone={false} title="You’re not in a workspace">
      <p>
        Ask a workspace owner to add you, or sign out and back in to create your
        personal workspace.
      </p>
    </MessagePage>
  )
});

const workspaceRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: "/w/$workspaceId",
  component: function WorkspacePages() {
    return useWorkspace() ? (
      <Suspense fallback={loading}>
        <Outlet />
      </Suspense>
    ) : (
      <MessagePage
        standalone={false}
        title="You don’t have access to this workspace"
        action={homeLink}
      >
        <p>It may not exist, or you may no longer be a member.</p>
      </MessagePage>
    );
  }
});

/** This only picks what to show. The API checks membership every time. */
function useWorkspace() {
  const { workspaceId } = workspaceRoute.useParams();
  const { data: workspaces } = useSuspenseQuery(workspacesQuery);

  return workspaces.find(({ id }) => id === workspaceId);
}

const overviewRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/",
  component: function Overview() {
    const workspace = useWorkspace();
    return workspace ? (
      <OverviewPage key={workspace.id} workspace={workspace} />
    ) : null;
  }
});

const incidentsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/incidents",
  component: function Incidents() {
    const workspace = useWorkspace();
    return workspace ? (
      <IncidentsPage key={workspace.id} workspace={workspace} />
    ) : null;
  }
});

const investigationRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/incidents/$incidentId",
  validateSearch: (search: Record<string, unknown>): { evidence?: string } =>
    typeof search.evidence === "string" ? { evidence: search.evidence } : {},
  component: function Investigation() {
    const { workspaceId, incidentId } = investigationRoute.useParams();
    const { evidence } = investigationRoute.useSearch();
    const navigate = investigationRoute.useNavigate();

    return (
      <InvestigationPage
        key={incidentId}
        workspaceId={workspaceId}
        incidentId={incidentId}
        evidence={evidence}
        onSelect={(key) =>
          void navigate({
            search: { evidence: key },
            replace: true,
            resetScroll: false
          })
        }
      />
    );
  }
});

const endpointsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/endpoints",
  component: function Endpoints() {
    const workspace = useWorkspace();
    return workspace ? (
      <EndpointsPage key={workspace.id} workspace={workspace} />
    ) : null;
  }
});

const endpointRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/endpoints/$endpointId",
  component: function Endpoint() {
    const workspace = useWorkspace();
    const { endpointId } = endpointRoute.useParams();
    return workspace ? (
      <EndpointPage
        key={endpointId}
        workspace={workspace}
        endpointId={endpointId}
      />
    ) : null;
  }
});

const githubRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/github",
  component: function Github() {
    const workspace = useWorkspace();
    return workspace ? (
      <GithubPage key={workspace.id} workspace={workspace} />
    ) : null;
  }
});

function LoadFailed({ error }: ErrorComponentProps) {
  const router = useRouter();

  return (
    <MessagePage
      title="Commitopsy couldn’t load"
      action={
        <Button variant="primary" onClick={() => void router.invalidate()}>
          Try again
        </Button>
      }
    >
      <p role="alert">{describeError(error)}</p>
    </MessagePage>
  );
}

const routeTree = rootRoute.addChildren([
  homeRoute,
  signInRoute,
  githubConnectionRoute,
  signedInRoute.addChildren([
    noWorkspaceRoute,
    workspaceRoute.addChildren([
      overviewRoute,
      incidentsRoute,
      investigationRoute,
      endpointsRoute,
      endpointRoute,
      githubRoute
    ])
  ])
]);

export function createAppRouter(history?: RouterHistory) {
  const queryClient = createQueryClient(() => {
    // Without a loaded user this is a first visit, which beforeLoad handles.
    if (!queryClient.getQueryData(meQuery.queryKey)) return;

    const returnTo = safeReturnTo(router.state.location.href);

    queryClient.removeQueries({ queryKey: meQuery.queryKey });
    void router
      .navigate({ to: "/sign-in", search: { returnTo, expired: true } })
      .then(() => queryClient.clear());
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultErrorComponent: LoadFailed,
    scrollRestoration: true,
    ...(history ? { history } : {}),
    Wrap: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
