# 🏥 Enterprise Healthcare Plan API

[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-18+-green?logo=node.js)](https://nodejs.org/)
[![Redis](https://img.shields.io/badge/Redis-7.0-red?logo=redis)](https://redis.io/)
[![Elasticsearch](https://img.shields.io/badge/Elasticsearch-8.12-yellow?logo=elasticsearch)](https://www.elastic.co/)
[![RabbitMQ](https://img.shields.io/badge/RabbitMQ-3.12-orange?logo=rabbitmq)](https://www.rabbitmq.com/)
[![Docker](https://img.shields.io/badge/Docker-Ready-blue?logo=docker)](https://www.docker.com/)

> **Production-ready microservice for healthcare plan management with advanced parent-child indexing, real-time search, and distributed messaging architecture.**

## Features

- **CRUD Operations** - Complete healthcare plan management
- **Google OAuth2** - JWT authentication with RS256
- **Redis Storage** - Flattened object storage with ETag caching
- **Elasticsearch** - Parent-child indexing for complex relationships
- **RabbitMQ** - Async background processing
- **JSON Schema** - Request validation with AJV
- **HTTP Caching** - ETag/Last-Modified conditional requests
- **PATCH Support** - JSON Patch (RFC 6902) and JSON Merge Patch

## Tech Stack

- Node.js + TypeScript + Express
- Redis (primary storage)
- Elasticsearch (search & indexing)
- RabbitMQ (message queue)
- Docker Compose

## Quick Start

### Prerequisites

- **Node.js** >= 18.0.0
- **Docker & Docker Compose** (recommended)
- **Google Cloud Account** (for OAuth2 setup)

### Installation

1. **Clone and setup**
```bash
git clone https://github.com/zoey402/healthcare-plan-api.git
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

# Elasticsearch (will auto-start with Docker)
ELASTICSEARCH_URL=http://localhost:9200

# RabbitMQ (will auto-start with Docker)
RABBITMQ_URL=amqp://healthcare:healthcare123@localhost:25672/healthcare_vhost

# Google OAuth2 (required for production)
GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com

# Development mode (optional)
SKIP_AUTH=true  # Skip authentication in development
```

3. **Start Infrastructure** (using Docker)
```bash
# Start Redis, Elasticsearch, and RabbitMQ
docker-compose up -d

# Wait for services to be ready (30-60 seconds)
docker-compose logs -f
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
```bash
POST   /api/plans              # Create plan
GET    /api/plans/{id}         # Get plan
PUT    /api/plans/{id}         # Update plan
PATCH  /api/plans/{id}         # Partial update
DELETE /api/plans/{id}         # Delete plan
GET    /api/plans              # List plans

GET    /admin/health           # Health check
GET    /admin/redis/info       # Redis status
```

## Architecture

```
Client → API Server → Redis (primary) + Elasticsearch (search) + RabbitMQ (async)
```

- **Redis**: Stores flattened objects for fast retrieval
- **Elasticsearch**: Indexes parent-child relationships for search
- **RabbitMQ**: Handles background indexing jobs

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

## License

MIT License

## Support

- **Author**: Zihan Zhu
- **Email**: [zihan.zhu.career@gmail.com]