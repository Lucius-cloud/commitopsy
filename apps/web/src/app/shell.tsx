import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import clsx from "clsx";
import { ChevronsUpDown } from "lucide-react";
import { toast } from "sonner";

import type { Me, Workspace } from "../api/contracts";
import { recentIncidentsQuery, signOut } from "../api/queries";
import { Guide, useLeaflet } from "../guide/leaflet";
import { overviewArea } from "../pages/overview-model";
import type { Area } from "../ui/band";
import { Button } from "../ui/button";
import { Logo } from "../ui/logo";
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
  "relative isolate flex min-h-11 items-center px-1.5 text-sm font-medium text-ink-soft " +
  "min-[375px]:px-2.5 min-[375px]:text-base " +
  "transition-colors duration-150 hover:text-ink aria-[current=page]:text-ink sm:px-4 lg:h-16";

/** The index tab of the page's sheet, in the same colour and joined to it. */
const tab = (area: Area | undefined) => ({
  className: clsx(
    "before:absolute before:inset-0 before:-z-10 before:rounded-t-lg lg:before:top-2.5",
    area ? "before:bg-surface" : "before:bg-hover"
  ),
  "data-area": area
});

export function Shell({
  me,
  workspaces,
  current
}: {
  me: Me;
  workspaces: Workspace[];
  current: Workspace | undefined;
}) {
  const leaflet = useLeaflet();
  // Only what the overview has loaded, for the colour of its tab.
  const recent = useQuery({
    ...recentIncidentsQuery(current?.id ?? ""),
    enabled: false
  });

  return (
    <>
      <a
        href="#content"
        className="sr-only z-30 rounded bg-raised px-4 py-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <header className="bg-surface text-ink lg:sticky lg:top-0 lg:z-20">
        <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center gap-x-2 px-4 md:px-8">
          <Link to="/" className="mr-2 rounded py-2">
            <Logo />
          </Link>
          <div className="order-last w-full min-w-0 pb-2 lg:order-none lg:w-auto lg:max-w-64 lg:pb-0">
            <WorkspaceMenu workspaces={workspaces} current={current} />
          </div>
          <div className="ml-auto flex items-center gap-1 lg:order-last lg:ml-3">
            {current ? (
              <Button
                aria-expanded={leaflet.open}
                onClick={() => leaflet.setOpen(!leaflet.open)}
              >
                Guide
              </Button>
            ) : null}
            <AccountMenu
              me={me}
              onGuide={current ? () => leaflet.setOpen(true) : undefined}
            />
          </div>
          {current ? (
            <nav
              aria-label="Workspace"
              className="order-last flex w-full justify-between sm:justify-start sm:gap-x-1 lg:order-none lg:ml-auto lg:w-auto"
            >
              <Link
                to="/w/$workspaceId"
                params={{ workspaceId: current.id }}
                activeOptions={{ exact: true }}
                className={navLinkClass}
                activeProps={tab(overviewArea(recent.data))}
              >
                Overview
              </Link>
              <Link
                to="/w/$workspaceId/incidents"
                params={{ workspaceId: current.id }}
                className={navLinkClass}
                activeProps={tab("incidents")}
              >
                Incidents
              </Link>
              <Link
                to="/w/$workspaceId/endpoints"
                params={{ workspaceId: current.id }}
                className={navLinkClass}
                activeProps={tab("endpoints")}
              >
                Endpoints
              </Link>
              <Link
                to="/w/$workspaceId/github"
                params={{ workspaceId: current.id }}
                className={navLinkClass}
                activeProps={tab("github")}
              >
                GitHub
              </Link>
            </nav>
          ) : null}
        </div>
      </header>
      {current ? (
        <Guide key={current.id} workspace={current} leaflet={leaflet} />
      ) : null}
      <main
        id="content"
        tabIndex={-1}
        className={clsx(
          "@container outline-none",
          // The guide lies beside the page, so nothing is behind it.
          leaflet.open && "xl:mr-91"
        )}
      >
        <div className="mx-auto max-w-7xl px-4 md:px-8">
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
        <span className="truncate">
          {current?.name ?? "Choose a workspace"}
        </span>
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

function AccountMenu({
  me,
  onGuide
}: {
  me: Me;
  onGuide: (() => void) | undefined;
}) {
  const theme = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const leave = useMutation({
    mutationFn: signOut,
    onSuccess: async () => {
      // Forget who was signed in first, so the public page stays put. The
      // rest goes after leaving, when nothing on screen would refetch it.
      queryClient.removeQueries({ queryKey: ["me"] });
      await navigate({ to: "/" });
      queryClient.clear();
    },
    onError: () =>
      toast.error("You’re still signed in. Signing out didn’t work; try again.")
  });

  return (
    <MenuRoot>
      <MenuTrigger>
        <span
          aria-hidden
          className="grid size-7 place-items-center rounded-full bg-hover text-sm font-semibold text-ink"
        >
          {[...me.name.trim()][0]?.toUpperCase() ?? "?"}
        </span>
        <span className="sr-only">Account and theme</span>
        <span className="hidden max-w-48 truncate xl:block">{me.name}</span>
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
        {onGuide ? <MenuItem onClick={onGuide}>Open the guide</MenuItem> : null}
        <MenuItem onClick={() => leave.mutate()}>Sign out</MenuItem>
      </MenuPopup>
    </MenuRoot>
  );
}
