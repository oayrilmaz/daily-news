import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyResponse} from './ptd_service.mjs';

const check = (error, headers, status = 429) =>
  classifyResponse(new Response(null, {status, headers}), error && {error});
const pace = {code: 'rate_limit_exceeded'};

test('account limits take precedence over generic, missing or conflicting error codes', () => {
  for (const error of [
    {code: 'PRIVATE_CODE', type: 'insufficient_quota'},
    {...pace, message: 'You exceeded your current quota, please check your plan.'},
    {message: 'Insufficient credits'}
  ]) assert.equal(check(error).code, 'insufficient_quota');
  assert.equal(check({...pace, type: 'billing_hard_limit_reached'}).code, 'billing_hard_limit_reached');
  assert.equal(check({...pace, type: 'billing_not_active'}).code, 'unknown');
  assert.equal(check({message: 'Billing hard limit has been reached.'}, {}, 400).code, 'billing_hard_limit_reached');
});

test('same rate code distinguishes a too-large request from a short-term token shortage', () => {
  const error = {...pace, message: 'Request too large for PRIVATE on tokens per min (TPM): Limit 5000, Requested 8000.'};
  assert.deepEqual(check(error), {code: 'request_too_large', detail: 'tokens requested 8000 of 5000 per minute'});
  assert.equal(check({...pace, message: 'TPM: Limit 8000, Used 0, Requested 8400.'}).code, 'request_too_large');
  assert.equal(check({...pace, message: 'Request too large.'}).code, 'request_too_large');
  assert.equal(check({...pace, message: 'TPM: Limit 5000, Used 4000, Requested 2000.'}).code, 'rate_limit_exceeded');
  assert.equal(check(pace, {'Retry-After': '25'}).code, 'rate_limit_exceeded');
  assert.equal(check({...pace, message: 'Requests per day exceeded.'}).code, 'unknown');
  assert.equal(check({...pace, type: 'invalid_api_key'}).code, 'invalid_api_key');
});

test('unreadable body with depleted headers explains the observed limits without authorizing a retry', () => {
  const headers = {
    'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-limit-tokens': '30000',
    'x-ratelimit-remaining-requests': '12', 'x-ratelimit-limit-requests': '60',
    'Retry-After': '18'
  };
  assert.deepEqual(check(undefined, headers), {
    code: 'unknown', detail: 'no readable JSON error, requests remaining 12 of 60, tokens remaining 0 of 30000, retry after 18s'
  });
  assert.deepEqual(check({message: 'PRIVATE'}), {code: 'unknown', detail: 'no error code or type'});
  assert.equal(check({code: 'PRIVATE_MARKER'}, headers).code, 'unknown');
});

test('sensitive or malformed fields are never echoed, and server retry behavior is preserved', () => {
  const headers = {'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-limit-tokens': '1234567890123',
    'x-ratelimit-remaining-requests': '3 PRIVATE', 'x-ratelimit-limit-requests': '4',
    'retry-after': '99999999', 'x-request-id': 'PRIVATE'};
  const unknown = {code: 'PRIVATE', type: 'PRIVATE', message: 'PRIVATE TPM: Limit 2000, Requested 1234567890123'};
  assert.deepEqual(check(unknown, headers), {code: 'unknown', detail: ''});
  assert.equal(check(undefined, {}, 503).code, undefined);
  assert.equal(check({type: 'server_error'}, {}, 503).code, 'server_error');
  assert.equal(check(unknown, {}, 503).code, 'unknown');
  assert.equal(check({code: 'invalid_api_key'}, {}, 401).code, 'invalid_api_key');
  assert.equal(check({type: 'invalid_request_error', code: 'context_length_exceeded'}, {}, 400).code, 'context_length_exceeded');
});
