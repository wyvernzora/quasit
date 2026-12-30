import type { Files } from "../../api/client.js";
import type { DraftFiles } from "../../draft/server.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import { grantControl, type GrantControl, grantLabel, namesText } from "../grant-tool/grant.js";
import type { Offered } from "../grant-tool/offered.js";

/** The `task.yaml` of a picked task: its text now, none when there is none to read, and Published's. */
export interface Taker {
  readonly target: string;
  readonly path: string;
  readonly text: string | undefined;
  readonly published: string | undefined;
}

/** The files of the tasks picked, each as the draft has it, or else as Published has it. */
export function takersOf(
  picked: readonly Pick<Offered, "target">[],
  tasks: readonly TaskEntry[],
  { drafted, published }: { readonly drafted: DraftFiles; readonly published: Files },
): Taker[] {
  return picked.flatMap(({ target }) => {
    const directory = tasks.find(({ name }) => name === target)?.path;
    if (directory === undefined) {
      return [];
    }
    const path = directory + "/task.yaml";
    const text = drafted.has(path) ? drafted.get(path) : published[path];
    return [{ target, path, text: text ?? undefined, published: published[path] }];
  });
}

/** A picked task's `task.yaml` with the grant. */
export interface Addition extends Pick<Taker, "path" | "published"> {
  readonly text: string;
}

/** The button that grants a task to those picked: its words, and every file with the grant when it can be used. */
export interface GrantToControl extends Pick<GrantControl, "label" | "title"> {
  readonly additions?: readonly Addition[];
}

/** What is known of the files of the tasks picked: with why Published's could not be read, where only the draft's have a text. */
export interface TakersRead {
  readonly takers: readonly Taker[];
  readonly error?: string | undefined;
}

const refusal = (target: string) => "Make the grant to " + target + " in the text of its task.yaml, in the Code tab.";

/** The button that grants `task` to the `count` tasks picked, off until all their files are read and take the grant. */
export function grantToControl(task: string, count: number, read: TakersRead | "reading"): GrantToControl {
  const label = grantLabel(count);
  if (count === 0) {
    return { label };
  }
  if (read === "reading") {
    return { label, title: "Reading the files…" };
  }
  const { takers, error } = read;
  if (error !== undefined && takers.some(({ text }) => text === undefined)) {
    return { label, title: "The files could not be read: " + error };
  }
  const additions: Addition[] = [];
  for (const { target, path, text: source, published } of takers) {
    const text = source === undefined ? undefined : grantControl([{ target: task }], "", source).text;
    if (text === undefined) {
      return { label, title: refusal(target) };
    }
    additions.push({ path, text, published });
  }
  return { label, additions };
}

/** The toast once the draft has the grants of `task` to those picked, `started` when that began the draft. */
export const grantedToText = (task: string, picked: readonly Pick<Offered, "name" | "target">[], started: boolean) =>
  (started ? "Started a draft. " : "") +
  ("Granted " + shortName(task) + " to " + namesText(picked) + " in the draft. They may call it once you publish.");
