import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

const PARAMS = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

export function passwordProblems(password) {
  const problems = [];
  if (typeof password !== 'string') return ['A senha precisa ser um texto.'];
  if (password.length < 12) problems.push('Use pelo menos 12 caracteres.');
  if (password.length > 200) problems.push('A senha pode ter no máximo 200 caracteres.');
  if (!/[a-z]/.test(password)) problems.push('Inclua uma letra minúscula.');
  if (!/[A-Z]/.test(password)) problems.push('Inclua uma letra maiúscula.');
  if (!/[0-9]/.test(password)) problems.push('Inclua um número.');
  if (!/[^A-Za-z0-9]/.test(password)) problems.push('Inclua um símbolo.');
  return problems;
}

export async function hashPassword(password) {
  const problems = passwordProblems(password);
  if (problems.length > 0) {
    throw new Error(problems.join(' '));
  }
  const salt = crypto.randomBytes(SALT_LENGTH);
  const derived = await scryptAsync(password, salt, KEY_LENGTH, PARAMS);
  return [
    'scrypt',
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString('base64url'),
    Buffer.from(derived).toString('base64url'),
  ].join('$');
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  const params = { N: Number(nRaw), r: Number(rRaw), p: Number(pRaw), maxmem: PARAMS.maxmem };
  if (!Number.isInteger(params.N) || !Number.isInteger(params.r) || !Number.isInteger(params.p)) {
    return false;
  }
  if (params.N < 16384 || params.N > 1048576 || params.r < 8 || params.p < 1) return false;

  let salt;
  let expected;
  try {
    salt = Buffer.from(saltRaw, 'base64url');
    expected = Buffer.from(hashRaw, 'base64url');
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length !== KEY_LENGTH) return false;

  try {
    const derived = await scryptAsync(password, salt, expected.length, params);
    return crypto.timingSafeEqual(Buffer.from(derived), expected);
  } catch {
    return false;
  }
}
