import { Router, Request, Response } from 'express';
import { applyPatch, Operation } from 'fast-json-patch';
import { redisService } from '../services/redis';
import { rabbitmqService } from '../services/rabbitmq';
import { schemaValidator } from '../utils/validator';
import { authenticate, optionalAuth } from '../middleware/auth';
import { 
  asyncHandler,
  NotFoundError, 
  ValidationError, 
  PreconditionFailedError 
} from '../middleware/error';
import {
  generateETag,
  parseConditionalHeaders,
  isResourceModified,
  checkPreconditions,
  createResponseHeaders,
  setResponseHeaders
} from '../utils';
import { 
  HttpStatus, 
  CreateResourceResponse, 
  GenericDataObject,
  PatchOperation
} from '../types';
import { config } from '../config';

const router = Router();
const RESOURCE_TYPE = 'plans';

/**
 * POST /api/plans - Create a new healthcare plan
 */
router.post('/', authenticate, asyncHandler(async (req: Request, res: Response) => {
  const startTime = Date.now();
  
  // Validate request body
  if (!req.body || typeof req.body !== 'object') {
    throw new ValidationError('Request body must be a valid JSON object');
  }

  // JSON Schema validation
  const validationResult = schemaValidator.validate('healthcare-plan', req.body);
  if (!validationResult.valid) {
    throw new ValidationError('Schema validation failed', validationResult.errors);
  }

  // Extract custom ID if provided
  const customId = req.body.objectId;
  
  // Create resource in Redis
  const resource = await redisService.create(RESOURCE_TYPE, req.body, customId);
  
  // Publish to queue for asynchronous indexing
  try {
    await rabbitmqService.publishIndexJob(
      resource.id, 
      req.body, 
      'create',
      8 // High priority for new plans
    );
    console.log(`📤 Queued indexing job for new plan: ${resource.id}`);
  } catch (queueError) {
    console.warn('⚠️  Failed to queue indexing job:', queueError);
    // Don't fail the request - indexing can be retried
  }
  
  // Create response
  const response: CreateResourceResponse = {
    id: resource.id,
    etag: resource.metadata.etag,
    createdAt: resource.metadata.createdAt,
    message: 'Healthcare plan created successfully and queued for indexing'
  };

  // Set response headers
  const headers = createResponseHeaders(
    resource.metadata.etag,
    resource.metadata.lastModified,
    `max-age=${config.cache.ttl}`
  );
  headers.location = `/api/plans/${resource.id}`;
  setResponseHeaders(res, headers);

  // Log operation
  console.log(`✅ Plan created: ${resource.id} by ${req.user?.email} (${Date.now() - startTime}ms)`);

  res.status(HttpStatus.CREATED).json(response);
}));

/**
 * GET /api/plans/:id - Get a healthcare plan by ID
 */
router.get('/:id', optionalAuth, asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const startTime = Date.now();

  // Get resource from Redis
  const resource = await redisService.get(RESOURCE_TYPE, id);
  if (!resource) {
    throw new NotFoundError('Healthcare plan', id);
  }

  // Parse conditional headers
  const conditionalHeaders = parseConditionalHeaders(req);
  
  // Check if resource is modified
  if (!isResourceModified(conditionalHeaders, resource.metadata.etag, resource.metadata.lastModified)) {
    // Resource not modified - return 304
    const headers = createResponseHeaders(
      resource.metadata.etag,
      resource.metadata.lastModified,
      `max-age=${config.cache.ttl}`
    );
    setResponseHeaders(res, headers);
    
    console.log(`⏭️  Plan not modified: ${id} (${Date.now() - startTime}ms)`);
    res.status(HttpStatus.NOT_MODIFIED).end();
    return;
  }

  // Set response headers
  const headers = createResponseHeaders(
    resource.metadata.etag,
    resource.metadata.lastModified,
    `max-age=${config.cache.ttl}`
  );
  setResponseHeaders(res, headers);

  // Log operation
  console.log(`✅ Plan retrieved: ${id} by ${req.user?.email ?? 'anonymous'} (${Date.now() - startTime}ms)`);

  res.status(HttpStatus.OK).json(resource.data);
}));

/**
 * PUT /api/plans/:id - Update a healthcare plan (full replacement)
 */
