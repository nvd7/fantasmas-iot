import { ValidationError } from './errors.js';

class FieldError extends Error {}

const EMAIL_PATTERN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const INVISIBLE_CHARS = /[\u200B-\u200D\u2060\uFEFF]/g;

function fail(message) {
  throw new FieldError(message);
}

function normalize(value, { multiline = false } = {}) {
  if (typeof value !== 'string') fail('Valor inválido.');
  let text = value.normalize('NFC').replace(CONTROL_CHARS, '').replace(INVISIBLE_CHARS, '');
  text = multiline ? text.replace(/\r\n?/g, '\n') : text.replace(/\s+/g, ' ');
  return text.trim();
}

export function text({ min = 1, max = 500, multiline = false } = {}) {
  return (value) => {
    const result = normalize(value, { multiline });
    if (result.length < min) fail(`Informe ao menos ${min} caractere${min === 1 ? '' : 's'}.`);
    if (result.length > max) fail(`Use no máximo ${max} caracteres.`);
    if (!multiline && /[\r\n]/.test(result)) fail('Não use quebras de linha neste campo.');
    return result;
  };
}

export function optionalText({ max = 500, multiline = false } = {}) {
  return (value) => {
    if (value === undefined || value === null || value === '') return '';
    return text({ min: 0, max, multiline })(value);
  };
}

export function email() {
  return (value) => {
    const result = normalize(value).toLowerCase();
    if (result.length > 254 || !EMAIL_PATTERN.test(result)) fail('Informe um e-mail válido.');
    const [local] = result.split('@');
    if (local.length > 64) fail('Informe um e-mail válido.');
    return result;
  };
}

export function phone({ required = false } = {}) {
  return (value) => {
    if (value === undefined || value === null || value === '') {
      if (required) fail('Informe um telefone para contato.');
      return '';
    }
    const result = normalize(value);
    if (!/^[0-9+()\-\s.]{8,24}$/.test(result)) fail('Informe um telefone válido.');
    const digits = result.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) fail('Informe um telefone válido.');
    return result;
  };
}

export function httpsUrl({ required = false, max = 2048 } = {}) {
  return (value) => {
    if (value === undefined || value === null || value === '') {
      if (required) fail('Informe um endereço.');
      return null;
    }
    const result = normalize(value);
    if (result.length > max) fail('Endereço muito longo.');
    let parsed;
    try {
      parsed = new URL(result);
    } catch {
      fail('Informe um endereço válido (https://...).');
    }
    if (parsed.protocol !== 'https:') fail('Use um endereço https://.');
    if (parsed.username || parsed.password) fail('Endereço não pode conter credenciais.');
    if (!parsed.hostname || parsed.hostname.includes(' ')) fail('Informe um endereço válido.');
    return parsed.href;
  };
}

export function boolean() {
  return (value) => {
    if (value === true || value === 'true' || value === 1 || value === '1') return true;
    if (value === false || value === 'false' || value === 0 || value === '0') return false;
    fail('Valor inválido.');
  };
}

export function integer({ min = 0, max = 9999 } = {}) {
  return (value) => {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) fail('Valor inválido.');
    return parsed;
  };
}

export function oneOf(allowed) {
  return (value) => {
    if (!allowed.includes(value)) fail('Opção inválida.');
    return value;
  };
}

export function tags() {
  return (value) => {
    if (value === undefined || value === null || value === '') return '';
    let list = value;
    if (typeof value === 'string') list = value.split(',');
    if (!Array.isArray(list)) fail('Informe as tags separadas por vírgula.');
    const cleaned = list
      .map((tag) => normalize(String(tag)))
      .filter(Boolean)
      .map((tag) => {
        if (tag.length > 24) fail('Cada tag pode ter no máximo 24 caracteres.');
        return tag;
      });
    if (cleaned.length > 8) fail('Use no máximo 8 tags.');
    return cleaned.join(', ');
  };
}

export function validate(schema, body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError({ body: 'Corpo da requisição inválido.' });
  }
  const data = {};
  const fields = {};
  for (const [field, validator] of Object.entries(schema)) {
    try {
      data[field] = validator(body[field]);
    } catch (error) {
      if (error instanceof FieldError) {
        fields[field] = error.message;
      } else {
        throw error;
      }
    }
  }
  if (Object.keys(fields).length > 0) throw new ValidationError(fields);
  return data;
}

export function positiveId(value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > Number.MAX_SAFE_INTEGER) {
    throw new ValidationError({ id: 'Identificador inválido.' });
  }
  return parsed;
}
