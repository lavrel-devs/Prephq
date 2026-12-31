class AppError extends Error {
  constructor(message, { code, statusCode = 500, details } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code || 'APP_ERROR';
    this.statusCode = statusCode;
    this.details = details;
  }
}
class ValidationError extends AppError { constructor(m, d) { super(m, { code: 'VALIDATION_ERROR', statusCode: 400, details: d }); } }
class ProviderError extends AppError { constructor(m, d) { super(m, { code: 'PROVIDER_ERROR', statusCode: 502, details: d }); } }
class AuthenticationError extends AppError { constructor(m, d) { super(m, { code: 'AUTHENTICATION_ERROR', statusCode: 401, details: d }); } }
class AuthorizationError extends AppError { constructor(m, d) { super(m, { code: 'AUTHORIZATION_ERROR', statusCode: 403, details: d }); } }
class ResourceNotFoundError extends AppError { constructor(m, d) { super(m, { code: 'NOT_FOUND', statusCode: 404, details: d }); } }
class RateLimitError extends AppError { constructor(m, d) { super(m, { code: 'RATE_LIMIT', statusCode: 429, details: d }); } }
class ConfigurationError extends AppError { constructor(m, d) { super(m, { code: 'CONFIGURATION_ERROR', statusCode: 500, details: d }); } }
class ExternalServiceError extends AppError { constructor(m, d) { super(m, { code: 'EXTERNAL_SERVICE_ERROR', statusCode: 502, details: d }); } }
module.exports = { AppError, ValidationError, ProviderError, AuthenticationError, AuthorizationError, ResourceNotFoundError, RateLimitError, ConfigurationError, ExternalServiceError };
module.exports.default = module.exports;
