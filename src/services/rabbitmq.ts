import * as amqp from 'amqplib';
import { rabbitmqConfig } from '../config';
import { elasticsearchService } from './elasticsearch';
import { GenericDataObject, QueueJob } from '../types';

/**
 * RabbitMQ Service for healthcare plan indexing - Simplified for Demo
 */
export class RabbitMQService {
  private connection: amqp.ChannelModel | null = null;
  private channel: amqp.Channel | null = null;
  private readonly exchangeName: string;
  private readonly indexingQueue: string;
  private isConsuming = false;

  constructor() {
    this.exchangeName = rabbitmqConfig.exchange;
    this.indexingQueue = rabbitmqConfig.queues.indexing;
  }

  /**
   * Initialize RabbitMQ connection and setup exchange/queues
   */
  async initialize(): Promise<void> {
    try {
      console.log('🐰 Connecting to RabbitMQ...');
      
      // Create connection
      this.connection = await amqp.connect(rabbitmqConfig.url, {
        heartbeat: rabbitmqConfig.connectionOptions.heartbeat
      });

      // Handle connection events
      this.connection.on('error', (err) => {
        console.error('❌ RabbitMQ connection error:', err);
        this.handleConnectionError();
      });

      this.connection.on('close', () => {
        console.warn('⚠️  RabbitMQ connection closed, attempting to reconnect...');
        this.handleConnectionClose();
      });

      // Create channel
      this.channel = await this.connection.createChannel();
      
      // Setup exchange and queue (only indexing)
      await this.setupExchangeAndQueue();
      
      console.log('✅ RabbitMQ initialized successfully');
    } catch (error) {
      console.error('❌ Failed to initialize RabbitMQ:', error);
      throw error;
    }
  }

  /**
   * Setup exchange and indexing queue only
   */
  private async setupExchangeAndQueue(): Promise<void> {
    if (!this.channel) {
      throw new Error('RabbitMQ channel not initialized');
    }

    try {
      // Create exchange (topic type for flexible routing)
      await this.channel.assertExchange(this.exchangeName, 'topic', {
        durable: true
      });

      // Create ONLY the indexing queue for Elasticsearch operations
      await this.channel.assertQueue(this.indexingQueue, {
        durable: true,
        arguments: {
          'x-message-ttl': 300000, // 5 minutes TTL
          'x-max-retries': 3
        }
      });

      // Bind queue to exchange with routing keys
      await this.channel.bindQueue(
        this.indexingQueue,
        this.exchangeName,
        'healthcare.plan.*'
      );

      console.log('✅ RabbitMQ exchange and indexing queue setup completed');
    } catch (error) {
      console.error('❌ Failed to setup exchange and queue:', error);
      throw error;
    }
  }

  /**
   * Get job type based on operation
   */
  private getJobType(operation: 'create' | 'update' | 'delete'): QueueJob['type'] {
    switch (operation) {
      case 'create':
        return 'index_plan';
      case 'update':
        return 'update_index';
      case 'delete':
        return 'delete_index';
      default:
        throw new Error(`Unknown operation: ${operation}`);
    }
  }

  /**
   * Publish indexing job to queue (NO notifications to avoid overview spam)
   * triggered on POST/PATCH/DELETE operations
   */
  async publishIndexJob(
    planId: string,
    planData: GenericDataObject,
    operation: 'create' | 'update' | 'delete',
    priority: number = 5
  ): Promise<void> {
    if (!this.channel) {
      throw new Error('RabbitMQ channel not initialized');
    }

    try {
      const job: QueueJob = {
        id: `${operation}_${planId}_${Date.now()}`,
        type: this.getJobType(operation),
        data: {
          planId,
          planData,
          operation,
          timestamp: new Date().toISOString()
        },
        priority,
        attempts: 0,
        maxAttempts: 3,
        createdAt: new Date().toISOString()
      };

      const routingKey = `healthcare.plan.${operation}`;
      
      // Publish message with persistence
      const published = this.channel.publish(
        this.exchangeName,
        routingKey,
        Buffer.from(JSON.stringify(job)),
        {
          persistent: true,
          priority,
          messageId: job.id,
          timestamp: Date.now(),
          headers: {
            operation,
            planId,
            retryCount: 0
          }
        }
      );

      if (published) {
        console.log(`📤 Published ${operation} job for plan ${planId} (priority: ${priority})`);
      } else {
        throw new Error('Failed to publish message to exchange');
      }
    } catch (error) {
      console.error(`❌ Failed to publish ${operation} job for plan ${planId}:`, error);
      throw error;
    }
  }

  /**
   * Start consuming indexing jobs
   * Process queue messages in background
   */
  async startIndexingConsumer(): Promise<void> {
    if (!this.channel || this.isConsuming) {
      return;
    }

    try {
      // Set prefetch to process one message at a time
      await this.channel.prefetch(1);

      console.log('🚀 Starting indexing consumer...');
      
      this.isConsuming = true;
      
      await this.channel.consume(
        this.indexingQueue,
        async (msg: amqp.Message | null) => {
          if (!msg) {
            return;
          }

          await this.processIndexingJob(msg);
        },
        {
          noAck: false // Manual acknowledgment for reliability
        }
      );

      console.log('✅ Indexing consumer started successfully');
    } catch (error) {
      console.error('❌ Failed to start indexing consumer:', error);
      this.isConsuming = false;
      throw error;
    }
  }

