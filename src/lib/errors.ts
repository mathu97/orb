/** An error with an optional, user-facing remediation hint. */
export class OrbError extends Error {
  readonly hint?: string;
  constructor(message: string, hint?: string) {
    super(message);
    this.name = "OrbError";
    this.hint = hint;
  }
}
