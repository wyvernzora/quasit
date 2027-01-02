import { useEffect, useState } from "react";

import { useSay } from "../../controls/toast.js";
import { useMounted } from "../../reads/use-mounted.js";

import { type Asked, carryOut, type Question, questionOf } from "./question.js";
import { wordsOf } from "./words.js";

interface Shown {
  readonly question: "reading" | Awaited<ReturnType<typeof questionOf>>;
  /** Why the question before was not carried out. */
  readonly why?: string | undefined;
  readonly isBusy: boolean;
}

/**
 * The question, asked anew of what there is by then each time that it was not carried out. One that is safe is carried
 * out at once, unless it was left meanwhile.
 */
export function useQuestion(asked: Asked, onDone: (question: Question) => void) {
  const say = useSay();
  const mounted = useMounted();
  const [shown, setShown] = useState<Shown>({ question: "reading", isBusy: true });
  const ask = async (why?: string) => {
    const question = await questionOf(asked);
    if (typeof question !== "string" && question.isSafe && why === undefined) {
      await (mounted.current && confirm(question));
    } else {
      setShown({ question, why, isBusy: false });
    }
  };
  useEffect(() => void ask(), []);

  const confirm = async (question: Question) => {
    const from = location.hash;
    setShown(({ question: before }) => ({ question: before, isBusy: true }));
    const why = await carryOut(question);
    if (why === undefined) {
      say(wordsOf(question).done, "draft");
      // The question can have gone by now with what the draft had of the task.
      if (location.hash === from) {
        onDone(question);
      }
    } else if (mounted.current) {
      await ask(why);
    } else {
      say(why, "info");
    }
  };
  const retry = () => {
    setShown({ question: "reading", isBusy: true });
    void ask();
  };
  return { ...shown, confirm, retry };
}
