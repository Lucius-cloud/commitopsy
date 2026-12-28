import { Fragment } from "react";

/** Says a sentence one word at a time. Give it a new key to say it again. */
export function Words({ children }: { children: string }) {
  return (
    <>
      <span className="sr-only">{children}</span>
      <span aria-hidden>
        {children.split(" ").map((word, index) => (
          <Fragment key={index}>
            <span
              className="word-pop inline-block"
              style={{ animationDelay: `${index * WORD_MS}ms` }}
            >
              {word}
            </span>{" "}
          </Fragment>
        ))}
      </span>
    </>
  );
}

const WORD_MS = 55;

/** How long it takes to say something. */
export const speakingTime = (text: string) =>
  text.split(" ").length * WORD_MS + 200;
