import { expect, it } from "vitest";

import { taskTextBytes } from "../../../../src/saved/commands/bounds.js";
import { encodeProduct, maxProductBytes, preparationAbis } from "../../../../src/saved/prepare/product.js";
import { contentOf, readDiagnostic } from "../../../../src/saved/prepare/stored-outcome.js";
import { insertOutcome, isStoredOutcome, readProduct } from "../../../../src/store/saved/products/outcomes.js";
import { applyProductsSchema } from "../../../../src/store/saved/products/schema.js";
import { parsedContract } from "../../../support/saved/contract.js";
import { id, version } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";
import { draftTables, storeSnapshot } from "../draft/fixture.js";

const driver = "typescript" as const;
const abi = preparationAbis.typescript;

const prepared = (source: string, under = abi) => ({
  state: "prepared" as const,
  ...encodeProduct(
    { driver, abi: under, contract: parsedContract, options: {}, artifact: { version: 1, payload: { source } } },
    maxProductBytes,
  ),
});

const refused = (message: string) => ({
  state: "refused" as const,
  diagnostic: {
    subject: { kind: "task", taskId: id("a"), field: "source" },
    code: "TS1005",
    message,
    line: 1,
  } as const,
});

/** A snapshot with the task `a`, and where an outcome of its version belongs. */
async function tables(url: string) {
  const { session, observer } = await draftTables(url);
  await applyProductsSchema(session);
  // It does nothing the second time.
  await applyProductsSchema(session);
  const { draft } = await storeSnapshot(session, "d1", { tasks: [{ id: "a", name: "one" }] });
  const [task] = draft.tasks;
  if (!task) {
    throw new Error("Nothing was stored");
  }
  const key = { taskId: task.id, versionId: task.version, abi, driver, authoredDigest: task.digest };
  return { session, observer, key };
}

