import type { ComponentProps } from "react";

import type { ToldRun } from "@quasit/api/internal";

import { Chip } from "../controls/chip.js";
import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { PageHeader } from "../controls/page-header.js";
import { statusLook } from "../runs/status.js";
import { runHash, taskHash } from "../routes/hashes.js";
import { shortRun } from "../runs/words.js";
import type { Call } from "../trace/call-tree.js";

import { type Repeat, runAgain } from "./again.js";
import { againCommand, rerun, stillOn, useOutcomes } from "./commands.js";
import { NotKnown } from "./commands-view.js";
import { SubLine } from "./sub-line.js";

interface Props {
  readonly told: ToldRun;
  readonly calls: readonly Call[];
}

async function rerunAndOpen(runId: string, repeat: Repeat) {
  const started = await rerun(runId, repeat);
  if (started !== undefined && stillOn(runId, location.hash)) {
    location.hash = runHash(started);
  }
}

/** By the ID of the task where it is known, which a task keeps when it is renamed. */
function OpenTask({ told: { run, selection } }: Pick<Props, "told">) {
  const address = selection.state === "proven" ? selection.rootTaskId : run.task;
  return (
    <ConsoleButton
      disabled={address === undefined}
      onClick={() => {
        location.hash = taskHash(address ?? "");
      }}
    >
      <Icon name="task" />
      Open task
    </ConsoleButton>
  );
}

const inertLook =
  "cursor-not-allowed border-disabled-border bg-disabled text-disabled-foreground hover:bg-disabled " +
  "dark:border-disabled-border dark:text-disabled-foreground";

type CommandButtonProps = Pick<ComponentProps<typeof ConsoleButton>, "look" | "disabled" | "title" | "children"> & {
  /** It does nothing now, and keeps the focus that a disabled button would lose. */
  readonly isInert: boolean;
  readonly onPress: () => void;
};

function CommandButton({ isInert, onPress, ...props }: CommandButtonProps) {
  return (
    <ConsoleButton
      {...props}
      aria-disabled={isInert || undefined}
      className={isInert ? inertLook : undefined}
      onClick={isInert ? undefined : onPress}
    />
  );
}

function RunAgain({ told, calls }: Props) {
  const { runId } = told.run;
  const isBusy = againCommand(runId).useSnapshot() !== "idle";
  const { repeat, title } = runAgain(told, calls);
  return (
    <CommandButton
      disabled={!repeat}
      isInert={isBusy}
      title={isBusy ? "Starting it again…" : title}
      onPress={() => repeat && void rerunAndOpen(runId, repeat)}
    >
      Run again
    </CommandButton>
  );
}

/** What came of the last request to run the run again, as far as there is something to say. */
function CommandNotes({ run: { runId } }: Pick<ToldRun, "run">) {
  const { again } = useOutcomes(runId);
  return (
    <>
      {again && (
        <p role="alert" className="text-bad">
          {again.refusal}
        </p>
      )}
      <NotKnown what="the run was started again. Look for it in Runs" command={againCommand(runId)} />
    </>
  );
}

/**
 * The top of a run's page: the breadcrumb back to the runs, the run's short ID with its status, the sub-line, and the
 * buttons that open its task and run it again. Running again starts a run of the live version of the task with the same
 * input and opens it while the run's page is still in view. What came of it is under the header, also when the page was
 * left and opened again meanwhile.
 */
export function RunPageHeader({ told, calls }: Props) {
  const { run } = told;
  const look = statusLook(run.status);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Runs", href: "#runs" }, { label: shortRun(run.runId) }]}
        title={"Run " + shortRun(run.runId)}
        titleHint={run.runId}
        chips={
          <Chip icon={look.icon} className={look.chip}>
            {look.word}
          </Chip>
        }
        actions={
          <>
            <OpenTask told={told} />
            <RunAgain told={told} calls={calls} />
          </>
        }
        sub={<SubLine run={run} />}
      />
      <CommandNotes run={run} />
    </>
  );
}
