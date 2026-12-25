import * as doctorsService from '../services/doctors.service.js';

export const list = async (req, res) => {
  const { doctors, meta } = await doctorsService.list(req.query);
  res.json({ status: 'success', data: doctors, meta });
};

export const getById = async (req, res) => {
  const doctor = await doctorsService.getById(req.params.id);
  res.json({ status: 'success', data: doctor });
};

export const updateMe = async (req, res) => {
  const doctor = await doctorsService.updateOwnProfile(req.user.id, req.body);
  res.json({ status: 'success', data: doctor });
};
