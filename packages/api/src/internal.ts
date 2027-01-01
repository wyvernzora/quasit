import type { ApiDocument } from "./document.js";
import whole from "./generated/whole.json" with { type: "json" };

/** The document with the operations marked `x-internal` too, which no server serves yet and `apiDocument` leaves out. */
export const wholeDocument = whole as unknown as ApiDocument;
export { listActivations, readSelection, readWorkspace, saveDraft } from "./generated/client.js";
export type { Activation } from "./generated/types/activation.js";
export type { CaseVersion } from "./generated/types/caseVersion.js";
export type { DraftCheckScope } from "./generated/types/draftCheckScope.js";
export type { FailedPrecondition } from "./generated/types/failedPrecondition.js";
export type { ReadSelection } from "./generated/types/readSelection.js";
export type { SaveCompleted } from "./generated/types/saveCompleted.js";
export type { SaveResult } from "./generated/types/saveResult.js";
export type { SaveRequest } from "./generated/types/saveRequest.js";
export type { SavedCase } from "./generated/types/savedCase.js";
export type { SavedFailure } from "./generated/types/savedFailure.js";
export type { SavedTask } from "./generated/types/savedTask.js";
export type { SavedWorkspace } from "./generated/types/savedWorkspace.js";
export type { SelectionCursor } from "./generated/types/selectionCursor.js";
export type { SelectionList } from "./generated/types/selectionList.js";
export type { SelectionRead } from "./generated/types/selectionRead.js";
export type { WorkspaceHeads } from "./generated/types/workspaceHeads.js";
