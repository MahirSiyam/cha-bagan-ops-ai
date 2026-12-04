import { DomainError } from './domain-error.js';

export class UnauthorizedError extends DomainError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Unauthorized') {
    super(message, { code: 'UNAUTHORIZED' });
    this.name = 'UnauthorizedError';
    this.httpStatus = 401;
  }
}

export class ForbiddenError extends DomainError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Forbidden') {
    super(message, { code: 'FORBIDDEN' });
    this.name = 'ForbiddenError';
    this.httpStatus = 403;
  }
}

export class NotFoundError extends DomainError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Not found') {
    super(message, { code: 'NOT_FOUND' });
    this.name = 'NotFoundError';
    this.httpStatus = 404;
  }
}

export class ConflictError extends DomainError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Conflict') {
    super(message, { code: 'CONFLICT' });
    this.name = 'ConflictError';
    this.httpStatus = 409;
  }
}

export class DependencyUnavailableError extends DomainError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Dependency unavailable') {
    super(message, { code: 'DEPENDENCY_UNAVAILABLE' });
    this.name = 'DependencyUnavailableError';
    this.httpStatus = 503;
  }
}
