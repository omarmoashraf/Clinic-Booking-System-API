import { Router } from 'express';
import adminRouter from './admin.routes.js';
import appointmentsRouter from './appointments.routes.js';
import authRouter from './auth.routes.js';
import doctorsRouter from './doctors.routes.js';
import healthRouter from './health.routes.js';
import patientsRouter from './patients.routes.js';
import specialtiesRouter from './specialties.routes.js';
import usersRouter from './users.routes.js';

/** Version 1 of the API, one router per resource. Mounted at /api/v1. */
const v1 = Router();

v1.use('/health', healthRouter);
v1.use('/auth', authRouter);
v1.use('/users', usersRouter);
v1.use('/doctors', doctorsRouter);
v1.use('/patients', patientsRouter);
v1.use('/specialties', specialtiesRouter);
v1.use('/appointments', appointmentsRouter);
v1.use('/admin', adminRouter);

export default v1;
