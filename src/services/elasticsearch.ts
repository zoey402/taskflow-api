import { Client } from '@elastic/elasticsearch';
import { elasticsearchConfig } from '../config';
import { 
  GenericDataObject,
  SearchResponse,
  SearchHit 
} from '../types';

/**
 * Elasticsearch Service for healthcare plans with correct Parent-Child structure
 * Document Structure:
 * plan (508)
 * ├── planCostShares (501) 
 * └── linkedPlanServices (504)
 *     ├── linkedService (502)
 *     └── planserviceCostShares (503)
 * └── linkedPlanServices (507)
 *     ├── linkedService (505) 
 *     └── planserviceCostShares (506)
 */
export class ElasticsearchService {
  private readonly client: Client;
  private readonly indexName: string;

  constructor() {
    this.indexName = elasticsearchConfig.indexName; // 'indexplan'
    
    // Initialize Elasticsearch client
    this.client = new Client({
      node: elasticsearchConfig.node,
      auth: elasticsearchConfig.username && elasticsearchConfig.password ? {
        username: elasticsearchConfig.username,
        password: elasticsearchConfig.password
      } : undefined,
      maxRetries: elasticsearchConfig.maxRetries,
      requestTimeout: elasticsearchConfig.requestTimeout
    });
  }

  /**
   * Initialize service - call this after creating the instance
   */
  async initialize(): Promise<void> {
    await this.initializeIndex();
  }

  /**
   * Initialize index mapping with correct parent-child structure
   */
  private async initializeIndex(): Promise<void> {
    try {
      const indexExists = await this.client.indices.exists({
        index: this.indexName
      });

      if (indexExists) {
        console.log(`🔄 Deleting existing index to create corrected version: ${this.indexName}`);
        await this.client.indices.delete({
          index: this.indexName
        });
      }

      await this.client.indices.create({
        index: this.indexName,
        body: {
          settings: {
            number_of_shards: 1,
            number_of_replicas: 0
          },
          mappings: {
            properties: {
              // Basic fields
              objectId: { 
                type: 'keyword',
                fields: { text: { type: 'text' } }
              },
              objectType: { type: 'keyword' },
              planType: { type: 'keyword' },
              _org: { type: 'keyword' },
              creationDate: { 
                type: 'date', 
                format: 'dd-MM-yyyy||yyyy-MM-dd||strict_date_optional_time||epoch_millis'
              },
              name: { 
                type: 'text',
                fields: { keyword: { type: 'keyword' } }
              },
              copay: { type: 'integer' },
              deductible: { type: 'integer' },
              
              // ✅ Correct parent-child relationship structure
              plan_join: {
                type: 'join',
                relations: {
                  plan: [
                    'linkedPlanServices',        // linkedPlanServices is direct child of plan
                    'planCostShares'     // planCostShares is direct child of plan
                  ],
                  linkedPlanServices: [          // linkedPlanServices is parent to its own children
                    'linkedService',      // linkedService is child of linkedPlanServices
                    'planserviceCostShares'  // planserviceCostShares is child of linkedPlanServices
                  ]
                }
              },
              
              // Additional tracking fields
              indexed_at: { type: 'date' },
              document_type: { type: 'keyword' },
              parent_plan_id: { type: 'keyword' },
              parent_linkedPlanService_id: { type: 'keyword' },
              linkedServiceId: { type: 'keyword' },
              planserviceCostSharesId: { type: 'keyword' }
            }
          }
        }
      });
      
      console.log(`✅ Corrected Elasticsearch index created: ${this.indexName}`);
    } catch (error) {
      console.error('❌ Failed to create corrected index:', error);
      throw error;
    }
  }

