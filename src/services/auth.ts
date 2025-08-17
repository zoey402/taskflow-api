import jwt from 'jsonwebtoken';
import jwksClient from 'jwks-rsa';
import { config, googleJwksUri, skipAuth } from '../config';
import { JWTPayload, AuthenticatedUser } from '../types';

/**
 * JWT Authentication Service
 * Handles Google OAuth2 JWT token verification with RS256
 */
export class AuthService {
  private readonly jwksClient: jwksClient.JwksClient;
  private readonly keyCache: Map<string, string> = new Map();
  private readonly cacheTimeout = 3600000; // 1 hour

  constructor() {
    this.jwksClient = jwksClient({
      jwksUri: googleJwksUri,
      cache: true,
      cacheMaxEntries: 5,
      cacheMaxAge: 600000, // 10 minutes in milliseconds
      rateLimit: true,
      jwksRequestsPerMinute: 10
    });
  }

  /**
   * Get signing key from JWKS
   */
  private async getSigningKey(kid: string): Promise<string> {
    // Check cache first
    const cachedKey = this.keyCache.get(kid);
    if (cachedKey) {
      return cachedKey;
    }

    try {
      const key = await this.jwksClient.getSigningKey(kid);
      const signingKey = key.getPublicKey();
      
      // Cache the key
      this.keyCache.set(kid, signingKey);
      
      // Clear cache after timeout
      setTimeout(() => {
        this.keyCache.delete(kid);
      }, this.cacheTimeout);

      return signingKey;
    } catch (error) {
      console.error('❌ Error getting signing key:', error);
      throw new Error(`Unable to get signing key for kid: ${kid}`);
    }
  }

  /**
   * Verify JWT token signature and claims
   */
  async verifyToken(token: string): Promise<JWTPayload> {
    if (skipAuth) {
      // Development mode - return mock payload
      console.log('⚠️  AUTH SKIPPED - Development mode');
      return this.createMockPayload();
    }

    try {
      // Decode token header to get kid
      const decodedHeader = jwt.decode(token, { complete: true });
      if (!decodedHeader || typeof decodedHeader === 'string') {
        throw new Error('Invalid token format');
      }

      const { kid } = decodedHeader.header;
      if (!kid) {
        throw new Error('Token missing key ID (kid)');
      }

      // Get signing key
      const signingKey = await this.getSigningKey(kid);

      // Verify token
      const payload = jwt.verify(token, signingKey, {
        algorithms: ['RS256'],
        issuer: config.jwt.issuer,
        audience: config.jwt.audience,
        clockTolerance: 60 // 60 seconds clock skew tolerance
      }) as JWTPayload;

      // Additional validation
      this.validatePayload(payload);

      return payload;
    } catch (error) {
      console.error('❌ JWT verification failed:', error);
      if (error instanceof jwt.JsonWebTokenError) {
        throw new Error(`Invalid token: ${error.message}`);
      } else if (error instanceof jwt.TokenExpiredError) {
        throw new Error('Token has expired');
      } else if (error instanceof jwt.NotBeforeError) {
        throw new Error('Token not active yet');
      } else {
        throw new Error(`Token verification failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    }
  }

  /**
   * Validate JWT payload claims
   */
  private validatePayload(payload: JWTPayload): void {
    const now = Math.floor(Date.now() / 1000);

    // Check required claims
    if (!payload.sub) {
      throw new Error('Token missing subject (sub) claim');
    }

    if (!payload.iss) {
      throw new Error('Token missing issuer (iss) claim');
    }

    if (!payload.aud) {
      throw new Error('Token missing audience (aud) claim');
    }

    // Check expiration
    if (!payload.exp || payload.exp < now) {
      throw new Error('Token has expired');
    }

    // Check not before
    if (payload.iat && payload.iat > now + 60) {
      throw new Error('Token issued in the future');
    }

    // Validate issuer
    if (payload.iss !== config.jwt.issuer) {
      throw new Error(`Invalid issuer: expected ${config.jwt.issuer}, got ${payload.iss}`);
    }

    // Validate audience
    if (payload.aud !== config.jwt.audience) {
      throw new Error(`Invalid audience: expected ${config.jwt.audience}, got ${payload.aud}`);
    }
  }

  /**
   * Extract user information from JWT payload
   */
  extractUser(payload: JWTPayload): AuthenticatedUser {
    return {
      id: payload.sub,
      email: payload.email ?? '',
      name: payload.name,
      picture: payload.picture,
      verified: payload.email_verified ?? false
    };
  }

  /**
   * Parse Bearer token from Authorization header
   */
  parseBearerToken(authHeader: string): string {
    if (!authHeader) {
      throw new Error('Authorization header missing');
    }

    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') {
      throw new Error('Invalid authorization header format. Expected: Bearer <token>');
    }

    const token = parts[1];
    if (!token) {
      throw new Error('Bearer token missing');
    }

    return token;
  }

  /**
   * Verify authorization header and return user
   */
  async authenticateRequest(authHeader: string): Promise<AuthenticatedUser> {
    try {
      const token = this.parseBearerToken(authHeader);
      const payload = await this.verifyToken(token);
      return this.extractUser(payload);
    } catch (error) {
      console.error('❌ Authentication failed:', error);
      throw error;
    }
  }

  /**
   * Create mock payload for development mode
   */
  private createMockPayload(): JWTPayload {
    const now = Math.floor(Date.now() / 1000);
    return {
      iss: config.jwt.issuer,
      aud: config.jwt.audience,
      sub: 'dev-user-123',
      email: 'developer@example.com',
      email_verified: true,
      name: 'Development User',
      picture: 'https://via.placeholder.com/150',
      iat: now - 300, // 5 minutes ago
      exp: now + 3600, // 1 hour from now
      azp: config.google.clientId
    };
  }

  /**
   * Validate token format (without verification)
   */
  isValidTokenFormat(token: string): boolean {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) {
        return false;
      }

      // Check if parts are valid base64
      for (const part of parts) {
        Buffer.from(part, 'base64');
      }

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get token info without verification (for debugging)
   */
  getTokenInfo(token: string): any {
    try {
      return jwt.decode(token, { complete: true });
    } catch {
      return null;
    }
  }

  /**
   * Check if authentication is enabled
   */
  isAuthEnabled(): boolean {
    return !skipAuth;
  }

  /**
   * Get JWKS cache statistics
   */
  getCacheStats(): {
    cachedKeys: number;
    skipAuth: boolean;
    jwksUri: string;
  } {
    return {
      cachedKeys: this.keyCache.size,
      skipAuth,
      jwksUri: googleJwksUri
    };
  }

  /**
   * Clear JWKS cache
   */
  clearCache(): void {
    this.keyCache.clear();
    console.log('🧹 JWKS cache cleared');
  }
}

// Export singleton instance
export const authService = new AuthService();

export default authService;