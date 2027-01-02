import { expect, onTestFinished, test, vi } from "vitest";

import { createTask } from "../../packages/server/test/support/durable/saves.js";
import { changed, published, saved, started } from "../../packages/server/test/support/saved/commands.js";
import { mailServer } from "../../packages/server/test/support/saved/run-host.js";
import { takingItems } from "../../packages/server/test/support/saved/starting.js";
import { markup, textOf } from "../../packages/web/test/support/markup.js";

import { openedConsole } from "./opened-console.js";

/** What of the console tells of what needs attention, and the page that it leads to, each as its text. */
async function attentionScreens() {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: kept.set.bind(kept) });
  vi.stubGlobal("location", { hash: "" });
  const presses = new Map<string, () => void>();
  vi.doMock("../../packages/web/src/controls/button.js", async original => {
    const { ConsoleButton } = await original<typeof import("../../packages/web/src/controls/button.js")>();
    type Props = Parameters<typeof ConsoleButton>[0];
    const noted = (props: Props) => {
      presses.set(textOf(markup(ConsoleButton, props)).trim(), props.onClick as () => void);
      return ConsoleButton(props);
    };
    return { ConsoleButton: noted };
  });
  onTestFinished(() => {
    vi.doUnmock("../../packages/web/src/controls/button.js");
  });
  const stores = {
    ...(await import("../../packages/web/src/notifications/use-attention.js")),
    ...(await import("../../packages/web/src/notifications/automation-states.js")),
  };
  const { problemsOf } = await import("../../packages/web/src/notifications/problems.js");
  const { NotificationsView } = await import("../../packages/web/src/notifications/view.js");
  const { ConnectionsScreen } = await import("../../packages/web/src/connections/view.js");
  const { ProblemsButton } = await import("../../packages/web/src/shell/problems-button.js");
  const { ConsoleSidebar } = await import("../../packages/web/src/shell/sidebar.js");
  const { route } = await import("../../packages/web/src/routes/hashes.js");
  const { live } = await import("../../packages/web/src/saved/members.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  // What is drawn without a browser follows nothing.
  for (const store of [stores.endedRuns, stores.automationStates, stores.notices, live, settings]) {
    onTestFinished(store.subscribe(() => undefined));
  }
  return {
    ...stores,
    press: (label: string) => presses.get(label)?.(),
    badge: () => textOf(markup(ConsoleSidebar, { view: "runs" })),
    button: () => textOf(markup(ProblemsButton, {})),
    screen: () => textOf(markup(NotificationsView, { show: "all" })),
    firstPage: () => {
      const [first] = problemsOf({ settings: settings.snapshot().value }, () => undefined);
      return textOf(markup(ConnectionsScreen, { active: true, at: route(first?.open?.href ?? "") }));
    },
  };
}

const source = `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context) => tools.send(input);
`;

test(
  "a failed run counts until it is seen, and a broken connection until it is repaired",
  { timeout: 90_000 },
  async () => {
    const { via } = await openedConsole();
    const mail = await mailServer();
    const auth = { header: "Authorization", secret: "mail", account: "me" };
    const connection = { op: "setConnection", name: "mail", driver: "mcp", address: mail.url, auth, tools: "all" };
    const secret = { op: "setSecret", name: "mail", account: "me", value: "hunter2" };
    await changed(via, [connection, secret]);
    const tell = { ...createTask("support/tell", source, [{ alias: "send", select: "mail/send" }]), ...takingItems };
    const { tasks } = await saved(via, [tell]);
    await published(via);
    const taskId = tasks[0]?.taskId ?? "";
    const automation = { op: "setAutomation", name: "nightly", enabled: true, taskId, input: {} };
    await changed(via, [{ ...automation, producer: { kind: "schedule", cron: "@yearly" } }]);

    const { badge, button, screen, firstPage, endedRuns, automationStates, details, press } = await attentionScreens();
    await vi.waitFor(() => {
      expect(screen()).toContain("All clear No run has failed today, and no problem is known.");
    }, 20_000);
    expect([badge(), button()]).toEqual([expect.stringMatching(/Notifications Automations/), ""]);

    mail.meanwhile(() => Promise.reject(new Error("Full")));
    const runId = await started(via, { kind: "task", taskId, input: {} });
    await vi.waitFor(() => {
      endedRuns.refresh();
      expect(badge()).toContain("Notifications 1");
    }, 20_000);
    details.want([runId]);
    await vi.waitFor(() => {
      expect(screen()).toMatch(new RegExp(`1 failed run Failed run ${runId.slice(0, 8)} of support/tell mail/send: `));
    }, 10_000);
    press("Mark failed runs as seen");
    expect(badge()).not.toContain("Notifications 1");

    await changed(via, [{ op: "deleteSecret", name: "mail" }], "restrict");
    await vi.waitFor(() => {
      automationStates.refresh();
      expect(button()).toContain("2 problems");
    }, 20_000);
    expect(badge()).toContain("Notifications 2");
    expect(screen()).toMatch(
      /Problem: connection mail .*its secret mail is not set.*Problem: automation nightly .*Open mail/,
    );
    expect(firstPage()).toContain("The secret is not set");
    await changed(via, [secret]);
    await vi.waitFor(() => {
      automationStates.refresh();
      expect(button()).toBe("");
    }, 20_000);
  },
);
