import { useId } from "react";

import { errorId } from "../../controls/field-id.js";
import { control, FieldError, invalid } from "../../controls/form.js";
import { Help } from "../../controls/panel.js";

import { type Allowance, ceilingError, type ModelOffer } from "./allowances.js";

interface Props {
  readonly offers: readonly ModelOffer[];
  /** Whether a version of the task is on its way to the draft, for which nothing can be allowed yet. */
  readonly isSaving: boolean;
  readonly allow: (taskId: string, changed: Allowance) => void;
}

/** The models that the test would ask, which cost money, so each is allowed for one version of its task. */
export function TestModels({ offers, isSaving, allow }: Props) {
  return (
    offers.length > 0 && (
      <section aria-label="Models" className="flex flex-col gap-2">
        <h3 className="text-[13px] font-bold text-ink-2">Models this run may ask</h3>
        <Help>Asking a model costs money. An edit of the task asks again.</Help>
        {offers.map(offer => (
          <ModelRow key={offer.task.taskId} {...{ offer, isSaving, allow }} />
        ))}
      </section>
    )
  );
}

const nameOf = (name: string) => <span className="font-mono text-[12px] font-semibold">{name}</span>;

function ModelRow({ offer, isSaving, allow }: Pick<Props, "isSaving" | "allow"> & { readonly offer: ModelOffer }) {
  const { task, model, isAllowed, maxRequests, maxTokens } = offer;
  return (
    <div role="group" aria-label={"Model of " + task.name} className="flex flex-col gap-1.5">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          disabled={isSaving}
          checked={isAllowed}
          onChange={event => {
            allow(task.taskId, { allowedVersion: event.target.checked ? task.versionId : undefined });
          }}
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          Let {nameOf(task.name)} ask {nameOf(model)}
        </span>
      </label>
      <div className="grid grid-cols-2 gap-2 pl-[21px]">
        <Ceiling
          label="Requests, at most"
          text={maxRequests}
          onType={text => {
            allow(task.taskId, { maxRequests: text });
          }}
        />
        <Ceiling
          label="Tokens, at most"
          text={maxTokens}
          onType={text => {
            allow(task.taskId, { maxTokens: text });
          }}
        />
      </div>
    </div>
  );
}

interface CeilingProps {
  readonly label: string;
  readonly text: string;
  readonly onType: (text: string) => void;
}

function Ceiling({ label, text, onType }: CeilingProps) {
  const name = useId();
  const error = ceilingError(text);
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[12.5px]">
      {label}
      <input
        {...invalid(name, error)}
        inputMode="numeric"
        className={control}
        value={text}
        onChange={event => {
          onType(event.target.value);
        }}
      />
      {error !== undefined && <FieldError id={errorId(name)}>{error}</FieldError>}
    </label>
  );
}
