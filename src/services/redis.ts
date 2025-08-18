import Redis, { RedisOptions } from 'ioredis';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config';
import { 
  StoredResource, 
  ResourceMetadata, 
  GenericDataObject
} from '../types';

/**
 * Redis service with flattened parent-child storage
 */
export class RedisService {
  private readonly client: Redis;
  private readonly keyPrefix: string;

  constructor() {
    const redisOptions: RedisOptions = {
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      db: config.redis.db,
      maxRetriesPerRequest: 3,
      lazyConnect: true
    };

    this.client = new Redis(redisOptions);
    this.keyPrefix = config.redis.keyPrefix;

    // Event handlers
    this.client.on('connect', () => {
      console.log('Redis connected successfully');
    });

    this.client.on('error', (error) => {
      console.error('Redis connection error:', error);
    });

    this.client.on('close', () => {
      console.log('Redis connection closed');
    });
  }

  /**
   * Generate Redis key for a specific object
   */
  private getObjectKey(objectType: string, objectId: string): string {
    return `${objectType}:${objectId}`;
  }

  /**
   * 🎯 Generate ETag key
   */
  private getETagKey(planId: string): string {
    return `eTag:plan:${planId}`;
  }

  /**
   * Generate ETag for resource
   */
  private generateETag(data: GenericDataObject, metadata: ResourceMetadata): string {
    const content = JSON.stringify({ data, metadata: { ...metadata, etag: undefined } });
    const crypto = require('crypto');
    const hash = crypto.createHash('md5').update(content).digest('hex');
    return `"${hash}"`;
  }

  /**
   * Flatten healthcare plan into individual objects
   * Break down complex objects into separate storage units
   */
  private flattenHealthcarePlan(planData: GenericDataObject): Map<string, GenericDataObject> {
    const flattenedObjects = new Map<string, GenericDataObject>();

    // 1. Store the main plan
    const planObject = {
      objectId: planData.objectId,
      objectType: planData.objectType,
      planType: planData.planType,
      _org: planData._org,
      creationDate: planData.creationDate,
      // Add references to child objects
      planCostSharesId: planData.planCostShares?.objectId,
      linkedPlanServiceIds: planData.linkedPlanServices?.map((s: any) => s.objectId) || []
    };
    flattenedObjects.set(`plan:${planData.objectId}`, planObject);

    // 2. Store planCostShares
    if (planData.planCostShares) {
      const costShares = {
        ...planData.planCostShares,
        parentPlanId: planData.objectId // Reference to parent
      };
      flattenedObjects.set(`planCostShares:${planData.planCostShares.objectId}`, costShares);
    }

    // 3. Store linkedPlanServices
    if (planData.linkedPlanServices && Array.isArray(planData.linkedPlanServices)) {
      planData.linkedPlanServices.forEach((planService: any) => {
        // Store plan service with new key name
        const planServiceObj = {
          objectId: planService.objectId,
          objectType: planService.objectType,
          _org: planService._org,
          parentPlanId: planData.objectId,
          linkedServiceId: planService.linkedService?.objectId,
          planserviceCostSharesId: planService.planserviceCostShares?.objectId
        };
        flattenedObjects.set(`linkedPlanServices:${planService.objectId}`, planServiceObj);

        // Store linked service
        if (planService.linkedService) {
          const service = {
            ...planService.linkedService,
            parentPlanServiceId: planService.objectId
          };
          flattenedObjects.set(`service:${planService.linkedService.objectId}`, service);
        }

        // Store plan service cost shares
        if (planService.planserviceCostShares) {
          const serviceCostShares = {
            ...planService.planserviceCostShares,
            parentPlanServiceId: planService.objectId,
            parentPlanId: planData.objectId
          };
          flattenedObjects.set(`planserviceCostShares:${planService.planserviceCostShares.objectId}`, serviceCostShares);
        }
      });
    }

    return flattenedObjects;
  }

