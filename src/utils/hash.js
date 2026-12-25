import bcrypt from 'bcrypt';

// bcrypt work factor: ~50-100 ms per hash on current server CPUs.
const BCRYPT_COST = 10;

export const hashPassword = (password) => bcrypt.hash(password, BCRYPT_COST);

export const comparePassword = (password, hash) => bcrypt.compare(password, hash);
