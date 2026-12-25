/** Text for the 3D letters. */
export interface Words {
  /** One array per line. */
  wide: string[];
  tall: string[];
}

export interface Exchange {
  excuse: Words;
  reply: Words;
  /** What a patient detective would add. */
  note: string;
}

export const sentence = ({ wide }: Words) => wide.join(" ");

export const MY_MACHINE: Words = {
  wide: ["It works on", "my machine."],
  tall: ["It works", "on my", "machine."]
};

/** What people say when it breaks, and what the evidence would say back. */
export const EXCHANGES: Exchange[] = [
  {
    excuse: {
      wide: ["Nobody", "touched it."],
      tall: ["Nobody", "touched it."]
    },
    reply: {
      wide: ["The commits", "disagree."],
      tall: ["The", "commits", "disagree."]
    },
    note: "People forget. Timestamps don’t."
  },
  {
    excuse: MY_MACHINE,
    reply: {
      wide: ["Great. Ship", "your machine."],
      tall: ["Great.", "Ship your", "machine."]
    },
    note: "Two places, one difference. Find the difference."
  },
  {
    excuse: {
      wide: ["It’s only", "one line."],
      tall: ["It’s only", "one line."]
    },
    reply: { wide: ["So is", "rm -rf."], tall: ["So is", "rm -rf."] },
    note: "Small changes leave small trails. Follow them anyway."
  },
  {
    excuse: {
      wide: ["It’s Friday.", "Ship it."],
      tall: ["It’s", "Friday.", "Ship it."]
    },
    reply: {
      wide: ["There goes", "Saturday."],
      tall: ["There", "goes", "Saturday."]
    },
    note: "Read the quiet deploy first."
  },
  {
    excuse: {
      wide: ["It’s just", "the cache."],
      tall: ["It’s just", "the", "cache."]
    },
    reply: {
      wide: ["The cache", "has an alibi."],
      tall: ["The cache", "has an", "alibi."]
    },
    note: "Rule out what was always there. Look at what arrived."
  }
];

/** Said under the first words of the landing page, one after another. */
export const REMARKS = [
  "I don’t do blame. I do timestamps.",
  "Outages don’t appear. They arrive.",
  "“Nothing changed.” Adorable. Let’s check.",
  "Read the last fifteen minutes. Slowly.",
  "I’ve met your deploy history. We should talk."
];
