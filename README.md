# 🏥 Enterprise Healthcare Plan API

[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-18+-green?logo=node.js)](https://nodejs.org/)
[![Redis](https://img.shields.io/badge/Redis-7.0-red?logo=redis)](https://redis.io/)
[![Elasticsearch](https://img.shields.io/badge/Elasticsearch-8.12-yellow?logo=elasticsearch)](https://www.elastic.co/)
[![RabbitMQ](https://img.shields.io/badge/RabbitMQ-3.12-orange?logo=rabbitmq)](https://www.rabbitmq.com/)
[![Docker](https://img.shields.io/badge/Docker-Ready-blue?logo=docker)](https://www.docker.com/)

> **Production-ready microservice for healthcare plan management with advanced parent-child indexing, real-time search, and distributed messaging architecture.**

## ✨ Key Features & Architecture Highlights

### 🏗️ **Enterprise-Grade Architecture**
- **Microservice Design** - Scalable, distributed system architecture
- **Event-Driven Processing** - RabbitMQ message queues for async operations  
- **Parent-Child Data Modeling** - Advanced Elasticsearch indexing for complex healthcare relationships
- **Optimistic Locking** - ETag-based concurrency control for data consistency
- **Horizontal Scalability** - Redis clustering and Elasticsearch sharding ready

### 🔍 **Advanced Search & Indexing**
- **Real-time Search** - Sub-second query performance with Elasticsearch
- **Parent-Child Relationships** - Complex healthcare plan hierarchies (Plan → PlanService → CostShares)
- **Flattened Storage** - Optimized Redis storage for fast retrieval
- **Background Indexing** - Asynchronous Elasticsearch updates via message queues
- **Full-text Search** - Rich query capabilities across all plan data

### 🔐 **Security & Authentication**
- **Google OAuth2 Integration** - Enterprise SSO with JWT RS256 validation
- **Role-based Access Control** - Admin and user permission levels
- **Rate Limiting** - DDoS protection and resource throttling
- **Security Headers** - Helmet.js integration for comprehensive protection
- **Input Validation** - JSON Schema validation with AJV

### ⚡ **Performance & Caching**
- **HTTP Caching** - ETag/Last-Modified conditional requests
- **Redis Caching** - In-memory storage for sub-millisecond response times
- **Connection Pooling** - Optimized database connection management
- **Compression** - Gzip compression for reduced bandwidth
- **Request Timeout Protection** - Prevents resource exhaustion

### 🛠️ **Developer Experience**
- **Full TypeScript** - Complete type safety and IntelliSense support
- **OpenAPI Documentation** - Auto-generated API documentation
- **Docker Compose** - One-command development environment
- **Hot Reload** - Fast development with ts-node-dev
- **Structured Logging** - Comprehensive request/error tracking

## Quick Start

### Prerequisites

- **Node.js** >= 18.0.0
- **Redis** server
- **Google OAuth2** credentials

### Installation

1. **Clone and setup**
```bash
git clone <repository-url>
cd healthcare-plan-api
npm install
```

2. **Configure environment**
```bash
cp .env.example .env
```

Edit `.env` with your configuration:
```env
# Server Configuration
PORT=3000
NODE_ENV=development

# Redis Configuration
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=
REDIS_DB=0

# Google OAuth2 Configuration
GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
GOOGLE_ISSUER=https://accounts.google.com
GOOGLE_AUDIENCE=your-google-client-id.apps.googleusercontent.com

# Development Mode (optional)
SKIP_AUTH=true  # Skip authentication in development
```

3. **Start Redis** (using Docker)
```bash
docker run -d --name redis -p 6379:6379 redis:latest
```

4. **Build and run**
```bash
npm run build
npm start

# Or for development
npm run dev
```

## Google OAuth2 Setup

1. **Go to Google Cloud Console**
   - Visit: https://console.cloud.google.com
   - Create a new project or select existing

2. **Enable Identity Toolkit API**
   - Navigate to "APIs & Services" > "Library"
   - Search for "Identity Toolkit API"
   - Click "Enable"

3. **Create OAuth2 Credentials**
   - Go to "APIs & Services" > "Credentials"
   - Click "Create Credentials" > "OAuth 2.0 Client IDs"
   - Configure OAuth consent screen if needed
   - Application type: "Web application"
   - Add your domain to authorized origins

4. **Update .env file**
   - Copy the Client ID to `GOOGLE_CLIENT_ID`
   - Update other OAuth2 settings as needed

## API Usage

### Authentication

All protected endpoints require a Bearer token:

```bash
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
     http://localhost:3000/api/plans
```

### Core Endpoints

#### Create Healthcare Plan
```bash
POST /api/plans
Content-Type: application/json
Authorization: Bearer <token>

{
  "planCostShares": {
    "deductible": 2000,
    "_org": "example.com",
    "copay": 23,
    "objectId": "1234vxc2324sdf-501",
    "objectType": "membercostshare"
  },
  "linkedPlanServices": [...],
  "_org": "example.com",
  "objectId": "12xvxc345ssdsds-508",
  "objectType": "plan",
  "planType": "inNetwork",
  "creationDate": "12-12-2017"
}
```

#### Get Healthcare Plan
```bash
GET /api/plans/{id}
If-None-Match: "etag-value"  # Optional caching
```

#### Update Healthcare Plan
```bash
PUT /api/plans/{id}
Content-Type: application/json
If-Match: "etag-value"  # Required for updates
Authorization: Bearer <token>

{...updated plan data...}
```

#### Partial Update (JSON Merge Patch)
```bash
PATCH /api/plans/{id}
Content-Type: application/merge-patch+json
If-Match: "etag-value"
Authorization: Bearer <token>

{
  "planType": "outOfNetwork"
}
```

#### Partial Update (JSON Patch)
```bash
PATCH /api/plans/{id}
Content-Type: application/json-patch+json
If-Match: "etag-value"
Authorization: Bearer <token>

[
  {"op": "replace", "path": "/planType", "value": "outOfNetwork"}
]
```

#### Delete Healthcare Plan
```bash
DELETE /api/plans/{id}
If-Match: "etag-value"
Authorization: Bearer <token>
```

#### List Healthcare Plans
```bash
GET /api/plans?limit=10&offset=0
```

### Admin Endpoints

Admin endpoints require admin privileges:

```bash
GET /admin/info                 # API information
GET /admin/redis/info           # Redis status
GET /admin/redis/keys           # List Redis keys
GET /admin/redis/key/{key}      # Get specific key value
GET /admin/plans               # List all plans with metadata
GET /admin/health              # Health check
```

## HTTP Caching & Conditional Requests

### ETag Support
The API generates ETags for all resources:

```bash
# Get resource with ETag
GET /api/plans/123
Response: ETag: "abc123"

# Conditional GET (returns 304 if not modified)
GET /api/plans/123
If-None-Match: "abc123"
```

### Optimistic Locking
Updates require matching ETags to prevent conflicts:

```bash
# Update only if ETag matches
PUT /api/plans/123
If-Match: "abc123"
```

### Last-Modified Support
```bash
# Conditional request based on modification time
GET /api/plans/123
If-Modified-Since: Wed, 21 Oct 2015 07:28:00 GMT
```

## Development

### Development Mode
Set `SKIP_AUTH=true` in `.env` to disable authentication:

```env
NODE_ENV=development
SKIP_AUTH=true
```

### Scripts
```bash
npm run dev          # Development with hot reload
npm run build        # Build TypeScript
npm run start        # Start production server
npm run lint         # Run ESLint
npm run test         # Run tests (when implemented)
```

### Project Structure
```
src/
├── config/          # Configuration management
├── middleware/      # Express middleware
├── routes/          # API route handlers
├── services/        # Business logic services
├── types/           # TypeScript type definitions
├── utils/           # Utility functions
└── index.ts         # Application entry point

schemas/             # JSON Schema definitions
├── healthcare-plan.json
```

## Redis Data Management

### Using redis-cli
```bash
# Connect to Redis
redis-cli

# List all API keys
redis-cli KEYS "healthcare_api:*"

# Get specific plan data
redis-cli GET "healthcare_api:data:plans:12xvxc345ssdsds-508"

# List all plan IDs
redis-cli SMEMBERS "healthcare_api:index:plans"
```

### Admin Interface
Use the admin endpoints to manage Redis data through the API:

```bash
# List all Redis keys
GET /admin/redis/keys

# Get specific key value
GET /admin/redis/key/healthcare_api:data:plans:123

# Clear all cache (development only)
DELETE /admin/cache/clear
```

## Error Handling

The API returns consistent error responses:

```json
{
  "error": "Validation Error",
  "message": "Schema validation failed",
  "details": {...},
  "timestamp": "2023-12-01T10:00:00.000Z",
  "path": "/api/plans",
  "statusCode": 400
}
```

### HTTP Status Codes
- `200` - Success
- `201` - Created
- `204` - No Content (successful deletion)
- `304` - Not Modified (caching)
- `400` - Bad Request (validation errors)
- `401` - Unauthorized (authentication required)
- `403` - Forbidden (insufficient permissions)
- `404` - Not Found
- `409` - Conflict (resource already exists)
- `412` - Precondition Failed (ETag mismatch)
- `500` - Internal Server Error

## Security

### Authentication
- **Google OAuth2** with RS256 JWT tokens
- **Bearer token** authentication
- **Admin role** checking for sensitive operations

### Headers
- **Helmet.js** for security headers
- **CORS** configuration
- **Request timeout** protection
- **Rate limiting** (configurable)

### Data Validation
- **JSON Schema** validation for all inputs
- **Input sanitization** for logging
- **ETag verification** for updates

## Monitoring & Logging

### Health Check
```bash
GET /health
GET /admin/health  # Detailed health check
```

### Logging
- **Morgan** for HTTP request logging
- **Structured logging** with timestamps
- **Error tracking** with stack traces
- **Performance monitoring** with response times

## Testing

### Manual Testing
1. **Start the server** with `npm run dev`
2. **Get a JWT token** from Google OAuth2
3. **Test endpoints** with curl or Postman:

```bash
# Test without auth (development mode)
curl http://localhost:3000/api/plans

# Test with auth
curl -H "Authorization: Bearer <token>" \
     -H "Content-Type: application/json" \
     -d @test-plan.json \
     http://localhost:3000/api/plans
```

### Example Test Data
Create `test-plan.json`:
```json
{
  "planCostShares": {
    "deductible": 2000,
    "_org": "example.com",
    "copay": 23,
    "objectId": "1234vxc2324sdf-501",
    "objectType": "membercostshare"
  },
  "linkedPlanServices": [{
    "linkedService": {
      "_org": "example.com",
      "objectId": "1234520xvc30asdf-502",
      "objectType": "service",
      "name": "Yearly physical"
    },
    "planserviceCostShares": {
      "deductible": 10,
      "_org": "example.com",
      "copay": 0,
      "objectId": "1234512xvc1314asdfs-503",
      "objectType": "membercostshare"
    },
    "_org": "example.com",
    "objectId": "27283xvx9asdff-504",
    "objectType": "planservice"
  }],
  "_org": "example.com",
  "objectId": "12xvxc345ssdsds-508",
  "objectType": "plan",
  "planType": "inNetwork",
  "creationDate": "12-12-2017"
}
```

## Troubleshooting

### Common Issues

1. **Redis Connection Failed**
   - Ensure Redis server is running
   - Check `REDIS_HOST` and `REDIS_PORT` in `.env`
   - Test with: `redis-cli ping`

2. **JWT Authentication Failed**
   - Verify Google OAuth2 configuration
   - Check `GOOGLE_CLIENT_ID` in `.env`
   - Ensure token is valid and not expired

3. **Schema Validation Failed**
   - Check if `schemas/healthcare-plan.json` exists
   - Verify JSON Schema syntax
   - Review validation error details

4. **Port Already in Use**
   - Change `PORT` in `.env`
   - Kill existing process: `lsof -ti:3000 | xargs kill`

### Debug Mode
Enable detailed logging:
```env
NODE_ENV=development
LOG_LEVEL=debug
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## License

MIT License - see LICENSE file for details

## Support

For questions or issues:
1. Check this README
2. Review the API documentation at `/docs`
3. Check server logs for error details
4. Open an issue on GitHub