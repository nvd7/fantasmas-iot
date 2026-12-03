export class HttpError extends Error {
  constructor(status, message, code = 'request_error', fields = undefined) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export class ValidationError extends HttpError {
  constructor(fields) {
    super(400, 'Confira os campos destacados.', 'validation_error', fields);
    this.name = 'ValidationError';
  }
}

export function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}