  /**
   * Reconstruct healthcare plan from flattened objects s
   */
  private async reconstructHealthcarePlan(planId: string): Promise<GenericDataObject | null> {
    try {
      // Get the main plan object
      const planKey = `plan:${planId}`;
      const planData = await this.client.get(planKey);
      if (!planData) {
        return null;
      }

      const plan = JSON.parse(planData);

      if (plan.planCostSharesId) {
        const costSharesKey = `planCostShares:${plan.planCostSharesId}`;
        const costSharesData = await this.client.get(costSharesKey);
        if (costSharesData) {
          const costShares = JSON.parse(costSharesData);
          delete costShares.parentPlanId; // Remove internal reference
          plan.planCostShares = costShares;
        }
      }

      if (plan.linkedPlanServiceIds && plan.linkedPlanServiceIds.length > 0) {
        const linkedPlanServices = [];

        for (const serviceId of plan.linkedPlanServiceIds) {
          const serviceKey = `linkedPlanServices:${serviceId}`;
          const serviceData = await this.client.get(serviceKey);
          
          if (serviceData) {
            const planService = JSON.parse(serviceData);
            
            // Get linked service
            if (planService.linkedServiceId) {
              const linkedServiceKey = `service:${planService.linkedServiceId}`;
              const linkedServiceData = await this.client.get(linkedServiceKey);
              if (linkedServiceData) {
                const linkedService = JSON.parse(linkedServiceData);
                delete linkedService.parentPlanServiceId;
                planService.linkedService = linkedService;
              }
            }

            // Get plan service cost shares
            if (planService.planserviceCostSharesId) {
              const costSharesKey = `planserviceCostShares:${planService.planserviceCostSharesId}`;
              const costSharesData = await this.client.get(costSharesKey);
              if (costSharesData) {
                const costShares = JSON.parse(costSharesData);
                delete costShares.parentPlanServiceId;
                delete costShares.parentPlanId;
                planService.planserviceCostShares = costShares;
              }
            }

            // Clean up internal references
            delete planService.parentPlanId;
            delete planService.linkedServiceId;
            delete planService.planserviceCostSharesId;

            linkedPlanServices.push(planService);
          }
        }

        plan.linkedPlanServices = linkedPlanServices;
      }

      // Clean up internal references
      delete plan.planCostSharesId;
      delete plan.linkedPlanServiceIds;

      return plan;
    } catch (error) {
      console.error(`Error reconstructing plan ${planId}:`, error);
      return null;
    }
  }

  /**
   * Create a new resource with flattened storage
   */
  async create(
    resourceType: string, 
    data: GenericDataObject, 
    customId?: string
  ): Promise<StoredResource> {
    const id = customId ?? uuidv4();
    
    // Check if resource already exists
    const exists = await this.client.exists(`plan:${id}`);
    if (exists) {
      throw new Error(`Resource with ID ${id} already exists`);
    }

    const now = new Date().toISOString();
    const metadata: ResourceMetadata = {
      etag: '',
      createdAt: now,
      lastModified: now,
      version: 1,
      resourceType,
      size: JSON.stringify(data).length
    };

    // Generate ETag
    metadata.etag = this.generateETag(data, metadata);

    // Flatten the healthcare plan into individual objects
    const flattenedObjects = this.flattenHealthcarePlan(data);

    // Store each object separately
    const multi = this.client.multi();
    
    for (const [key, obj] of flattenedObjects) {
      const objectWithMetadata = {
        ...obj,
        _metadata: metadata
      };
      multi.set(key, JSON.stringify(objectWithMetadata));
      multi.expire(key, config.cache.ttl);
    }

    const etagKey = this.getETagKey(id);
    multi.set(etagKey, metadata.etag);
    multi.expire(etagKey, config.cache.ttl);

    const results = await multi.exec();
    if (!results?.every(([err]) => err === null)) {
      throw new Error('Failed to create resource in Redis');
    }

    const resource: StoredResource = { id, data, metadata };
    return resource;
  }

  /**
   * Get a resource by ID (reconstruct from flattened objects)
   */
  async get(resourceType: string, id: string): Promise<StoredResource | null> {
    try {
      const data = await this.reconstructHealthcarePlan(id);
      if (!data) {
        return null;
      }

      // Get metadata from the main plan object
      const planKey = `plan:${id}`;
      const planData = await this.client.get(planKey);
      if (!planData) {
        return null;
      }

      const planObject = JSON.parse(planData);
      const metadata = planObject._metadata;

      return { id, data, metadata };
    } catch (error) {
      console.error(`Error getting resource ${id}:`, error);
      return null;
    }
  }