router.put('/:id', authenticate, asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const startTime = Date.now();

  // Validate request body
  if (!req.body || typeof req.body !== 'object') {
    throw new ValidationError('Request body must be a valid JSON object');
  }

  // JSON Schema validation
  const validationResult = schemaValidator.validate('healthcare-plan', req.body);
  if (!validationResult.valid) {
    throw new ValidationError('Schema validation failed', validationResult.errors);
  }

  // Get current resource for precondition checking
  const currentResource = await redisService.get(RESOURCE_TYPE, id);
  if (!currentResource) {
    throw new NotFoundError('Healthcare plan', id);
  }

  // Parse conditional headers and check preconditions
  const conditionalHeaders = parseConditionalHeaders(req);
  const preconditionResult = checkPreconditions(
    conditionalHeaders,
    currentResource.metadata.etag,
    currentResource.metadata.lastModified
  );

  if (!preconditionResult.success) {
    throw new PreconditionFailedError(preconditionResult.reason ?? 'Precondition failed');
  }

  // Update resource
  const expectedETag = conditionalHeaders['if-match'];
  const updatedResource = await redisService.update(RESOURCE_TYPE, id, req.body, expectedETag);

  // PUT operation sends update message to queue
  try {
    await rabbitmqService.publishIndexJob(
      id, 
      req.body, 
      'update',
      7 // High priority for updates
    );
    console.log(`📤 Queued index update job for plan: ${id}`);
  } catch (queueError) {
    console.warn('⚠️  Failed to queue index update job:', queueError);
  }

  // Set response headers
  const headers = createResponseHeaders(
    updatedResource.metadata.etag,
    updatedResource.metadata.lastModified,
    `max-age=${config.cache.ttl}`
  );
  setResponseHeaders(res, headers);

  // Log operation
  console.log(`✅ Plan updated: ${id} by ${req.user?.email} (${Date.now() - startTime}ms)`);

  res.status(HttpStatus.OK).json(updatedResource.data);
}));

/**
 * PATCH /api/plans/:id - Partial update of a healthcare plan
 * performs real-time sync to Elasticsearch index
 */
router.patch('/:id', authenticate, asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const startTime = Date.now();
  const contentType = req.get('Content-Type') ?? '';

  // Get current resource
  const currentResource = await redisService.get(RESOURCE_TYPE, id);
  if (!currentResource) {
    throw new NotFoundError('Healthcare plan', id);
  }

  // Parse conditional headers and check preconditions
  const conditionalHeaders = parseConditionalHeaders(req);
  const preconditionResult = checkPreconditions(
    conditionalHeaders,
    currentResource.metadata.etag,
    currentResource.metadata.lastModified
  );

  if (!preconditionResult.success) {
    throw new PreconditionFailedError(preconditionResult.reason ?? 'Precondition failed');
  }

  let patchedData: GenericDataObject;
  let patchInfo: { path?: string; operation?: string; value?: any } = {};

  const cleanCurrentData = removeMetadataFields(currentResource.data);

  if (contentType.includes('application/json-patch+json')) {
    // RFC 6902 JSON Patch
    const patchResult = await applyJsonPatch(cleanCurrentData, req.body);
    patchedData = patchResult.data;
    patchInfo = patchResult.patchInfo;
  } else if (contentType.includes('application/merge-patch+json') || contentType.includes('application/json')) {
    // RFC 7396 JSON Merge Patch (default)
    const mergeResult = await applyMergePatch(cleanCurrentData, req.body);
    patchedData = mergeResult.data;
    patchInfo = mergeResult.patchInfo;
  } else {
    throw new ValidationError('Unsupported Content-Type for PATCH. Use application/json-patch+json or application/merge-patch+json');
  }

  const cleanPatchedData = removeMetadataFields(patchedData);

  // Validate patched data against schema
  const validationResult = schemaValidator.validate('healthcare-plan', cleanPatchedData);
  if (!validationResult.valid) {
    throw new ValidationError('Patched data fails schema validation', validationResult.errors);
  }

  // Update resource in Redis
  const expectedETag = conditionalHeaders['if-match'];
  const updatedResource = await redisService.update(RESOURCE_TYPE, id, cleanPatchedData, expectedETag);

  // Real-time index sync for PATCH operations
  try {
    // High priority immediate update for PATCH demo
    await rabbitmqService.publishIndexJob(
      id, 
      cleanPatchedData, 
      'update',
      9 // Highest priority for PATCH operations
    );
    
    console.log(`🎯 PATCH Demo: Queued immediate index update for plan: ${id}`);
    console.log(`🔍 PATCH Info: ${JSON.stringify(patchInfo)}`);
  } catch (queueError) {
    console.warn('⚠️  Failed to queue PATCH index update:', queueError);
  }

  // Set response headers
  const headers = createResponseHeaders(
    updatedResource.metadata.etag,
    updatedResource.metadata.lastModified,
    `max-age=${config.cache.ttl}`
  );
  setResponseHeaders(res, headers);

  // Log operation with patch details for demo
  const patchType = contentType.includes('json-patch+json') ? 'JSON Patch' : 'Merge Patch';
  console.log(`✅ Plan patched (${patchType}): ${id} by ${req.user?.email} (${Date.now() - startTime}ms)`);
  console.log(`📋 Patch details: ${JSON.stringify(patchInfo, null, 2)}`);

  // Add patch metadata to response for demo visibility
  const responseData = {
    ...updatedResource.data,
    _patch_metadata: {
      patchType,
      patchInfo,
      appliedAt: new Date().toISOString(),
      queuedForIndexing: true
    }
  };

  res.status(HttpStatus.OK).json(responseData);
}));

