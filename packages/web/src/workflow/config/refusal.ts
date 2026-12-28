/** A JSON pointer's segment as the name it escapes. */
const unescaped = (segment: string) => segment.replaceAll("~1", "/").replaceAll("~0", "~");

const named: Readonly<Record<string, string>> = {
  name: "name",
  task: "task",
  folder: "folder",
  "trigger/source": "source",
  "trigger/every": "every",
  "trigger/with/cron": "cron",
  "trigger/with/timezone": "zone",
};

/**
 * The field of the form a refusal names, by the JSON path in its message, for the workflow at `index` of the document
 * that was sent: one of `fields`, the form's fields as `name`, `every`, `input/mode`, `with/queue` and the like, or a
 * fixed input's or poll settings' fieldset, `input` or `with`, for a path inside them that has no field of its own.
 * A path the form has no field for names none.
 */
export function refusedField(message: string, index: number, fields: readonly string[]) {
  const path = /\/settings\/workflows\/(\d+)((?:\/[^\s/]+)*)/.exec(message);
  if (!path || Number(path[1]) !== index) {
    return undefined;
  }
  const [first = "", second = "", third = ""] = (path[2] ?? "").split("/").slice(1).map(unescaped);
  const within = first === "input" ? "input" : first === "trigger" && second === "with" ? "with" : undefined;
  const key = named[[first, second, third].filter(Boolean).join("/")];
  const own = key ?? (within === "input" ? "input/" + second : within === "with" ? "with/" + third : undefined);
  return [own, within].find(each => each !== undefined && fields.includes(each));
}
