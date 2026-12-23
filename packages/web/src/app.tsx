import { useEffect, useState } from "react";

import { addAnswer, type Answer } from "./answers.js";
import { EditorView } from "./editor-view.js";
import { useStored } from "./hooks.js";
import { RunsView } from "./runs-view.js";
import { emptyPlan, type TestPlan } from "./test-panel.js";

/** The view and the selected run, from the URL's hash: `#editor`, or `#runs` with `/<runId>`. */
function route(): { view: "runs" | "editor"; runId?: string | undefined } {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash === "editor") return { view: "editor" };
  return { view: "runs", runId: hash.startsWith("runs/") ? hash.slice("runs/".length) : undefined };
}

/** The two views, kept mounted so that switching keeps what each holds, with the test plan they share. */
export function App() {
  const [at, setAt] = useState(route);
  // The live targets are not kept across a reload: kept, they could make a later test run against another workspace,
  // served on the same port, call its services for real.
  const [stored, setStored] = useStored<Omit<TestPlan, "live">>("quasit.test", emptyPlan);
  const [live, setLive] = useState(emptyPlan.live);
  const plan: TestPlan = { ...stored, live };
  const setPlan = ({ input, answers, live: typed }: TestPlan) => {
    setStored({ input, answers });
    setLive(typed);
  };
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const changed = () => {
      setAt(route());
    };
    addEventListener("hashchange", changed);
    return () => {
      removeEventListener("hashchange", changed);
    };
  }, []);
  const useAnswer = (target: string, answer: Answer) => {
    try {
      setPlan({ ...plan, answers: addAnswer(plan.answers, target, answer) });
      setNotice("Added an answer for " + target + " to the test plan");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <>
      <nav>
        <a href="#runs" className={at.view === "runs" ? "current" : ""}>
          Runs
        </a>
        <a href="#editor" className={at.view === "editor" ? "current" : ""}>
          Editor
        </a>
        <span className="notice">{notice}</span>
      </nav>
      <main hidden={at.view !== "runs"}>
        <RunsView active={at.view === "runs"} runId={at.runId} onAnswer={useAnswer} />
      </main>
      <main hidden={at.view !== "editor"}>
        <EditorView plan={plan} setPlan={setPlan} onAnswer={useAnswer} />
      </main>
    </>
  );
}