  /**
   * Index healthcare plan with correct document structure
   */
  async indexHealthcarePlan(planId: string, planData: GenericDataObject): Promise<void> {
    try {
      console.log(`📝 Indexing healthcare plan: ${planId}`);
      
      const indexTime = new Date().toISOString();
      
      // 1. Index the parent document (plan)
      await this.client.index({
        index: this.indexName,
        id: planId,
        body: {
          objectId: planData.objectId,
          objectType: planData.objectType,
          planType: planData.planType,
          _org: planData._org,
          creationDate: planData.creationDate,
          plan_join: {
            name: 'plan'  // Root document
          },
          indexed_at: indexTime,
          document_type: 'parent_plan'
        }
      });
      
      // 2. Index planCostShares as direct child of plan
      if (planData.planCostShares) {
        await this.client.index({
          index: this.indexName,
          id: planData.planCostShares.objectId,
          routing: planId,
          body: {
            objectId: planData.planCostShares.objectId,
            objectType: planData.planCostShares.objectType,
            deductible: planData.planCostShares.deductible,
            copay: planData.planCostShares.copay,
            _org: planData.planCostShares._org,
            plan_join: {
              name: 'planCostShares',
              parent: planId
            },
            indexed_at: indexTime,
            document_type: 'child_plan_costshare',
            parent_plan_id: planId
          }
        });
      }
      
      // 3. Index linkedPlanServices and their children
      if (planData.linkedPlanServices && Array.isArray(planData.linkedPlanServices)) {
        for (const service of planData.linkedPlanServices) {
          const planServiceId = service.objectId;
          
          // 3a. Index linkedPlanServices as child of plan
          await this.client.index({
            index: this.indexName,
            id: planServiceId,
            routing: planId,  // Use plan routing for all documents
            body: {
              objectId: service.objectId,
              objectType: service.objectType,
              _org: service._org,
              linkedServiceId: service.linkedService?.objectId,
              planserviceCostSharesId: service.planserviceCostShares?.objectId,
              plan_join: {
                name: 'linkedPlanServices',  // Direct child of plan
                parent: planId
              },
              indexed_at: indexTime,
              document_type: 'linked_planervices',
              parent_plan_id: planId
            }
          });
          
          // 3b. Index linkedService as child of linkedPlanServices
          if (service.linkedService) {
            await this.client.index({
              index: this.indexName,
              id: service.linkedService.objectId,
              routing: planId,  // Use plan routing
              body: {
                objectId: service.linkedService.objectId,
                objectType: service.linkedService.objectType,
                name: service.linkedService.name,
                _org: service.linkedService._org,
                plan_join: {
                  name: 'linkedService',
                  parent: planServiceId  // Parent is linkedPlanServices, not plan
                },
                indexed_at: indexTime,
                document_type: 'child_linked_service',
                parent_plan_id: planId,
                parent_planservice_id: planServiceId
              }
            });
          }
          
          // 3c. Index planserviceCostShares as child of planservice
          if (service.planserviceCostShares) {
            await this.client.index({
              index: this.indexName,
              id: service.planserviceCostShares.objectId,
              routing: planId,  // Use plan routing
              body: {
                objectId: service.planserviceCostShares.objectId,
                objectType: service.planserviceCostShares.objectType,
                deductible: service.planserviceCostShares.deductible,
                copay: service.planserviceCostShares.copay,
                _org: service.planserviceCostShares._org,
                plan_join: {
                  name: 'planserviceCostShares',
                  parent: planServiceId  // Parent is linkedPlanServices, not plan
                },
                indexed_at: indexTime,
                document_type: 'child_planservice_costshares',
                parent_plan_id: planId,
                parent_planservice_id: planServiceId
              }
            });
          }
        }
      }
      
      // Force refresh
      await this.client.indices.refresh({
        index: this.indexName
      });
      
      console.log(`✅ Healthcare plan indexed successfully: ${planId}`);
    } catch (error) {
      console.error(`❌ Failed to index healthcare plan ${planId}:`, error);
      throw error;
    }
  }

  /**
   * Update plan index when plan is patched
   */
async updatePlanIndex(planId: string, updatedData: GenericDataObject, patchInfo?: {
    path?: string;
    operation?: string; 
    }): Promise<void> {
    try {
        console.log(`🔄 Incremental update for plan: ${planId}`);
        await this.indexHealthcarePlan(planId, updatedData);
        
        console.log(`✅ Incremental update completed for plan: ${planId}`);
        
    } catch (error) {
        console.error(`❌ Failed to update plan index ${planId}:`, error);
        throw error;
    }
    }

