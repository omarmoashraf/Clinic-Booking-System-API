/**
 * OpenAPI 3.0.3 contract, served at /api/docs.json and exported to
 * docs/openapi.json (`npm run export:docs`). Hand-written to mirror the
 * routes, validators and serializers; see docs/API.md for the narrative.
 */

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ 'application/json': { schema } });
const uuidSchema = { type: 'string', format: 'uuid' };
const bearer = [{ BearerAuth: [] }];

const idParam = (name = 'id', description) => ({
  name,
  in: 'path',
  required: true,
  schema: uuidSchema,
  ...(description && { description }),
});
const pageParams = [
  { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
  {
    name: 'limit',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
  },
];

const APPOINTMENT_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'CANCELLED',
  'COMPLETED',
  'EXPIRED',
  'NO_SHOW',
];

const errorExample = (status, message) => ({ status, message, requestId: 'req-123' });

const errorResponse = (description, schemaName = 'ErrorResponse') => ({
  description,
  content: json(ref(schemaName)),
});

/** Reusable error responses, keyed by HTTP status. */
const errors = {
  400: errorResponse(
    'Validation failed (`validation_error`) or malformed request (`bad_request`)',
    'ValidationErrorResponse'
  ),
  401: errorResponse('Missing or invalid access token, or deactivated account (`unauthorized`)'),
  403: errorResponse('Role or ownership check failed (`forbidden`)'),
  404: errorResponse('Resource not found (`not_found`)'),
  409: errorResponse('Conflicts with current state (`conflict`)'),
  413: errorResponse('Request body larger than 100 kB (`payload_too_large`)'),
  429: {
    description: 'Rate limit exceeded (`rate_limited`)',
    headers: {
      'Retry-After': {
        description: 'Seconds until the client may retry',
        schema: { type: 'integer' },
      },
    },
    content: json(ref('ErrorResponse')),
  },
};

/** Pick error responses by status code, optionally overriding the description. */
const withErrors = (codes, overrides = {}) =>
  Object.fromEntries(
    codes.map((code) => [
      code,
      overrides[code] ? { ...errors[code], description: overrides[code] } : errors[code],
    ])
  );

const ok = (description, schemaName) => ({ description, content: json(ref(schemaName)) });

const envelope = (data, extra = {}) => ({
  type: 'object',
  properties: { status: { type: 'string', example: 'success' }, data, ...extra },
});
const paged = (itemName) =>
  envelope({ type: 'array', items: ref(itemName) }, { meta: ref('PaginationMeta') });

const specialtyRef = {
  type: 'object',
  properties: { id: uuidSchema, name: { type: 'string' } },
};

