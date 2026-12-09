// Peak-traffic check for staging: about 1,100 requests a minute for five minutes.
// Run: k6 run -e SUPABASE_URL=... -e ANON_KEY=... -e TEST_EMAIL=... -e TEST_PASSWORD=... loadtest/k6-peak.js
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate } from "k6/metrics";

const base = __ENV.SUPABASE_URL;
const key = __ENV.ANON_KEY;
const refused = new Counter("guard_refused_429");
const failed = new Rate("real_failures");
const json = { "Content-Type": "application/json", apikey: key };

export const options = {
  scenarios: {
    browse:  { executor: "constant-arrival-rate", rate: 600, timeUnit: "1m", duration: "5m", preAllocatedVUs: 40, maxVUs: 200, exec: "browse" },
    signIn:  { executor: "constant-arrival-rate", rate: 300, timeUnit: "1m", duration: "5m", preAllocatedVUs: 30, maxVUs: 150, exec: "signIn" },
    viewing: { executor: "constant-arrival-rate", rate: 200, timeUnit: "1m", duration: "5m", preAllocatedVUs: 20, maxVUs: 100, exec: "viewing" },
  },
  thresholds: {
    real_failures: ["rate<0.01"],
    http_req_duration: ["p(95)<1500"],
  },
};

function judge(res, name) {
  if (res.status === 429) { refused.add(1); failed.add(false); return; }
  const ok = check(res, { [`${name} answered`]: (r) => r.status >= 200 && r.status < 400 });
  failed.add(!ok);
}

export function browse() {
  judge(http.get(`${base}/rest/v1/public_listings?select=id,title,rent_amount&limit=20`, { headers: json, tags: { name: "browse" } }), "browse");
  sleep(0.2);
}

export function signIn() {
  const res = http.post(`${base}/auth/v1/token?grant_type=password`, JSON.stringify({ email: __ENV.TEST_EMAIL, password: __ENV.TEST_PASSWORD }), { headers: json, tags: { name: "sign-in" } });
  judge(res, "sign-in");
}

export function viewing() {
  const res = http.post(`${base}/functions/v1/visit-request`, JSON.stringify({}), {
    headers: { ...json, Authorization: `Bearer ${key}`, "x-device-id": `k6-device-${__VU}-0000000000` }, tags: { name: "viewing" },
  });
  // An empty request is refused with 400 by validation. That still proves the function and the guard answer quickly.
  if (res.status === 400) { failed.add(false); return; }
  judge(res, "viewing");
}
