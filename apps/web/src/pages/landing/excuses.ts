/** Text for the 3D letters. */
export interface Words {
  /** One array per line. */
  wide: string[];
  tall: string[];
}

export interface Exchange {
  excuse: Words;
  reply: Words;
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
    }
  },
  {
    excuse: MY_MACHINE,
    reply: {
      wide: ["Great. Ship", "your machine."],
      tall: ["Great.", "Ship your", "machine."]
    }
  },
  {
    excuse: {
      wide: ["It’s only", "one line."],
      tall: ["It’s only", "one line."]
    },
    reply: { wide: ["So is", "rm -rf."], tall: ["So is", "rm -rf."] }
  },
  {
    excuse: {
      wide: ["It’s Friday.", "Ship it."],
      tall: ["It’s", "Friday.", "Ship it."]
    },
    reply: {
      wide: ["There goes", "Saturday."],
      tall: ["There", "goes", "Saturday."]
    }
  },
  {
    excuse: {
      wide: ["It’s just", "the cache."],
      tall: ["It’s just", "the", "cache."]
    },
    reply: {
      wide: ["The cache", "has an alibi."],
      tall: ["The cache", "has an", "alibi."]
    }
  }
];
