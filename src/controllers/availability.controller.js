import * as availabilityService from '../services/availability.service.js';

export const listForDoctor = async (req, res) => {
  const slots = await availabilityService.listAvailableSlots({
    doctorId: req.params.doctorId,
    ...req.query,
  });
  res.json({ status: 'success', data: slots });
};

export const create = async (req, res) => {
  const slot = await availabilityService.createSlot(req.user.id, req.body);
  res.status(201).json({ status: 'success', data: slot });
};

export const remove = async (req, res) => {
  await availabilityService.deleteSlot(req.user.id, req.params.id);
  res.status(204).send();
};
