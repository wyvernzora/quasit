import type { Queryable } from "../queryable.js";

import { applyDraftSchema } from "./draft/schema.js";
import { applyOperationsSchema } from "./operations/schema.js";
import { applyProductsSchema } from "./products/schema.js";
import { applyReceiptSchema } from "./receipts/schema.js";
import { applySavedSchema } from "./schema.js";
import { applyPinSchema } from "./validation/pins.js";
import { applyCheckSchema } from "./validation/schema.js";

/** Create all tables of saved versions, those that others reference first. Idempotent, as each schema is. */
export async function applySavedTables(db: Queryable) {
  await applySavedSchema(db);
  await applyReceiptSchema(db);
  await applyDraftSchema(db);
  await applyProductsSchema(db);
  await applyPinSchema(db);
  await applyCheckSchema(db);
  await applyOperationsSchema(db);
}
