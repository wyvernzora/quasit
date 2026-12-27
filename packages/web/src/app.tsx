import { useEffect, useState } from "react";

import { addAnswer, type Answer } from "./answers.js";
import { EditorView } from "./editor-view.js";
import { useStored } from "./hooks.js";
import { route } from "./route.js";
import { RunsView } from "./runs-view.js";
import { emptyPlan, type TestPlan } from "./test-panel.js";
import { WorkflowsView } from "./workflows-view.js";

/** The three views, kept mounted so that switching keeps what each holds, with the test plan they share. */
export function App() {
  const [at, setAt] = useState(() => route(location.hash));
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
      setAt(route(location.hash));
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
        <a href="#workflows" className={at.view === "workflows" ? "current" : ""}>
          Workflows
        </a>
        <span className="notice">{notice}</span>
      </nav>
      <main className="view runs" hidden={at.view !== "runs"}>
        <RunsView active={at.view === "runs"} at={at} onAnswer={useAnswer} />
      </main>
      <main className="view" hidden={at.view !== "editor"}>
        <EditorView plan={plan} setPlan={setPlan} onAnswer={useAnswer} />
      </main>
      <main className="view" hidden={at.view !== "workflows"}>
        <WorkflowsView active={at.view === "workflows"} />
      </main>
    </>
  );
}
