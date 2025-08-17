import crypto from 'crypto';
import { Request } from 'express';
import { ConditionalHeaders, ResponseHeaders, GenericDataObject } from '../types';

/**
 * Generate ETag for data
 */
export function generateETag(data: any): string {
  const content = typeof data === 'string' ? data : JSON.stringify(data);
  const hash = crypto.createHash('md5').update(content).digest('hex');
  return `"${hash}"`;
}

/**
 * Generate strong ETag (for immutable content)
 */
export function generateStrongETag(data: any): string {
  const content = typeof data === 'string' ? data : JSON.stringify(data);
  const hash = crypto.createHash('sha256').update(content).digest('hex').substring(0, 16);
  return `"${hash}"`;
}

/**
 * Generate weak ETag
 */
export function generateWeakETag(data: any): string {
  const etag = generateETag(data);
  return `W/${etag}`;
}

/**
 * Parse conditional headers from request
 */
export function parseConditionalHeaders(req: Request): ConditionalHeaders {
  return {
    'if-match': req.get('If-Match'),
    'if-none-match': req.get('If-None-Match'),
    'if-modified-since': req.get('If-Modified-Since'),
    'if-unmodified-since': req.get('If-Unmodified-Since'),
    'if-range': req.get('If-Range')
  };
}

/**
 * Check if ETags match
 */
export function etagsMatch(etag1?: string, etag2?: string): boolean {
  if (!etag1 || !etag2) return false;
  
  // Handle weak ETags
  const normalize = (etag: string) => etag.replace(/^W\//, '');
  return normalize(etag1) === normalize(etag2);
}

/**
 * Check If-None-Match header
 */
function checkIfNoneMatch(ifNoneMatch: string, currentETag: string): boolean {
  const clientETags = ifNoneMatch.split(',').map(tag => tag.trim());
  
  // "*" matches any ETag
  if (clientETags.includes('*')) {
    return false; // Not modified
  }
  
  // Check if current ETag matches any client ETag
  return !clientETags.some(clientETag => etagsMatch(currentETag, clientETag));
}

/**
 * Parse and validate date string
 */
function parseDate(dateString: string): Date | null {
  try {
    const date = new Date(dateString);
    return isNaN(date.getTime()) ? null : date;
  } catch {
    return null;
  }
}

/**
 * Check If-Modified-Since header
 */
function checkIfModifiedSince(ifModifiedSince: string, lastModified: string): boolean {
  const clientTime = parseDate(ifModifiedSince);
  const resourceTime = parseDate(lastModified);
  
  if (!clientTime || !resourceTime) {
    console.warn('Invalid date format in If-Modified-Since header:', ifModifiedSince);
    return true; // Treat as modified if date is invalid
  }
  
  return resourceTime > clientTime;
}

/**
 * Check if resource is modified based on conditional headers
 * Refactored to reduce cognitive complexity
 */
export function isResourceModified(
  headers: ConditionalHeaders,
  currentETag: string,
  lastModified: string
): boolean {
  // Check If-None-Match header
  if (headers['if-none-match']) {
    return checkIfNoneMatch(headers['if-none-match'], currentETag);
  }

  // Check If-Modified-Since header
  if (headers['if-modified-since']) {
    return checkIfModifiedSince(headers['if-modified-since'], lastModified);
  }

  return true; // Modified or no conditional headers
}

/**
 * Check If-Match precondition
 */
function checkIfMatchPrecondition(ifMatch: string, currentETag: string): { success: boolean; reason?: string } {
  const clientETags = ifMatch.split(',').map(tag => tag.trim());
  
  // "*" matches any existing resource
  if (clientETags.includes('*')) {
    return { success: true };
  }
  
  // Check if current ETag matches any client ETag
  const matches = clientETags.some(clientETag => etagsMatch(currentETag, clientETag));
  
  if (matches) {
    return { success: true };
  }
  
  return { 
    success: false, 
    reason: `Precondition failed: ETag mismatch. Expected: ${ifMatch}, Current: ${currentETag}` 
  };
}

/**
 * Check If-Unmodified-Since precondition
 */
function checkIfUnmodifiedSincePrecondition(
  ifUnmodifiedSince: string, 
  lastModified: string
): { success: boolean; reason?: string } {
  const clientTime = parseDate(ifUnmodifiedSince);
  const resourceTime = parseDate(lastModified);
  
  if (!clientTime || !resourceTime) {
    return { 
      success: false, 
      reason: 'Precondition failed: Invalid If-Unmodified-Since date format' 
    };
  }
  
  if (resourceTime > clientTime) {
    return { 
      success: false, 
      reason: `Precondition failed: Resource modified after ${ifUnmodifiedSince}` 
    };
  }
  
  return { success: true };
}

/**
 * Check preconditions for unsafe operations (PUT, PATCH, DELETE)
 * Refactored to reduce cognitive complexity
 */
export function checkPreconditions(
  headers: ConditionalHeaders,
  currentETag: string,
  lastModified: string
): { success: boolean; reason?: string } {
  // Check If-Match (required for unsafe operations)
  if (headers['if-match']) {
    return checkIfMatchPrecondition(headers['if-match'], currentETag);
  }

  // Check If-Unmodified-Since
  if (headers['if-unmodified-since']) {
    return checkIfUnmodifiedSincePrecondition(headers['if-unmodified-since'], lastModified);
  }

  return { success: true };
}

/**
 * Create standard response headers
 */
export function createResponseHeaders(
  etag: string,
  lastModified: string,
  cacheControl?: string
): ResponseHeaders {
  const headers: ResponseHeaders = {
    etag,
    'last-modified': lastModified,
    'content-type': 'application/json'
  };

  if (cacheControl) {
    headers['cache-control'] = cacheControl;
  } else {
    headers['cache-control'] = 'private, max-age=0, must-revalidate';
  }

  return headers;
}

/**
 * Sanitize sensitive fields in an object
 */
function sanitizeObject(obj: any): any {
  const sensitiveFields = ['password', 'token', 'secret', 'key', 'auth'];
  
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(sanitizeObject);
  }

  const result: any = {};
  for (const [key, value] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();
    if (sensitiveFields.some(field => lowerKey.includes(field))) {
      result[key] = '[REDACTED]';
    } else {
      result[key] = sanitizeObject(value);
    }
  }
  return result;
}

