import { BadRequestException, Req, UnsupportedMediaTypeException } from '@nestjs/common';

// Each Nest controller receives the full request so path, query and body values
// can follow their respective Spring MVC binding rules.
export function route(controller, name, mapping, ...decorators) {
  const prototype = controller.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
  Req()(prototype, name, 0);
  for (const decorator of [mapping, ...decorators]) decorator(prototype, name, descriptor);
}

export function body(req) {
  if (!req.is(['application/json', 'application/*+json'])) {
    if (!req.get('content-length') || req.get('content-length') === '0') {
      throw new BadRequestException('Request body is required');
    }
    throw new UnsupportedMediaTypeException();
  }
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw new BadRequestException('Expected a JSON object');
  }
  return req.body;
}

export function integer(value, field, minimum = -2147483648) {
  const number = Number(value);
  if (!/^[+-]?\d+$/.test(String(value)) || number < minimum || number > 2147483647) {
    throw new BadRequestException(field + ' must be a valid integer');
  }
  return number;
}

export function stringField(value, field) {
  if (value == null) return null;
  if (typeof value === 'object') throw new BadRequestException(field + ' must be a string');
  return String(value);
}

export function dateField(value, field) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(new Date(value).getTime())) {
    return new Date(value).toISOString().slice(0, 10);
  }
  const match = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(value);
  if (!match || Number.isNaN(Date.parse(value))) {
    throw new BadRequestException(field + ' must be a date in yyyy-MM-dd format');
  }
  const calendarDate = match[1];
  const parsed = new Date(calendarDate + 'T00:00:00Z');
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== calendarDate) {
    throw new BadRequestException(field + ' must be a calendar date');
  }
  return calendarDate;
}
