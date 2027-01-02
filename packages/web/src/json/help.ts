import { autocompletion, type Completion, type CompletionContext, pickedCompletion } from "@codemirror/autocomplete";
import { jsonLanguage } from "@codemirror/lang-json";
import { linter } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { hoverTooltip } from "@codemirror/view";

import type { Schema } from "./served-schema.js";
import { jsonService, type Proposal } from "./service.js";

/** A proposal made at `at` as the editor takes it. More can be typed until it is chosen. */
function completion({ label, info, isName, insert, selected, from, to }: Proposal, at: number): Completion {
  return {
    label,
    type: isName ? "property" : "constant",
    ...(info && { info }),
    apply: (view, chosen, _from, end) => {
      view.dispatch({
        changes: { from, to: end + to - at, insert },
        selection: { anchor: from + selected.anchor, head: from + selected.head },
        annotations: pickedCompletion.of(chosen),
        userEvent: "input.complete",
        scrollIntoView: true,
      });
    },
  };
}

/** Marks, completion and descriptions in a JSON text from its schema. */
export function jsonHelp(schema: Schema): Extension {
  const service = jsonService(schema);
  const complete = async ({ state, pos }: CompletionContext) => {
    const proposals = await service.proposals(state.doc.toString(), pos);
    // What is typed of a name or a value is matched from behind its quote.
    const from = state.sliceDoc(0, pos).search(/[\w.-]*$/);
    return { from, options: proposals.map(each => completion(each, pos)) };
  };
  const describe = hoverTooltip(async ({ state }, pos) => {
    const textContent = await service.description(state.doc.toString(), pos);
    const create = () => ({ dom: Object.assign(document.createElement("div"), { textContent }) });
    return textContent === "" ? null : { pos, create };
  });
  return [
    linter(({ state }) => service.problems(state.doc.toString())),
    describe,
    jsonLanguage.data.of({ autocomplete: complete }),
    // After a name come the values that it can have.
    autocompletion({ activateOnCompletion: ({ type }) => type === "property" }),
  ];
}