  /**
   * Delete all child documents for a plan
   */
  private async deleteAllChildDocuments(planId: string): Promise<void> {
    try {
      await this.client.deleteByQuery({
        index: this.indexName,
        body: {
          query: {
            bool: {
              should: [
                {
                  has_parent: {
                    parent_type: 'plan',
                    query: {
                      term: { _id: planId }
                    }
                  }
                },
                {
                  term: {
                    parent_plan_id: planId
                  }
                }
              ]
            }
          }
        }
      });
    } catch (error) {
      console.warn(`⚠️  Failed to delete child documents for plan ${planId}:`, error);
    }
  }

  /**
   * Cascade delete from index
   */
  async cascadeDeleteFromIndex(planId: string): Promise<void> {
    try {
      console.log(`🗑️  Cascade deleting from index: ${planId}`);
      
      // Delete all child documents first
      await this.deleteAllChildDocuments(planId);
      
      // Wait for deletion to propagate
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Delete the parent plan document
      try {
        await this.client.delete({
          index: this.indexName,
          id: planId
        });
      } catch (error: any) {
        if (error.statusCode !== 404) {
          throw error;
        }
        console.warn(`⚠️  Plan document ${planId} not found during deletion (may already be deleted)`);
      }
      
      // Force refresh
      await this.client.indices.refresh({
        index: this.indexName
      });
      
      console.log(`✅ Cascade delete completed for plan: ${planId}`);
    } catch (error) {
      console.error(`❌ Failed to cascade delete plan ${planId}:`, error);
      throw error;
    }
  }

  /**
   * Search for healthcare plans and related documents
   */
  async searchHealthcarePlans(query: any): Promise<SearchResponse> {
    try {
      const response = await this.client.search({
        index: this.indexName,
        body: query
      });

      return {
        hits: response.hits?.hits?.map((hit: any): SearchHit => ({
          _id: hit._id,
          _source: hit._source,
          _score: hit._score,
          _routing: hit._routing
        })) || [],
        total: typeof response.hits?.total === 'object' 
          ? response.hits.total.value 
          : response.hits?.total || 0,
        took: response.took || 0
      };
    } catch (error) {
      console.error('❌ Search failed:', error);
      throw error;
    }
  }

  /**
   * Get index statistics
   */
  async getIndexStats(): Promise<any> {
    try {
      const [health, stats] = await Promise.all([
        this.client.cluster.health({ index: this.indexName }),
        this.client.indices.stats({ index: this.indexName })
      ]);

      return {
        status: health.status,
        documents: stats.indices?.[this.indexName]?.total?.docs?.count || 0,
        size_bytes: stats.indices?.[this.indexName]?.total?.store?.size_in_bytes || 0,
        shards: {
          total: health.active_shards,
          primaries: health.active_primary_shards,
          replicas: health.active_shards - health.active_primary_shards
        },
        last_checked: new Date().toISOString()
      };
    } catch (error) {
      console.error('❌ Failed to get index stats:', error);
      throw error;
    }
  }

