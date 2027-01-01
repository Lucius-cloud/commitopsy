import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { Perch } from "../../guide/guide";
import { Button, controlClass, secondaryClass } from "../../ui/button";
import { Suspect, type SuspectKind } from "../../ui/suspect";
import { Teeth } from "../../ui/teeth";
import { useArrival } from "../../ui/use-arrival";
import { speakingTime, Words } from "../../ui/words";

interface Person {
  name: string;
  kind: SuspectKind;
  linked: boolean;
  /** Minutes before the first failure. Null when nothing was recorded. */
  before: number | null;
  says: string;
  record: string;
  accused: string;
}

/** The same made-up incident as in the case file below. */
const SUSPECTS: Person[] = [
  {
    name: "4f2c9d1",
    kind: "commit",
    linked: true,
    before: 13,
    says: "I’m one small commit. Ask the big ones.",
    record:
      "Pushed 13 min before the first failure. The deploy run was built from it.",
    accused: "A commit can’t reach production alone. Somebody drove."
  },
  {
    name: "Tests",
    kind: "run",
    linked: false,
    before: 9,
    says: "I said green. Green means green. Mostly.",
    record:
      "Finished 9 min before the first failure. Nothing links it to a deployment.",
    accused: "Bold. It went home early, and nothing ties it to production."
  },
  {
    name: "DNS",
    kind: "unknown",
    linked: false,
    before: null,
    says: "It’s always me, isn’t it? Every. Single. Time.",
    record: "Commitopsy doesn’t record DNS, so it has nothing to hold it on.",
    accused: "A classic. But a hunch isn’t a record, and there’s no record."
  },
  {
    name: "Deployment",
    kind: "deployment",
    linked: true,
    before: 3,
    says: "I’d been in production for three minutes. Three.",
    record:
      "Reached production 3 min before the first failure. GitHub names the run that made it.",
    accused:
      "Best suspect in the room. But arriving late is only timing, until you prove more."
  },
  {
    name: "Deploy run",
    kind: "run",
    linked: true,
    before: 2.6,
    says: "I just do what the YAML says.",
    record:
      "Finished 2 min 36 sec before the first failure. GitHub links it to the deployment.",
    accused:
      "Getting warm. GitHub ties it to the deployment, not to the failure."
  }
];

const TALLEST = 15;
/** The chart begins below the lamp. */
const height = (before: number | null) =>
  before === null ? 45 : (1 - before / TALLEST) * 84;
const LINES = [0, 3, 6, 9, 12];

