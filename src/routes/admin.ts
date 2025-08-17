import { Router, Request, Response } from 'express';
import { redisService } from '../services/redis';
import { authService } from '../services/auth';
import { schemaValidator } from '../utils/validator';
import { requireAdmin, authenticate } from '../middleware/auth';
import { asyncHandler, ValidationError, NotFoundError } from '../middleware/error';
import { formatBytes, sanitizeForLogging } from '../utils';
import { HttpStatus } from '../types';
import { config, isDevelopment } from '../config';

const router = Router();

// All admin routes require authentication and admin privileges
router.use(authenticate);
router.use(requireAdmin);

/**
 * GET /admin/info - Get API and system information
 */
router.get('/info', asyncHandler(async (req: Request, res: Response) => {
  const info = {
    api: {
      name: 'Healthcare Plan API',
      version: '1.0.0',
      environment: config.nodeEnv,
      baseUrl: `${req.protocol}://${req.get('host')}${config.api.basePath}`,
      documentation: `${req.protocol}://${req.get('host')}/docs`
    },
    features: [
      'RESTful CRUD operations',
      'JSON Schema validation',
      'Google OAuth2 JWT authentication',
      'Redis key-value storage',
      'HTTP caching with ETag',
      'Conditional requests (If-Match, If-None-Match)',
      'JSON Patch & Merge Patch support',
      'Rate limiting',
      'Comprehensive error handling'
    ],
    endpoints: {
      'POST /api/plans': 'Create a healthcare plan',
      'GET /api/plans/{id}': 'Get a healthcare plan',
      'PUT /api/plans/{id}': 'Update a healthcare plan',
      'PATCH /api/plans/{id}': 'Partially update a healthcare plan',
      'DELETE /api/plans/{id}': 'Delete a healthcare plan',
      'GET /api/plans': 'List all healthcare plans'
    },
    authentication: {
      enabled: authService.isAuthEnabled(),
      type: 'Bearer JWT (Google OAuth2)',
      algorithm: 'RS256'
    },
    cache: {
      enabled: config.cache.etagEnabled,
      ttl: config.cache.ttl,
      type: 'ETag-based conditional requests'
    }
  };

  res.status(HttpStatus.OK).json(info);
}));

/**
 * GET /admin/redis/info - Get Redis connection and server information
 */
router.get('/redis/info', asyncHandler(async (req: Request, res: Response) => {
  const redisInfo = await redisService.getRedisInfo();
  
  const response = {
    connection: redisInfo.connection,
    config: {
      host: config.redis.host,
      port: config.redis.port,
      db: config.redis.db,
      keyPrefix: config.redis.keyPrefix
    },
    stats: {
      keyspace: redisInfo.keyspace,
      memory: redisInfo.memory
    }
  };

  res.status(HttpStatus.OK).json(response);
}));

/**
 * GET /admin/redis/keys - List Redis keys with optional pattern
 */
router.get('/redis/keys', asyncHandler(async (req: Request, res: Response) => {
  const { pattern, limit } = req.query;
  const searchPattern = (pattern as string) ?? `${config.redis.keyPrefix}:*`;
  const maxLimit = 1000; // Safety limit
  
  const allKeys = await redisService.getAllKeys(searchPattern);
  
  // Apply limit if specified
  const limitNum = limit ? Math.min(parseInt(limit as string, 10), maxLimit) : maxLimit;
  const keys = allKeys.slice(0, limitNum);
  
  const response = {
    pattern: searchPattern,
    total: allKeys.length,
    returned: keys.length,
    limit: limitNum,
    keys: keys.map(key => ({
      key,
      type: key.split(':')[2] || 'unknown', // Extract type from key pattern
      id: key.split(':')[3] || 'unknown'     // Extract ID from key pattern
    }))
  };

  res.status(HttpStatus.OK).json(response);
}));

/**
 * GET /admin/redis/key/:key - Get value of a specific Redis key
 */
