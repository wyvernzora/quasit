export class SandboxError extends Error {
  constructor(readonly code: "invalid" | "cpu" | "timeout" | "cancelled" | "execution" | "bridge" | "limit") {
    super(`Sandbox failure: ${code}`);
    this.name = "SandboxError";
  }
}
