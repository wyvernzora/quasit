import { type ComponentProps, useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { Chip } from "../../controls/chip.js";
import { control, fieldId, FormField, invalid } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { contractOf, type SchemaKey, schemaKeys, type Schemas, setSchema } from "../../manifest/contract.js";
import { lineBreakOf } from "../../manifest/lines.js";
import { isUnloaded, type TaskRow } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import {
  type ManifestFile,
  refused,
  useEditManifest,
  type useManifestFile,
  useTypeManifest,
} from "../manifest/file.js";
import { leftWithWindow } from "../manifest/focus.js";

import { isChanged, rowsFor, shownIn, type Typed, typeInto, type Write } from "./edit.js";
import { contractChip, fileError, inputNote, outputNote } from "./words.js";

interface Props {
  readonly row: TaskRow;
  readonly file: ReturnType<typeof useManifestFile>;
  readonly commit: string | undefined;
}

/**
 * The input and output in the `task.yaml` of a task, each in a box that writes every keystroke that is a YAML mapping
 * into the draft, or the whole file in one box while it does not parse or is typed in there; disabled on a server that
 * keeps no draft. Under them stands why the task does not load, when it does not.
 */
export function TaskContract({ row: { task, callers }, file, commit }: Props) {
  const failure = "waiting" in file ? undefined : fileError(file.text, isUnloaded(task) ? task.description : undefined);
  return (
    <Panel role="region" aria-labelledby="contract-title" className="gap-3.5 border-node px-[18px] py-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <PanelTitle id="contract-title">Contract</PanelTitle>
        <Help>
          What it takes and returns, as input and output in task.yaml. Edits go into the draft and apply when you
          publish.
        </Help>
        <span className="flex-1" />
        {!("waiting" in file || file.failure) && versionChip(file, commit)}
      </div>
      {notes(callers)}
      {"waiting" in file ? (
        file.waiting
      ) : (
        <>
          {file.failure}
          <ContractRead task={shortName(task.name)} file={file} />
        </>
      )}
      {failure && (
        <p id={failureId} className="flex items-center gap-[7px]">
          <Icon name="failed" className="text-bad" />
          {failure}
        </p>
      )}
    </Panel>
  );
}

const failureId = "contract-failure";

function versionChip({ text, published, draft }: ManifestFile, commit: string | undefined) {
  const chip = contractChip(commit, draft, isChanged(text, published));
  return (
    <Chip tone={chip.drafted ? "draft" : "mute"} icon="draft">
      {chip.text}
    </Chip>
  );
}

const notes = (callers: readonly string[]) => (
  <div className="flex flex-col gap-1" title={callers.join(", ") || undefined}>
    <Help>
      <strong>Input:</strong> {inputNote(callers)}
    </Help>
    <Help>
      <strong>Output:</strong> {outputNote(callers)}
    </Help>
  </div>
);

interface ReadProps {
  /** The task's name without its set. */
  readonly task: string;
  readonly file: ManifestFile;
}

function ContractRead({ task, file }: ReadProps) {
  const { text } = file;
  return text === null ? (
    refused("The draft deletes this task.yaml, so its input and output cannot be changed.")
  ) : (
    <ContractText {...{ task, file, text }} />
  );
}

interface TextProps extends ReadProps {
  readonly text: string;
}

/** The two boxes, or the whole file's while it does not parse, which stays until the focus leaves it. */
function ContractText({ task, file, text }: TextProps) {
  const [inWhole, setInWhole] = useState(false);
  const contract = contractOf(text);
  if (contract === "unread" || inWhole) {
    return <WholeFile {...{ task, file, text }} onFocused={setInWhole} />;
  }
  return "refusal" in contract ? (
    refused(contract.refusal)
  ) : (
    <SchemaBoxes {...{ task, file, text }} schemas={contract.schemas} />
  );
}

interface WholeProps extends TextProps {
  readonly onFocused: (focused: boolean) => void;
}

/** The file as one text, every keystroke of which is written, with the line breaks the file has. */
function WholeFile({ task, file, text, onFocused }: WholeProps) {
  const type = useTypeManifest(task, file);
  const shown = text.replaceAll("\r\n", "\n");
  return (
    <FormField name="contract/file" label="task.yaml" mono error={undefined}>
      <YamlBox
        id={fieldId("contract/file")}
        aria-describedby={failureId}
        disabled={file.draft === "off"}
        rows={rowsFor(shown)}
        value={shown}
        onFocus={() => {
          onFocused(true);
        }}
        onBlur={event => {
          onFocused(leftWithWindow(event));
        }}
        onChange={({ target }) => {
          type(target.value.replaceAll("\n", lineBreakOf(text)));
        }}
      />
    </FormField>
  );
}

const labels = { input: "Input", output: "Output" } as const;

function SchemaBoxes({ task, file, text, schemas }: TextProps & { readonly schemas: Schemas }) {
  const [typed, setTyped] = useState<Partial<Record<SchemaKey, Typed>>>({});
  const edit = useEditManifest(task, file, text);
  const shown = { input: shownIn(typed.input, schemas.input), output: shownIn(typed.output, schemas.output) };
  const write: Write = (key, schema) => edit(key, source => setSchema(source, file.published, key, schema));
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3.5">
      {schemaKeys.map(key => (
        <FormField key={key} name={"contract/" + key} label={labels[key]} error={shown[key].error}>
          <YamlBox
            {...invalid("contract/" + key, shown[key].error)}
            disabled={file.draft === "off"}
            rows={rowsFor(shown.input.text, shown.output.text)}
            value={shown[key].text}
            onChange={({ target }) => {
              setTyped({ ...typed, [key]: typeInto(key, target.value, schemas[key], write) });
            }}
          />
        </FormField>
      ))}
    </div>
  );
}

const YamlBox = (props: ComponentProps<"textarea">) => (
  <textarea
    autoComplete="off"
    spellCheck={false}
    className={cn(
      control,
      "resize-y px-2.5 py-2 font-mono text-[12.5px] leading-[19px] whitespace-pre",
      "disabled:border-disabled-border disabled:bg-disabled disabled:text-disabled-foreground",
    )}
    {...props}
  />
);
