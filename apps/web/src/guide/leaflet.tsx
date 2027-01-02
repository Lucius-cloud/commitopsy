import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { useMatches, useNavigate } from "@tanstack/react-router";
import clsx from "clsx";
import { ChevronDown, X } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from "react";

import type { Workspace } from "../api/contracts";
import { endpointsQuery, githubCatalogQuery } from "../api/queries";
import { useSetup, type Setup } from "../pages/first-steps-model";
import { Button } from "../ui/button";
import { PAGES, type Part } from "./pages";
import { find, pointAt } from "./point";

/** Wide enough for the guide and the page next to each other. */
const beside = window.matchMedia("(min-width: 80rem)");
const useBeside = () =>
  useSyncExternalStore(
    (listener) => {
      beside.addEventListener("change", listener);
      return () => beside.removeEventListener("change", listener);
    },
    () => beside.matches
  );

const KEY = "commitopsy-leaflet";

const read = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

export interface Leaflet {
  open: boolean;
  /** Nobody has opened or closed it in this browser yet. */
  unseen: boolean;
  setOpen: (open: boolean) => void;
}

/** Whether the guide is open. It stays open beside the page until closed. */
export function useLeaflet(): Leaflet {
  const wide = useBeside();
  const [saved, setSaved] = useState(read);
  const [sheet, setSheet] = useState(false);

  return {
    open: wide ? saved === "open" : sheet,
    unseen: saved === null,
    setOpen: (open) => {
      setSheet(open && !wide);
      if (!wide && open) return;
      const next = open ? "open" : "closed";
      setSaved(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // The choice still applies until this tab closes.
      }
    }
  };
}

/**
 * The instructions in the box: what to do next, what is on this page, and what
 * people ask about it. Beside the page where there is room, else over it.
 */
