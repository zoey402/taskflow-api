import dotenv from 'dotenv';
import { AppConfig, RedisConfig, ElasticsearchConfig, RabbitMQConfig } from '../types';

// Load environment variables
dotenv.config();

/**
 * Validates that required environment variables are present
 */
function validateRequiredEnvVars(): void {
  const required = [
    'GOOGLE_CLIENT_ID',
    'REDIS_HOST',
    'REDIS_PORT'
  ];

  const missing = required.filter(key => !process.env[key]);
  
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}

/**
 * Converts string to number with default fallback
 */
function getEnvNumber(key: string, defaultValue: number): number {
  const value = process.env[key];
  if (!value) return defaultValue;
  
  const parsed = parseInt(value, 10);
  if (isNaN(parsed)) {
    console.warn(`Invalid number for ${key}: ${value}, using default: ${defaultValue}`);
    return defaultValue;
  }
  
  return parsed;
}

/**
 * Gets environment variable with default fallback
 */
function getEnvString(key: string, defaultValue: string): string {
  return process.env[key] ?? defaultValue;
}

/**
 * Gets boolean environment variable
 */
function getEnvBoolean(key: string, defaultValue: boolean): boolean {
  const value = process.env[key];
  if (!value) return defaultValue;
  
  return value.toLowerCase() === 'true';
}

// Validate environment variables
if (process.env.NODE_ENV !== 'test') {
  validateRequiredEnvVars();
}

// Redis configuration
export const redisConfig: RedisConfig = {
  host: getEnvString('REDIS_HOST', 'localhost'),
  port: getEnvNumber('REDIS_PORT', 6379),
  password: process.env.REDIS_PASSWORD ?? undefined,
  db: getEnvNumber('REDIS_DB', 0),
  keyPrefix: getEnvString('REDIS_KEY_PREFIX', 'healthcare_api')
};
// Elasticsearch configuration
export const elasticsearchConfig: ElasticsearchConfig = {
  node: getEnvString('ELASTICSEARCH_URL', 'http://localhost:9200'),
  username: process.env.ELASTICSEARCH_USERNAME,
  password: process.env.ELASTICSEARCH_PASSWORD,
  indexName: getEnvString('ELASTICSEARCH_INDEX', 'indexplan'), // 演示要求的索引名
  maxRetries: getEnvNumber('ELASTICSEARCH_MAX_RETRIES', 3),
  requestTimeout: getEnvNumber('ELASTICSEARCH_TIMEOUT', 30000)
};

// RabbitMQ configuration
export const rabbitmqConfig: RabbitMQConfig = {
  url: getEnvString('RABBITMQ_URL', 'amqp://healthcare:healthcare123@localhost:25672/healthcare_vhost'),
  exchange: getEnvString('RABBITMQ_EXCHANGE', 'healthcare_exchange'),
  queues: {
    indexing: getEnvString('RABBITMQ_QUEUE_INDEXING', 'healthcare_indexing'),
    notifications: getEnvString('RABBITMQ_QUEUE_NOTIFICATIONS', 'healthcare_notifications')
  },
  connectionOptions: {
    heartbeat: getEnvNumber('RABBITMQ_HEARTBEAT', 60),
    reconnectTimeInSeconds: getEnvNumber('RABBITMQ_RECONNECT_TIME', 10)
  }
};

// Application configuration
export const config: AppConfig = {
  port: getEnvNumber('PORT', 3000),
  nodeEnv: getEnvString('NODE_ENV', 'development'),
  
  redis: redisConfig,
  elasticsearch: elasticsearchConfig,
  rabbitmq: rabbitmqConfig,
  
  jwt: {
    algorithm: getEnvString('JWT_ALGORITHM', 'RS256'),
    issuer: getEnvString('JWT_ISSUER', 'https://accounts.google.com'),
    audience: getEnvString('JWT_AUDIENCE', process.env.GOOGLE_CLIENT_ID ?? '')
  },
  
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID ?? '',
    issuer: getEnvString('GOOGLE_ISSUER', 'https://accounts.google.com')
  },
  
  api: {
    basePath: getEnvString('API_BASE_PATH', '/api'),
    corsOrigin: getEnvString('CORS_ORIGIN', '*'),
    requestTimeout: getEnvNumber('REQUEST_TIMEOUT', 30000)
  },
  
  cache: {
    ttl: getEnvNumber('CACHE_TTL', 3600),
    etagEnabled: getEnvBoolean('ETAG_ENABLED', true)
  },
  
  rateLimiting: {
    windowMs: getEnvNumber('RATE_LIMIT_WINDOW_MS', 900000), // 15 minutes
    max: getEnvNumber('RATE_LIMIT_MAX', 100)
  }
};

// Development mode settings
export const isDevelopment = config.nodeEnv === 'development';
export const isProduction = config.nodeEnv === 'production';
export const isTest = config.nodeEnv === 'test';

// Skip authentication in development if specified
export const skipAuth = getEnvBoolean('SKIP_AUTH', false) && isDevelopment;

// Logging configuration
export const logConfig = {
  level: getEnvString('LOG_LEVEL', isDevelopment ? 'debug' : 'info'),
  format: getEnvString('LOG_FORMAT', 'combined')
};

// Security configuration
export const securityConfig = {
  helmetEnabled: getEnvBoolean('HELMET_ENABLED', true),
  compressionEnabled: getEnvBoolean('COMPRESSION_ENABLED', true),
  rateLimitEnabled: !isDevelopment // Disable rate limiting in development
};

// Google JWKS configuration
export const googleJwksUri = 'https://www.googleapis.com/oauth2/v3/certs';

/**
 * Logs the current configuration (without sensitive data)
 */
export function logConfiguration(): void {
  console.log('🔧 Application Configuration:');
  console.log(`   Environment: ${config.nodeEnv}`);
  console.log(`   Port: ${config.port}`);
  console.log(`   Redis: ${redisConfig.host}:${redisConfig.port}/${redisConfig.db}`);
  console.log(`   Elasticsearch: ${elasticsearchConfig.node}`);
  console.log(`   Elasticsearch Index: ${elasticsearchConfig.indexName}`);
  console.log(`   RabbitMQ: Connected to healthcare_vhost`);
  console.log(`   API Base Path: ${config.api.basePath}`);
  console.log(`   CORS Origin: ${config.api.corsOrigin}`);
  console.log(`   Skip Auth: ${skipAuth}`);
  console.log(`   Rate Limiting: ${securityConfig.rateLimitEnabled}`);
  console.log(`   Cache TTL: ${config.cache.ttl}s`);
  console.log(`   ETag Enabled: ${config.cache.etagEnabled}`);
}

export default config;