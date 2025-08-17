import { Request, Response, NextFunction } from 'express';
import { authService } from '../services/auth';
import { HttpStatus } from '../types';

/**
 * Authentication middleware to protect routes
 */
export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    // Skip authentication if disabled (development mode)
    if (!authService.isAuthEnabled()) {
      console.log('⚠️  Authentication skipped - Development mode');
      req.user = {
        id: 'dev-user-123',
        email: 'developer@example.com',
        name: 'Development User',
        verified: true
      };
      return next();
    }

    // Get authorization header
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        error: 'Unauthorized',
        message: 'Authorization header required',
        timestamp: new Date().toISOString(),
        path: req.path,
        statusCode: HttpStatus.UNAUTHORIZED
      });
      return;
    }

    // Authenticate request
    const user = await authService.authenticateRequest(authHeader);
    
    // Attach user to request object
    req.user = user;
    
    // Log successful authentication
    console.log(`✅ User authenticated: ${user.email} (${user.id})`);
    
    next();
  } catch (error) {
    console.error('❌ Authentication failed:', error);
    
    res.status(HttpStatus.UNAUTHORIZED).json({
      error: 'Unauthorized',
      message: error instanceof Error ? error.message : 'Authentication failed',
      timestamp: new Date().toISOString(),
      path: req.path,
      statusCode: HttpStatus.UNAUTHORIZED
    });
  }
};

/**
 * Optional authentication middleware
 * Authenticates if token is present, but doesn't fail if missing
 */
export const optionalAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    
    if (authHeader && authService.isAuthEnabled()) {
      const user = await authService.authenticateRequest(authHeader);
      req.user = user;
      console.log(`✅ User authenticated (optional): ${user.email} (${user.id})`);
    } else if (!authService.isAuthEnabled()) {
      // Development mode
      req.user = {
        id: 'dev-user-123',
        email: 'developer@example.com',
        name: 'Development User',
        verified: true
      };
    }
    
    next();
  } catch (error) {
    // For optional auth, we don't fail on auth errors
    console.warn('⚠️  Optional authentication failed:', error instanceof Error ? error.message : 'Unknown error');
    next();
  }
};

/**
 * Middleware to check if user email is verified
 */
export const requireVerifiedEmail = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(HttpStatus.UNAUTHORIZED).json({
      error: 'Unauthorized',
      message: 'Authentication required',
      timestamp: new Date().toISOString(),
      path: req.path,
      statusCode: HttpStatus.UNAUTHORIZED
    });
    return;
  }

  if (!req.user.verified) {
    res.status(HttpStatus.FORBIDDEN).json({
      error: 'Forbidden',
      message: 'Verified email required',
      timestamp: new Date().toISOString(),
      path: req.path,
      statusCode: HttpStatus.FORBIDDEN
    });
    return;
  }

  next();
};

/**
 * Middleware to check if user belongs to specific organization
 */
export const requireOrganization = (orgDomain: string) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        error: 'Unauthorized',
        message: 'Authentication required',
        timestamp: new Date().toISOString(),
        path: req.path,
        statusCode: HttpStatus.UNAUTHORIZED
      });
      return;
    }

    const userDomain = req.user.email.split('@')[1];
    if (userDomain !== orgDomain) {
      res.status(HttpStatus.FORBIDDEN).json({
        error: 'Forbidden',
        message: `Access restricted to ${orgDomain} organization`,
        timestamp: new Date().toISOString(),
        path: req.path,
        statusCode: HttpStatus.FORBIDDEN
      });
      return;
    }

    next();
  };
};

/**
 * Admin check middleware (example implementation)
 */
export const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(HttpStatus.UNAUTHORIZED).json({
      error: 'Unauthorized',
      message: 'Authentication required',
      timestamp: new Date().toISOString(),
      path: req.path,
      statusCode: HttpStatus.UNAUTHORIZED
    });
    return;
  }

  // Example: Check if user email is admin (customize as needed)
  const adminEmails = [
    'admin@example.com',
    'developer@example.com' // Include dev user for testing
  ];

  if (!adminEmails.includes(req.user.email)) {
    res.status(HttpStatus.FORBIDDEN).json({
      error: 'Forbidden',
      message: 'Administrator access required',
      timestamp: new Date().toISOString(),
      path: req.path,
      statusCode: HttpStatus.FORBIDDEN
    });
    return;
  }

  next();
};

/**
 * Rate limiting middleware (placeholder - implement as needed)
 */
export const rateLimit = (maxRequests: number, windowMs: number) => {
  const requests = new Map<string, { count: number; resetTime: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const clientId = req.user?.id ?? req.ip ?? 'anonymous';
    const now = Date.now();
    
    const userRequests = requests.get(clientId);
    
    if (!userRequests || now > userRequests.resetTime) {
      // Reset window
      requests.set(clientId, {
        count: 1,
        resetTime: now + windowMs
      });
      return next();
    }
    
    if (userRequests.count >= maxRequests) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        error: 'Too Many Requests',
        message: 'Rate limit exceeded',
        timestamp: new Date().toISOString(),
        path: req.path,
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        retryAfter: Math.ceil((userRequests.resetTime - now) / 1000)
      });
      return;
    }
    
    userRequests.count++;
    next();
  };
};

/**
 * Development-only middleware to bypass authentication
 */
export const devBypass = (req: Request, res: Response, next: NextFunction): void => {
  if (process.env.NODE_ENV === 'development' && process.env.SKIP_AUTH === 'true') {
    req.user = {
      id: 'dev-user-123',
      email: 'developer@example.com',
      name: 'Development User',
      verified: true
    };
    console.log('🔓 Development mode: Authentication bypassed');
  }
  next();
};

export default {
  authenticate,
  optionalAuth,
  requireVerifiedEmail,
  requireOrganization,
  requireAdmin,
  rateLimit,
  devBypass
};