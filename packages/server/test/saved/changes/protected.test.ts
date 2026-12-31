import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import {
  type CaseMember,
  type Identity,
  type Membership,
  protectedIdentities,
  type TaskMember,
} from "../../../src/saved/changes/protected.js";

const task = (id: string, name: string, digest = "a"): TaskMember => ({ id, name, digest });
const testCase = (id: string, taskId: string, name: string, digest = "a"): CaseMember => ({ id, taskId, name, digest });

const one = task("t1", "one");
const two = task("t2", "two");
const unrelated = task("t9", "unrelated");
const unrelatedCase = testCase("c9", "t9", "unrelated");

/** A snapshot of these members beside a task and a case that nothing touches. */
const snapshot = (tasks: readonly TaskMember[], cases: readonly CaseMember[] = []): Membership => ({
  tasks: [unrelated, ...tasks],
  cases: [...cases, unrelatedCase],
});

interface Review {
  readonly live: Membership;
  readonly candidate: Membership;
  readonly reads?: readonly Identity[];
  readonly expected: readonly Identity[];
}

/** Compared in one order, and as a list, so that an identity named twice is seen. */
const sorted = (identities: readonly Identity[]) => identities.map(identity => JSON.stringify(identity)).sort();

function expectProtected({ live, candidate, reads = [], expected }: Review) {
  expect(sorted(protectedIdentities(live, candidate, reads))).toEqual(sorted(expected));
}

it.each<[string, Review]>([
  [
    "a renamed task without a case",
    {
      live: snapshot([one]),
      candidate: snapshot([task("t1", "renamed")]),
      expected: [
        ["task", "t1"],
        ["task name", "one"],
        ["task name", "renamed"],
        ["case inventory", "t1"],
      ],
    },
  ],
  [
    "a task removed and another created under its name",
    {
      live: snapshot([one]),
      candidate: snapshot([task("t3", "one")]),
      expected: [
        ["task", "t1"],
        ["task", "t3"],
        ["task name", "one"],
        ["case inventory", "t1"],
        ["case inventory", "t3"],
      ],
    },
  ],
  [
    "a task with another body",
    {
      live: snapshot([one]),
      candidate: snapshot([task("t1", "one", "b")]),
      expected: [
        ["task", "t1"],
        ["task name", "one"],
        ["case inventory", "t1"],
      ],
    },
  ],
])("protects the names, the IDs and the case inventory of %s", (_, review) => {
  expectProtected(review);
});

const owned = testCase("c1", "t1", "first");
const ownedIdentities: readonly Identity[] = [
  ["case", "c1"],
  ["case name", "t1", "first"],
  ["case inventory", "t1"],
];

it.each<[string, Review]>([
  [
    "an edited case, and not its task",
    {
      live: snapshot([one], [owned]),
      candidate: snapshot([one], [testCase("c1", "t1", "first", "b")]),
      expected: [
        ["case", "c1"],
        ["case name", "t1", "first"],
        ["case inventory", "t1"],
      ],
    },
  ],
  [
    "a case removed and another created under its name",
    {
      live: snapshot([one], [owned]),
      candidate: snapshot([one], [testCase("c2", "t1", "first")]),
      expected: [
        ["case", "c1"],
        ["case", "c2"],
        ["case name", "t1", "first"],
        ["case inventory", "t1"],
      ],
    },
  ],
  [
    "a moved case, with both its owners",
    {
      live: snapshot([one, two], [owned]),
      candidate: snapshot([one, two], [testCase("c1", "t2", "first")]),
      expected: [
        ["case", "c1"],
        ["case name", "t1", "first"],
        ["case name", "t2", "first"],
        ["case inventory", "t1"],
        ["case inventory", "t2"],
        ["task", "t1"],
        ["task", "t2"],
      ],
    },
  ],
  [
    "a renamed case, under both its names",
    {
      live: snapshot([one], [owned]),
      candidate: snapshot([one], [testCase("c1", "t1", "renamed")]),
      expected: [
        ["case", "c1"],
        ["case name", "t1", "first"],
        ["case name", "t1", "renamed"],
        ["case inventory", "t1"],
      ],
    },
  ],
  [
    "two cases of one task that swap names",
    {
      live: snapshot([one], [owned, testCase("c2", "t1", "second")]),
      candidate: snapshot([one], [testCase("c1", "t1", "second"), testCase("c2", "t1", "first")]),
      expected: [
        ["case", "c1"],
        ["case", "c2"],
        ["case name", "t1", "first"],
        ["case name", "t1", "second"],
        ["case inventory", "t1"],
      ],
    },
  ],
  [
    "the first case of a task",
    { live: snapshot([one]), candidate: snapshot([one], [owned]), expected: ownedIdentities },
  ],
  [
    "the last case of a task",
    { live: snapshot([one], [owned]), candidate: snapshot([one]), expected: ownedIdentities },
  ],
])("protects %s", (_, review) => {
  expectProtected(review);
});

it("protects what the review looked for, found or not, each once and by its kind", () => {
  const reads: Identity[] = [
    ["task name", "absent"],
    ["task", "t2"],
    ["case", "t2"],
    ["task", "t2"],
  ];
  expectProtected({
    live: snapshot([one, two], [owned]),
    candidate: snapshot([two, one], [owned]),
    reads,
    expected: reads.slice(0, 3),
  });
});

it.each<[string, Membership]>([
  ["task", snapshot([task("t1", "other"), one])],
  ["case", snapshot([one, two], [testCase("c1", "t2", "first"), owned])],
])("refuses a snapshot in which two members have the same %s ID", (_, repeated) => {
  const single = snapshot([one, two], [owned]);
  const refusal = expect.objectContaining({ code: codes.invalid }) as unknown;
  expect(() => protectedIdentities(single, repeated, [])).toThrow(refusal);
  expect(() => protectedIdentities(repeated, single, [])).toThrow(refusal);
});

it("keeps two names apart that differ only in where a comma stands", () => {
  const reads: Identity[] = [
    ["case name", "t1,a", "b"],
    ["case name", "t1", "a,b"],
  ];
  expectProtected({ live: snapshot([]), candidate: snapshot([]), reads, expected: reads });
});
