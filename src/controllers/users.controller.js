import * as usersService from '../services/users.service.js';

export const getCurrentUser = async (req, res) => {
  const profile = await usersService.getCurrentUser(req.user.id);
  res.json({ status: 'success', data: profile });
};
