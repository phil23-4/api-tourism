import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

export const options = {
  scenarios: {
    reads: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '30s', target: 10 },
        { duration: '2m', target: 10 },
        { duration: '30s', target: 0 },
      ],
      exec: 'reads',
    },
    writes: {
      executor: 'constant-vus',
      vus: 2,
      duration: '3m',
      exec: 'writes',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
};

const jsonHeaders = { 'Content-Type': 'application/json' };

export function setup() {
  if (!__ENV.EMAIL || !__ENV.PASSWORD) {
    throw new Error('EMAIL and PASSWORD are required for the load test');
  }

  const response = http.post(
    `${BASE_URL}/v1/auth/login`,
    JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASSWORD }),
    { headers: jsonHeaders }
  );

  check(response, { 'load-test login succeeded': (res) => res.status === 200 });

  const body = response.json();
  return {
    token: body.tokens.access.token,
    userId: body.user.id,
  };
}

const authHeaders = (token) => ({
  headers: {
    ...jsonHeaders,
    Authorization: `Bearer ${token}`,
  },
});

export function reads() {
  const paths = ['/v1/tours', '/v1/attractions', '/v1/destinations'];
  const path = paths[Math.floor(Math.random() * paths.length)];
  const response = http.get(`${BASE_URL}${path}`);

  check(response, { [`GET ${path} returned 200`]: (res) => res.status === 200 });
  sleep(0.5);
}

export function writes(data) {
  const response = http.patch(
    `${BASE_URL}/v1/users/${data.userId}`,
    JSON.stringify({ username: 'Load Test User' }),
    authHeaders(data.token)
  );

  check(response, { 'PATCH /v1/users/:userId returned 200': (res) => res.status === 200 });
  sleep(1);
}
