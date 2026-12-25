/** Offset pagination helpers shared by every paginated listing. */

export const toSkipTake = ({ page, limit }) => ({ skip: (page - 1) * limit, take: limit });

export const paginationMeta = ({ page, limit, total }) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});
