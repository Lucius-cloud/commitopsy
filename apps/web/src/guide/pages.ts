/** Something on a page, and what it means. */
export interface Part {
  title: string;
  text: string;
  /** Where it is. For a heading, its whole section is meant. */
  at: string;
}

export interface PageGuide {
  title: string;
  parts: Part[];
  questions: Array<{ ask: string; answer: string }>;
}

const NO_CAUSE = {
  ask: "Why does it never name a cause?",
  answer:
    "Because being first isn’t proof. A deployment can finish just before a failure that something else caused. Commitopsy shows what fits and what doesn’t, and leaves the verdict to you."
};

const GITHUB_APP = {
  ask: "What does the GitHub App do? I already signed in with GitHub.",
  answer:
    "Signing in only says who you are. The GitHub App lets GitHub tell Commitopsy about each deployment, workflow run and push, as it happens. Without it, Commitopsy knows that something broke, but not what changed."
};

const LOOKS_BROKEN = {
  ask: "It says healthy, but my page looks broken.",
  answer:
    "A check only asks whether the address answers with a success code. It doesn’t look at the page. Give it an address that fails when something important does, such as a health page that also tries your database."
};

/** What the guide says on each page, by the last part of the page's route. */
export const PAGES: Record<string, PageGuide> = {
  "/": {
    title: "Overview",
    parts: [
      {
        title: "The hills",
        text: "Your latest health checks. Each range is one address. It is higher where the answer took longer, and drops into a crater where checks failed.",
        at: '[data-guide="landscape"]'
      },
      {
        title: "What is failing",
        text: "The newest incident that is still open. Investigate shows what changed before it.",
        at: "#open-incident"
      },
      {
        title: "What happened before",
        text: "Workflow runs and deployments, in order, up to the first failed check.",
        at: "#lead-up"
      },
      {
        title: "First steps",
        text: "The three things an investigation needs. The test addresses let you try it without a service of your own.",
        at: "#first-steps"
      },
      {
        title: "Also failing",
        text: "Other incidents that are still open.",
        at: "#part-also-failing"
      },
      {
        title: "Health",
        text: "All addresses on one clock. A tall peak is a slow answer, and a red swing is a failed check. Swings that line up failed together.",
        at: "#part-health"
      },
      {
        title: "Incidents",
        text: "The latest ones that are over, and how long each lasted.",
        at: "#part-incidents"
      },
      {
        title: "Changes",
        text: "Whether GitHub is telling Commitopsy about your deployments.",
        at: "#part-changes"
      }
    ],
    questions: [
      {
        ask: "When does something count as an incident?",
        answer:
          "After two failed checks in a row, so one lost connection doesn’t count. Two healthy checks in a row close it again."
      },
      GITHUB_APP,
      LOOKS_BROKEN
    ]
  },
  "/endpoints": {
    title: "Endpoints",
    parts: [
      {
        title: "Add endpoint",
        text: "An endpoint is a web address that Commitopsy opens on a schedule. The health page of a service you deploy is a good one.",
        at: '[data-guide="add-endpoint"]'
      },
      {
        title: "The charts",
        text: "All addresses on one clock. A tall peak is a slow answer, and a red swing is a failed check. Open a row to change it, or to link its repository.",
        at: '[data-guide="charts"]'
      }
    ],
    questions: [
      {
        ask: "Which address should I add?",
        answer:
          "One that says whether your service works, such as https://your-site.com/health. It has to be public, and answer without a sign-in or a redirect."
      },
      LOOKS_BROKEN,
      {
        ask: "Can I watch a site that isn’t mine?",
        answer:
          "Yes, you will see when it fails. You won’t see why: its deployments are only visible to whoever owns its repository."
      }
    ]
  },
  "/endpoints/$endpointId": {
    title: "One endpoint",
    parts: [
      {
        title: "Health now",
        text: "How it answered lately. A tall peak is a slow answer, and a red swing is a failed check.",
        at: '[aria-label="Health now"]'
      },
      {
        title: "Edit and pause",
        text: "Under Manage you can change its name or how often it is checked. While checks are paused, failures aren’t noticed.",
        at: '[data-guide="endpoint-actions"]'
      },
      {
        title: "Incidents",
        text: "Each time this address kept failing. Open one to see what changed before it.",
        at: "#incidents-title"
      },
      {
        title: "Deployment source",
        text: "The repository, workflow and environment that deploy this address. Its incidents are compared with these.",
        at: "#source-title"
      },
      {
        title: "Health history",
        text: "Every check, with the answer it got. Checks older than 14 days are deleted, except around incidents.",
        at: "#health-title"
      }
    ],
    questions: [
      {
        ask: "Why does the deployment source say None?",
        answer:
          "Nobody has linked a repository to this address yet. Connect GitHub first, then press Choose source. For a site that isn’t yours, None is right: you can’t see how it is deployed."
      },
      {
        ask: "I linked it. Why isn’t my last deployment used?",
        answer:
          "A link only counts for deployments created after it. Deploy once more, and that one can be compared."
      },
      LOOKS_BROKEN
    ]
  },
  "/incidents": {
    title: "Incidents",
    parts: [
      {
        title: "The craters",
        text: "One for each incident, placed by when it happened. The longer it lasted, the larger the crater.",
        at: '[data-guide="landscape"]'
      },
      {
        title: "The bills",
        text: "What each incident cost you in time. The stamp says whether it is over. Open one to investigate.",
        at: '[data-guide="incident-list"]'
      }
    ],
    questions: [
      {
        ask: "When does something count as an incident?",
        answer:
          "After two failed checks in a row, so one lost connection doesn’t count. Two healthy checks in a row close it again."
      },
      {
        ask: "Why is an incident still open?",
        answer:
          "Its address hasn’t had two healthy checks in a row yet, or its checks are paused."
      },
      NO_CAUSE
    ]
  },
  "/incidents/$incidentId": {
    title: "One incident",
    parts: [
      {
        title: "Go back in time",
        text: "Drag the line to any moment of the incident. The arrow keys work too.",
        at: '[data-guide="player"]'
      },
      {
        title: "The short answer",
        text: "What failed, and how strong the evidence is for a deployment or a workflow run.",
        at: '[data-guide="findings"]'
      },
      {
        title: "The trail",
        text: "What was recorded before the failure, in order. Blue has a recorded link to this address. Grey was only nearby. Select a line for its details.",
        at: "#trail-title"
      },
      {
        title: "How it was decided",
        text: "Every deployment near the failure gets the same seven checks. Open a tag to see which ones it passed.",
        at: "#decision-title"
      },
      {
        title: "Receipt",
        text: "The incident in short. Copy it into a chat or a report.",
        at: '[aria-label="Receipt"]'
      },
      {
        title: "What isn’t used here",
        text: "Events that were left out, and why.",
        at: "#gaps-title"
      },
      {
        title: "Where changes were read from",
        text: "The repository and environment this address was linked to when it failed.",
        at: "#source-title"
      }
    ],
    questions: [
      {
        ask: "Why is a deployment ruled out?",
        answer:
          "It didn’t pass all seven checks. It may have gone to another environment, failed, or finished more than 15 minutes before the failure. Its tag says which."
      },
      {
        ask: "What does “Can’t tell” mean?",
        answer:
          "GitHub’s records for that deployment are incomplete or contradict each other. Commitopsy says so instead of guessing."
      },
      NO_CAUSE,
      {
        ask: "Why are there no deployments here?",
        answer:
          "Either this address had no deployment source when it failed, or nothing was deployed around that time."
      }
    ]
  },
  "/github": {
    title: "GitHub",
    parts: [
      {
        title: "Connect GitHub",
        text: "Opens GitHub, where you choose which repositories Commitopsy may see. It can read them, and never change them.",
        at: '[data-guide="connect-github"]'
      },
      {
        title: "What each endpoint is compared with",
        text: "A solid line means the address is linked to a repository. A dotted one means its incidents can’t be compared with anything yet.",
        at: "#usage-title"
      },
      {
        title: "Your account",
        text: "The repositories GitHub lets Commitopsy see. If one is missing, add it with Manage on GitHub, then refresh.",
        at: '[id^="installation-"]'
      },
      {
        title: "The same outage, twice",
        text: "What an incident tells you without GitHub, and with it.",
        at: "#comparison-title"
      }
    ],
    questions: [
      GITHUB_APP,
      {
        ask: "Is connecting enough?",
        answer:
          "Almost. Commitopsy also has to know which workflow deploys which address. Open an endpoint and press Choose source."
      },
      {
        ask: "My deployment doesn’t show up. Why?",
        answer:
          "GitHub has to record it as a deployment. In GitHub Actions, that takes a job with an environment. A plain push, or a deployment made outside GitHub, isn’t seen."
      }
    ]
  }
};
