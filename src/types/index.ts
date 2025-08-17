// Healthcare Plan Types based on JSON Schema
export interface PlanCostShares {
  deductible: number;
  _org: string;
  copay: number;
  objectId: string;
  objectType: string;
}

export interface LinkedService {
  _org: string;
  objectId: string;
  objectType: string;
  name: string;
}

export interface PlanServiceCostShares {
  deductible: number;
  _org: string;
  copay: number;
  objectId: string;
  objectType: string;
}

export interface LinkedPlanService {
  linkedService: LinkedService;
  planserviceCostShares: PlanServiceCostShares;
  _org: string;
  objectId: string;
  objectType: string;
}

export interface HealthcarePlan {
  planCostShares: PlanCostShares;
  linkedPlanServices: LinkedPlanService[];
  _org: string;
  objectId: string;
  objectType: string;
  planType: string;
  creationDate: string;
}

// Generic Data Types for flexible JSON handling
export interface GenericDataObject {
  [key: string]: any;
}

// Storage Types
export interface StoredResource {
  id: string;
  data: GenericDataObject;
  metadata: ResourceMetadata;
}

export interface ResourceMetadata {
  etag: string;
  createdAt: string;
  lastModified: string;
  version: number;
  resourceType: string;
  size: number;
}

// API Request/Response Types
export interface CreateResourceRequest {
  data: GenericDataObject;
  resourceType?: string;
}

export interface CreateResourceResponse {
  id: string;
  etag: string;
  createdAt: string;
  message: string;
}

export interface UpdateResourceRequest {
  data: GenericDataObject;
}

export interface PatchOperation {
  op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test';
  path: string;
  value?: any;
  from?: string;
}

// JWT and Authentication Types
export interface JWTPayload {
  iss: string;
  aud: string;
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  iat: number;
  exp: number;
  azp?: string;
  hd?: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name?: string;
  picture?: string;
  verified: boolean;
}

// HTTP Headers Types
export interface ConditionalHeaders {
  'if-match'?: string;
  'if-none-match'?: string;
  'if-modified-since'?: string;
  'if-unmodified-since'?: string;
  'if-range'?: string;
}

export interface ResponseHeaders {
  etag?: string;
  'last-modified'?: string;
  'cache-control'?: string;
  location?: string;
  'content-type'?: string;
}

// Error Types
export interface APIError {
  error: string;
  message: string;
  details?: any;
  timestamp: string;
  path: string;
  statusCode: number;
}

export interface ValidationError {
  field: string;
  message: string;
  value?: any;
}

// Redis Types
export interface RedisConfig {
  host: string;
  port: number;
  password?: string;
  db: number;
  keyPrefix: string;
}

// Elasticsearch Types
export interface ElasticsearchConfig {
  node: string;
  username?: string;
  password?: string;
  indexName: string;
  maxRetries: number;
  requestTimeout: number;
}

// RabbitMQ Types
export interface RabbitMQConfig {
  url: string;
  exchange: string;
  queues: {
    indexing: string;
    notifications: string;
  };
  connectionOptions: {
    heartbeat: number;
    reconnectTimeInSeconds: number;
  };
}

// Queue Job Types
export interface QueueJob {
  id: string;
  type: 'index_plan' | 'update_index' | 'delete_index' | 'notification';
  data: any;
  priority: number;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  processedAt?: string;
}

// Elasticsearch Document Types
export interface ElasticsearchDocument {
  id: string;
  data: GenericDataObject;
  indexed_at: string;
  last_updated?: string;
  plan_relation?: {
    name: 'plan' | 'linkedPlanServices' | 'planCostShares';
    parent?: string;
  };
}

// Search Query Types
export interface SearchQuery {
  query?: any;
  size?: number;
  from?: number;
  sort?: any[];
}

export interface SearchResponse {
  total: number;
  hits: SearchHit[];
  took: number;
}

export interface SearchHit {
  _id: string;
  _score: number;
  _source: any;
  _routing?: string;
}

// Configuration Types
export interface AppConfig {
  port: number;
  nodeEnv: string;
  redis: RedisConfig;
  elasticsearch: ElasticsearchConfig;
  rabbitmq: RabbitMQConfig;
  jwt: {
    algorithm: string;
    issuer: string;
    audience: string;
  };
  google: {
    clientId: string;
    issuer: string;
  };
  api: {
    basePath: string;
    corsOrigin: string;
    requestTimeout: number;
  };
  cache: {
    ttl: number;
    etagEnabled: boolean;
  };
  rateLimiting: {
    windowMs: number;
    max: number;
  };
}

// Express Types Extensions
declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      resourceType?: string;
      startTime?: number;
    }
  }
}

// Utility Types
export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export type RequiredFields<T, K extends keyof T> = T & Required<Pick<T, K>>;

export type OptionalFields<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;

// HTTP Status Codes
export enum HttpStatus {
  OK = 200,
  CREATED = 201,
  NO_CONTENT = 204,
  NOT_MODIFIED = 304,
  BAD_REQUEST = 400,
  UNAUTHORIZED = 401,
  FORBIDDEN = 403,
  NOT_FOUND = 404,
  CONFLICT = 409,
  PRECONDITION_FAILED = 412,
  UNPROCESSABLE_ENTITY = 422,
  INTERNAL_SERVER_ERROR = 500,
  SERVICE_UNAVAILABLE = 503
}

// Content Types
export enum ContentType {
  JSON = 'application/json',
  JSON_PATCH = 'application/json-patch+json',
  JSON_MERGE_PATCH = 'application/merge-patch+json',
  TEXT_PLAIN = 'text/plain'
}