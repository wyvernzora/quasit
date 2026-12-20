export class SandboxError extends Error {
  constructor(readonly code: "invalid" | "cpu" | "timeout" | "cancelled" | "execution" | "bridge") {
    super(`Sandbox failure: ${code}`);
    this.name = "SandboxError";
  }
}
