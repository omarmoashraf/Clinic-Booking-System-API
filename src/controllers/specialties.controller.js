import * as specialtiesService from '../services/specialties.service.js';

export const list = async (req, res) => {
  const { specialties, meta } = await specialtiesService.list(req.query);
  res.json({ status: 'success', data: specialties, meta });
};

export const getById = async (req, res) => {
  const specialty = await specialtiesService.getById(req.params.id);
  res.json({ status: 'success', data: specialty });
};

export const create = async (req, res) => {
  const specialty = await specialtiesService.create(req.body.name);
  res.status(201).json({ status: 'success', data: specialty });
};

export const update = async (req, res) => {
  const specialty = await specialtiesService.update(req.params.id, req.body.name);
  res.json({ status: 'success', data: specialty });
};

export const remove = async (req, res) => {
  await specialtiesService.remove(req.params.id);
  res.status(204).send();
};