  /**
   * Debug method: List all documents in index
   */
  async debugListAllDocuments(): Promise<any> {
    try {
      console.log('🔧 Debug: Listing all documents in index');
      
      const response = await this.client.search({
        index: this.indexName,
        body: {
          query: { match_all: {} },
          size: 100,
          sort: [
            { indexed_at: { order: 'desc' } }
          ]
        }
      });
      
      const allDocs = response.hits?.hits || [];
      
      const parentDocs = allDocs.filter((hit: any) => 
        hit._source.plan_join?.name === 'plan'
      );
      
      const linkedPlanServicesDocs = allDocs.filter((hit: any) => 
        hit._source.plan_join?.name === 'linkedPlanServices'
      );
      
      const serviceDocs = allDocs.filter((hit: any) => 
        hit._source.plan_join?.name === 'linkedService'
      );
      
      const planServiceCostShareDocs = allDocs.filter((hit: any) => 
        hit._source.plan_join?.name === 'planserviceCostShares'
      );
      
      const planCostShareDocs = allDocs.filter((hit: any) => 
        hit._source.plan_join?.name === 'planCostShares'
      );
      
      return {
        total_documents: response.hits?.total || 0,
        parent_documents: {
          count: parentDocs.length,
          documents: parentDocs.map((doc: any) => ({
            id: doc._id,
            type: doc._source.document_type,
            objectId: doc._source.objectId,
            planType: doc._source.planType,
            indexed_at: doc._source.indexed_at
          }))
        },
        linked_plan_services_documents: {
          count: linkedPlanServicesDocs.length,
          documents: linkedPlanServicesDocs.map((doc: any) => ({
            id: doc._id,
            objectType: doc._source.objectType,
            parent_id: doc._source.parent_plan_id,
            routing: doc._routing
          }))
        },
        service_documents: {
          count: serviceDocs.length,
          documents: serviceDocs.map((doc: any) => ({
            id: doc._id,
            objectType: doc._source.objectType,
            name: doc._source.name,
            parent_planservice_id: doc._source.parent_planservice_id,
            routing: doc._routing
          }))
        },
        planservice_costshare_documents: {
          count: planServiceCostShareDocs.length,
          documents: planServiceCostShareDocs.map((doc: any) => ({
            id: doc._id,
            objectType: doc._source.objectType,
            copay: doc._source.copay,
            deductible: doc._source.deductible,
            parent_planservice_id: doc._source.parent_planservice_id,
            routing: doc._routing
          }))
        },
        planCostShare_documents: {
          count: planCostShareDocs.length,
          documents: planCostShareDocs.map((doc: any) => ({
            id: doc._id,
            objectType: doc._source.objectType,
            copay: doc._source.copay,
            deductible: doc._source.deductible,
            parent_id: doc._source.parent_plan_id,
            routing: doc._routing
          }))
        },
        search_took_ms: response.took
      };
    } catch (error) {
      console.error('❌ Debug listing failed:', error);
      throw error;
    }
  }

  /**
   * Get cluster health information
   */
  async getClusterHealth(): Promise<any> {
    try {
      // Fix: Don't specify specific index, get entire cluster health status
      const response = await this.client.cluster.health({
        timeout: '10s'
      });
      
      return {
        cluster_name: response.cluster_name,
        status: response.status,
        timed_out: response.timed_out,
        number_of_nodes: response.number_of_nodes,
        number_of_data_nodes: response.number_of_data_nodes,
        active_primary_shards: response.active_primary_shards,
        active_shards: response.active_shards,
        relocating_shards: response.relocating_shards,
        initializing_shards: response.initializing_shards,
        unassigned_shards: response.unassigned_shards,
        delayed_unassigned_shards: response.delayed_unassigned_shards,
        number_of_pending_tasks: response.number_of_pending_tasks,
        number_of_in_flight_fetch: response.number_of_in_flight_fetch,
        task_max_waiting_in_queue_millis: response.task_max_waiting_in_queue_millis,
        active_shards_percent_as_number: response.active_shards_percent_as_number
      };
    } catch (error) {
      console.error('❌ Failed to get cluster health:', error);
      return {
        status: 'unknown',
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Check if Elasticsearch service is healthy
   */
  async isHealthy(): Promise<boolean> {
    try {
      const health = await this.getClusterHealth();
      return health.status === 'green' || health.status === 'yellow';
    } catch (error) {
      return false;
    }
  }

  /**
   * Get basic cluster info
   */
  async getClusterInfo(): Promise<any> {
    try {
      const info = await this.client.info();
      return {
        name: info.name,
        cluster_name: info.cluster_name,
        cluster_uuid: info.cluster_uuid,
        version: info.version,
        tagline: info.tagline
      };
    } catch (error) {
      console.error('❌ Failed to get cluster info:', error);
      return {
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }
}

// Export singleton instance
export const elasticsearchService = new ElasticsearchService();

export default elasticsearchService;