import type { Members } from "../../saved/members.js";
import type { LiveSettings } from "../../saved/settings.js";
import { everyText, type TriggerWords, wordsText } from "../words.js";

/** An automation of the live settings, and what of it its form edits. */
export type LiveAutomation = LiveSettings["automations"][number];
export type EditedAutomation = Pick<LiveAutomation, "name" | "taskId" | "producer" | "input">;

/** The published tasks by their IDs, or nothing until they are read. */
export type LiveTasks = Members["tasks"] | undefined;

/** What a task is called: its ID if no published one has it, and a dash until they are read. */
export const taskName = (taskId: string, tasks: LiveTasks) => (tasks ? (tasks.get(taskId)?.name ?? taskId) : "—");

/** What starts an automation: "polls support/claim-tickets every 60 s", or a schedule's expression and zone. */
export const producerWords = (producer: LiveAutomation["producer"], tasks: LiveTasks): TriggerWords =>
  producer.kind === "schedule"
    ? { cron: producer.cron, zone: producer.timezone ?? "UTC" }
    : { text: "polls " + taskName(producer.taskId, tasks) + " every " + everyText(producer.everyMs / 1000) };

/** What an automation does, as a sentence goes on after "it". */
export const doesText = ({ producer, taskId }: EditedAutomation, tasks: LiveTasks) =>
  (producer.kind === "schedule" ? "runs on the schedule " : "") +
  wordsText(producerWords(producer, tasks)) +
  ", and starts " +
  taskName(taskId, tasks);
