import { applyNoticeSchema } from "../notices/schema.js";
import { occupancySchema } from "../occupancy/schema.js";
import { applyPollSchema } from "../polls/schema.js";
import type { Queryable } from "../queryable.js";
import { applyScheduleSchema } from "../schedules/schema.js";

import { applyAdmissionSchema } from "./admitted/schema.js";
import { applyDraftSchema } from "./draft/schema.js";
import { applyLabelSchema } from "./labels/schema.js";
import { applyOperationsSchema } from "./operations/schema.js";
import { applyProductsSchema } from "./products/schema.js";
import { applyReceiptSchema } from "./receipts/schema.js";
import { applyRecheckSchema } from "./recheck/schema.js";
import { applySavedSchema } from "./schema.js";
import { applyPinSchema } from "./validation/pins.js";
import { applyCheckSchema } from "./validation/schema.js";

/**
 * Create all tables of saved versions and of the runs of them, with what occupies an automation, the cursors and
 * attempts of polls, the decisions of schedules and the failures with their notices, those that others reference first.
 * Idempotent, as each schema is.
 */
export async function applySavedTables(db: Queryable) {
  await db.query(occupancySchema);
  await applySavedSchema(db);
  await applyRecheckSchema(db);
  await applyReceiptSchema(db);
  await applyDraftSchema(db);
  await applyLabelSchema(db);
  await applyProductsSchema(db);
  await applyPinSchema(db);
  await applyCheckSchema(db);
  await applyOperationsSchema(db);
  await applyPollSchema(db);
  await applyNoticeSchema(db);
  await applyAdmissionSchema(db);
  await applyScheduleSchema(db);
}
