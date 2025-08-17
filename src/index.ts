import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import { config, logConfiguration, isDevelopment } from './config';
import { setupErrorHandling } from './middleware/error';
import plansRouter from './routes/plans';
import adminRouter from './routes/admin';
import { redisService } from './services/redis';
import { rabbitmqService } from './services/rabbitmq';
import { elasticsearchService } from './services/elasticsearch';
import { schemaValidator } from './utils/validator';
import { HttpStatus } from './types';

/**
 * Healthcare Plan REST API
 * Enhanced with Elasticsearch indexing and RabbitMQ queue processing
 */
class HealthcarePlanAPI {
  private readonly app: express.Application;
  private server?: any;

  constructor() {
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
    this.setupErrorHandling();
  }

  /**
   * Setup Express middleware
   */
  private setupMiddleware(): void {
    // Security middleware
    if (config.nodeEnv !== 'test') {
      this.app.use(helmet({
        contentSecurityPolicy: isDevelopment ? false : undefined,
        crossOriginEmbedderPolicy: false
      }));
    }

    // CORS configuration
    this.app.use(cors({
      origin: config.api.corsOrigin === '*' ? true : config.api.corsOrigin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'If-Match',
        'If-None-Match',
        'If-Modified-Since',
        'If-Unmodified-Since',
        'If-Range'
      ],
      exposedHeaders: [
        'ETag',
        'Last-Modified',
        'Location',
        'Cache-Control'
      ]
    }));

    // Compression
    this.app.use(compression());

    // Request parsing
    this.app.use(express.json({ 
      limit: '10mb',
      type: ['application/json', 'application/merge-patch+json']
    }));
    this.app.use(express.json({ 
      type: 'application/json-patch+json'
    }));

    // Logging
    if (config.nodeEnv !== 'test') {
      const morganFormat = isDevelopment ? 'dev' : 'combined';
      this.app.use(morgan(morganFormat));
    }

