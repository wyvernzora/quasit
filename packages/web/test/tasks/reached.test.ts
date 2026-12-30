import { expect, test } from "vitest";

import { namesReaching, reachedTasks } from "../../src/tasks/reached.js";

const task = (name: string, ...targets: string[]) => ({ name, tools: targets.map(target => ({ target })) });

const reached = (tasks: ReturnType<typeof task>[], start: string) => reachedTasks(tasks, start).map(({ name }) => name);

test("a task reaches itself, the tasks it binds and the tasks they bind, and no tool", () => {
  const tasks = [task("triage", "route", "kv/get"), task("route", "classify"), task("classify"), task("digest")];
  expect(reached(tasks, "triage")).toEqual(["triage", "route", "classify"]);
  expect(reached(tasks, "classify")).toEqual(["classify"]);
});

test("tasks that bind each other are each followed once, whatever their names", () => {
  const ring = [task("constructor", "__proto__"), task("__proto__", "toString"), task("toString", "constructor")];
  expect(reached(ring, "__proto__")).toEqual(["__proto__", "toString", "constructor"]);
});

test("a task the list does not hold reaches nothing", () => {
  expect(reached([task("a")], "constructor")).toEqual([]);
});

test("a task is reached by itself, by the tasks that bind it and by those that bind them, whether the list holds it or not", () => {
  const tasks = [task("triage", "route", "kv/get"), task("route", "classify"), task("classify"), task("digest")];
  expect(namesReaching(tasks, "classify")).toEqual(new Set(["classify", "route", "triage"]));
  expect(namesReaching(tasks, "digest")).toEqual(new Set(["digest"]));
  expect(namesReaching(tasks, "kv/get")).toEqual(new Set(["kv/get", "triage"]));
  const ring = [task("constructor", "__proto__"), task("__proto__", "constructor")];
  expect(namesReaching(ring, "constructor")).toEqual(new Set(["constructor", "__proto__"]));
});