/**
 * Sanitize data for logging (remove sensitive fields)
 */
export function sanitizeForLogging(data: GenericDataObject): GenericDataObject {
  return sanitizeObject({ ...data });
}

/**
 * Parse resource type from request path
 */
export function parseResourceType(path: string, basePath: string = '/api'): string {
  const cleanPath = path.replace(basePath, '').replace(/(^\/+)|(\/+$)/g, '');
  const segments = cleanPath.split('/');
  return segments[0] || 'unknown';
}

/**
 * Validate UUID format
 */
export function isValidUUID(uuid: string): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  return uuidRegex.test(uuid);
}

/**
 * Generate random ID (alternative to UUID)
 */
export function generateRandomId(length: number = 16): string {
  return crypto.randomBytes(length).toString('hex');
}

/**
 * Deep clone object (JSON-based)
 */
export function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Check if object is empty
 */
export function isEmpty(obj: any): boolean {
  if (obj === null || obj === undefined) return true;
  if (Array.isArray(obj)) return obj.length === 0;
  if (typeof obj === 'object') return Object.keys(obj).length === 0;
  return false;
}

/**
 * Safe JSON parse with error handling
 */
export function safeJsonParse<T>(jsonString: string, defaultValue: T): T {
  try {
    return JSON.parse(jsonString);
  } catch {
    return defaultValue;
  }
}

/**
 * Format bytes to human readable string
 */
export function formatBytes(bytes: number, decimals: number = 2): string {
  if (bytes === 0) return '0 Bytes';

  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/**
 * Debounce function
 */
export function debounce<T extends (...args: any[]) => any>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: NodeJS.Timeout;
  
  return (...args: Parameters<T>) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => func(...args), wait);
  };
}

/**
 * Throttle function
 */
export function throttle<T extends (...args: any[]) => any>(
  func: T,
  limit: number
): (...args: Parameters<T>) => void {
  let inThrottle: boolean;
  
  return (...args: Parameters<T>) => {
    if (!inThrottle) {
      func(...args);
      inThrottle = true;
      setTimeout(() => inThrottle = false, limit);
    }
  };
}

/**
 * Retry function with exponential backoff
 */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  baseDelay: number = 1000
): Promise<T> {
  let lastError: any;
  
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      
      if (attempt === maxRetries) {
        throw error;
      }
      
      const delay = baseDelay * Math.pow(2, attempt);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  throw lastError;
}

/**
 * Convert headers object to Express response headers
 */
export function setResponseHeaders(res: any, headers: ResponseHeaders): void {
  Object.entries(headers).forEach(([key, value]) => {
    if (value !== undefined) {
      res.set(key, value);
    }
  });
}

export default {
  generateETag,
  generateStrongETag,
  generateWeakETag,
  parseConditionalHeaders,
  etagsMatch,
  isResourceModified,
  checkPreconditions,
  createResponseHeaders,
  sanitizeForLogging,
  parseResourceType,
  isValidUUID,
  generateRandomId,
  deepClone,
  isEmpty,
  safeJsonParse,
  formatBytes,
  debounce,
  throttle,
  retryWithBackoff,
  setResponseHeaders
};