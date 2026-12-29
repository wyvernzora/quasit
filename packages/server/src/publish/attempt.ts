import type { PublishDraftBody } from "@quasit/api";
import { codes } from "@quasit/core";

import type { Deployer } from "../deployment/deployer.js";
import { failedStep, Refusal } from "../pull/answer.js";
import { describe } from "../server/stages.js";

import { publishable } from "./draft.js";
import type { PublishHost } from "./gate.js";
import { CheckRefusal } from "./check-refusal.js";

/** What every publish of a gate reads, taken from its host once. */
export interface PublishSteps {
  readonly host: PublishHost;
  readonly repository: PublishHost["repository"];
  readonly deployer: Deployer;
  readonly branch: string;
  readonly log: PublishHost["log"];
}

export async function attemptPublish(steps: PublishSteps, request: PublishDraftBody, signal: AbortSignal) {
  const { host, repository, deployer, log } = steps;
  const { message } = request;
  const from = deployer.deployed();
  const ended = deployer.ending();
  if (ended !== undefined) {
    throw new Refusal(codes.closed, ended);
  }
  const { overlay, version } = await publishable(host, request, from);
  const checked = await host.check(overlay, signal);
  if (!checked.ok) {
    throw new CheckRefusal(checked);
  }
  const author = host.publisher();
  const to = await repository.commit({ parent: from, overlay, author, message }).catch((error: unknown) => {
    throw failedStep(error, "The commit could not be written");
  });
  await deployMovingBranch(steps, from, to);
  log({ level: "info", msg: "published", version, from, to, ...host.counts() });
  await host.drafts.published(to, version).catch((error: unknown) => {
    const reason = describe(error, "The draft could not be stored");
    log({ level: "error", msg: "draft not stored", version, reason });
  });
  return { commit: to, previous: from };
}

/** Deploy `to`, moving the branch from `from` to it as a step of the deploy. */
function deployMovingBranch({ repository, deployer, branch }: PublishSteps, from: string, to: string) {
  let advanced = false;
  return deployer
    .deploy(to, async () => {
      const moved = await repository.advance(branch, from, to).catch((error: unknown) => {
        throw new Refusal(codes.unavailable, describe(error, "The branch could not be moved"), to);
      });
      if (!moved) {
        throw new Refusal("behind", `${branch} moved away from the deployed commit meanwhile`, to);
      }
      advanced = true;
    })
    .catch((error: unknown) => {
      if (!advanced || !(error instanceof Refusal)) {
        throw error;
      }
      const ahead = `; ${branch} is at ${to.slice(0, 12)}, one commit ahead of the deployed commit, which a pull deploys`;
      throw new Refusal(error.code, error.reason + ahead, to);
    });
}
