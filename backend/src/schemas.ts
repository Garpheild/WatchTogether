import { z, type ZodTypeAny } from 'zod';

import { ApiError, validationError, type ErrorField } from './lib/errors.js';
import { parseYouTubeVideoId } from './lib/youtube.js';

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const MESSAGE_CONTROL_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f]/;

const displayNameSchema = z
  .string()
  .transform((value) => value.trim())
  .refine(
    (value) => value.length >= 1 && value.length <= 32 && !CONTROL_CHARS.test(value),
    'must be 1..32 characters after trim without control characters',
  );

const titleSchema = z
  .union([z.string(), z.null()])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine(
    (value) => value === null || (value.length <= 80 && !CONTROL_CHARS.test(value)),
    'must be at most 80 characters after trim without control characters',
  );

const videoUrlSchema = z
  .union([z.string(), z.null()])
  .transform((value, ctx) => {
    try {
      return parseYouTubeVideoId(value);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'unsupported YouTube URL' });
      return z.NEVER;
    }
  });

export const createRoomSchema = z
  .object({
    display_name: displayNameSchema,
    title: titleSchema.optional().default(null),
    video_url: videoUrlSchema.optional().default(null),
  })
  .strict();

export const joinRoomSchema = z
  .object({
    display_name: displayNameSchema,
  })
  .strict();

export const messageHistoryQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before_id: z.coerce.number().int().positive().optional(),
  })
  .strict();

export const wsEnvelopeSchema = z
  .object({
    type: z.string().min(1).max(64),
    request_id: z.string().uuid().optional(),
    payload: z.unknown(),
  })
  .strict();

export const syncPayloadSchema = z.object({}).strict();

export const playbackCommandPayloadSchema = z
  .object({
    action: z.enum(['play', 'pause', 'seek']),
    position_seconds: z.number().finite().min(0).max(86400),
  })
  .strict();

export const chatSendPayloadSchema = z
  .object({
    text: z
      .string()
      .transform((value) => value.trim())
      .refine(
        (value) =>
          value.length >= 1 && value.length <= 500 && !MESSAGE_CONTROL_CHARS.test(value),
        'must be 1..500 characters after trim without control characters except \\n',
      ),
    client_message_id: z.string().uuid(),
  })
  .strict();

export const videoChangePayloadSchema = z
  .object({
    video_url: z.string().min(1).max(2048),
  })
  .strict();

export const pingPayloadSchema = z
  .object({
    client_time: z.string().nullable().optional(),
  })
  .strict();

function formatPath(path: (string | number)[]): string {
  return path.length === 0 ? 'body' : path.join('.');
}

export function zodFields(error: z.ZodError, prefix = ''): ErrorField[] {
  return error.issues.map((issue) => ({
    field: `${prefix}${formatPath(issue.path)}`,
    reason: issue.message,
  }));
}

export function parseOrThrow<T extends ZodTypeAny>(
  schema: T,
  value: unknown,
  prefix = '',
): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw validationError(zodFields(result.error, prefix));
  }
  return result.data;
}

export function badRequest(message: string, details: unknown = null): ApiError {
  return new ApiError(422, 'validation_error', message, details);
}
