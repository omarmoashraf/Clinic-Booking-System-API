/**
 * Public response shapes (docs/API.md). The single place that decides which
 * database fields leave the API; auth internals (password hashes, lockout
 * counters, token material) are never selected into these inputs.
 *
 * DATE columns come back as Dates at UTC midnight and TIME columns as Dates
 * anchored at the epoch, so slicing their ISO strings yields the stored
 * clinic wall-clock values independent of the server's timezone.
 */

export const toDateOnly = (date) => (date ? date.toISOString().slice(0, 10) : null);
export const toTimeOnly = (time) => time.toISOString().slice(11, 16);

const toSpecialty = (specialty) => ({ id: specialty.id, name: specialty.name });

export const toPublicSpecialty = (specialty) => ({
  id: specialty.id,
  name: specialty.name,
  createdAt: specialty.created_at,
});

export const toPublicSlot = (slot) => ({
  id: slot.id,
  date: toDateOnly(slot.date),
  startTime: toTimeOnly(slot.start_time),
  endTime: toTimeOnly(slot.end_time),
});

export const toPublicDoctor = (doctor) => ({
  id: doctor.id,
  fullName: doctor.user.full_name,
  specialty: toSpecialty(doctor.specialty),
  bio: doctor.bio,
});

export const toPublicAppointment = (appointment) => ({
  id: appointment.id,
  status: appointment.status,
  notes: appointment.notes,
  createdAt: appointment.created_at,
  updatedAt: appointment.updated_at,
  patient: {
    id: appointment.patient.id,
    fullName: appointment.patient.user.full_name,
  },
  doctor: {
    id: appointment.doctor.id,
    fullName: appointment.doctor.user.full_name,
    specialty: toSpecialty(appointment.doctor.specialty),
  },
  availability: toPublicSlot(appointment.availability),
});

const toAccount = (user) => ({
  id: user.id,
  email: user.email,
  fullName: user.full_name,
  phone: user.phone,
  role: user.role,
  isActive: user.is_active,
  createdAt: user.created_at,
  updatedAt: user.updated_at,
});

/** Admin view of an account; doctors also expose their verification state. */
export const toAdminUser = (user) => ({
  ...toAccount(user),
  ...(user.role === 'DOCTOR' &&
    user.doctor && {
      doctor: { id: user.doctor.id, isVerified: user.doctor.verified_at !== null },
    }),
});

/**
 * The account merged with its role-specific profile (GET /users/me and
 * PATCH /patients/me). Admins have no profile and get account data only.
 */
export const toMergedProfile = (user) => {
  const account = toAccount(user);

  switch (user.role) {
    case 'DOCTOR':
      return {
        ...account,
        doctor: {
          id: user.doctor.id,
          specialty: toSpecialty(user.doctor.specialty),
          bio: user.doctor.bio,
          isVerified: user.doctor.verified_at !== null,
        },
      };
    case 'PATIENT':
      return {
        ...account,
        patient: {
          id: user.patient.id,
          dateOfBirth: toDateOnly(user.patient.date_of_birth),
        },
      };
    case 'ADMIN':
      return account;
    default:
      throw new Error(`Unknown role: ${user.role}`);
  }
};
