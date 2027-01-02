import { ConsoleButton } from "../../controls/button.js";
import { errorId, fieldId } from "../../controls/field-id.js";
import { FieldError, Fieldset } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { DrawerField, type FieldErrors, textInput } from "../../connections/drawer/shared/field.js";

import { modelText } from "./entries.js";
import { modelField, type ModelForm, withModel } from "./form.js";

interface Props {
  readonly providerId: string;
  readonly models: readonly ModelForm[];
  readonly errors: FieldErrors;
  readonly onModels: (models: readonly ModelForm[]) => void;
}

/** The models of a provider of one's own, which the server does not ask it for. */
export function ModelFields({ providerId, models, errors, onModels }: Props) {
  return (
    <Fieldset legend="Models">
      {models.map((model, place) => (
        <ModelRow
          key={model.key}
          isAdded={place > 0 && model.id === ""}
          {...{ providerId, model, errors }}
          onModel={changed => {
            onModels(models.map(one => (one === model ? changed : one)));
          }}
          onRemove={() => {
            onModels(models.filter(one => one !== model));
          }}
        />
      ))}
      <ConsoleButton
        small
        type="button"
        id={fieldId("models")}
        className="self-start"
        onClick={() => {
          onModels(withModel(models));
        }}
      >
        <Icon name="plus" />
        Add model
      </ConsoleButton>
      {errors.models !== undefined && <FieldError id={errorId("models")}>{errors.models}</FieldError>}
    </Fieldset>
  );
}

interface RowProps extends Pick<Props, "providerId" | "errors"> {
  readonly model: ModelForm;
  /** Whether it was added below others just now, so that its name is typed next. */
  readonly isAdded: boolean;
  readonly onModel: (changed: ModelForm) => void;
  readonly onRemove: () => void;
}

/** A model: its name, what a task writes for it, and its size, which is opened to be changed. */
function ModelRow({ providerId, model, isAdded, errors, onModel, onRemove }: RowProps) {
  const name = modelField(model, "id");
  const id = model.id.trim();
  return (
    <div role="group" aria-label={id || "New model"} className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <input
          {...textInput({ name, value: model.id, error: errors[name], look: "min-w-0 flex-1 font-mono text-[12.5px]" })}
          autoFocus={isAdded}
          aria-label="Model name"
          placeholder="Model name"
          maxLength={256}
          onChange={event => {
            onModel({ ...model, id: event.target.value });
          }}
        />
        <ConsoleButton type="button" aria-label={"Take out " + (id || "the model")} onClick={onRemove}>
          <Icon name="x" />
        </ConsoleButton>
      </div>
      {errors[name] !== undefined && <FieldError id={errorId(name)}>{errors[name]}</FieldError>}
      {providerId !== "" && id !== "" && (
        <Help className="[overflow-wrap:anywhere]">
          In a task: <code className="font-mono text-foreground select-all">{modelText(providerId, id)}</code>
        </Help>
      )}
      <ModelSize {...{ model, errors, onModel }} />
    </div>
  );
}

const counted = (text: string) => (/^\d+$/.test(text) ? Number(text).toLocaleString("en-GB") : "?");

const sizes = [
  ["context", "Context, tokens"],
  ["output", "Output, tokens"],
] as const;

type SizeProps = Pick<RowProps, "model" | "errors" | "onModel">;

/** How much a model takes and gives and whether it reasons, in one line until it is opened or something in it is refused. */
function ModelSize({ model, errors, onModel }: SizeProps) {
  const { context, output, reasoning } = model;
  const isRefused = sizes.some(([part]) => errors[modelField(model, part)] !== undefined);
  return (
    <details open={isRefused || undefined} className="text-[12.5px]">
      <summary className="cursor-pointer text-ink-2">
        {counted(context)} context, {counted(output)} output, {reasoning ? "reasoning" : "no reasoning"}
      </summary>
      <div className="flex flex-col gap-2 pt-2 pl-3.5">
        {sizes.map(size => sizeField(size, { model, errors, onModel }))}
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={reasoning}
            onChange={event => {
              onModel({ ...model, reasoning: event.target.checked });
            }}
          />
          Reasoning
        </label>
      </div>
    </details>
  );
}

function sizeField([part, label]: (typeof sizes)[number], { model, errors, onModel }: SizeProps) {
  const name = modelField(model, part);
  return (
    <DrawerField key={part} {...{ name, label, errors }}>
      <input
        {...textInput({ name, value: model[part], error: errors[name] })}
        inputMode="numeric"
        onChange={event => {
          onModel({ ...model, [part]: event.target.value });
        }}
      />
    </DrawerField>
  );
}