router.get('/redis/key/:key(*)', asyncHandler(async (req: Request, res: Response) => {
  const { key } = req.params;
  
  if (!key) {
    throw new ValidationError('Redis key is required');
  }

  // Security check: only allow keys with our prefix (in production)
  if (!isDevelopment && !key.startsWith(config.redis.keyPrefix)) {
    throw new ValidationError(`Access denied: Key must start with ${config.redis.keyPrefix}`);
  }

  try {
    // Use Redis client directly for raw key access
    const value = await redisService['client'].get(key);
    
    if (value === null) {
      throw new NotFoundError('Redis key', key);
    }

    let parsedValue;
    try {
      parsedValue = JSON.parse(value);
    } catch {
      parsedValue = value; // Return as string if not JSON
    }

    const response = {
      key,
      type: typeof parsedValue,
      size: formatBytes(Buffer.byteLength(value, 'utf8')),
      value: sanitizeForLogging(parsedValue)
    };

    res.status(HttpStatus.OK).json(response);
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) {
      throw error;
    }
    throw new Error(`Failed to get Redis key: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}));

/**
 * DELETE /admin/redis/key/:key - Delete a specific Redis key
 */
router.delete('/redis/key/:key(*)', asyncHandler(async (req: Request, res: Response) => {
  const { key } = req.params;
  
  if (!key) {
    throw new ValidationError('Redis key is required');
  }

  // Security check: only allow keys with our prefix
  if (!key.startsWith(config.redis.keyPrefix)) {
    throw new ValidationError(`Access denied: Key must start with ${config.redis.keyPrefix}`);
  }

  try {
    const result = await redisService['client'].del(key);
    
    if (result === 0) {
      throw new NotFoundError('Redis key', key);
    }

    console.log(`🗑️  Redis key deleted: ${key} by ${req.user?.email}`);

    res.status(HttpStatus.NO_CONTENT).end();
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) {
      throw error;
    }
    throw new Error(`Failed to delete Redis key: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}));

/**
 * GET /admin/plans - Get all healthcare plans with metadata
 */
router.get('/plans', asyncHandler(async (req: Request, res: Response) => {
  const result = await redisService.list('plans');
  
  const response = {
    total: result.total,
    plans: result.resources.map(resource => ({
      id: resource.id,
      objectId: resource.data.objectId,
      planType: resource.data.planType,
      organization: resource.data._org,
      metadata: {
        etag: resource.metadata.etag,
        createdAt: resource.metadata.createdAt,
        lastModified: resource.metadata.lastModified,
        version: resource.metadata.version,
        size: formatBytes(resource.metadata.size)
      }
    }))
  };

  res.status(HttpStatus.OK).json(response);
}));

/**
 * GET /admin/schemas - Get information about loaded JSON schemas
 */
router.get('/schemas', asyncHandler(async (req: Request, res: Response) => {
  const stats = schemaValidator.getStats();
  
  const response = {
    schemaValidator: {
      totalSchemas: stats.totalSchemas,
      loadedSchemas: stats.loadedSchemas,
      ajvVersion: stats.ajvVersion
    },
    availableSchemas: stats.loadedSchemas.map(name => ({
      name,
      endpoint: `/admin/schemas/${name}`
    }))
  };

  res.status(HttpStatus.OK).json(response);
}));

/**
 * POST /admin/schemas/reload - Reload all JSON schemas
 */
router.post('/schemas/reload', asyncHandler(async (req: Request, res: Response) => {
  // Create a new validator instance to reload schemas
  const { SchemaValidator } = await import('../utils/validator');
  const newValidator = new SchemaValidator();
  
  const stats = newValidator.getStats();
  
  console.log(`🔄 Schemas reloaded by ${req.user?.email}: ${stats.totalSchemas} schemas loaded`);

  const response = {
    message: 'Schemas reloaded successfully',
    totalSchemas: stats.totalSchemas,
    loadedSchemas: stats.loadedSchemas
  };

  res.status(HttpStatus.OK).json(response);
}));

/**
 * DELETE /admin/cache/clear - Clear all application cache
 */
router.delete('/cache/clear', asyncHandler(async (req: Request, res: Response) => {
  // Clear Redis data (be careful in production!)
  if (isDevelopment) {
    await redisService.clear();
    console.log(`🧹 All cache cleared by ${req.user?.email}`);
    
    res.status(HttpStatus.OK).json({
      message: 'All cache cleared successfully (development mode)'
    });
  } else {
    throw new ValidationError('Cache clearing is only allowed in development mode');
  }
}));

/**
 * GET /admin/auth/status - Get authentication system status
 */
router.get('/auth/status', asyncHandler(async (req: Request, res: Response) => {
  const cacheStats = authService.getCacheStats();
  
  const response = {
    authEnabled: authService.isAuthEnabled(),
    currentUser: req.user,
    jwt: {
      issuer: config.jwt.issuer,
      audience: config.jwt.audience,
      algorithm: config.jwt.algorithm
    },
    google: {
      clientId: config.google.clientId,
      issuer: config.google.issuer
    },
    cache: {
      cachedKeys: cacheStats.cachedKeys,
      jwksUri: cacheStats.jwksUri
    }
  };

  res.status(HttpStatus.OK).json(response);
}));

/**
 * POST /admin/auth/clear-cache - Clear JWT verification cache
 */
router.post('/auth/clear-cache', asyncHandler(async (req: Request, res: Response) => {
  authService.clearCache();
  
  console.log(`🧹 JWT cache cleared by ${req.user?.email}`);

  res.status(HttpStatus.OK).json({
    message: 'JWT verification cache cleared successfully'
  });
}));

/**
 * GET /admin/health - Health check endpoint
 */
router.get('/health', asyncHandler(async (req: Request, res: Response) => {
  const startTime = Date.now();
  
  // Test Redis connectivity
  let redisStatus = 'healthy';
  let redisResponseTime = 0;
  let redisError: string | undefined;
  try {
    const redisStart = Date.now();
    await redisService['client'].ping();
    redisResponseTime = Date.now() - redisStart;
  } catch (error) {
    redisStatus = 'unhealthy';
    redisError = error instanceof Error ? error.message : 'Unknown Redis error';
    console.error('❌ Redis health check failed:', redisError);
  }
  
  // Test schema validator
  const schemaStatus = schemaValidator.hasSchema('healthcare-plan') ? 'healthy' : 'unhealthy';
  
  const totalResponseTime = Date.now() - startTime;
  const isHealthy = redisStatus === 'healthy' && schemaStatus === 'healthy';
  
  const response = {
    status: isHealthy ? 'healthy' : 'unhealthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: '1.0.0',
    environment: config.nodeEnv,
    checks: {
      redis: {
        status: redisStatus,
        responseTime: `${redisResponseTime}ms`
      },
      schemas: {
        status: schemaStatus,
        loaded: schemaValidator.getLoadedSchemas().length
      },
      auth: {
        status: authService.isAuthEnabled() ? 'enabled' : 'disabled'
      }
    },
    responseTime: `${totalResponseTime}ms`
  };

  const statusCode = isHealthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE;
  res.status(statusCode).json(response);
}));

export default router;