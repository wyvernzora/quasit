import { execFileSync } from "node:child_process";
import { chmod, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { gitCatalog, gitRepository, parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, feed, git, init, scratch } from "../../../../../test/git-fixture.js";
import { at, task, write } from "../../support/both.js";
import { code, formats, metadata } from "../../support/workspace.js";

const author = { name: "Publisher", email: "publisher@example.invalid" };
const overlay = (entries: Record<string, string | null>) => parseOverlay(entries, formats);

/** A repository whose one commit holds two tasks, one with an executable file and saved cases, and files outside tasks/. */
async function fixture(...options: string[]) {
  const root = join(await scratch(), "repo");
  init(root, ...options);
  await write(root, {
    "README.md": "fixture\n",
    "workflows/a.yaml": "task: route\n",
    ...at("tasks/route", task),
    "tasks/route/cases/one.json": "{}\n",
    ...at("tasks/gone", task),
  });
  await chmod(join(root, "tasks/route/task.txt"), 0o755);
  const head = commit(root);
  return { root, head, repository: await gitRepository(root) };
}

/** Each path of a commit's tree, recursively, with its mode and object. */
function listing(root: string, commit: string): Record<string, string> {
  const lines = git(root, "ls-tree", "-r", commit).split("\n");
  return Object.fromEntries(lines.map(line => [line.split("\t")[1] ?? "", line.split("\t")[0] ?? ""]));
}

const blob = (root: string, text: string) => feed(root, text, "hash-object", "--no-filters", "--stdin");

describe("commit", () => {
  it("writes the overlay over the parent's tree as one commit with that parent", async () => {
    const { root, head, repository } = await fixture();
    const message = "Change the route\n\nA body with trailing space  \n# not a comment\r\nand no final newline";
    const before = Math.floor(Date.now() / 1000);
    const created = await repository.commit({
      parent: head,
      overlay: overlay({
        "tasks/route/task.txt": "changed",
        "tasks/added/task.yaml": metadata,
        "tasks/added/task.txt": "added",
        "tasks/gone/task.yaml": null,
        "tasks/gone/task.txt": null,
      }),
      author,
      message,
    });
    const after = Math.ceil(Date.now() / 1000);
    expect(created).toMatch(/^[0-9a-f]{40}$/);
    const [header = "", ...rest] = git(root, "cat-file", "commit", created).split("\n\n");
    expect(rest.join("\n\n")).toBe(message);
    const lines = header.split("\n");
    expect(lines[0]).toBe("tree " + git(root, "rev-parse", created + "^{tree}"));
    expect(lines.slice(1, 2)).toEqual(["parent " + head]);
    for (const [line, role] of [
      [lines[2], "author"],
      [lines[3], "committer"],
    ]) {
      const match = /^(\w+) Publisher <publisher@example\.invalid> (\d+) [+-]\d{4}$/.exec(line ?? "");
      expect(match?.[1]).toBe(role);
      expect(Number(match?.[2])).toBeGreaterThanOrEqual(before);
      expect(Number(match?.[2])).toBeLessThanOrEqual(after);
    }
    expect(lines).toHaveLength(4);
    const expected = { ...listing(root, head) };
    expected["tasks/route/task.txt"] = "100755 blob " + blob(root, "changed");
    expected["tasks/added/task.yaml"] = "100644 blob " + blob(root, metadata);
    expected["tasks/added/task.txt"] = "100644 blob " + blob(root, "added");
    delete expected["tasks/gone/task.yaml"];
    delete expected["tasks/gone/task.txt"];
    expect(listing(root, created)).toEqual(expected);
    expect(Object.keys(expected)).toEqual(
      expect.arrayContaining(["README.md", "workflows/a.yaml", "tasks/route/cases/one.json", "tasks/route/task.yaml"]),
    );
    expect(git(root, "cat-file", "blob", created + ":tasks/route/task.txt")).toBe("changed");
    git(root, "fsck", "--strict", "--no-dangling");
  });

  it("gives a commit that loads with the new texts", async () => {
    const { head, repository } = await fixture();
    const changes = { "tasks/route/task.txt": "export default () => ({})", "tasks/gone/task.txt": null };
    const created = await repository.commit({
      parent: head,
      overlay: overlay({ ...changes, "tasks/gone/task.yaml": null }),
      author,
      message: "Change",
    });
    const { tasks, commit } = await (await gitCatalog(formats, repository, created)).snapshot();
    expect(commit).toBe(created);
    expect([...tasks.keys()]).toEqual(["route"]);
    expect(tasks.get("route")).toMatchObject({ artifact: { payload: { source: changes["tasks/route/task.txt"] } } });
  });

  it("stores the exact bytes of each text, past autocrlf, eol attributes and a clean filter", async () => {
    const { root, head, repository } = await fixture();
    const markers = join(await scratch(), "markers");
    await mkdir(markers);
    git(root, "config", "core.autocrlf", "true");
    git(root, "config", "filter.mark.clean", `touch "${markers}/clean"; tr a-z A-Z`);
    await writeFile(join(root, ".gitattributes"), "* text eol=crlf\n*.txt filter=mark\n");
    const text = "line one\r\nline two\nend\r\n";
    // Arm the fixture: plain git converts this text at this path, through the filter.
    expect(feed(root, text, "hash-object", "--stdin", "--path", "tasks/route/task.txt")).not.toBe(blob(root, text));
    expect(await readdir(markers)).toEqual(["clean"]);
    await rm(join(markers, "clean"));
    const created = await repository.commit({
      parent: head,
      overlay: overlay({ "tasks/route/task.txt": text, "tasks/route/task.yaml": metadata + "# \r\n" }),
      author,
      message: "Change",
    });
    expect(git(root, "rev-parse", created + ":tasks/route/task.txt")).toBe(blob(root, text));
    expect(git(root, "rev-parse", created + ":tasks/route/task.yaml")).toBe(blob(root, metadata + "# \r\n"));
    expect(await readdir(markers)).toEqual([]);
  });

  it("signs nothing and encodes nothing other than UTF-8, whatever the repository's config says", async () => {
    const { root, head, repository } = await fixture();
    const markers = join(await scratch(), "markers");
    await mkdir(markers);
    const gpg = join(markers, "gpg.sh");
    await writeFile(gpg, `#!/bin/sh\ntouch "${markers}/signed"\nexit 1\n`);
    await chmod(gpg, 0o755);
    git(root, "config", "commit.gpgSign", "true");
    git(root, "config", "gpg.program", gpg);
    git(root, "config", "i18n.commitEncoding", "ISO-8859-1");
    // Arm the fixture: plain git signs a commit with that program, and names the encoding.
    expect(() => git(root, "commit", "-q", "--allow-empty", "-m", "Signed")).toThrow();
    expect(await readdir(markers)).toEqual(["gpg.sh", "signed"]);
    await rm(join(markers, "signed"));
    const tree = git(root, "rev-parse", head + "^{tree}");
    expect(git(root, "cat-file", "commit", feed(root, "x", "commit-tree", "-F", "-", tree))).toContain("encoding ");
    const created = await repository.commit({
      parent: head,
      overlay: overlay({ "tasks/route/task.txt": "changed" }),
      author,
      message: "Change",
    });
    const text = git(root, "cat-file", "commit", created);
    expect(text).not.toContain("gpgsig");
    expect(text).not.toContain("encoding");
    expect(await readdir(markers)).toEqual(["gpg.sh"]);
  });

  it("runs no hook the repository names", async () => {
    const { root, head, repository } = await fixture();
    const markers = join(await scratch(), "markers");
    await mkdir(markers);
    const hooks = join(root, ".git/hooks");
    for (const name of ["post-index-change", "reference-transaction"]) {
      await writeFile(join(hooks, name), `#!/bin/sh\ntouch "${markers}/${name}"\n`);
      await chmod(join(hooks, name), 0o755);
    }
    // Arm the fixture: plain git writing an index runs the hook.
    feed(root, "", "read-tree", head);
    expect(await readdir(markers)).toEqual(["post-index-change"]);
    await rm(join(markers, "post-index-change"));
    await repository.commit({
      parent: head,
      overlay: overlay({ "tasks/route/task.txt": "changed" }),
      author,
      message: "Change",
    });
    expect(await readdir(markers)).toEqual([]);
  });

  it.each([
    ["post-index-change", false],
    ["reference-transaction", false],
    ["post-index-change", true],
    ["reference-transaction", true],
  ] as const)("refuses a repository whose config defines a %s hook, bare: %s", async (event, bare) => {
    const fixed = await fixture();
    const root = bare ? join(await scratch(), "bare.git") : fixed.root;
    if (bare) {
      git(fixed.root, "clone", "-q", "--bare", fixed.root, root);
    }
    const directory = bare ? root : join(root, ".git");
    const markers = join(await scratch(), "markers");
    await mkdir(markers);
    // An included file defines the hook, so the refusal sees what git reads through an include.
    const included = join(markers, "hooks.config");
    await writeFile(included, `[hook "evil"]\n\tcommand = touch '${markers}/ran'\n\tevent = ${event}\n`);
    git(root, "config", "include.path", included);
    // Arm the fixture: plain git runs the hook, past a core.hooksPath that names no hooks.
    if (event === "post-index-change") {
      git(root, "-c", "core.hooksPath=/dev/null", "read-tree", fixed.head);
    } else {
      git(root, "-c", "core.hooksPath=/dev/null", "update-ref", "refs/heads/armed", fixed.head);
    }
    expect(await readdir(markers)).toEqual(["hooks.config", "ran"]);
    await rm(join(markers, "ran"));
    const state = () => [git(root, "count-objects", "-v"), git(root, "for-each-ref")];
    const before = state();
    const repository = await gitRepository(directory);
    const result = repository.commit({
      parent: fixed.head,
      overlay: overlay({ "tasks/route/task.txt": "changed" }),
      author,
      message: "Change",
    });
    await expect(result).rejects.toMatchObject({
      code: codes.invalid,
      message: "The repository's config defines hooks, which a write would run: remove its hook.* settings",
    });
    expect(await readdir(markers)).toEqual(["hooks.config"]);
    expect(state()).toEqual(before);
  });

  it("leaves the repository's split index alone, whatever its config says of split indexes", async () => {
    const { root, head, repository } = await fixture();
    git(root, "update-index", "--split-index");
    git(root, "config", "core.splitIndex", "true");
    git(root, "config", "splitIndex.sharedIndexExpire", "now");
    const shared = async (directory: string) =>
      (await readdir(directory)).filter(name => name.startsWith("sharedindex."));
    const before = await shared(join(root, ".git"));
    expect(before).toHaveLength(1);
    const status = git(root, "status", "--porcelain");
    const change = overlay({ "tasks/route/task.txt": "changed" });
    await repository.commit({ parent: head, overlay: change, author, message: "Change" });
    expect(await shared(join(root, ".git"))).toEqual(before);
    expect(git(root, "ls-files", "--stage", "tasks/route/task.txt")).toContain("tasks/route/task.txt");
    expect(git(root, "status", "--porcelain")).toBe(status);
    const bare = join(await scratch(), "bare.git");
    git(root, "clone", "-q", "--bare", root, bare);
    git(bare, "config", "core.splitIndex", "true");
    await (await gitRepository(bare)).commit({ parent: head, overlay: change, author, message: "Change" });
    expect(await shared(bare)).toEqual([]);
  });

  describe("writes nothing but objects", () => {
    const saved = process.env.TMPDIR;
    afterEach(() => {
      if (saved === undefined) {
        delete process.env.TMPDIR;
      } else {
        process.env.TMPDIR = saved;
      }
    });

    it("moves no ref, leaves the index and the working tree alone and leaves no temporary directory", async () => {
      const { root, head, repository } = await fixture();
      await writeFile(join(root, "README.md"), "edited, not staged\n");
      const state = async () => ({
        refs: git(root, "for-each-ref", "--format=%(refname) %(objectname) %(symref)"),
        head: await readFile(join(root, ".git/HEAD"), "utf8"),
        index: await readFile(join(root, ".git/index")),
        readme: await readFile(join(root, "README.md"), "utf8"),
        task: await readFile(join(root, "tasks/route/task.txt"), "utf8"),
      });
      const before = await state();
      const temporary = await scratch();
      process.env.TMPDIR = temporary;
      await repository.commit({
        parent: head,
        overlay: overlay({ "tasks/route/task.txt": "changed" }),
        author,
        message: "Change",
      });
      const refused = repository.commit({
        parent: head,
        overlay: overlay({ "tasks/route/task.txt": code }),
        author,
        message: "Change",
      });
      await expect(refused).rejects.toMatchObject({ code: codes.invalid });
      expect(await readdir(temporary)).toEqual([]);
      expect(await state()).toEqual(before);
      expect(git(root, "status", "--porcelain")).toBe("M README.md");
    });
  });

  it("refuses files that change nothing and writes no commit for them", async () => {
    const { root, head, repository } = await fixture();
    const objects = () => git(root, "count-objects", "-v");
    const before = objects();
    const result = repository.commit({
      parent: head,
      overlay: overlay({ "tasks/route/task.txt": code, "tasks/never/task.txt": null }),
      author,
      message: "Change",
    });
    await expect(result).rejects.toMatchObject({
      code: codes.invalid,
      message: "The files change nothing in commit " + head,
    });
    expect(objects()).toBe(before);
    expect(git(root, "fsck", "--unreachable", "--no-reflogs")).toBe("");
  });

  it("writes a commit in a bare repository", async () => {
    const { root, head } = await fixture();
    const bare = join(await scratch(), "bare.git");
    git(root, "clone", "-q", "--bare", root, bare);
    const repository = await gitRepository(bare);
    const refs = git(bare, "for-each-ref");
    const created = await repository.commit({
      parent: head,
      overlay: overlay({ "tasks/route/task.txt": "changed" }),
      author,
      message: "Change",
    });
    expect(git(bare, "cat-file", "blob", created + ":tasks/route/task.txt")).toBe("changed");
    expect(git(bare, "rev-parse", created + "^")).toBe(head);
    expect(git(bare, "for-each-ref")).toBe(refs);
    git(bare, "fsck", "--strict", "--no-dangling");
  });

  it("writes a commit in a SHA-256 repository", async () => {
    const { root, head, repository } = await fixture("--object-format=sha256");
    const created = await repository.commit({
      parent: head,
      overlay: overlay({
        "tasks/route/task.txt": "changed",
        "tasks/gone/task.yaml": null,
        "tasks/gone/task.txt": null,
      }),
      author,
      message: "Change",
    });
    expect(created).toMatch(/^[0-9a-f]{64}$/);
    expect(git(root, "cat-file", "blob", created + ":tasks/route/task.txt")).toBe("changed");
    expect(git(root, "ls-tree", "-r", "--name-only", created, "tasks")).toBe(
      "tasks/route/cases/one.json\ntasks/route/task.txt\ntasks/route/task.yaml",
    );
    git(root, "fsck", "--strict", "--no-dangling");
  });

  it("keeps two commits written at once apart", async () => {
    const { root, head, repository } = await fixture();
    const write = (text: string) =>
      repository.commit({
        parent: head,
        overlay: overlay({
          "tasks/route/task.txt": text,
          ["tasks/" + text + "/task.yaml"]: metadata,
          ["tasks/" + text + "/task.txt"]: text,
        }),
        author,
        message: text,
      });
    const [one, two] = await Promise.all([write("one"), write("two")]);
    for (const [created, text, other] of [
      [one, "one", "two"],
      [two, "two", "one"],
    ] as const) {
      expect(git(root, "cat-file", "blob", created + ":tasks/route/task.txt")).toBe(text);
      expect(git(root, "cat-file", "blob", created + ":tasks/" + text + "/task.txt")).toBe(text);
      const names = git(root, "ls-tree", "--name-only", created, "tasks/").split("\n");
      expect(names).toEqual(["tasks/gone", "tasks/route", "tasks/" + text].sort());
      expect(names).not.toContain("tasks/" + other);
    }
  });

  it.each([
    ["an empty name", { ...author, name: "" }, "Change", "Commit author name: Expected text"],
    [
      "a name with <",
      { ...author, name: "A <b@c> D" },
      "Change",
      "Commit author name: Expected no control character, < or >",
    ],
    ["a name with >", { ...author, name: "A>" }, "Change", "Commit author name: Expected no control character, < or >"],
    [
      "a name with a newline",
      { ...author, name: "A\ncommitter B" },
      "Change",
      "Commit author name: Expected no control character, < or >",
    ],
    [
      "a name with a NUL",
      { ...author, name: "A\0" },
      "Change",
      "Commit author name: Expected no control character, < or >",
    ],
    [
      "a name git trims",
      { ...author, name: " A" },
      "Change",
      "Commit author name: Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop",
    ],
    [
      "a name ending in a comma",
      { ...author, name: "A," },
      "Change",
      "Commit author name: Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop",
    ],
    [
      "a name ending in a full stop",
      { ...author, name: "Jo Smith Jr." },
      "Change",
      "Commit author name: " +
        "Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop",
    ],
    [
      "a name starting with a full stop",
      { ...author, name: ".Jo" },
      "Change",
      "Commit author name: " +
        "Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop",
    ],
    ["an empty email", { ...author, email: "" }, "Change", "Commit author email: Expected text"],
    [
      "an email ending in a full stop",
      { ...author, email: "a@b." },
      "Change",
      "Commit author email: " +
        "Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop",
    ],
    [
      "an email starting with a full stop",
      { ...author, email: ".a@b" },
      "Change",
      "Commit author email: " +
        "Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop",
    ],
    [
      "an email with >",
      { ...author, email: "a@b> 0 +0000" },
      "Change",
      "Commit author email: Expected no control character, < or >",
    ],
    [
      "an email with a newline",
      { ...author, email: "a@b\n" },
      "Change",
      "Commit author email: Expected no control character, < or >",
    ],
    ["an empty message", author, "", "Commit message: Expected text"],
    ["a message with a NUL", author, "a\0b", "Commit message: Expected no NUL"],
  ])("refuses %s", async (_, identity, message, reason) => {
    const { root, head, repository } = await fixture();
    const before = git(root, "count-objects", "-v");
    const result = repository.commit({
      parent: head,
      overlay: overlay({ "tasks/route/task.txt": "changed" }),
      author: identity,
      message,
    });
    await expect(result).rejects.toMatchObject({ code: codes.invalid, message: reason });
    expect(git(root, "count-objects", "-v")).toBe(before);
  });

  it.each([
    ["a lone surrogate", "A\ud800B"],
    ["U+FFFF", "A\uffffB"],
    ["U+FDD0", "A\ufdd0B"],
  ])("refuses %s in a name, an email or a message", async (_, text) => {
    const { root, head, repository } = await fixture();
    const before = git(root, "count-objects", "-v");
    const reason = "Expected well-formed Unicode text with no noncharacter";
    const change = overlay({ "tasks/route/task.txt": "changed" });
    for (const [field, request] of [
      ["author name", { author: { ...author, name: text }, message: "Change" }],
      ["author email", { author: { ...author, email: text }, message: "Change" }],
      ["message", { author, message: text }],
    ] as const) {
      await expect(repository.commit({ parent: head, overlay: change, ...request })).rejects.toMatchObject({
        code: codes.invalid,
        message: "Commit " + field + ": " + reason,
      });
    }
    expect(git(root, "count-objects", "-v")).toBe(before);
  });

  it("keeps U+FFFD and U+10FFFD in a name, an email and a message byte for byte", async () => {
    const { root, head, repository } = await fixture();
    const identity = { name: "A\ufffdB\u{10fffd}C", email: "a\ufffd\u{10fffd}@example.invalid" };
    const message = "Change \ufffd and \u{10fffd}";
    const created = await repository.commit({
      parent: head,
      overlay: overlay({ "tasks/route/task.txt": "changed" }),
      author: identity,
      message,
    });
    const env = { PATH: process.env.PATH ?? "", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
    const bytes = execFileSync("git", ["-C", root, "cat-file", "-p", created], { env });
    const person = Buffer.from(identity.name + " <" + identity.email + "> ", "utf8");
    expect(bytes.subarray(bytes.indexOf("\nauthor ") + 8).subarray(0, person.length)).toEqual(person);
    expect(bytes.subarray(bytes.indexOf("\ncommitter ") + 11).subarray(0, person.length)).toEqual(person);
    expect(bytes.subarray(bytes.indexOf("\n\n") + 2)).toEqual(Buffer.from(message, "utf8"));
  });

  it("keeps an identity with full stops inside it as given", async () => {
    const { root, head, repository } = await fixture();
    const identity = { name: "Jo J. Smith", email: "jo.smith+quasit@example.invalid" };
    const created = await repository.commit({
      parent: head,
      overlay: overlay({ "tasks/route/task.txt": "changed" }),
      author: identity,
      message: "Change",
    });
    expect(git(root, "log", "-1", "--format=%an <%ae>%n%cn <%ce>", created)).toBe(
      "Jo J. Smith <jo.smith+quasit@example.invalid>\nJo J. Smith <jo.smith+quasit@example.invalid>",
    );
  });

  it("refuses a parent that is no commit the repository holds", async () => {
    const { root, head, repository } = await fixture();
    git(root, "tag", "-a", "-m", "Annotated", "v1");
    const change = overlay({ "tasks/route/task.txt": "changed" });
    for (const parent of [git(root, "rev-parse", "v1"), git(root, "rev-parse", head + "^{tree}"), "0".repeat(40)]) {
      await expect(repository.commit({ parent, overlay: change, author, message: "Change" })).rejects.toMatchObject({
        code: codes.invalid,
        message: expect.stringContaining("Not a commit: " + JSON.stringify(parent)) as unknown,
      });
    }
    for (const parent of ["main", head.slice(0, 12)]) {
      await expect(repository.commit({ parent, overlay: change, author, message: "Change" })).rejects.toThrow(
        "Expected a full object name: " + parent,
      );
    }
  });

  it("refuses a path that is no regular file in the parent, and a text under a file", async () => {
    const { root, repository } = await fixture();
    await mkdir(join(root, "tasks/linked"));
    await symlink("task.yaml", join(root, "tasks/linked/task.txt"));
    await writeFile(join(root, "tasks/linked/task.yaml"), metadata);
    await writeFile(join(root, "tasks/file"), "a file where a directory could be\n");
    const head = commit(root);
    for (const [entries, reason] of [
      [{ "tasks/linked/task.txt": "text" }, 'Overlay "tasks/linked/task.txt": Expected a regular file'],
      [{ "tasks/linked/task.txt": null }, 'Overlay "tasks/linked/task.txt": Expected a regular file'],
      [{ "tasks/file/task.txt": "text" }, 'Overlay "tasks/file/task.txt": Expected a directory at tasks/file'],
    ] as const) {
      await expect(
        repository.commit({ parent: head, overlay: overlay(entries), author, message: "Change" }),
      ).rejects.toMatchObject({
        code: codes.invalid,
        message: reason,
      });
    }
    // Deleting a path under a file changes nothing, as it would anywhere else the parent holds no such path.
    await expect(
      repository.commit({ parent: head, overlay: overlay({ "tasks/file/task.txt": null }), author, message: "Change" }),
    ).rejects.toThrow("The files change nothing");
  });
});