/**
 * Helper function: recursively remove all _metadata fields
 */
function removeMetadataFields(obj: any): any {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  
  if (Array.isArray(obj)) {
    return obj.map(item => removeMetadataFields(item));
  }
  
  const cleaned: any = {};
  for (const [key, value] of Object.entries(obj)) {
    // skip metadata fields
    if (key === '_metadata') {
      continue;
    }
    cleaned[key] = removeMetadataFields(value);
  }
  
  return cleaned;
}

/**
 * DELETE /api/plans/:id - Delete a healthcare plan
 * Cascading delete (Redis + Elasticsearch)
 */
router.delete('/:id', authenticate, asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const startTime = Date.now();

  // Get current resource for precondition checking
  const currentResource = await redisService.get(RESOURCE_TYPE, id);
  if (!currentResource) {
    throw new NotFoundError('Healthcare plan', id);
  }

  // Parse conditional headers and check preconditions
  const conditionalHeaders = parseConditionalHeaders(req);
  const preconditionResult = checkPreconditions(
    conditionalHeaders,
    currentResource.metadata.etag,
    currentResource.metadata.lastModified
  );

  if (!preconditionResult.success) {
    throw new PreconditionFailedError(preconditionResult.reason ?? 'Precondition failed');
  }

  // Delete resource from Redis
  const expectedETag = conditionalHeaders['if-match'];
  const deleted = await redisService.delete(RESOURCE_TYPE, id, expectedETag);

  if (!deleted) {
    throw new NotFoundError('Healthcare plan', id);
  }

  // Cascading delete - delete from index
  try {
    await rabbitmqService.publishIndexJob(
      id, 
      currentResource.data, 
      'delete',
      10 // Highest priority for deletions
    );
    console.log(`🗑️  Queued cascade delete job for plan: ${id}`);
  } catch (queueError) {
    console.warn('⚠️  Failed to queue delete job:', queueError);
  }

  // Log operation
  console.log(`✅ Plan deleted: ${id} by ${req.user?.email} (${Date.now() - startTime}ms)`);
  console.log(`🎯 DELETE Demo: Cascade deletion queued for Redis + Elasticsearch`);

  res.status(HttpStatus.NO_CONTENT).end();
}));

/**
 * GET /api/plans - List all healthcare plans
 */