  /**
   * Update a resource (re-flatten and store)
   */
  async update(
    resourceType: string, 
    id: string, 
    newData: GenericDataObject, 
    expectedETag?: string
  ): Promise<StoredResource> {
    // Get current resource
    const current = await this.get(resourceType, id);
    if (!current) {
      throw new Error(`Resource with ID ${id} not found`);
    }

    // Check ETag if provided
    if (expectedETag && current.metadata.etag !== expectedETag) {
      throw new Error(`Resource modified by another request. Expected ETag: ${expectedETag}, Current ETag: ${current.metadata.etag}`);
    }

    // Delete all existing flattened objects
    await this.deleteFlattenedObjects(id);

    const now = new Date().toISOString();
    const metadata: ResourceMetadata = {
      ...current.metadata,
      lastModified: now,
      version: current.metadata.version + 1,
      size: JSON.stringify(newData).length
    };

    // Generate new ETag
    metadata.etag = this.generateETag(newData, metadata);

    // Flatten and store updated objects
    const flattenedObjects = this.flattenHealthcarePlan(newData);
    const multi = this.client.multi();

    for (const [key, obj] of flattenedObjects) {
      const objectWithMetadata = {
        ...obj,
        _metadata: metadata
      };
      multi.set(key, JSON.stringify(objectWithMetadata));
      multi.expire(key, config.cache.ttl);
    }

    const etagKey = this.getETagKey(id);
    multi.set(etagKey, metadata.etag);
    multi.expire(etagKey, config.cache.ttl);

    const results = await multi.exec();
    if (!results?.every(([err]) => err === null)) {
      throw new Error('Failed to update resource in Redis');
    }

    return { id, data: newData, metadata };
  }

  /**
   * Delete all flattened objects for a plan
   */
  private async deleteFlattenedObjects(planId: string): Promise<void> {
    console.log(`🗑️  Starting cascade delete for plan: ${planId}`);
    
    const allKeys = await this.client.keys('*');
    const candidateKeys = allKeys.filter(key => 
      key.includes(planId) || 
      key.startsWith('plan:') || 
      key.startsWith('service:') || 
      key.startsWith('linkedPlanServices:') ||
      key.startsWith('planCostShares:') ||   
      key.startsWith('planserviceCostShares:') || 
      key.startsWith('eTag:')
    );

    const keysToDelete: string[] = [];
    
    // Step 1: Collect all object IDs to be deleted (maintaining hierarchical relationships)
    const planServiceIds = new Set<string>();
    
    for (const key of candidateKeys) {
      try {
        if (key.startsWith('eTag:plan:')) {
          const etagPlanId = key.replace('eTag:plan:', '');
          if (etagPlanId === planId) {
            keysToDelete.push(key);
            console.log(`📋 ETag key: ${key}`);
          }
          continue;
        }

        if (key === `plan:${planId}`) {
          keysToDelete.push(key);
          console.log(`📋 Plan key: ${key}`);
          continue;
        }

        const data = await this.client.get(key);
        if (data) {
          const obj = JSON.parse(data);
          
          // Collect direct child objects (Level 1: direct children of plan)
          if (obj.parentPlanId === planId) {
            keysToDelete.push(key);
            console.log(`📋 Direct child: ${key} (parentPlanId: ${planId})`);
            
            if (obj.objectType === 'planservice') { 
              planServiceIds.add(obj.objectId);
            }
          }
        }
      } catch (error) {
        console.warn(`⚠️  Error processing key ${key}:`, error);
      }
    }

    // Step 2: Collect child objects of planservice (Level 2: grandchild objects)
    console.log(`🔍 Found planservices: [${Array.from(planServiceIds).join(', ')}]`);
    
    for (const key of candidateKeys) {
      try {
        if (keysToDelete.includes(key)) continue;

        const data = await this.client.get(key);
        if (data) {
          const obj = JSON.parse(data);
          
          if (obj.parentPlanServiceId && planServiceIds.has(obj.parentPlanServiceId)) {
            keysToDelete.push(key);
            console.log(`📋 Grandchild: ${key} (parentPlanServiceId: ${obj.parentPlanServiceId})`);
          }
        }
      } catch (error) {
        console.warn(`⚠️  Error processing grandchild key ${key}:`, error);
      }
    }

    // Step 3: Execute deletion
    if (keysToDelete.length > 0) {
      console.log(`🗑️  Deleting ${keysToDelete.length} keys in total`);
      await this.client.del(...keysToDelete);
      console.log(`✅ Cascade delete completed for plan ${planId}`);
    } else {
      console.log(`ℹ️  No keys found to delete for plan ${planId}`);
    }
    
    // Step 4: Verify deletion results
    if (process.env.NODE_ENV === 'development') {
      const remainingKeys = await this.client.keys('*');
      const relatedRemaining = remainingKeys.filter(key => 
        key.includes('502') || key.includes('505') || key.includes(planId)
      );
      if (relatedRemaining.length > 0) {
        console.warn(`⚠️  Remaining related keys: ${relatedRemaining}`);
      } else {
        console.log(`✅ No related keys remaining - delete successful`);
      }
    }
  }

