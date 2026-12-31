import { expect, it } from "vitest";

import type { Identity } from "../../../../src/saved/changes/protected.js";
import { draftStamps, stampChanges, stampKeys, touchedTexts } from "../../../../src/store/saved/draft/stamps.js";
import { withPostgres } from "../../../support/store/database.js";

import { draftTables } from "./fixture.js";

withPostgres("the stamps of the draft", url => {
  it("tell when each thing last changed, and zero for what never did", async () => {
    const { session, observer } = await draftTables(url());
    const task: Identity = ["task", 'a","b'];
    // The same characters, divided elsewhere.
    const names: Identity[] = [
      ["case name", "t", 'a","b'],
      ["case name", 't","a', "b"],
    ];
    const [name, other] = names as [Identity, Identity];
    await stampChanges(session, touchedTexts([task, name], false), 1n);
    expect(await draftStamps(observer, stampKeys([task, name, other]))).toEqual({
      identities: [
        [task, 1n],
        [name, 1n],
        [other, 0n],
      ],
      replacement: 0n,
    });
    await stampChanges(session, touchedTexts([name], true), 9_007_199_254_740_993n);
    expect(await draftStamps(observer, stampKeys([task, name]))).toEqual({
      identities: [
        [task, 1n],
        [name, 9_007_199_254_740_993n],
      ],
      replacement: 9_007_199_254_740_993n,
    });
  });
});