  /**
   * Process individual indexing job
   * Actual Elasticsearch index operations
   */
  private async processIndexingJob(msg: amqp.Message): Promise<void> {
    if (!this.channel) {
      return;
    }

    try {
      const job: QueueJob = JSON.parse(msg.content.toString());
      const { planId, planData, operation } = job.data;

      console.log(`🔄 Processing ${operation} job for plan ${planId}`);

      // Process based on operation type
      switch (job.type) {
        case 'index_plan':
          await elasticsearchService.indexHealthcarePlan(planId, planData);
          break;

        case 'update_index':
          await elasticsearchService.updatePlanIndex(planId, planData);
          break;

        case 'delete_index':
          await elasticsearchService.cascadeDeleteFromIndex(planId);
          break;

        default:
          throw new Error(`Unknown job type: ${job.type}`);
      }

      // Acknowledge successful processing
      this.channel.ack(msg);
      
      console.log(`✅ Successfully processed ${operation} job for plan ${planId}`);

    } catch (error) {
      console.error('❌ Failed to process indexing job:', error);
      
      // Handle retry logic
      await this.handleJobFailure(msg, error);
    }
  }

  /**
   * Handle job failure with retry logic
   */
  private async handleJobFailure(msg: amqp.Message, error: any): Promise<void> {
    if (!this.channel) {
      return;
    }

    try {
      const retryCount = (msg.properties.headers?.retryCount || 0) + 1;
      const maxRetries = 3;

      if (retryCount <= maxRetries) {
        console.log(`🔄 Retrying job (attempt ${retryCount}/${maxRetries})`);
        
        // Requeue with updated retry count
        const job: QueueJob = JSON.parse(msg.content.toString());
        job.attempts = retryCount;
        
        const published = this.channel.publish(
          this.exchangeName,
          msg.fields.routingKey,
          Buffer.from(JSON.stringify(job)),
          {
            ...msg.properties,
            headers: {
              ...msg.properties.headers,
              retryCount
            }
          }
        );
        
        if (!published) {
          throw new Error('Failed to republish message');
        }

        this.channel.ack(msg);
      } else {
        console.error(`❌ Job failed after ${maxRetries} attempts`);
        this.channel.nack(msg, false, false); // Don't requeue
      }
    } catch (retryError) {
      console.error('❌ Failed to handle job failure:', retryError);
      this.channel.nack(msg, false, false);
    }
  }

  /**
   * Get queue statistics for admin interface
   */
  async getQueueStats(): Promise<any> {
    if (!this.channel) {
      throw new Error('RabbitMQ channel not initialized');
    }

    try {
      const indexingQueue = await this.channel.checkQueue(this.indexingQueue);

      return {
        indexing: {
          name: this.indexingQueue,
          messageCount: indexingQueue.messageCount,
          consumerCount: indexingQueue.consumerCount
        },
        exchange: this.exchangeName,
        isConsuming: this.isConsuming,
        connection: {
          connected: !!this.connection,
          url: rabbitmqConfig.url.replace(/\/\/.*@/, '//***:***@') // Hide credentials
        }
      };
    } catch (error) {
      console.error('❌ Failed to get queue stats:', error);
      throw error;
    }
  }

  /**
   * Purge all messages from indexing queue (admin operation)
   */
  async purgeIndexingQueue(): Promise<{ purgedCount: number }> {
    if (!this.channel) {
      throw new Error('RabbitMQ channel not initialized');
    }

    try {
      const result = await this.channel.purgeQueue(this.indexingQueue);
      console.log(`🧹 Purged ${result.messageCount} messages from indexing queue`);
      
      return { purgedCount: result.messageCount };
    } catch (error) {
      console.error('❌ Failed to purge indexing queue:', error);
      throw error;
    }
  }

  /**
   * Handle connection errors
   */
  private handleConnectionError(): void {
    console.error('❌ RabbitMQ connection error occurred');
    this.isConsuming = false;
    
    // Attempt reconnection after delay
    setTimeout(() => {
      this.reconnect();
    }, rabbitmqConfig.connectionOptions.reconnectTimeInSeconds * 1000);
  }

  /**
   * Handle connection close
   */
  private handleConnectionClose(): void {
    this.isConsuming = false;
    this.connection = null;
    this.channel = null;
    
    // Attempt reconnection
    setTimeout(() => {
      this.reconnect();
    }, rabbitmqConfig.connectionOptions.reconnectTimeInSeconds * 1000);
  }

  /**
   * Reconnect to RabbitMQ
   */
  private async reconnect(): Promise<void> {
    try {
      console.log('🔄 Attempting to reconnect to RabbitMQ...');
      await this.initialize();
      
      if (this.isConsuming) {
        await this.startIndexingConsumer();
      }
      
      console.log('✅ RabbitMQ reconnected successfully');
    } catch (error) {
      console.error('❌ Failed to reconnect to RabbitMQ:', error);
      
      // Retry after delay
      setTimeout(() => {
        this.reconnect();
      }, rabbitmqConfig.connectionOptions.reconnectTimeInSeconds * 1000);
    }
  }

  /**
   * Close connection gracefully
   */
  async close(): Promise<void> {
    try {
      this.isConsuming = false;
      
      if (this.channel) {
        await this.channel.close();
        this.channel = null;
      }
      
      if (this.connection) {
        await this.connection.close();
        this.connection = null;
      }
      
      console.log('✅ RabbitMQ connection closed gracefully');
    } catch (error) {
      console.error('❌ Error closing RabbitMQ connection:', error);
    }
  }

  /**
   * Check if service is healthy
   */
  isHealthy(): boolean {
    try {
      return !!(
        this.connection && 
        this.channel && 
        this.connection.connection && 
        !(this.connection.connection as any).destroyed
      );
    } catch (error) {
      console.warn('⚠️  Error checking RabbitMQ health:', error);
      return false;
    }
  }
}

// Export singleton instance
export const rabbitmqService = new RabbitMQService();

// Initialize the service
rabbitmqService.initialize().catch(error => {
  console.error('❌ Failed to initialize RabbitMQ service:', error);
});

export default rabbitmqService;