  /**
   * Delete a resource (cascade delete all flattened objects)
   */
  async delete(resourceType: string, id: string, expectedETag?: string): Promise<boolean> {
    const current = await this.get(resourceType, id);
    if (!current) {
      return false;
    }

    // Check ETag if provided
    if (expectedETag && current.metadata.etag !== expectedETag) {
      throw new Error(`Resource modified by another request. Expected ETag: ${expectedETag}, Current ETag: ${current.metadata.etag}`);
    }

    // Delete all flattened objects (including ETag key)
    await this.deleteFlattenedObjects(id);

    return true;
  }

  /**
   * List all resources (reconstruct each one)
   */
  async list(resourceType: string, limit?: number, offset?: number): Promise<{
    resources: StoredResource[];
    total: number;
    hasMore: boolean;
  }> {
    const allPlanKeys = await this.client.keys('plan:*');
    const planIds = allPlanKeys.map(key => key.replace('plan:', ''));
    
    const total = planIds.length;
    const startIndex = offset ?? 0;
    const endIndex = limit ? startIndex + limit : planIds.length;
    const paginatedIds = planIds.slice(startIndex, endIndex);

    const resources: StoredResource[] = [];
    
    for (const id of paginatedIds) {
      const resource = await this.get(resourceType, id);
      if (resource) {
        resources.push(resource);
      }
    }

    return {
      resources,
      total,
      hasMore: endIndex < total
    };
  }

  /**
   * Get all Redis keys (for admin purposes)
   */
  async getAllKeys(pattern?: string): Promise<string[]> {
    const searchPattern = pattern ?? '*';
    return this.client.keys(searchPattern);
  }

  /**
   * Close Redis connection
   */
  async close(): Promise<void> {
    await this.client.quit();
  }

  /**
   * Check if a resource exists
   */
  async exists(resourceType: string, id: string): Promise<boolean> {
    return (await this.client.exists(`plan:${id}`)) === 1;
  }

  /**
   * Get Redis connection and server information
   */
  async getRedisInfo(): Promise<any> {
    const info = await this.client.info();
    const keyspace = await this.client.info('keyspace');
    const memory = await this.client.info('memory');
    
    return {
      connection: this.client.status,
      keyspace,
      memory,
      info
    };
  }

  /**
   * Clear all Redis keys
   */
  async clear(): Promise<void> {
    const keys = await this.getAllKeys();
    if (keys.length > 0) {
      await this.client.del(...keys);
    }
  }

  /**
   * Get ETag for specific plan
   */
  async getPlanETag(planId: string): Promise<string | null> {
    const etagKey = this.getETagKey(planId);
    return await this.client.get(etagKey);
  }

  /**
   * Get all ETag keys
   */
  async getAllETagKeys(): Promise<string[]> {
    return await this.client.keys('eTag:plan:*');
  }
}

// Export singleton instance
export const redisService = new RedisService();

export default redisService;