import type { TestPlan } from "./test-panel.js";

/** The plan's input, live targets and answers, each typed into its own box. */
export function planFields(plan: TestPlan, setPlan: (plan: TestPlan) => void) {
  const field = (key: keyof TestPlan) => ({
    value: plan[key],
    onChange: (event: { target: { value: string } }) => {
      setPlan({ ...plan, [key]: event.target.value });
    },
  });
  return (
    <>
      <label>
        Input (JSON)
        <textarea rows={4} {...field("input")} />
      </label>
      <label>
        Live targets, one per line
        <textarea rows={2} {...field("live")} />
      </label>
      <label>
        Answers (JSON, by target)
        <textarea rows={6} {...field("answers")} />
      </label>
    </>
  );
}
