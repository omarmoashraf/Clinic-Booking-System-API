import * as appointmentsService from '../services/appointments.service.js';

export const book = async (req, res) => {
  const appointment = await appointmentsService.book(req.user.id, req.body);
  res.status(201).json({ status: 'success', data: appointment });
};

export const listMine = async (req, res) => {
  const { appointments, meta } = await appointmentsService.listMine(req.user, req.query);
  res.json({ status: 'success', data: appointments, meta });
};

export const getById = async (req, res) => {
  const appointment = await appointmentsService.getById(req.user, req.params.id);
  res.json({ status: 'success', data: appointment });
};

export const updateStatus = async (req, res) => {
  const appointment = await appointmentsService.updateStatus(
    req.user,
    req.params.id,
    req.body.status
  );
  res.json({ status: 'success', data: appointment });
};