router.get('/', optionalAuth, asyncHandler(async (req: Request, res: Response) => {
  const startTime = Date.now();
  
  // Parse query parameters
  const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
  const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined;

  // Validate query parameters
  if (limit !== undefined && (isNaN(limit) || limit <= 0)) {
    throw new ValidationError('Limit must be a positive integer');
  }
  if (offset !== undefined && (isNaN(offset) || offset < 0)) {
    throw new ValidationError('Offset must be a non-negative integer');
  }

  // Get resources from Redis
  const result = await redisService.list(RESOURCE_TYPE, limit, offset);

  // Create response with indexing status info for demo
  const response = {
    data: result.resources.map(resource => ({
      id: resource.id,
      ...resource.data,
      _metadata: {
        etag: resource.metadata.etag,
        createdAt: resource.metadata.createdAt,
        lastModified: resource.metadata.lastModified,
        version: resource.metadata.version,
        indexed: true, // Assume indexed via queue
        indexingQueue: 'healthcare_indexing'
      }
    })),
    pagination: {
      total: result.total,
      limit: limit ?? result.total,
      offset: offset ?? 0,
      hasMore: result.hasMore
    },
    _demo_info: {
      message: "Use /api/search endpoints to query indexed data",
      elasticsearch_queries: [
        "GET /api/search/match-all - Query 1: Match All Plans",
        "GET /api/search/has-child-copay/100 - Query 3: Plans with child copay >= 100"
      ],
      queue_info: "Check RabbitMQ console at localhost:25673 for indexing activity"
    }
  };

  // Set cache headers
  const etag = generateETag(response);
  res.set('ETag', etag);
  res.set('Cache-Control', 'private, max-age=60'); // Shorter cache for lists

  // Log operation
  console.log(`✅ Plans listed: ${result.total} total, ${result.resources.length} returned by ${req.user?.email ?? 'anonymous'} (${Date.now() - startTime}ms)`);

  res.status(HttpStatus.OK).json(response);
}));

/**
 * Apply RFC 6902 JSON Patch operations
 * Enhanced with patch info tracking for demo
 */
async function applyJsonPatch(
  original: GenericDataObject, 
  patches: PatchOperation[]
): Promise<{ data: GenericDataObject; patchInfo: any }> {
  if (!Array.isArray(patches)) {
    throw new ValidationError('JSON Patch must be an array of operations');
  }

  try {
    // Convert our PatchOperation type to fast-json-patch Operation type
    const operations: Operation[] = patches.map(patch => {
      const operation: any = {
        op: patch.op,
        path: patch.path
      };

      // Add properties based on operation type
      if (patch.op === 'add' || patch.op === 'replace' || patch.op === 'test') {
        operation.value = patch.value;
      }
      
      if (patch.op === 'move' || patch.op === 'copy') {
        operation.from = patch.from;
      }

      return operation as Operation;
    });

    // Apply patches and validate operations
    const result = applyPatch(original, operations, true);
    
    if (result.some(r => r.test === false)) {
      throw new ValidationError('JSON Patch test operation failed');
    }

    const patchInfo = {
      operations: patches,
      appliedOperations: result.length,
      paths: patches.map(p => p.path),
      type: 'JSON Patch (RFC 6902)'
    };

    return { 
      data: result[0]?.test !== false ? result[0] : original,
      patchInfo
    };
  } catch (error) {
    if (error instanceof ValidationError) {
      throw error;
    }
    throw new ValidationError(`JSON Patch operation failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Apply RFC 7396 JSON Merge Patch
 * Enhanced with patch info tracking for demo
 */
async function applyMergePatch(
  original: GenericDataObject, 
  patch: GenericDataObject
): Promise<{ data: GenericDataObject; patchInfo: any }> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new ValidationError('Merge patch must be a JSON object');
  }

  // Track changes for demo
  const changedPaths: string[] = [];
  const addedPaths: string[] = [];
  const removedPaths: string[] = [];

  // Simple merge patch implementation with change tracking
  function mergePatch(target: any, patch: any, currentPath: string = ''): any {
    if (patch === null) {
      return null;
    }
    
    if (typeof patch !== 'object' || Array.isArray(patch)) {
      if (currentPath) {
        if (target !== patch) {
          changedPaths.push(currentPath);
        }
      }
      return patch;
    }
    
    if (typeof target !== 'object' || Array.isArray(target) || target === null) {
      target = {};
    }
    
    const result = { ...target };
    
    for (const [key, value] of Object.entries(patch)) {
      const newPath = currentPath ? `${currentPath}.${key}` : key;
      
      if (value === null) {
        delete result[key];
        removedPaths.push(newPath);
      } else if (typeof value === 'object' && !Array.isArray(value)) {
        result[key] = mergePatch(result[key], value, newPath);
      } else {
        if (!(key in result)) {
          addedPaths.push(newPath);
        } else if (result[key] !== value) {
          changedPaths.push(newPath);
        }
        result[key] = value;
      }
    }
    
    return result;
  }

  const data = mergePatch(original, patch);
  
  const patchInfo = {
    patch,
    changedPaths,
    addedPaths,
    removedPaths,
    totalChanges: changedPaths.length + addedPaths.length + removedPaths.length,
    type: 'JSON Merge Patch (RFC 7396)'
  };

  return { data, patchInfo };
}

export default router;