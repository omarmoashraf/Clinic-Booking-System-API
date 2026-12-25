import * as adminService from '../services/admin.service.js';

export const getUsers = async (req, res) => {
  const { users, meta } = await adminService.listUsers(req.query);
  res.json({ status: 'success', data: users, meta });
};

export const updateUser = async (req, res) => {
  const user = await adminService.updateUser(req.params.id, req.body, req.user.id);
  res.json({ status: 'success', data: user });
};

export const verifyDoctor = async (req, res) => {
  const doctor = await adminService.verifyDoctor(req.params.id);
  res.json({ status: 'success', data: doctor });
};

export const getAppointments = async (req, res) => {
  const { appointments, meta } = await adminService.listAppointments(req.query);
  res.json({ status: 'success', data: appointments, meta });
};
