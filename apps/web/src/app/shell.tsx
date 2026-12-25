import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { ChevronsUpDown, CircleUserRound } from "lucide-react";
import { toast } from "sonner";

import type { Me, Workspace } from "../api/contracts";
import { signOut } from "../api/queries";
import { Logo } from "../ui/logo";
import { Sky } from "../ui/sky";
import {
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger
} from "../ui/menu";
import { setTheme, useTheme, type ThemeChoice } from "../ui/theme";

const navLinkClass =
  "-mb-px flex min-h-11 lg:min-h-16 items-center rounded-t border-b-2 border-transparent " +
  "text-ink-soft hover:text-ink aria-[current=page]:border-ink " +
  "aria-[current=page]:font-medium aria-[current=page]:text-ink";

export function Shell({
  me,
  workspaces,
  current
}: {
  me: Me;
  workspaces: Workspace[];
  current: Workspace | undefined;
}) {
  return (
    <>
      <Sky />
      <a
        href="#content"
        className="sr-only z-30 rounded bg-raised px-4 py-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <header
        data-theme="dark"
        className="border-b border-line bg-surface text-ink lg:sticky lg:top-0 lg:z-20"
      >
        <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center gap-x-2 px-4 md:px-8">
          <Link to="/" className="mr-2 rounded py-2">
            <Logo />
          </Link>
          <div className="order-last w-full min-w-0 pb-2 lg:order-none lg:w-auto lg:max-w-64 lg:pb-0">
            <WorkspaceMenu workspaces={workspaces} current={current} />
          </div>
          <div className="ml-auto lg:order-last">
            <AccountMenu me={me} />
          </div>
        {current ? (
          <nav
            aria-label="Workspace"
            className="order-last flex w-full justify-between sm:justify-start sm:gap-x-6 lg:order-none lg:ml-6 lg:w-auto"
          >
            <Link
              to="/w/$workspaceId"
              params={{ workspaceId: current.id }}
              activeOptions={{ exact: true }}
              className={navLinkClass}
            >
              Overview
            </Link>
            <Link
              to="/w/$workspaceId/incidents"
              params={{ workspaceId: current.id }}
              className={navLinkClass}
            >
              Incidents
            </Link>
            <Link
              to="/w/$workspaceId/endpoints"
              params={{ workspaceId: current.id }}
              className={navLinkClass}
            >
              Endpoints
            </Link>
            <Link
              to="/w/$workspaceId/github"
              params={{ workspaceId: current.id }}
              className={navLinkClass}
            >
              GitHub
            </Link>
          </nav>
        ) : null}
        </div>
      </header>
      <main
        id="content"
        tabIndex={-1}
        className="@container outline-none"
      >
        <div className="mx-auto max-w-6xl px-4 md:px-8">
          <Outlet />
        </div>
      </main>
    </>
  );
}

function WorkspaceMenu({
  workspaces,
  current
}: {
  workspaces: Workspace[];
  current: Workspace | undefined;
}) {
  const navigate = useNavigate();

  if (workspaces.length === 0) return null;

  // With one workspace there is nothing to switch to.
  if (current && workspaces.length === 1) {
    return <p className="truncate text-ink-soft md:px-3">{current.name}</p>;
  }

  return (
    <MenuRoot>
      <MenuTrigger className="-ml-3 max-w-full md:ml-0">
        <span className="sr-only">Workspace:</span>
        <span className="truncate">{current?.name ?? "Choose a workspace"}</span>
        <ChevronsUpDown aria-hidden size={16} className="shrink-0" />
      </MenuTrigger>
      <MenuPopup>
        <MenuRadioGroup
          value={current?.id ?? ""}
          onValueChange={(workspaceId: string) =>
            void navigate({ to: "/w/$workspaceId", params: { workspaceId } })
          }
        >
          {workspaces.map((workspace) => (
            <MenuRadioItem key={workspace.id} value={workspace.id}>
              <span className="block py-1 wrap-anywhere">{workspace.name}</span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </MenuRoot>
  );
}

const THEMES: Array<[ThemeChoice, string]> = [
  ["system", "Match system"],
  ["light", "Light"],
  ["dark", "Dark"]
];

function AccountMenu({ me }: { me: Me }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const leave = useMutation({
    mutationFn: signOut,
    onSuccess: async () => {
      // Forget who was signed in first, so the sign-in page stays put. The
      // rest goes after leaving, when nothing on screen would refetch it.
      queryClient.removeQueries({ queryKey: ["me"] });
      await navigate({ to: "/sign-in" });
      queryClient.clear();
    },
    onError: () =>
      toast.error("You’re still signed in. Signing out didn’t work; try again.")
  });

  return (
    <MenuRoot>
      <MenuTrigger>
        <CircleUserRound aria-hidden size={20} />
        <span className="sr-only">Account and theme</span>
        <span className="hidden max-w-48 truncate md:block">{me.name}</span>
      </MenuTrigger>
      <MenuPopup align="end">
        <div className="px-3 py-2 wrap-anywhere">
          <p className="font-medium">{me.name}</p>
          <p className="text-sm text-ink-soft">{me.email}</p>
        </div>
        <MenuSeparator />
        <MenuGroup>
          <MenuLabel>Theme</MenuLabel>
          <MenuRadioGroup
            value={theme}
            onValueChange={(value: ThemeChoice) => setTheme(value)}
          >
            {THEMES.map(([value, label]) => (
              <MenuRadioItem key={value} value={value}>
                {label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem onClick={() => leave.mutate()}>Sign out</MenuItem>
      </MenuPopup>
    </MenuRoot>
  );
}
