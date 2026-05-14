// k6 load test for the gateway.
//
// Two scenarios run concurrently:
//   1. ttft_probe — 5 vus issue short prompts every 100ms, measure TTFT.
//   2. throughput  — 50 vus saturate with longer prompts, measure tok/s.
//
// Pass/fail thresholds are the SLO numbers from the README — if they
// regress, this fails CI and the deploy is blocked.

import http from 'k6/http';
import { check } from 'k6';
import { Trend } from 'k6/metrics';

const BASE = __ENV.BASE_URL ?? 'http://localhost:8080';
const KEY = __ENV.VNGPU_API_KEY ?? 'vng_live_dev';

export const ttft = new Trend('ttft_ms', true);

export const options = {
  scenarios: {
    ttft_probe: {
      executor: 'constant-arrival-rate',
      rate: 10,
      timeUnit: '1s',
      duration: '60s',
      preAllocatedVUs: 10,
      exec: 'probe',
    },
    throughput: {
      executor: 'constant-vus',
      vus: 50,
      duration: '60s',
      exec: 'saturate',
    },
  },
  thresholds: {
    'ttft_ms': ['p(50)<80', 'p(99)<180'],
    'http_req_failed': ['rate<0.001'],
  },
};

function streamChat(prompt) {
  const body = JSON.stringify({
    model: 'stub',
    messages: [{ role: 'user', content: prompt }],
    stream: true,
    max_tokens: 64,
  });
  const start = Date.now();
  const res = http.post(`${BASE}/v1/chat/completions`, body, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    responseType: 'text',
  });
  // The Server-Timing header carries TTFT for streaming responses.
  const st = res.headers['Server-Timing'];
  if (st) {
    const m = /ttft;dur=([0-9.]+)/.exec(st);
    if (m) ttft.add(parseFloat(m[1]));
  } else {
    ttft.add(Date.now() - start);
  }
  check(res, { '2xx': (r) => r.status >= 200 && r.status < 300 });
}

export function probe() {
  streamChat('Chào bạn');
}

export function saturate() {
  streamChat('Hãy giải thích cho tôi về kinh tế Việt Nam trong 100 từ.');
}
