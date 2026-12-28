export interface Diagnostic {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly code: string;
  readonly message: string;
}

export interface CheckAnswer {
  readonly ok: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly unreachable: readonly string[];
  readonly types: Readonly<Record<string, string>>;
}
