import type { Queryable } from "../../store/queryable.js";
import { caseHeads, memberPage, type ListedMember, type MemberPlace } from "../../store/saved/draft/selected.js";
import { decodeCaseHead } from "../save/authored.js";
import { MissingRecords } from "../../store/saved/draft/contents.js";
import { presentLabels } from "../../store/saved/labels/store.js";
import type { TaskLabel } from "../labels/labels.js";

const pageSize = 500;

type ListedTask = Extract<ListedMember, { readonly kind: "task" }> & TaskLabel;
type ListedCase = Extract<ListedMember, { readonly kind: "case" }> & ReturnType<typeof decodeCaseHead>;

/** One page of what a snapshot has, without any text of it. */
export interface MemberList {
  readonly tasks: readonly ListedTask[];
  readonly cases: readonly ListedCase[];
  /** The last of the page, where more follow. */
  readonly next: MemberPlace | undefined;
}

async function namedCases(db: Queryable, cases: readonly Extract<ListedMember, { readonly kind: "case" }>[]) {
  const versions = cases.map(({ version }) => version);
  const heads = await caseHeads(db, versions);
  return cases.map(member => {
    const head = heads.get(member.version);
    if (!head) {
      throw new MissingRecords();
    }
    return { ...member, ...decodeCaseHead(head) };
  });
}

async function labelledTasks(db: Queryable, tasks: readonly Extract<ListedMember, { readonly kind: "task" }>[]) {
  const ids = tasks.map(({ id }) => id);
  const labels = await presentLabels(db, ids);
  return tasks.map(task => ({ ...task, ...(labels.get(task.id) ?? { name: task.id, setId: null }) }));
}

export async function memberList(
  db: Queryable,
  snapshotId: string,
  after: MemberPlace | undefined,
): Promise<MemberList> {
  const found = await memberPage(db, snapshotId, after, pageSize + 1);
  const page = found.slice(0, pageSize);
  return {
    tasks: await labelledTasks(
      db,
      page.filter(member => member.kind === "task"),
    ),
    cases: await namedCases(
      db,
      page.filter(member => member.kind === "case"),
    ),
    next: found.length > page.length ? page.at(-1) : undefined,
  };
}
