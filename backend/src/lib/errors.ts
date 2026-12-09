export type ApiErrorCode =
  | 'validation_error'
  | 'invalid_token'
  | 'forbidden'
  | 'room_not_found'
  | 'room_closed'
  | 'room_full'
  | 'name_taken'
  | 'owner_must_close'
  | 'rate_limited'
  | 'internal_error';

export interface ErrorField {
  field: string;
  reason: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | string;
  readonly details: unknown;

  constructor(status: number, code: ApiErrorCode | string, message: string, details: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorEnvelope(code: string, message: string, details: unknown = null) {
  return { error: { code, message, details } };
}

export function validationError(fields: ErrorField[]): ApiError {
  return new ApiError(422, 'validation_error', 'Request validation failed', { fields });
}
