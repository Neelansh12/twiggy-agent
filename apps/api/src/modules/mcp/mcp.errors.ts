import { ZodError } from 'zod';
import { AppError } from '../../utils/errors.js';

export interface McpToolErrorResult {
  [key: string]: unknown;
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
}

export function formatMcpToolError(err: unknown): McpToolErrorResult {
  if (err instanceof AppError) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error: {
              code: err.code,
              message: err.message,
              ...(err.details !== undefined ? { details: err.details } : {}),
            },
          }),
        },
      ],
    };
  }

  if (err instanceof ZodError) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid tool arguments',
              details: err.issues.map((issue) => ({
                path: issue.path.join('.'),
                message: issue.message,
              })),
            },
          }),
        },
      ],
    };
  }

  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Tool execution failed unexpectedly',
          },
        }),
      },
    ],
  };
}

export function formatMcpToolSuccess<T extends Record<string, unknown>>(payload: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}
