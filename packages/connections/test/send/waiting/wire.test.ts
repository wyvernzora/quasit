import { vi } from "vitest";

import { waitingSender } from "../../../src/send/waiting.js";

// Every test of a sender, run on the client that waits for its host.
vi.mock(import("@quasit/connections"), async original => ({ ...(await original()), requestSender: waitingSender }));

await import("../connection.test.js");
await import("../handoff.test.js");
await import("../host.test.js");
await import("../once.test.js");
await import("../response.test.js");
