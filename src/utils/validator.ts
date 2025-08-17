import Ajv, { ValidateFunction, ErrorObject } from 'ajv';
import addFormats from 'ajv-formats';
import fs from 'fs';
import path from 'path';
import { GenericDataObject, ValidationError } from '../types';

/**
 * JSON Schema Validator using AJV
 * Supports dynamic schema loading and validation
 */
export class SchemaValidator {
  private readonly ajv: Ajv;
  private readonly schemas: Map<string, ValidateFunction> = new Map();
  private readonly schemasPath: string;

  constructor() {
    // Initialize AJV with optimizations
    this.ajv = new Ajv({
      allErrors: true,
      verbose: true,
      strict: false,
      removeAdditional: false,
      useDefaults: true,
      coerceTypes: false
    });

    // Add format support (date, email, uri, etc.)
    addFormats(this.ajv);

    // Set schemas directory path
    this.schemasPath = path.join(process.cwd(), 'schemas');

    // Load predefined schemas
    this.loadPredefinedSchemas();
  }

  /**
   * Load all predefined schemas from the schemas directory
   */
  private loadPredefinedSchemas(): void {
    try {
      if (!fs.existsSync(this.schemasPath)) {
        console.warn(`Schemas directory not found: ${this.schemasPath}`);
        return;
      }

      const schemaFiles = fs.readdirSync(this.schemasPath)
        .filter(file => file.endsWith('.json'));

      for (const file of schemaFiles) {
        const schemaName = path.basename(file, '.json');
        this.loadSchema(schemaName);
      }

      console.log(`Loaded ${schemaFiles.length} JSON schemas`);
    } catch (error) {
      console.error('Error loading predefined schemas:', error);
    }
  }

  /**
   * Load a specific schema by name
   */
  public loadSchema(schemaName: string): boolean {
    try {
      const schemaPath = path.join(this.schemasPath, `${schemaName}.json`);
      
      if (!fs.existsSync(schemaPath)) {
        console.error(`Schema file not found: ${schemaPath}`);
        return false;
      }

      const schemaContent = fs.readFileSync(schemaPath, 'utf8');
      const schema = JSON.parse(schemaContent);

      // Compile schema
      const validate = this.ajv.compile(schema);
      this.schemas.set(schemaName, validate);

      console.log(`Schema loaded: ${schemaName}`);
      return true;
    } catch (error) {
      console.error(`Error loading schema ${schemaName}:`, error);
      return false;
    }
  }

  /**
   * Validate data against a specific schema
   */
  public validate(schemaName: string, data: GenericDataObject): {
    valid: boolean;
    errors: ValidationError[];
  } {
    const validateFunction = this.schemas.get(schemaName);
    
    if (!validateFunction) {
      return {
        valid: false,
        errors: [{
          field: 'schema',
          message: `Schema '${schemaName}' not found`,
          value: schemaName
        }]
      };
    }

    const valid = validateFunction(data);
    
    if (valid) {
      return { valid: true, errors: [] };
    }

    // Convert AJV errors to our ValidationError format
    const errors = this.formatValidationErrors(validateFunction.errors ?? []);
    
    return { valid: false, errors };
  }

  /**
   * Validate data with a runtime schema (not pre-loaded)
   */
  public validateWithSchema(schema: object, data: GenericDataObject): {
    valid: boolean;
    errors: ValidationError[];
  } {
    try {
      const validate = this.ajv.compile(schema);
      const valid = validate(data);

      if (valid) {
        return { valid: true, errors: [] };
      }

      const errors = this.formatValidationErrors(validate.errors ?? []);
      return { valid: false, errors };
    } catch (error) {
      return {
        valid: false,
        errors: [{
          field: 'schema',
          message: `Invalid schema: ${error instanceof Error ? error.message : 'Unknown error'}`,
          value: schema
        }]
      };
    }
  }

  /**
   * Convert AJV errors to ValidationError format
   */
  private formatValidationErrors(ajvErrors: ErrorObject[]): ValidationError[] {
    return ajvErrors.map(error => ({
      field: error.instancePath || error.schemaPath || 'root',
      message: this.formatErrorMessage(error),
      value: error.data
    }));
  }

  /**
   * Format error message with better readability
   */
  private formatErrorMessage(error: ErrorObject): string {
    const { keyword, instancePath, message, params } = error;
    
    const field = instancePath ? instancePath.replace(/^\//, '').replace(/\//g, '.') : 'root';
    
    switch (keyword) {
      case 'required':
        return `Missing required field: ${params?.missingProperty}`;
      case 'type':
        return `${field} ${message}`;
      case 'minimum':
        return `${field} must be >= ${params?.limit}`;
      case 'maximum':
        return `${field} must be <= ${params?.limit}`;
      case 'minLength':
        return `${field} must be at least ${params?.limit} characters`;
      case 'maxLength':
        return `${field} must be no more than ${params?.limit} characters`;
      case 'pattern':
        return `${field} format is invalid`;
      case 'format':
        return `${field} must be a valid ${params?.format}`;
      case 'additionalProperties':
        return `${field} has unexpected property: ${params?.additionalProperty}`;
      case 'minItems':
        return `${field} must have at least ${params?.limit} items`;
      case 'maxItems':
        return `${field} must have no more than ${params?.limit} items`;
      default:
        return `${field} ${message}`;
    }
  }

  /**
   * Check if a schema is loaded
   */
  public hasSchema(schemaName: string): boolean {
    return this.schemas.has(schemaName);
  }

  /**
   * Get list of loaded schemas
   */
  public getLoadedSchemas(): string[] {
    return Array.from(this.schemas.keys());
  }

  /**
   * Add a schema programmatically
   */
  public addSchema(schemaName: string, schema: object): boolean {
    try {
      const validate = this.ajv.compile(schema);
      this.schemas.set(schemaName, validate);
      console.log(`Schema added programmatically: ${schemaName}`);
      return true;
    } catch (error) {
      console.error(`Error adding schema ${schemaName}:`, error);
      return false;
    }
  }

  /**
   * Remove a schema
   */
  public removeSchema(schemaName: string): boolean {
    return this.schemas.delete(schemaName);
  }

  /**
   * Get schema validation statistics
   */
  public getStats(): {
    totalSchemas: number;
    loadedSchemas: string[];
    ajvVersion: string;
  } {
    return {
      totalSchemas: this.schemas.size,
      loadedSchemas: this.getLoadedSchemas(),
      ajvVersion: require('ajv/package.json').version
    };
  }
}

// Export singleton instance
export const schemaValidator = new SchemaValidator();

// Convenience functions for common use cases
export const validateHealthcarePlan = (data: GenericDataObject) => 
  schemaValidator.validate('healthcare-plan', data);

export const isValidHealthcarePlan = (data: GenericDataObject): boolean =>
  schemaValidator.validate('healthcare-plan', data).valid;

export default schemaValidator;