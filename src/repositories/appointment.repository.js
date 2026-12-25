import prisma from '../lib/prisma.js';
import { toSkipTake } from '../utils/pagination.js';
import { notStartedFilter, startedFilter } from './availability.repository.js';

export const ACTIVE_STATUSES = ['PENDING', 'CONFIRMED'];

// Relations every appointment response needs, and nothing more.
const publicInclude = {
  patient: { select: { id: true, user: { select: { full_name: true } } } },
  doctor: {
    select: {
      id: true,
      user: { select: { full_name: true } },
      specialty: { select: { id: true, name: true } },
    },
  },
  availability: { select: { id: true, date: true, start_time: true, end_time: true } },
};

export const findById = (id, client = prisma) =>
  client.appointment.findUnique({ where: { id }, include: publicInclude });

/**
 * Paginated appointments, chronological by slot. The ownership filter
 * (patientId or doctorId) is part of the SQL query, never applied in JS.
 */
export const findMany = async ({ patientId, doctorId, status, page, limit }, client = prisma) => {
  const where = {
    ...(patientId && { patient_id: patientId }),
    ...(doctorId && { doctor_id: doctorId }),
    ...(status && { status }),
  };

  const [appointments, total] = await Promise.all([
    client.appointment.findMany({
      where,
      ...toSkipTake({ page, limit }),
      orderBy: [
        { availability: { date: 'asc' } },
        { availability: { start_time: 'asc' } },
        { id: 'asc' },
      ],
      include: publicInclude,
    }),
    client.appointment.count({ where }),
  ]);

  return { appointments, total };
};

/** Insert inside the booking transaction, after the slot has been claimed. */
export const create = (data, client = prisma) =>
  client.appointment.create({ data, include: publicInclude });

/**
 * Compare-and-set status transition: moves the appointment only while its
 * status is still `fromStatus`. A count of 0 means a concurrent request won.
 */
export const updateStatusIfCurrent = ({ id, fromStatus, toStatus }, client = prisma) =>
  client.appointment.updateMany({
    where: { id, status: fromStatus },
    data: { status: toStatus },
  });

/**
 * Active appointments whose slot has not started, for one patient or doctor.
 * Used when an account is deactivated.
 */
export const findUpcomingActive = ({ patientId, doctorId, now }, client = prisma) =>
  client.appointment.findMany({
    where: {
      ...(patientId && { patient_id: patientId }),
      ...(doctorId && { doctor_id: doctorId }),
      status: { in: ACTIVE_STATUSES },
      availability: notStartedFilter(now),
    },
    select: { id: true, availability_id: true },
  });

/** Cancel the given appointments if they are still active. */
export const cancelActive = (ids, client = prisma) =>
  client.appointment.updateMany({
    where: { id: { in: ids }, status: { in: ACTIVE_STATUSES } },
    data: { status: 'CANCELLED' },
  });

/**
 * PENDING appointments whose slot started without confirmation become
 * EXPIRED. Idempotent: re-running matches nothing new.
 */
export const expireStalePending = (now = new Date(), client = prisma) =>
  client.appointment.updateMany({
    where: { status: 'PENDING', availability: startedFilter(now) },
    data: { status: 'EXPIRED' },
  });
