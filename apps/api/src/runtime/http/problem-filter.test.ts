import {
  BadRequestException,
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { appError, err, ok, validationError } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { AppErrorException, orProblem, toAppError } from './problem-filter.ts';

function fastifyError(statusCode: number, code = 'FST_ERR_CTP_INVALID_MEDIA_TYPE'): Error {
  return Object.assign(new Error('raw framework message'), { statusCode, code });
}

describe('toAppError', () => {
  it('returns the error of an AppErrorException unchanged', () => {
    const error = validationError([{ path: 'title', code: 'too_small', message: 'Too short.' }]);

    expect(toAppError(new AppErrorException(error))).toBe(error);
  });

  it.each([
    [new NotFoundException(), 'not_found'],
    [new BadRequestException('internal detail'), 'bad_request'],
    [new PayloadTooLargeException(), 'payload_too_large'],
    [fastifyError(415), 'unsupported_media_type'],
    [fastifyError(400, 'FST_ERR_CTP_INVALID_JSON_BODY'), 'bad_request'],
    [fastifyError(413, 'FST_ERR_CTP_BODY_TOO_LARGE'), 'payload_too_large'],
    [new HttpException('Gone', 410), 'bad_request'],
  ])('maps the client error %s to %s, with its own safe message', (exception, code) => {
    const error = toAppError(exception);

    expect(error?.code).toBe(code);
    expect(error?.message).not.toMatch(/internal detail|raw framework message/);
  });

  it.each([
    ['a plain error', new Error('database password rejected')],
    ['a server error of the framework', new HttpException('down', 503)],
    [
      'a status code on an error that is not the framework',
      Object.assign(new Error('x'), { statusCode: 400 }),
    ],
    ['a Fastify error with a server status', fastifyError(500, 'FST_ERR_SOMETHING')],
    ['a thrown string', 'boom'],
    ['nothing', undefined],
  ])('treats %s as a defect', (_, exception) => {
    expect(toAppError(exception)).toBeNull();
  });
});

describe('orProblem', () => {
  it('returns the value of a success and throws the error of a failure', () => {
    const conflict = appError('conflict', 'The handle is taken.');

    expect(orProblem(ok(3))).toBe(3);
    expect(() => orProblem(err(conflict))).toThrow(AppErrorException);
    expect(() => orProblem(err(conflict))).toThrow('The handle is taken.');
  });
});
