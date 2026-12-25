import * as patientsService from '../services/patients.service.js';

export const updateMe = async (req, res) => {
  const profile = await patientsService.updateOwnProfile(req.user.id, req.body);
  res.json({ status: 'success', data: profile });
};