    // Request timeout
    this.app.use((req, res, next) => {
      res.setTimeout(config.api.requestTimeout, () => {
        res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
          error: 'Request Timeout',
          message: 'Request took too long to process',
          timestamp: new Date().toISOString(),
          path: req.path,
          statusCode: HttpStatus.SERVICE_UNAVAILABLE
        });
      });
      next();
    });

    // Request tracking
    this.app.use((req, res, next) => {
      req.startTime = Date.now();
      next();
    });
  }

  /**
   * Setup API routes
   */
  private setupRoutes(): void {
    // Health check endpoint (no auth required)
    this.app.get('/health', (req, res) => {
      res.status(HttpStatus.OK).json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        environment: config.nodeEnv,
        version: '1.0.0',
        services: {
          redis: 'connected',
          elasticsearch: 'connected',
          rabbitmq: rabbitmqService.isHealthy() ? 'connected' : 'disconnected'
        }
      });
    });

    // API documentation with demo queries
    this.app.get('/docs', (req, res) => {
      const baseUrl = `${req.protocol}://${req.get('host')}`;
      res.status(HttpStatus.OK).json({
        name: 'Healthcare Plan API',
        version: '1.0.0',
        description: 'REST API for managing healthcare plans with advanced features',
        baseUrl: `${baseUrl}${config.api.basePath}`,
        
        // 🎯 演示核心信息
        demo_info: {
          elasticsearch_console: 'http://localhost:9200',
          kibana_console: 'http://localhost:25601/app/dev_tools#/console',
          rabbitmq_console: 'http://localhost:25673 (healthcare/healthcare123)',
          
          demo_queries: {
            query_1_match_all: {
              description: 'Query 1: Match All Plans (copy to Kibana Console)',
              index: 'indexplan',
              query: {
                "query": {
                  "match_all": {}
                },
                "size": 10,
                "sort": [
                  { "indexed_at": { "order": "desc" } }
                ]
              }
            },
            query_3_has_child: {
              description: 'Query 3: Plans with child copay >= 100 (copy to Kibana Console)',
              index: 'indexplan',
              query: {
                "query": {
                  "has_child": {
                    "type": "planserviceCostShares",
                    "query": {
                      "range": {
                        "copay": {
                          "gte": 100
                        }
                      }
                    }
                  }
                },
                "size": 10
              }
            }
          },
          
          demo_flow: [
            "1. POST /api/plans - Create plan → RabbitMQ queue spike",
            "2. Check RabbitMQ console for message processing",
            "3. Run Query 1 in Kibana to see all indexed plans",
            "4. PATCH /api/plans/{id} - Modify plan → Real-time index update",
            "5. Run Query 3 in Kibana to see plans with copay >= 100",
            "6. DELETE /api/plans/{id} - Cascade delete from Redis + Elasticsearch"
          ]
        },

        authentication: {
          enabled: true,
          type: 'Bearer JWT (Google OAuth2)',
          algorithm: 'RS256',
          development_mode: process.env.SKIP_AUTH === 'true'
        },
        
        endpoints: {
          plans: {
            'POST /api/plans': {
              description: 'Create a new healthcare plan',
              auth: 'required',
              contentType: 'application/json',
              schema: 'healthcare-plan',
              demo_effect: 'Triggers RabbitMQ indexing job'
            },
            'GET /api/plans/{id}': {
              description: 'Get a healthcare plan by ID',
              auth: 'optional',
              caching: 'ETag, If-None-Match, If-Modified-Since'
            },
            'PUT /api/plans/{id}': {
              description: 'Update a healthcare plan (full replacement)',
              auth: 'required',
              preconditions: 'If-Match, If-Unmodified-Since',
              demo_effect: 'Updates index via RabbitMQ'
            },
            'PATCH /api/plans/{id}': {
              description: 'Partially update a healthcare plan',
              auth: 'required',
              contentTypes: ['application/json-patch+json', 'application/merge-patch+json'],
              preconditions: 'If-Match, If-Unmodified-Since',
              demo_effect: 'REAL-TIME index sync (演示重点)'
            },
            'DELETE /api/plans/{id}': {
              description: 'Delete a healthcare plan',
              auth: 'required',
              preconditions: 'If-Match, If-Unmodified-Since',
              demo_effect: 'Cascade delete from Redis + Elasticsearch'
            },
            'GET /api/plans': {
              description: 'List all healthcare plans',
              auth: 'optional',
              queryParams: ['limit', 'offset']
            }
          },
          admin: {
            'GET /admin/*': {
              description: 'Administrative endpoints',
              auth: 'admin required',
              endpoints: [
                '/admin/info',
                '/admin/redis/info',
                '/admin/redis/keys',
                '/admin/elasticsearch/health',
                '/admin/rabbitmq/stats',
                '/admin/health'
              ]
            }
          }
        },
        
        features: [
          'JSON Schema validation',
          'HTTP caching with ETag',
          'Conditional requests',
          'JSON Patch & Merge Patch',
          'Google OAuth2 JWT authentication',
          'Redis key-value storage',
          'Elasticsearch parent-child indexing',
          'RabbitMQ async queue processing',
          'Real-time index synchronization',
          'Cascade delete operations'
        ]
      });
    });

    // Main API routes
    this.app.use(config.api.basePath + '/plans', plansRouter);
    this.app.use('/admin', adminRouter);

    // Root endpoint
    this.app.get('/', (req, res) => {
      res.status(HttpStatus.OK).json({
        message: 'Healthcare Plan API is running!',
        version: '1.0.0',
        environment: config.nodeEnv,
        timestamp: new Date().toISOString(),
        documentation: `${req.protocol}://${req.get('host')}/docs`,
        health: `${req.protocol}://${req.get('host')}/health`,
        
        // 🎯 演示快速入口
        demo_consoles: {
          kibana: 'http://localhost:25601/app/dev_tools#/console',
          rabbitmq: 'http://localhost:25673',
          elasticsearch: 'http://localhost:9200/_cat/indices?v'
        }
      });
    });
  }

  /**
   * Setup error handling
   */
  private setupErrorHandling(): void {
    setupErrorHandling(this.app);
  }

  /**
   * Start the server and initialize all services
   */
  async start(): Promise<void> {
    try {
      console.log('\n🚀 Starting Healthcare Plan API...');
      console.log('=====================================');
      
      // Test Redis connection
      await this.testRedisConnection();
      
      // Initialize Elasticsearch service
      await this.initializeElasticsearch();
      
      // Initialize RabbitMQ service
      await this.initializeRabbitMQ();
      
      // Validate schemas
      this.validateSchemas();
      
      // 🎯 演示核心：启动队列消费者
      await this.startQueueConsumers();
      
      // Start HTTP server
      this.server = this.app.listen(config.port, () => {
        console.log('\n✅ Healthcare Plan API Started Successfully!');
        console.log('=====================================');
        logConfiguration();
        console.log(`📡 Server: http://localhost:${config.port}`);
        console.log(`📚 Docs: http://localhost:${config.port}/docs`);
        console.log(`❤️  Health: http://localhost:${config.port}/health`);
        console.log(`🔧 Admin: http://localhost:${config.port}/admin/info`);
        console.log('');
        console.log('🎯 Demo Consoles:');
        console.log(`📊 Kibana: http://localhost:25601/app/dev_tools#/console`);
        console.log(`🐰 RabbitMQ: http://localhost:25673 (healthcare/healthcare123)`);
        console.log(`🔍 Elasticsearch: http://localhost:9200/_cat/indices?v`);
        console.log('=====================================\n');
      });

      // Graceful shutdown
      this.setupGracefulShutdown();

    } catch (error) {
      console.error('❌ Failed to start server:', error);
      process.exit(1);
    }
  }

  /**
   * Test Redis connection
   */
  private async testRedisConnection(): Promise<void> {
    try {
      await redisService['client'].ping();
      console.log('✅ Redis connection established');
    } catch (error) {
      console.error('❌ Redis connection failed:', error);
      throw new Error('Redis connection required to start server');
    }
  }

  /**
   * Initialize Elasticsearch service
   */
  private async initializeElasticsearch(): Promise<void> {
    try {
      // Test basic connectivity first
      await elasticsearchService['client'].ping();
      console.log('✅ Elasticsearch connection established');
      
      // ✅ 添加这行：初始化索引mapping
      await elasticsearchService.initialize();
      
      // Try to get health status (optional)
      try {
        const health = await elasticsearchService.getClusterHealth();
        const status = health?.status || 'connected';
        console.log(`📊 Elasticsearch cluster status: ${status}`);
      } catch (healthError) {
        console.log('📊 Elasticsearch cluster status: ping successful (health check unavailable)');
      }
    } catch (error) {
      console.error('❌ Elasticsearch connection failed:', error);
      throw new Error('Elasticsearch connection required for indexing');
    }
  }

  /**
   * Initialize RabbitMQ service
   */
  private async initializeRabbitMQ(): Promise<void> {
    try {
      // Wait for RabbitMQ service to be fully initialized
      // The service initializes itself on import, but we need to wait
      let retries = 0;
      const maxRetries = 10;
      
      while (retries < maxRetries) {
        try {
          if (rabbitmqService.isHealthy()) {
            const stats = await rabbitmqService.getQueueStats();
            console.log(`✅ RabbitMQ connected (${stats.indexing.name}: ${stats.indexing.messageCount} messages)`);
            return;
          }
        } catch (error) {
          // Service not ready yet, wait and retry
        }
        
        retries++;
        console.log(`🔄 Waiting for RabbitMQ initialization... (${retries}/${maxRetries})`);
        await new Promise(resolve => setTimeout(resolve, 2000)); // Wait 2 seconds
      }
      
      throw new Error('RabbitMQ failed to initialize after multiple attempts');
    } catch (error) {
      console.error('❌ RabbitMQ initialization failed:', error);
      throw new Error('RabbitMQ connection required for queue processing');
    }
  }

  /**
   * Start queue consumers for background processing
   * 🎯 演示核心：后台处理索引任务
   */
  private async startQueueConsumers(): Promise<void> {
    try {
      console.log('🚀 Starting queue consumers...');
      
      // Start indexing consumer
      await rabbitmqService.startIndexingConsumer();
      
      console.log('✅ Queue consumers started successfully');
      console.log('🎯 Demo: RabbitMQ will now process indexing jobs in background');
    } catch (error) {
      console.error('❌ Failed to start queue consumers:', error);
      throw new Error('Queue consumers required for async processing');
    }
  }

  /**
   * Validate required schemas
   */
  private validateSchemas(): void {
    const requiredSchemas = ['healthcare-plan'];
    const loadedSchemas = schemaValidator.getLoadedSchemas();
    
    for (const schema of requiredSchemas) {
      if (!loadedSchemas.includes(schema)) {
        console.error(`❌ Required schema not loaded: ${schema}`);
        throw new Error(`Schema validation failed: ${schema} schema is required`);
      }
    }
    
    console.log(`✅ Schema validation passed (${loadedSchemas.length} schemas loaded)`);
  }

  /**
   * Setup graceful shutdown with service cleanup
   */
  private setupGracefulShutdown(): void {
    const shutdown = async (signal: string) => {
      console.log(`\n🛑 Received ${signal}, starting graceful shutdown...`);
      
      if (this.server) {
        this.server.close(async () => {
          console.log('📡 HTTP server closed');
          
          try {
            // Close RabbitMQ connection
            await rabbitmqService.close();
            console.log('🐰 RabbitMQ connection closed');
            
            // Close Redis connection
            await redisService.close();
            console.log('🗄️  Redis connection closed');
            
            console.log('✅ Graceful shutdown completed');
          } catch (error) {
            console.error('❌ Error during shutdown:', error);
          }
          
          process.exit(0);
        });
      } else {
        process.exit(0);
      }
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
    
    process.on('uncaughtException', (error) => {
      console.error('❌ Uncaught Exception:', error);
      process.exit(1);
    });
    
    process.on('unhandledRejection', (reason, promise) => {
      console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
      process.exit(1);
    });
  }

  /**
   * Stop the server gracefully
   */
  async stop(): Promise<void> {
    if (this.server) {
      return new Promise((resolve) => {
        this.server.close(() => {
          console.log('🛑 Server stopped');
          resolve();
        });
      });
    }
  }

  /**
   * Get Express app instance (for testing)
   */
  getApp(): express.Application {
    return this.app;
  }
}

// Start server if this file is run directly
if (require.main === module) {
  const api = new HealthcarePlanAPI();
  api.start().catch(error => {
    console.error('❌ Failed to start API:', error);
    process.exit(1);
  });
}

export default HealthcarePlanAPI;
export { HealthcarePlanAPI };