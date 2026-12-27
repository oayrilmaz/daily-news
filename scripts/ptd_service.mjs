// Never write upstream prose, identifiers, or arbitrary header values to public logs.
// The caller treats rate_limit_exceeded as permission for a bounded retry.
const known = new Set([
  'invalid_api_key', 'model_not_found', 'unsupported_parameter', 'unsupported_value',
  'invalid_json_schema', 'context_length_exceeded', 'server_error', 'invalid_request_error',
  'max_output_tokens', 'content_filter', 'max_tool_calls'
]);
const bounded = value => /^(?:0|[1-9]\d{0,8})$/.test(value ?? '') ? Number(value) : null;

function diagnostics(headers) {
  const parts = [];
  for (const unit of ['requests', 'tokens']) {
    const limit = bounded(headers?.get('x-ratelimit-limit-' + unit));
    const left = bounded(headers?.get('x-ratelimit-remaining-' + unit));
    if (limit > 0 && left !== null && left <= limit) {
      parts.push(unit + ' remaining ' + left + ' of ' + limit);
    }
  }
  const seconds = bounded(headers?.get('retry-after'));
  if (seconds !== null && seconds <= 86400) parts.push('retry after ' + seconds + 's');
  return parts;
}

export function classifyResponse(response, data) {
  const error = data?.error ?? data;
  const tags = [error?.code, error?.type].filter(v => typeof v === 'string' && v);
  const raw = typeof error === 'string' ? error : error?.message;
  const message = typeof raw === 'string' ? raw.slice(0, 2048) : '';
  const parts = response.status === 429 ? diagnostics(response.headers) : [];
  const result = code => ({code, detail: parts.join(', ')});
  const has = (...values) => values.some(value => tags.includes(value));

  // Check both fields. A generic or unfamiliar code can mask an actionable type.
  if (has('billing_hard_limit_reached', 'billing_limit_exceeded') ||
      /\bbilling (?:hard )?limit (?:has been )?(?:reached|exceeded)\b/i.test(message)) {
    return result('billing_hard_limit_reached');
  }
  if (has('insufficient_quota', 'quota_exceeded', 'insufficient_credits') ||
      /\b(?:exceeded your current quota|insufficient (?:quota|credits)|out of credits)\b/i.test(message)) {
    return result('insufficient_quota');
  }
  if (has('context_length_exceeded')) return result('context_length_exceeded');
  // Compare the request itself against the full allowance, not the remainder.
  const match = /\b(?:tokens per min(?:ute)?(?: \(TPM\))?|TPM)\s*:\s*limit (\d{1,9}), (?:used \d{1,9}, )?requested (\d{1,9})\b/i.exec(message);
  if (match && bounded(match[1]) > 0 && bounded(match[2]) !== null) {
    parts.unshift('tokens requested ' + Number(match[2]) + ' of ' + Number(match[1]) + ' per minute');
    if (Number(match[2]) > Number(match[1])) return result('request_too_large');
  }
  if (response.status === 413 || has('request_too_large') ||
      /\b(?:request (?:is )?too large|exceeds? the maximum context length)\b/i.test(message)) {
    return result('request_too_large');
  }
  if (response.status === 429) {
    // Do not infer permission to retry from Retry-After or depleted headers alone.
    if (data === undefined) parts.unshift('no readable JSON error');
    else if (!tags.length) parts.unshift('no error code or type');
    if (has('invalid_api_key', 'model_not_found')) return result(tags.find(tag => known.has(tag)));
    if (tags.some(tag => /quota|billing|credit|deactivated|suspended|too_large/i.test(tag))) return result('unknown');
    if (/\b(?:quota|billing|credits?|per day|TPD|RPD)\b/i.test(message)) return result('unknown');
    if (has('rate_limit_exceeded')) return result('rate_limit_exceeded');
  }
  return result(tags.find(tag => known.has(tag)) ??
    (tags.length || response.status === 429 ? 'unknown' : undefined));
}