withPostgres("the outcomes of preparation", url => {
  it("are kept once for each ABI, and read back as the product that was made", async () => {
    const { session, observer, key } = await tables(url());
    const first = contentOf(prepared("export default 1;"), key);
    const other = contentOf(prepared("export default 2;"), key);
    expect(await isStoredOutcome(observer, key, first)).toBe(false);
    expect(await readProduct(observer, key)).toBeUndefined();
    expect(await insertOutcome(session, key, first)).toBe(true);
    expect(await insertOutcome(session, key, other)).toBe(false);
    expect(await isStoredOutcome(observer, key, first)).toBe(true);
    const contradiction = "A saved task was prepared with another result before";
    await expect(isStoredOutcome(observer, key, other)).rejects.toThrow(contradiction);
    await expect(isStoredOutcome(observer, key, contentOf(refused("no"), key))).rejects.toThrow(contradiction);
    await expect(isStoredOutcome(observer, { ...key, authoredDigest: "x" as never }, first)).rejects.toThrow(
      contradiction,
    );

    const later = { ...key, abi: "typescript-3" };
    expect(await insertOutcome(session, later, contentOf(refused("no"), later))).toBe(true);
    expect((await readProduct(observer, key))?.artifact.payload).toEqual({ source: "export default 1;" });
    expect(await readProduct(observer, later)).toBeUndefined();
    const { rows } = await observer.query<{ diagnostic: Buffer }>(
      "SELECT diagnostic FROM quasit_task_outcome WHERE diagnostic IS NOT NULL",
    );
    expect(rows.map(row => readDiagnostic(row.diagnostic, key.taskId))).toEqual([refused("no").diagnostic]);
  });

  it("are of a version that is there as it was prepared, and go with it", async () => {
    const { session, observer, key } = await tables(url());
    const content = contentOf(prepared("export default 1;"), key);
    for (const wrong of [
      { versionId: version("gone") },
      { authoredDigest: "x" as never },
      { driver: "inference" as const },
    ]) {
      expect(await insertOutcome(session, { ...key, ...wrong }, content)).toBe(false);
    }
    expect(await insertOutcome(session, key, content)).toBe(true);
    await session.query("DELETE FROM quasit_snapshot WHERE id = 'd1'");
    await session.query("DELETE FROM quasit_task_version");
    expect((await observer.query("SELECT FROM quasit_task_outcome")).rowCount).toBe(0);
  });

  it("are a product with its digest or a diagnostic, and never both or neither", async () => {
    const { session, key } = await tables(url());
    const insert = (product: string | null, digest: string | null, diagnostic: string | null) =>
      session.query("INSERT INTO quasit_task_outcome VALUES ($1, $2, $3, $4, $5, $6)", [
        ...[key.versionId, key.abi, key.authoredDigest],
        ...[product, digest, diagnostic],
      ]);
    for (const [product, digest, diagnostic] of [
      [null, null, null],
      ["p", null, null],
      [null, "d", null],
      ["p", "d", "x"],
      [null, "d", "x"],
    ] as const) {
      await expect(insert(product, digest, diagnostic)).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("are the bytes that were checked, whatever becomes of those that the runner gave", async () => {
    const { session, observer, key } = await tables(url());
    const made = prepared("export default 1;");
    const content = contentOf(made, key);
    made.bytes[60] = (made.bytes[60] ?? 0) ^ 1;
    expect(await insertOutcome(session, key, content)).toBe(true);
    const source = "export default 1;";
    await expect(readProduct(observer, key)).resolves.toMatchObject({ artifact: { payload: { source } } });
  });

  it("are a diagnostic of their own task alone, before they are stored and after", async () => {
    const { key } = await tables(url());
    const unreadable = "A saved diagnostic cannot be read";
    expect(() => contentOf(refused("no"), { ...key, taskId: id("b") })).toThrow(unreadable);
    const { diagnostic } = contentOf(refused("no"), key);
    expect(readDiagnostic(diagnostic, key.taskId)).toEqual(refused("no").diagnostic);
    expect(() => readDiagnostic(diagnostic, id("b"))).toThrow(unreadable);
    for (const bytes of [Buffer.from("{}"), Buffer.from("secret"), null]) {
      expect(() => readDiagnostic(bytes, key.taskId)).toThrow(unreadable);
    }
  });

  it("are a diagnostic of a field that an author writes, before they are stored and after", async () => {
    const { session, observer, key } = await tables(url());
    const { diagnostic } = refused("no");
    const of = (field: string) =>
      ({ state: "refused", diagnostic: { ...diagnostic, subject: { ...diagnostic.subject, field } } }) as never;
    for (const [index, field] of Object.keys(taskTextBytes).entries()) {
      const later = { ...key, abi: `typescript-${String(10 + index)}` };
      expect(await insertOutcome(session, later, contentOf(of(field), later))).toBe(true);
    }
    const { rows } = await observer.query<{ diagnostic: Buffer }>("SELECT diagnostic FROM quasit_task_outcome");
    const fields = rows.map(row => readDiagnostic(row.diagnostic, key.taskId).subject.field);
    expect(fields.toSorted()).toEqual(Object.keys(taskTextBytes).toSorted());
    for (const field of ["driver", "name", "toString"]) {
      expect(() => contentOf(of(field), key)).toThrow("A saved diagnostic cannot be read");
    }
  });

  it("are a diagnostic whose place is a pointer and whole numbers, before they are stored and after", async () => {
    const { key } = await tables(url());
    const unreadable = "A saved diagnostic cannot be read";
    const { diagnostic } = refused("no");
    const placed = { ...diagnostic, pointer: "/a", column: 2 };
    const stored = contentOf({ state: "refused", diagnostic: placed }, key).diagnostic;
    expect(readDiagnostic(stored, key.taskId)).toEqual(placed);
    for (const place of [{ line: "1" }, { line: 1.5 }, { column: false }, { pointer: 1 }]) {
      const misplaced = { ...diagnostic, ...place };
      expect(() => contentOf({ state: "refused", diagnostic: misplaced as never }, key)).toThrow(unreadable);
      expect(() => readDiagnostic(Buffer.from(JSON.stringify(misplaced)), key.taskId)).toThrow(unreadable);
    }
  });

  it("are refused before they are stored, and rejected after, where the bytes are not those of the digest", async () => {
    const { session, observer, key } = await tables(url());
    const made = prepared("export default 1;");
    const unreadable = "A saved product cannot be read";
    expect(() => contentOf({ ...made, digest: prepared("2").digest }, key)).toThrow(unreadable);
    expect(() => contentOf(prepared("export default 1;", "typescript-0"), key)).toThrow(unreadable);
    expect(() => contentOf(made, { ...key, driver: "inference" })).toThrow(unreadable);
    await insertOutcome(session, key, contentOf(made, key));
    await session.query("UPDATE quasit_task_outcome SET product = set_byte(product, 60, get_byte(product, 60) # 1)");
    await expect(readProduct(observer, key)).rejects.toThrow(unreadable);
  });
});
