import type { LiveSettings, SavedTask } from "@quasit/api/internal";

import { shortName } from "../../tasks/sets.js";
import { everyText, type TriggerWords, wordsText } from "../words.js";

/** A workflow of the live settings, and what of it its form edits. */
export type LiveWorkflow = LiveSettings["workflows"][number];
export type EditedWorkflow = Pick<LiveWorkflow, "name" | "set" | "taskId" | "producer" | "input">;

/** The published tasks by their IDs, or nothing until they are read. */
export type LiveTasks = ReadonlyMap<string, SavedTask> | undefined;

/** What a task is called: its ID if no published one has it, and a dash until they are read. */
export const taskName = (taskId: string, tasks: LiveTasks) =>
  tasks ? shortName(tasks.get(taskId)?.name ?? taskId) : "—";

/** Its name whole, which tells it from another one of the same short name. */
export const fullTaskName = (taskId: string, tasks: LiveTasks) => tasks?.get(taskId)?.name ?? taskId;

/** What starts a workflow: "polls claim-tickets every 60 s", or a schedule's expression and zone. */
export const producerWords = (producer: LiveWorkflow["producer"], tasks: LiveTasks, nameOf = taskName): TriggerWords =>
  producer.kind === "schedule"
    ? { cron: producer.cron, zone: producer.timezone ?? "UTC" }
    : { text: "polls " + nameOf(producer.taskId, tasks) + " every " + everyText(producer.everyMs / 1000) };

/** What a workflow does, each task by its whole name, as a sentence goes on after "it". */
export const doesText = ({ producer, taskId }: EditedWorkflow, tasks: LiveTasks) =>
  (producer.kind === "schedule" ? "runs on the schedule " : "") +
  wordsText(producerWords(producer, tasks, fullTaskName)) +
  ", and starts " +
  fullTaskName(taskId, tasks);
