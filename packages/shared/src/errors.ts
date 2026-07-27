export class AppError extends Error {
  constructor(
    message: string,
    public statusCode: number = 500,
    public code?: string
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401, 'UNAUTHORIZED');
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, 'FORBIDDEN');
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found') {
    super(message, 404, 'NOT_FOUND');
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, 400, 'VALIDATION_ERROR');
    this.name = 'ValidationError';
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Already exists') {
    super(message, 409, 'CONFLICT');
    this.name = 'ConflictError';
  }
}

export class ExternalAPIError extends AppError {
  constructor(platform: string, message: string) {
    super(`${platform} API error: ${message}`, 502, 'EXTERNAL_API_ERROR');
    this.name = 'ExternalAPIError';
  }
}

export function errorHandler(err: unknown): Response {
  if (err instanceof AppError) {
    return Response.json(
      { success: false, error: err.message, code: err.code },
      { status: err.statusCode }
    );
  }

  console.error('Unhandled error:', err);
  return Response.json(
    { success: false, error: 'Internal server error' },
    { status: 500 }
  );
}