export function Guide({
  workspace,
  leaflet: { open, unseen, setOpen }
}: {
  workspace: Workspace;
  leaflet: Leaflet;
}) {
  const wide = useBeside();
  const page = usePage();
  const title = useRef<HTMLHeadingElement>(null);
  /** What to point at once the sheet is out of the way. */
  const after = useRef<(() => void) | null>(null);
  /** Whether closing leads somewhere, so the focus isn't wanted back. */
  const leaving = useRef(false);
  const wanted = open || (unseen && wide);

  const endpoints = useQuery({
    ...endpointsQuery(workspace.id),
    enabled: wanted
  });
  const installations = useQuery({
    ...githubCatalogQuery(workspace.id),
    enabled: wanted
  });
  const setup = useSetup(workspace, endpoints.data, installations.data, wanted);

  // Somebody who has nothing yet gets it without asking, once.
  const opened = useRef(false);
  const fresh = unseen && wide && setup !== null && !setup.watching;
  useEffect(() => {
    if (!fresh || opened.current) return;
    opened.current = true;
    setOpen(true);
  }, [fresh, setOpen]);

  // Whoever asked for it goes to it. Nobody is taken away from the page.
  const asked = useRef(open);
  useEffect(() => {
    if (open && wide && !asked.current && !opened.current) {
      title.current?.focus({ preventScroll: true });
    }
    if (!open) opened.current = false;
    asked.current = open;
  }, [open, wide]);

  if (!page) return null;

  const go = (action: () => void) => {
    if (wide) return action();
    after.current = action;
    leaving.current = true;
    setOpen(false);
  };

  const pages = (close: ReactNode, heading: ReactNode) => (
    <>
      <div className="fold bottle relative px-5 pt-5 pb-7">
        {heading}
        {close}
      </div>
      {workspace.role === "member" ? null : (
        <Fold title="What to do next" index={1}>
          <NextSteps
            workspaceId={workspace.id}
            setup={setup}
            go={go}
            configured={installations.data !== null}
          />
        </Fold>
      )}
      <Fold title="On this page" index={2}>
        <Parts key={page.title} parts={page.parts} go={go} />
      </Fold>
      <Fold title="Common questions" index={3}>
        <ul className="-my-1">
          {page.questions.map(({ ask, answer }) => (
            <li
              key={page.title + ask}
              className="border-t border-line first:border-t-0"
            >
              <details className="group [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex min-h-11 cursor-pointer list-none items-start justify-between gap-3 rounded py-2.5 font-medium">
                  {ask}
                  <ChevronDown
                    aria-hidden
                    size={18}
                    className="mt-0.75 shrink-0 transition-transform duration-150 ease-out group-open:rotate-180"
                  />
                </summary>
                <p className="pb-4 text-pretty text-ink-soft">{answer}</p>
              </details>
            </li>
          ))}
        </ul>
      </Fold>
    </>
  );

  const closeClass =
    "absolute top-3 right-3 grid size-11 place-items-center rounded-lg hover:bg-hover";
  const titleClass = "poster pr-12 text-title outline-none";

  if (wide) {
    return open ? (
      <aside
        aria-label="Guide"
        data-theme="light"
        onKeyDown={({ key }) => {
          if (key === "Escape") setOpen(false);
        }}
        className="fixed top-18 right-3 bottom-3 z-10 w-88 overflow-y-auto overscroll-contain rounded-sm bg-paper text-ink shadow-float"
      >
        {pages(
          <button
            type="button"
            className={closeClass}
            onClick={() => setOpen(false)}
          >
            <X aria-hidden size={20} />
            <span className="sr-only">Close the guide</span>
          </button>,
          <h2 ref={title} tabIndex={-1} className={titleClass}>
            Guide: {page.title}
          </h2>
        )}
      </aside>
    ) : null;
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(next) => {
        if (next) {
          leaving.current = false;
          return;
        }
        const action = after.current;
        after.current = null;
        // The sheet lets go of the page first.
        if (action) window.setTimeout(action);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-30 bg-backdrop transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup
          data-theme="light"
          finalFocus={() => !leaving.current}
          className="fixed inset-x-0 bottom-0 z-30 mx-auto max-h-[85dvh] max-w-xl overflow-y-auto overscroll-contain rounded-t-lg bg-paper text-ink shadow-float outline-none transition-[opacity,translate] duration-250 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:translate-y-full motion-safe:data-starting-style:translate-y-full"
        >
          {pages(
            <Dialog.Close className={closeClass}>
              <X aria-hidden size={20} />
              <span className="sr-only">Close the guide</span>
            </Dialog.Close>,
            <Dialog.Title className={titleClass}>
              Guide: {page.title}
            </Dialog.Title>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The texts for the page that is open. */
function usePage() {
  const route = useMatches({ select: (matches) => matches.at(-1)?.routeId });
  return PAGES[route?.split("$workspaceId")[1] ?? ""];
}

/** One part of the folded sheet, with the shadow of its crease. */
const Fold = ({
  title,
  index,
  children
}: {
  title: string;
  index: number;
  children: ReactNode;
}) => (
  <section
    aria-label={title}
    className={clsx(
      "fold border-t border-line px-5 pt-6 pb-7",
      index % 2
        ? "bg-linear-to-b from-print/8 to-print/0 to-[2.5rem]"
        : "bg-linear-to-t from-print/8 to-print/0 to-[2.5rem]"
    )}
    style={{ animationDelay: `${index * 60}ms` }}
  >
    <h3 className="mb-4 text-xl font-semibold">{title}</h3>
    {children}
  </section>
);

type Go = (action: () => void) => void;

/** The parts of this page that are on show, numbered like the outlines. */
function Parts({ parts, go }: { parts: Part[]; go: Go }) {
  const [shown, setShown] = useState<Part[]>([]);

  useEffect(() => {
    const content = document.getElementById("content");
    if (!content) return;
    const look = () =>
      setShown((before) => {
        const now = parts.filter(({ at }) => find(at));
        return now.length === before.length &&
          now.every((part, index) => part === before[index])
          ? before
          : now;
      });
    let frame = 0;
    const observer = new MutationObserver(() => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        look();
      });
    });
    observer.observe(content, { childList: true, subtree: true });
    look();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [parts]);

  return (
    <ol className="-mx-2">
      {shown.map(({ title, text, at }, index) => (
        <li key={title}>
          <button
            type="button"
            onClick={() => go(() => pointAt(at, { number: index + 1 }))}
            className="flex w-full gap-3 rounded-lg p-2 text-left transition-colors duration-150 hover:bg-hover"
          >
            <span aria-hidden className={numberClass}>
              {index + 1}
            </span>
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="mt-0.5 block text-pretty text-ink-soft">
                {text}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

const numberClass =
  "grid size-7 shrink-0 place-items-center rounded-full bg-print text-sm font-semibold text-paper";

/** The three things an investigation needs, ticked once they are really there. */
function NextSteps({
  workspaceId,
  setup,
  configured,
  go
}: {
  workspaceId: string;
  setup: Setup | null;
  /** False where the server has no GitHub App. */
  configured: boolean;
  go: Go;
}) {
  const navigate = useNavigate();

  if (!setup) {
    return <p className="text-ink-soft">Looking at what you have…</p>;
  }

  const steps = [
    {
      title: "Watch an address",
      done: setup.watching,
      text: "Add the health page of something you deploy. Checks start right away.",
      show: async () => {
        await navigate({
          to: "/w/$workspaceId/endpoints",
          params: { workspaceId }
        });
        pointAt('[data-guide="add-endpoint"]');
      }
    },
    {
      title: "Connect GitHub",
      done: setup.connected,
      text: configured
        ? "Signing in only said who you are. This lets GitHub report your deployments."
        : "GitHub isn’t set up on this server. Whoever runs it has to do that first.",
      show: configured
        ? async () => {
            await navigate({
              to: "/w/$workspaceId/github",
              params: { workspaceId }
            });
            pointAt('[data-guide="connect-github"]', {
              otherwise: '[id^="installation-"]'
            });
          }
        : null
    },
    {
      title: "Link the two",
      done: setup.linked,
      text: "Choose which repository and workflow deploy your address. Deployments after that can be compared.",
      show: async () => {
        if (setup.unlinked === null) return;
        await navigate({
          to: "/w/$workspaceId/endpoints/$endpointId",
          params: { workspaceId, endpointId: String(setup.unlinked) }
        });
        pointAt('[data-guide="choose-source"]', { otherwise: "#source-title" });
      }
    }
  ];
  const next = steps.findIndex(({ done }) => !done);

  return (
    <>
      <ol className="space-y-4">
        {steps.map(({ title, done, text, show }, index) => (
          <li key={title} className="flex gap-3">
            <Box ticked={done} />
            <div className="min-w-0">
              <p className={clsx("font-semibold", done && "text-ink-soft")}>
                {title}
                {done ? <span className="sr-only">, done</span> : null}
              </p>
              {index === next ? (
                <>
                  <p className="mt-0.5 text-pretty text-ink-soft">{text}</p>
                  {show ? (
                    <Button
                      variant="primary"
                      className="mt-3"
                      onClick={() => go(() => void show())}
                    >
                      Show me
                      <span className="sr-only">
                        {" "}
                        where to {title.toLowerCase()}
                      </span>
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      {next === -1 ? (
        <p className="mt-4 text-pretty text-ink-soft">
          All set. When an address fails, its incident shows what was deployed
          before.
        </p>
      ) : null}
    </>
  );
}

/** A box to tick, and the tick of a pen that doesn’t stay inside it. */
const Box = ({ ticked }: { ticked: boolean }) => (
  <span
    aria-hidden
    className="relative mt-0.5 size-5 shrink-0 rounded-sm border-2 border-print"
  >
    {ticked ? (
      <svg
        viewBox="0 0 24 24"
        className="absolute -top-2.5 -left-0.5 size-8 fill-none stroke-print"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M4 13.5 9.500 19C12 13 15.500 8 21 4"
          pathLength={1}
          className="pen-stroke"
        />
      </svg>
    ) : null}
  </span>
);