const refreshCookieHeader = {
  'Set-Cookie': {
    description:
      'Sets the HttpOnly `refresh_token` cookie (Path=/api/v1/auth, SameSite=Strict by default, Secure in production, Max-Age = session lifetime).',
    schema: { type: 'string' },
  },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Clinic Booking API',
    version: '1.0.0',
    description:
      'Backend REST API for managing clinic appointment scheduling. Patients browse verified doctors, check availability, and book/cancel appointments. Doctors manage availability and appointment status. Admins manage users, verify doctors, and manage specialties. Every response carries an `X-Request-Id` header; cross-origin browser clients must send requests with credentials for the refresh cookie.',
  },
  servers: [
    { url: '/api/v1', description: 'API v1 Base Endpoint (relative)' },
    { url: 'http://localhost:3000/api/v1', description: 'Local Development Server' },
  ],
  tags: [
    { name: 'System' },
    { name: 'Auth' },
    { name: 'Users' },
    { name: 'Doctors' },
    { name: 'Patients' },
    { name: 'Specialties' },
    { name: 'Availability' },
    { name: 'Appointments' },
    { name: 'Admin' },
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'Short-lived access token (HS256 JWT with iss, aud, sub and role claims), returned by login and refresh.',
      },
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'refresh_token',
        description:
          'HttpOnly refresh-token cookie set by login/refresh and scoped to Path=/api/v1/auth. Used by POST /auth/refresh and POST /auth/logout; browsers send it automatically when the request is made with credentials.',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['status', 'message'],
        properties: {
          status: {
            type: 'string',
            description: 'Machine-readable error code',
            enum: [
              'validation_error',
              'bad_request',
              'unauthorized',
              'forbidden',
              'not_found',
              'conflict',
              'payload_too_large',
              'unsupported_media_type',
              'rate_limited',
              'internal_error',
              'service_unavailable',
            ],
            example: 'conflict',
          },
          message: { type: 'string', example: 'Appointment slot is already booked' },
          requestId: {
            type: 'string',
            description: 'Same value as the X-Request-Id response header',
            example: 'a3f1c2d4-5b6e-4f70-8a91-b2c3d4e5f607',
          },
          stack: {
            type: 'string',
            description: 'Only present when the server runs in development mode',
          },
        },
        example: errorExample('conflict', 'Appointment slot is already booked'),
      },
      ValidationErrorResponse: {
        type: 'object',
        required: ['status', 'message'],
        properties: {
          status: {
            type: 'string',
            description: '`validation_error`, or `bad_request` for a malformed JSON body',
            enum: ['validation_error', 'bad_request'],
            example: 'validation_error',
          },
          message: { type: 'string', example: 'Request validation failed' },
          errors: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string', example: 'email' },
                message: { type: 'string', example: 'Must be a valid email' },
                code: { type: 'string', example: 'invalid_format' },
              },
            },
          },
          requestId: { type: 'string' },
          stack: { type: 'string', description: 'Only present in development mode' },
        },
      },
      User: {
        type: 'object',
        description: 'Admin view of an account. Doctors also carry `doctor`.',
        properties: {
          id: uuidSchema,
          email: { type: 'string', format: 'email' },
          fullName: { type: 'string' },
          phone: { type: 'string', nullable: true },
          role: { type: 'string', enum: ['PATIENT', 'DOCTOR', 'ADMIN'] },
          isActive: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
          doctor: {
            type: 'object',
            description: 'Present only for DOCTOR accounts',
            properties: {
              id: {
                ...uuidSchema,
                description: 'Doctor profile id (use with /admin/doctors/{id}/verify)',
              },
              isVerified: { type: 'boolean' },
            },
          },
        },
      },
      UserProfile: {
        type: 'object',
        description:
          'The account merged with its role profile (`patient` or `doctor`; neither for ADMIN).',
        properties: {
          id: uuidSchema,
          email: { type: 'string', format: 'email' },
          fullName: { type: 'string' },
          phone: { type: 'string', nullable: true },
          role: { type: 'string', enum: ['PATIENT', 'DOCTOR', 'ADMIN'] },
          isActive: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
          patient: {
            type: 'object',
            properties: {
              id: uuidSchema,
              dateOfBirth: { type: 'string', example: '1995-06-15', nullable: true },
            },
          },
          doctor: {
            type: 'object',
            properties: {
              id: uuidSchema,
              bio: { type: 'string', nullable: true },
              specialty: specialtyRef,
              isVerified: { type: 'boolean' },
            },
          },
        },
      },
      DoctorProfile: {
        type: 'object',
        properties: {
          id: uuidSchema,
          fullName: { type: 'string' },
          specialty: specialtyRef,
          bio: { type: 'string', nullable: true },
        },
      },
      VerifiedDoctor: {
        type: 'object',
        allOf: [
          ref('DoctorProfile'),
          {
            type: 'object',
            properties: {
              isVerified: { type: 'boolean', example: true },
              verifiedAt: { type: 'string', format: 'date-time' },
            },
          },
        ],
      },
      Specialty: {
        type: 'object',
        properties: {
          id: uuidSchema,
          name: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AvailabilitySlot: {
        type: 'object',
        description: 'Clinic wall-clock values in Africa/Cairo.',
        properties: {
          id: uuidSchema,
          date: { type: 'string', example: '2026-09-01' },
          startTime: { type: 'string', example: '09:30' },
          endTime: { type: 'string', example: '11:00' },
        },
      },
      Appointment: {
        type: 'object',
        properties: {
          id: uuidSchema,
          status: { type: 'string', enum: APPOINTMENT_STATUSES },
          notes: { type: 'string', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
          patient: {
            type: 'object',
            properties: { id: uuidSchema, fullName: { type: 'string' } },
          },
          doctor: {
            type: 'object',
            properties: { id: uuidSchema, fullName: { type: 'string' }, specialty: specialtyRef },
          },
          availability: ref('AvailabilitySlot'),
        },
      },
      PaginationMeta: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 10 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 5 },
        },
      },
      AuthResponse: envelope({
        type: 'object',
        description: 'The refresh token is never in the body; it is set as an HttpOnly cookie.',
        properties: {
          accessToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
          user: {
            type: 'object',
            properties: {
              id: uuidSchema,
              role: { type: 'string', enum: ['PATIENT', 'DOCTOR', 'ADMIN'] },
            },
          },
        },
      }),
      RegisterResponse: envelope({
        type: 'object',
        properties: { id: uuidSchema, role: { type: 'string', enum: ['PATIENT', 'DOCTOR'] } },
      }),
      UserProfileResponse: envelope(ref('UserProfile')),
      DoctorListResponse: paged('DoctorProfile'),
      DoctorDetailResponse: envelope(ref('DoctorProfile')),
      VerifiedDoctorResponse: envelope(ref('VerifiedDoctor')),
      SpecialtyListResponse: paged('Specialty'),
      SpecialtyDetailResponse: envelope(ref('Specialty')),
      AvailabilityListResponse: envelope({ type: 'array', items: ref('AvailabilitySlot') }),
      AvailabilityDetailResponse: envelope(ref('AvailabilitySlot')),
      AppointmentListResponse: paged('Appointment'),
      AppointmentDetailResponse: envelope(ref('Appointment')),
      AdminUserListResponse: paged('User'),
      AdminUserDetailResponse: envelope(ref('User')),
    },
  },
  paths: {
    '/health': {
      get: {
        summary: 'Liveness check',
        description: 'The process is up. Never touches the database.',
        tags: ['System'],
        responses: {
          200: {
            description: 'Server is alive',
            content: json(
              envelope({
                type: 'object',
                properties: { status: { type: 'string', example: 'ok' } },
              })
            ),
          },
        },
      },
    },
    '/health/ready': {
      get: {
        summary: 'Readiness check',
        description: 'Verifies the database answers a trivial query.',
        tags: ['System'],
        responses: {
          200: {
            description: 'Database reachable',
            content: json(
              envelope({
                type: 'object',
                properties: {
                  status: { type: 'string', example: 'ok' },
                  database: { type: 'string', example: 'up' },
                },
              })
            ),
          },
          503: {
            description: 'Database unavailable (`service_unavailable`)',
            content: json(ref('ErrorResponse')),
          },
        },
      },
    },
    '/auth/register': {
      post: {
        summary: 'Register a new patient or doctor',
        description:
          'Never auto-authenticates; call /auth/login afterwards. Doctors start unverified and are hidden from the public directory until an admin verifies them. ADMIN is not a registrable role.',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['email', 'password', 'fullName', 'role'],
            properties: {
              email: { type: 'string', format: 'email', maxLength: 255 },
              password: {
                type: 'string',
                minLength: 8,
                description: 'At least 8 characters and at most 72 UTF-8 bytes (bcrypt limit)',
              },
              fullName: { type: 'string', minLength: 1, maxLength: 150 },
              phone: {
                type: 'string',
                maxLength: 30,
                pattern: '^\\+?[0-9 ().-]{6,30}$',
                example: '+201000000000',
              },
              role: { type: 'string', enum: ['PATIENT', 'DOCTOR'] },
              specialtyId: { ...uuidSchema, description: 'Required when role is DOCTOR' },
            },
          }),
        },
        responses: {
          201: ok('Registration successful', 'RegisterResponse'),
          ...withErrors([400, 404, 409, 429], {
            404: 'The specialtyId does not exist',
            409: 'An account with this email already exists',
            429: 'Rate limit exceeded (5 requests per hour per IP by default)',
          }),
        },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Authenticate and receive an access token plus the refresh cookie',
        description:
          'Returns the access token in the body and sets the HttpOnly `refresh_token` cookie. Every failure (unknown email, wrong password, deactivated or locked account) returns the same 401. After 5 consecutive failed attempts the account is locked for 15 minutes.',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['email', 'password'],
            properties: {
              email: { type: 'string', format: 'email' },
              password: { type: 'string', minLength: 1, maxLength: 1024 },
            },
          }),
        },
        responses: {
          200: { ...ok('Login successful', 'AuthResponse'), headers: refreshCookieHeader },
          ...withErrors([400, 401, 429], {
            401: 'Invalid email or password (also for locked or deactivated accounts)',
            429: 'Rate limit exceeded (10 requests per 15 minutes per IP by default)',
          }),
        },
      },
    },
    '/auth/refresh': {
      post: {
        summary: 'Rotate the refresh cookie and receive a new access token',
        description:
          'Takes no body: the refresh token is read from the `refresh_token` cookie (send the request with credentials). The token is single-use; presenting an already-rotated token revokes the whole session family. The session lifetime is absolute (JWT_REFRESH_EXPIRES_IN from login) and rotation never extends it. On any failure the cookie is cleared.',
        tags: ['Auth'],
        security: [{ cookieAuth: [] }],
        responses: {
          200: { ...ok('Session refreshed', 'AuthResponse'), headers: refreshCookieHeader },
          ...withErrors([401, 429], {
            401: 'Cookie missing, unknown, expired or revoked, or the account is deactivated. The cookie is cleared.',
            429: 'Rate limit exceeded (20 requests per 15 minutes per IP by default)',
          }),
        },
      },
    },
    '/auth/logout': {
      post: {
        summary: 'End the session',
        description:
          'Public: no access token is required. Reads the `refresh_token` cookie, revokes that session family and clears the cookie. Always 204, even with a missing, unknown or expired cookie (idempotent).',
        tags: ['Auth'],
        security: [{ cookieAuth: [] }, {}],
        responses: {
          204: {
            description: 'Logged out; the refresh cookie is cleared',
            headers: {
              'Set-Cookie': {
                description: 'Clears the `refresh_token` cookie.',
                schema: { type: 'string' },
              },
            },
          },
        },
      },
    },
    '/users/me': {
      get: {
        summary: 'Get the authenticated user with their role profile',
        tags: ['Users'],
        security: bearer,
        responses: {
          200: ok('Current user', 'UserProfileResponse'),
          ...withErrors([401, 404], {
            404: 'The role profile row is missing (integrity error)',
          }),
        },
      },
    },
    '/doctors': {
      get: {
        summary: 'List doctors',
        description: 'Public directory: only doctors that are active AND verified.',
        tags: ['Doctors'],
        parameters: [
          ...pageParams,
          {
            name: 'specialty',
            in: 'query',
            description:
              'Specialty id or case-insensitive name; an unknown value yields an empty page',
            schema: { type: 'string', minLength: 1, maxLength: 100 },
          },
        ],
        responses: { 200: ok('Doctor list', 'DoctorListResponse'), ...withErrors([400]) },
      },
    },
    '/doctors/{id}': {
      get: {
        summary: 'Get doctor detail',
        tags: ['Doctors'],
        parameters: [idParam()],
        responses: {
          200: ok('Doctor detail', 'DoctorDetailResponse'),
          ...withErrors([400, 404], {
            404: 'Doctor not found, deactivated or not yet verified',
          }),
        },
      },
    },
    '/doctors/me': {
      patch: {
        summary: 'Update own doctor profile',
        tags: ['Doctors'],
        security: bearer,
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            properties: {
              bio: { type: 'string', minLength: 1, maxLength: 1000 },
              specialtyId: uuidSchema,
            },
          }),
        },
        responses: {
          200: ok('Doctor profile updated', 'DoctorDetailResponse'),
          ...withErrors([400, 401, 403, 404], {
            403: 'DOCTOR role required',
            404: 'Doctor profile or specialty not found',
          }),
        },
      },
    },
    '/patients/me': {
      patch: {
        summary: 'Update own patient profile',
        tags: ['Patients'],
        security: bearer,
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            properties: {
              fullName: { type: 'string', minLength: 1, maxLength: 150 },
              phone: { type: 'string', maxLength: 30, pattern: '^\\+?[0-9 ().-]{6,30}$' },
              dateOfBirth: {
                type: 'string',
                example: '1995-06-15',
                description: 'YYYY-MM-DD, between 1900-01-01 and today',
              },
            },
          }),
        },
        responses: {
          200: ok('Patient profile updated', 'UserProfileResponse'),
          ...withErrors([400, 401, 403, 404], {
            403: 'PATIENT role required',
            404: 'Patient profile not found',
          }),
        },
      },
    },
    '/specialties': {
      get: {
        summary: 'List specialties',
        tags: ['Specialties'],
        parameters: [
          ...pageParams,
          {
            name: 'search',
            in: 'query',
            description: 'Case-insensitive contains filter on the name',
            schema: { type: 'string', maxLength: 100 },
          },
        ],
        responses: { 200: ok('Specialty list', 'SpecialtyListResponse'), ...withErrors([400]) },
      },
      post: {
        summary: 'Create specialty (ADMIN)',
        tags: ['Specialties'],
        security: bearer,
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['name'],
            properties: {
              name: {
                type: 'string',
                minLength: 2,
                maxLength: 100,
                description:
                  'Letters, spaces, hyphens and ampersands only; unique case-insensitively',
              },
            },
          }),
        },
        responses: {
          201: ok('Specialty created', 'SpecialtyDetailResponse'),
          ...withErrors([400, 401, 403, 409], {
            403: 'ADMIN role required',
            409: 'A specialty with this name already exists (case-insensitive)',
          }),
        },
      },
    },
    '/specialties/{id}': {
      get: {
        summary: 'Get specialty detail',
        tags: ['Specialties'],
        parameters: [idParam()],
        responses: {
          200: ok('Specialty detail', 'SpecialtyDetailResponse'),
          ...withErrors([400, 404]),
        },
      },
      patch: {
        summary: 'Update specialty (ADMIN)',
        description:
          'Uses the same name rules as create. Renaming to its own current name succeeds.',
        tags: ['Specialties'],
        security: bearer,
        parameters: [idParam()],
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['name'],
            properties: {
              name: { type: 'string', minLength: 2, maxLength: 100 },
            },
          }),
        },
        responses: {
          200: ok('Specialty updated', 'SpecialtyDetailResponse'),
          ...withErrors([400, 401, 403, 404, 409], {
            403: 'ADMIN role required',
            409: 'Another specialty already has this name (case-insensitive)',
          }),
        },
      },
      delete: {
        summary: 'Delete specialty (ADMIN)',
        tags: ['Specialties'],
        security: bearer,
        parameters: [idParam()],
        responses: {
          204: { description: 'Deleted' },
          ...withErrors([400, 401, 403, 404, 409], {
            403: 'ADMIN role required',
            409: 'A doctor is still assigned to this specialty',
          }),
        },
      },
    },
    '/doctors/{doctorId}/availability': {
      get: {
        summary: 'List bookable slots for a doctor',
        description:
          'Returns only AVAILABLE slots that have not started yet in clinic time (Africa/Cairo); `from` can narrow the window but never reveals past slots. Ordered by date then start time.',
        tags: ['Availability'],
        parameters: [
          idParam('doctorId'),
          {
            name: 'from',
            in: 'query',
            description: 'Inclusive lower date bound (YYYY-MM-DD)',
            schema: { type: 'string', example: '2026-09-01' },
          },
          {
            name: 'to',
            in: 'query',
            description: 'Inclusive upper date bound (YYYY-MM-DD); must not be earlier than `from`',
            schema: { type: 'string', example: '2026-09-30' },
          },
        ],
        responses: {
          200: ok('Available slots', 'AvailabilityListResponse'),
          ...withErrors([400, 404], {
            404: 'Doctor not found, deactivated or not yet verified',
          }),
        },
      },
    },
    '/doctors/me/availability': {
      post: {
        summary: 'Create an availability slot (DOCTOR)',
        description:
          'Only verified doctors may publish availability. The slot must start in the future in clinic time. Overlapping slots are rejected (service check plus a database exclusion constraint).',
        tags: ['Availability'],
        security: bearer,
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['date', 'startTime', 'endTime'],
            properties: {
              date: { type: 'string', example: '2026-09-01', description: 'YYYY-MM-DD' },
              startTime: { type: 'string', example: '09:30', description: 'HH:mm, 24-hour' },
              endTime: {
                type: 'string',
                example: '11:00',
                description: 'HH:mm, 24-hour; must be after startTime',
              },
            },
          }),
        },
        responses: {
          201: ok('Slot created', 'AvailabilityDetailResponse'),
          ...withErrors([400, 401, 403, 404, 409], {
            400: 'Validation failed (e.g. endTime not after startTime, or the slot has already started)',
            403: 'DOCTOR role required, or the doctor account is not verified yet',
            404: 'Doctor profile not found',
            409: 'Slot overlaps an existing slot',
          }),
        },
      },
    },
    '/doctors/me/availability/{id}': {
      delete: {
        summary: 'Delete own availability slot (DOCTOR)',
        description:
          'Soft-deletes the slot so cancelled-appointment history survives. A slot with cancelled history can be deleted; a booked slot cannot.',
        tags: ['Availability'],
        security: bearer,
        parameters: [idParam()],
        responses: {
          204: { description: 'Slot deleted' },
          ...withErrors([400, 401, 403, 404, 409], {
            403: 'DOCTOR role required, or the slot belongs to another doctor',
            409: 'The slot is booked',
          }),
        },
      },
    },
    '/appointments': {
      post: {
        summary: 'Book an appointment against an available slot (PATIENT)',
        description:
          'The patient comes from the access token and the doctor from the slot. The slot is claimed atomically; concurrent bookings produce one 201 and one 409.',
        tags: ['Appointments'],
        security: bearer,
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['availabilityId'],
            properties: {
              availabilityId: uuidSchema,
              notes: { type: 'string', maxLength: 1000 },
            },
          }),
        },
        responses: {
          201: ok('Appointment booked (status PENDING)', 'AppointmentDetailResponse'),
          ...withErrors([400, 401, 403, 404, 409], {
            403: 'PATIENT role required',
            404: 'Slot not found, or its doctor is deactivated or unverified',
            409: 'The slot is already booked or has already started',
          }),
        },
      },
    },
    '/appointments/me': {
      get: {
        summary: 'List own appointments (PATIENT or DOCTOR)',
        description: 'Ordered by slot date then start time.',
        tags: ['Appointments'],
        security: bearer,
        parameters: [
          ...pageParams,
          { name: 'status', in: 'query', schema: { type: 'string', enum: APPOINTMENT_STATUSES } },
        ],
        responses: {
          200: ok('Appointments list', 'AppointmentListResponse'),
          ...withErrors([400, 401, 403], { 403: 'PATIENT or DOCTOR role required' }),
        },
      },
    },
    '/appointments/{id}': {
      get: {
        summary: 'Get appointment details by ID',
        tags: ['Appointments'],
        security: bearer,
        parameters: [idParam()],
        responses: {
          200: ok('Appointment detail', 'AppointmentDetailResponse'),
          ...withErrors([400, 401, 403, 404], { 403: 'Not the owner (unless ADMIN)' }),
        },
      },
    },
    '/appointments/{id}/status': {
      patch: {
        summary:
          'Update appointment status (DOCTOR confirm/complete/no-show/cancel, PATIENT cancel)',
        description:
          'Rules: confirm = doctor, before slot start; cancel = patient or doctor, before slot start, from PENDING or CONFIRMED (releases the slot); complete and no-show = doctor, from CONFIRMED, only after slot start. PENDING appointments whose slot started become EXPIRED via the maintenance job (not requestable). Errors are evaluated in this order: 404, 403 (patient requesting a non-cancel status), 403 (not the owner), 409 (invalid transition), 409 (timing).',
        tags: ['Appointments'],
        security: bearer,
        parameters: [idParam()],
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['status'],
            properties: {
              status: { type: 'string', enum: ['CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'] },
            },
          }),
        },
        responses: {
          200: ok('Status updated', 'AppointmentDetailResponse'),
          ...withErrors([400, 401, 403, 404, 409], {
            403: 'A patient requested a status other than CANCELLED, or the caller does not own the appointment',
            409: 'Invalid transition for the current status or actor, or wrong timing relative to the slot start',
          }),
        },
      },
    },
    '/admin/users': {
      get: {
        summary: 'List all users (ADMIN)',
        tags: ['Admin'],
        security: bearer,
        parameters: [
          ...pageParams,
          {
            name: 'role',
            in: 'query',
            schema: { type: 'string', enum: ['PATIENT', 'DOCTOR', 'ADMIN'] },
          },
          { name: 'isActive', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
          {
            name: 'isVerified',
            in: 'query',
            description: 'Filter doctors by verification state',
            schema: { type: 'string', enum: ['true', 'false'] },
          },
        ],
        responses: {
          200: ok('Users list', 'AdminUserListResponse'),
          ...withErrors([400, 401, 403], { 403: 'ADMIN role required' }),
        },
      },
    },
    '/admin/users/{id}': {
      patch: {
        summary: 'Update user account details / deactivate (ADMIN)',
        description:
          'Deactivating an account revokes all its refresh tokens and cancels its upcoming appointments. An admin cannot deactivate their own account.',
        tags: ['Admin'],
        security: bearer,
        parameters: [idParam()],
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            properties: {
              fullName: { type: 'string', minLength: 1, maxLength: 150 },
              phone: { type: 'string', maxLength: 30, pattern: '^\\+?[0-9 ().-]{6,30}$' },
              isActive: { type: 'boolean' },
            },
          }),
        },
        responses: {
          200: ok('User updated', 'AdminUserDetailResponse'),
          ...withErrors([400, 401, 403, 404], {
            403: 'ADMIN role required, or an admin tried to deactivate their own account',
            404: 'User not found',
          }),
        },
      },
    },
    '/admin/doctors/{id}/verify': {
      post: {
        summary: 'Verify a doctor (ADMIN)',
        description:
          'Makes the doctor publicly visible and able to publish availability. `id` is the doctor profile id (not the user id). Idempotent: verifying again keeps the first timestamp.',
        tags: ['Admin'],
        security: bearer,
        parameters: [idParam('id', 'Doctor profile id')],
        responses: {
          200: ok('Doctor verified', 'VerifiedDoctorResponse'),
          ...withErrors([400, 401, 403, 404], {
            403: 'ADMIN role required',
            404: 'Doctor not found',
          }),
        },
      },
    },
    '/admin/appointments': {
      get: {
        summary: 'Read-only oversight of all appointments (ADMIN)',
        tags: ['Admin'],
        security: bearer,
        parameters: [
          ...pageParams,
          { name: 'status', in: 'query', schema: { type: 'string', enum: APPOINTMENT_STATUSES } },
          { name: 'doctorId', in: 'query', schema: uuidSchema },
          { name: 'patientId', in: 'query', schema: uuidSchema },
        ],
        responses: {
          200: ok('Appointments list', 'AppointmentListResponse'),
          ...withErrors([400, 401, 403], { 403: 'ADMIN role required' }),
        },
      },
    },
  },
};
