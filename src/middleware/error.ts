import { Request, Response, NextFunction } from 'express';
import { APIError, HttpStatus } from '../types';
import { isDevelopment } from '../config';

/**
 * Custom error classes
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly details?: any;

  constructor(
    message: string,
    statusCode: number = HttpStatus.INTERNAL_SERVER_ERROR,
    isOperational: boolean = true,
    details?: any
  ) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    this.details = details;

    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: any) {
    super(message, HttpStatus.BAD_REQUEST, true, details);
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, id?: string) {
    const message = id ? `${resource} with ID ${id} not found` : `${resource} not found`;
    super(message, HttpStatus.NOT_FOUND);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: any) {
    super(message, HttpStatus.CONFLICT, true, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message: string = 'Unauthorized') {
    super(message, HttpStatus.UNAUTHORIZED);
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string = 'Forbidden') {
    super(message, HttpStatus.FORBIDDEN);
  }
}

export class PreconditionFailedError extends AppError {
  constructor(message: string, details?: any) {
    super(message, HttpStatus.PRECONDITION_FAILED, true, details);
  }
}

/**
 * Error response formatter
 */
function formatErrorResponse(
  error: Error,
  req: Request,
  statusCode: number = HttpStatus.INTERNAL_SERVER_ERROR
): APIError {
  return {
    error: getErrorName(statusCode),
    message: error.message,
    details: error instanceof AppError ? error.details : undefined,
    timestamp: new Date().toISOString(),
    path: req.path,
    statusCode
  };
}

/**
 * Get error name from status code
 */
function getErrorName(statusCode: number): string {
  switch (statusCode) {
    case HttpStatus.BAD_REQUEST:
      return 'Bad Request';
    case HttpStatus.UNAUTHORIZED:
      return 'Unauthorized';
    case HttpStatus.FORBIDDEN:
      return 'Forbidden';
    case HttpStatus.NOT_FOUND:
      return 'Not Found';
    case HttpStatus.CONFLICT:
      return 'Conflict';
    case HttpStatus.PRECONDITION_FAILED:
      return 'Precondition Failed';
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'Unprocessable Entity';
    case HttpStatus.INTERNAL_SERVER_ERROR:
      return 'Internal Server Error';
    case HttpStatus.SERVICE_UNAVAILABLE:
      return 'Service Unavailable';
    default:
      return 'Error';
  }
}

/**
 * Main error handling middleware
 */
export const errorHandler = (
  error: Error,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  // Don't handle if response already sent
  if (res.headersSent) {
    return next(error);
  }

  let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
  let errorResponse: APIError;

  // Handle known error types
  if (error instanceof AppError) {
    statusCode = error.statusCode;
    errorResponse = formatErrorResponse(error, req, statusCode);
  } else if (error.name === 'ValidationError') {
    // Mongoose validation error or similar
    statusCode = HttpStatus.BAD_REQUEST;
    errorResponse = formatErrorResponse(error, req, statusCode);
  } else if (error.name === 'CastError') {
    // MongoDB ObjectId cast error
    statusCode = HttpStatus.BAD_REQUEST;
    error.message = 'Invalid ID format';
    errorResponse = formatErrorResponse(error, req, statusCode);
  } else if (error.name === 'JsonWebTokenError') {
    // JWT errors
    statusCode = HttpStatus.UNAUTHORIZED;
    error.message = 'Invalid token';
    errorResponse = formatErrorResponse(error, req, statusCode);
  } else if (error.name === 'TokenExpiredError') {
    statusCode = HttpStatus.UNAUTHORIZED;
    error.message = 'Token expired';
    errorResponse = formatErrorResponse(error, req, statusCode);
  } else if (error.message?.includes('ECONNREFUSED')) {
    // Redis connection error
    statusCode = HttpStatus.SERVICE_UNAVAILABLE;
    error.message = 'Database connection failed';
    errorResponse = formatErrorResponse(error, req, statusCode);
  } else {
    // Unknown error
    console.error('❌ Unhandled error:', error);
    
    if (isDevelopment) {
      errorResponse = formatErrorResponse(error, req, statusCode);
      errorResponse.details = {
        stack: error.stack,
        name: error.name
      };
    } else {
      // Don't leak error details in production
      const sanitizedError = new Error('Internal server error');
      errorResponse = formatErrorResponse(sanitizedError, req, statusCode);
    }
  }

  // Log error (customize as needed)
  logError(error, req, statusCode);

  // Send error response
  res.status(statusCode).json(errorResponse);
};

/**
 * 404 handler for unmatched routes
 */
export const notFoundHandler = (req: Request, res: Response): void => {
  const errorResponse: APIError = {
    error: 'Not Found',
    message: `Route ${req.method} ${req.path} not found`,
    timestamp: new Date().toISOString(),
    path: req.path,
    statusCode: HttpStatus.NOT_FOUND
  };

  res.status(HttpStatus.NOT_FOUND).json(errorResponse);
};

/**
 * Async error wrapper
 * Wraps async route handlers to catch rejected promises
 */
export const asyncHandler = (fn: Function) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};

/**
 * Error logging function
 */
function logError(error: Error, req: Request, statusCode: number): void {
  const logLevel = statusCode >= 500 ? 'error' : 'warn';
  const logMessage = {
    level: logLevel,
    message: error.message,
    statusCode,
    method: req.method,
    path: req.path,
    userAgent: req.get('User-Agent'),
    userId: req.user?.id,
    timestamp: new Date().toISOString(),
    stack: isDevelopment ? error.stack : undefined
  };

  if (logLevel === 'error') {
    console.error('❌ Error:', logMessage);
  } else {
    console.warn('⚠️  Warning:', logMessage);
  }
}

/**
 * Validation error helper
 */
export const createValidationError = (message: string, field?: string, value?: any): ValidationError => {
  const details = field ? { field, value } : undefined;
  return new ValidationError(message, details);
};

/**
 * Express error handling setup
 */
export const setupErrorHandling = (app: any): void => {
  // 404 handler (must be after all routes)
  app.use(notFoundHandler);
  
  // Global error handler (must be last)
  app.use(errorHandler);
};

export default {
  AppError,
  ValidationError,
  NotFoundError,
  ConflictError,
  UnauthorizedError,
  ForbiddenError,
  PreconditionFailedError,
  errorHandler,
  notFoundHandler,
  asyncHandler,
  createValidationError,
  setupErrorHandling
};