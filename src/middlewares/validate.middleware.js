/**
 * Validation middleware factory.
 *
 * `schemas` is `{ body?, params?, query? }`, each a Zod schema. Each present
 * section is parsed and replaced with the parsed (coerced, defaulted,
 * stripped) value; a ZodError reaches the error handler as a 400.
 */
const validate = (schemas) => (req, res, next) => {
  if (schemas.body) {
    req.body = schemas.body.parse(req.body ?? {});
  }
  if (schemas.params) {
    req.params = schemas.params.parse(req.params);
  }
  if (schemas.query) {
    // Express 5 exposes req.query through a getter; redefine it to hold the
    // parsed value.
    Object.defineProperty(req, 'query', {
      value: schemas.query.parse(req.query),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  next();
};

export default validate;
