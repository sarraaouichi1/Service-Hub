/** A failed call. `fieldErrors` maps a field name to a message, mirroring a 422. */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors?: Record<string, string>;
  /** The whole error response, for the few endpoints that say more than a message. */
  readonly body?: unknown;

  constructor(status: number, message: string, fieldErrors?: Record<string, string>, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.body = body;
  }
}
