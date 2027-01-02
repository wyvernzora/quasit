import type { ReactNode } from "react";

import type { CaseVersion, SavedCase } from "@quasit/api/internal";

import { useCaseTests } from "../../cases/tests.js";
import { expectsText } from "../../cases/texts.js";
import { resultWords } from "../../cases/verdict.js";
import { TableHeader } from "../../components/ui/table.js";
import { cn } from "../../components/ui/utils.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../../controls/data-table.js";
import { Icon } from "../../controls/icon.js";
import { TextLink } from "../../controls/text-link.js";
import { runHash } from "../../routes/hashes.js";
import { CommandButton } from "../../run/header.js";
import { RunStatus } from "../../runs/status-mark.js";
import { shortRun } from "../../runs/words.js";
import { draft, live } from "../../saved/members.js";
import { versionMark } from "../../tasks/saved.js";

import { CaseEdits } from "./case-edits.js";
import { canRun, type ListedCase } from "./listed.js";

const columns = [
  ["Case", "w-[23%]"],
  ["Expects", "w-[23%]"],
  ["Last result", "w-[23%]"],
  ["", "w-[31%]"],
] as const;

interface Props {
  readonly cases: readonly ListedCase[];
  /** Whether cases of the task are being run, one after the other. */
  readonly isRunning: boolean;
  readonly onRun: (version: CaseVersion) => void;
  /** Have the test panel of the task take the case. */
  readonly onOpen: (whole: SavedCase) => void;
}

/** A task's saved cases, one row each: its name, what it expects, its last result and what can be done with it. */
export function CasesTable({ cases, ...actions }: Props) {
  return (
    <DataTable>
      <TableHeader>
        <DataRow>
          {columns.map(([title, width]) => (
            <HeadCell key={title} className={width}>
              {title}
            </HeadCell>
          ))}
        </DataRow>
      </TableHeader>
      <DataBody>
        {cases.map(listed => (
          <CaseRow key={listed.version.caseId} listed={listed} {...actions} />
        ))}
      </DataBody>
    </DataTable>
  );
}

interface RowProps extends Omit<Props, "cases"> {
  readonly listed: ListedCase;
}

function CaseRow({ listed, ...actions }: RowProps) {
  const { version } = listed;
  return (
    <DataRow>
      <Cell className="[overflow-wrap:anywhere]">
        {version.name}
        <CaseMark version={version} />
      </Cell>
      <Cell className="[overflow-wrap:anywhere]">{expectation(listed)}</Cell>
      <CaseResult version={version} />
      <Cell>{rowButtons({ listed, ...actions })}</Cell>
    </DataRow>
  );
}

function rowButtons({ listed, isRunning, onRun, onOpen }: RowProps) {
  const { version, whole, fault } = listed;
  const { name } = version;
  return (
    <span className="flex flex-wrap gap-1.5">
      <CommandButton
        small
        aria-label={"Run case " + name}
        isInert={isRunning || !canRun(listed)}
        onPress={() => {
          onRun(version);
        }}
      >
        <Icon name="play" />
        Run
      </CommandButton>
      <CommandButton
        small
        aria-label={"Open case " + name + " in the test panel"}
        isInert={!whole || fault !== undefined}
        onPress={() => {
          if (whole) {
            onOpen(whole);
          }
        }}
      >
        Open in test panel
      </CommandButton>
      <CaseEdits version={version} />
    </span>
  );
}

/** What the draft makes of a case, which nothing tells while what is live is not read. */
function CaseMark({ version: { caseId, versionId } }: { readonly version: CaseVersion }) {
  const published = live.useSnapshot().value?.cases;
  return (
    published && <SubLine>{versionMark(versionId, published.find(one => one.caseId === caseId)?.versionId)}</SubLine>
  );
}

/** What a case expects in brief, or why it cannot be run here. */
function expectation({ whole, fault }: ListedCase) {
  return (
    <>
      <span className="line-clamp-3 font-mono text-[12.5px]">{whole && fault === undefined && expectsText(whole)}</span>
      {fault !== undefined && <span className="font-semibold text-bad">{fault}</span>}
    </>
  );
}

/** The last result of a case, as the server told it, and only while the draft is still what it is of. */
function CaseResult({ version }: { readonly version: CaseVersion }) {
  const test = useCaseTests().get(version.caseId);
  const { status, text, detail } = resultWords(test, draft.useSnapshot().value);
  const runId = test && "runId" in test ? test.runId : undefined;
  return (
    <Cell className={cn(status === "failed" && "bg-row-bad")}>
      <RunStatus status={status} text={text} />
      <SubLine>{detail}</SubLine>
      {runId !== undefined && (
        <TextLink href={runHash(runId)} className="block w-fit text-[12.5px]">
          Open run {shortRun(runId)}
        </TextLink>
      )}
    </Cell>
  );
}

/** The small line under a cell's words, if there is something in it. */
const SubLine = ({ children }: { readonly children: ReactNode }) => (
  <span className="block text-[12.5px] text-muted-foreground [overflow-wrap:anywhere] empty:hidden">{children}</span>
);