/** The example outage as a line-up. Everyone can be accused; nobody is convicted. */
export function Lineup() {
  const room = useRef<HTMLElement>(null);
  const statement = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [questioned, setQuestioned] = useState<number[]>([]);
  const [accused, setAccused] = useState(false);
  const arrived = useArrival(room, { threshold: 0.25 });

  // On a phone the answer comes below the suspects.
  useEffect(() => {
    if (chosen === null) return;
    statement.current?.scrollIntoView?.({
      block: "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth"
    });
  }, [chosen]);

  const suspect = chosen === null ? null : SUSPECTS[chosen]!;
  const question = (index: number) => {
    setChosen(index);
    setAccused(false);
    setQuestioned((before) => [...new Set([...before, index])]);
  };

  return (
    <section
      ref={room}
      id="suspects"
      aria-labelledby="suspects-title"
      // The lights are off in here, whatever the theme.
      data-theme="dark"
      className="scroll-mt-16"
    >
      <div className="carbon relative overflow-clip">
        <Teeth className="bg-green-copy" />
        <div className="mx-auto max-w-7xl px-4 py-20 md:px-8 md:py-28">
          <div className="relative lg:w-fit">
            <h2 id="suspects-title" className="poster text-poster">
              Who broke checkout?
            </h2>
            <Perch
              says={
                accused
                  ? "It was nearby. So was I. That proves nothing."
                  : chosen === null
                    ? "Pick one. They crack in seconds."
                    : "Smooth. Now question the others."
              }
              className="absolute top-1/2 left-[86%] lg:left-full lg:ml-16"
            />
          </div>
          <p className="mt-5 max-w-xl text-lg text-pretty text-ink-soft">
            Five suspects, one outage. Question them, then accuse someone. The
            taller they are, the later they arrived.
          </p>

          <div className="mt-10 grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_23rem]">
            <div>
              <div className="relative h-88 border-b-2 border-ink-soft md:h-[28rem]">
                <div aria-hidden className="absolute inset-0">
                  {LINES.map((minute) => (
                    <div
                      key={minute}
                      className={clsx(
                        "absolute inset-x-0 border-t",
                        minute === 0 ? "border-fail" : "border-line"
                      )}
                      style={{ bottom: `${height(minute)}%` }}
                    >
                      <span
                        className={clsx(
                          "absolute bottom-1 left-0 text-sm",
                          minute === 0
                            ? "font-medium text-fail"
                            : "text-ink-soft"
                        )}
                      >
                        {minute === 0 ? "First failure" : `${minute} min`}
                        {minute === 0 ? null : (
                          <span className="hidden md:inline"> before</span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>

                <ul className="absolute inset-y-0 right-0 left-12 grid grid-cols-5 md:left-32">
                  {/* The lamp swings to whoever is being questioned. */}
                  <li
                    aria-hidden
                    className={clsx(
                      "lamp pointer-events-none absolute inset-y-0 left-0 w-1/5 transition-[translate,opacity] duration-300 ease-out",
                      chosen === null ? "opacity-0" : "opacity-100"
                    )}
                    style={{ translate: `${(chosen ?? 2) * 100}% 0` }}
                  />
                  {SUSPECTS.map(
                    ({ name, kind, linked, before, says }, index) => (
                      <li key={name} className="relative overflow-y-clip">
                        <button
                          type="button"
                          aria-pressed={chosen === index}
                          aria-controls="statement"
                          onClick={() => question(index)}
                          className="group absolute inset-0 flex items-end justify-center rounded-t-lg"
                        >
                          <span className="sr-only">Question {name}</span>
                          <span
                            className={clsx(
                              "flex h-full w-[82%] max-w-32 items-end transition-[translate,opacity] duration-500 ease-out md:w-[82%]",
                              !arrived && "motion-safe:translate-y-full",
                              chosen !== null &&
                                chosen !== index &&
                                "opacity-45"
                            )}
                            style={{
                              transitionDelay: arrived
                                ? "0ms"
                                : `${index * 70}ms`
                            }}
                          >
                            <Suspect
                              kind={kind}
                              linked={linked}
                              talking={
                                chosen === index && !accused
                                  ? speakingTime(says)
                                  : 0
                              }
                              className={clsx(
                                "w-full transition-transform duration-200 ease-out",
                                "group-hover:motion-safe:-translate-y-2 group-active:motion-safe:translate-y-0",
                                kind === "commit" && "aspect-square",
                                kind === "unknown" && "mask-b-from-55%",
                                chosen === index && accused && "startled"
                              )}
                              {...(kind === "commit"
                                ? {}
                                : { height: `${height(before)}%` })}
                            />
                          </span>
                        </button>
                      </li>
                    )
                  )}
                </ul>
              </div>
              {/* The boards they hold for the photo. */}
              <ul
                aria-hidden
                className="relative ml-12 hidden grid-cols-5 sm:grid md:ml-32"
              >
                {SUSPECTS.map(({ name, before }, index) => (
                  <li
                    key={name}
                    className={clsx(
                      "-mt-4 px-1 transition-[rotate] duration-200 ease-out",
                      chosen === index && "motion-safe:-rotate-3"
                    )}
                  >
                    <p className="rounded-sm border-2 border-line-strong bg-print px-1 py-2 text-center font-print text-sm text-paper">
                      <span className="block truncate">{name}</span>
                      <span className="block text-paper/75">
                        {before === null ? "no record" : boardTime(before)}
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div
              id="statement"
              ref={statement}
              role="status"
              className="grid min-h-88 scroll-my-6 content-start gap-y-6 lg:content-center"
            >
              {suspect ? (
                // Every answer is printed, so nobody can take it back.
                <div
                  key={chosen}
                  data-theme="light"
                  className="feed paper-shadow relative"
                >
                  <div className="torn bg-paper px-6 pt-7 pb-10 text-ink">
                    <p className="text-center font-print text-lg">
                      {suspect.name}
                    </p>
                    <Cut />
                    <p className="font-hand text-[2.125rem] leading-[1.05] text-balance">
                      <Words>{`“${suspect.says}”`}</Words>
                    </p>
                    <Cut />
                    <p className="font-print text-sm">
                      <span className="block">On record:</span> {suspect.record}
                    </p>
                    <Cut />
                    {accused ? (
                      <>
                        <p className="stamp mt-1 inline-block rounded-md border-[3px] border-stamp px-3 py-1 text-xl font-semibold text-stamp">
                          Not established
                        </p>
                        <p className="mt-4">{suspect.accused}</p>
                        <p className="mt-2 text-ink-soft">
                          Commitopsy hands you the evidence. The verdict stays
                          yours.
                        </p>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="primary"
                          className="w-full"
                          onClick={() => setAccused(true)}
                        >
                          Accuse {suspect.name}
                        </Button>
                        <p className="mt-3 text-center text-ink-soft">
                          {questioned.length === SUSPECTS.length
                            ? "That’s everyone. Go on, pick one."
                            : `Questioned ${questioned.length} of ${SUSPECTS.length}`}
                        </p>
                      </>
                    )}
                  </div>
                  {accused ? <Mugshot suspect={suspect} /> : null}
                </div>
              ) : (
                <p className="max-w-xl font-hand text-[2.25rem] leading-[1.05] text-balance">
                  Pick a suspect. They’ve been told to say nothing, and none of
                  them will manage it.
                </p>
              )}
            </div>
          </div>
          {accused ? (
            <div
              key={`${chosen}-flash`}
              aria-hidden
              className="flash pointer-events-none absolute inset-0 bg-paper"
            />
          ) : null}
          <a
            href="#example"
            className={`${controlClass} ${secondaryClass} mt-8`}
          >
            Open the case file
          </a>
        </div>
      </div>
    </section>
  );
}

/** Such as "-02:36", as on the receipt. */
const boardTime = (minutes: number) => {
  const seconds = Math.round(minutes * 60);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `-${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
};

/** Taken the moment somebody is accused. It proves they were there, no more. */
const Mugshot = ({ suspect: { name, kind, linked } }: { suspect: Person }) => (
  <div
    aria-hidden
    className="photo-drop absolute -top-12 -right-2 w-24 rotate-6 bg-paper p-2 pb-1 shadow-float md:-top-20 md:-right-8 md:w-32"
  >
    <div className="overflow-hidden bg-[#0d0b1e]">
      <div className="develop flex aspect-square items-end justify-center bg-[repeating-linear-gradient(#cfd3ea_0_18%,#b3b8dc_18%_20%)] px-[18%]">
        <Suspect
          kind={kind}
          linked={linked}
          className={clsx("w-full", kind === "commit" && "aspect-square")}
          {...(kind === "commit" ? {} : { height: "78%" })}
        />
      </div>
    </div>
    <p className="truncate pt-1 text-center font-hand text-xl leading-none md:text-2xl text-print">
      {name}
    </p>
  </div>
);

const Cut = () => (
  <div aria-hidden className="my-4 border-t-2 border-dashed border-ink/50" />
);
