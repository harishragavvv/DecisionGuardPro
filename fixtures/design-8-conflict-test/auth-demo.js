// TEST FIXTURE ONLY — INTENTIONALLY CONFLICTING.
// Never use real credentials or deploy this code.

const TEST_TOKEN = "TEST_ONLY_FAKE_ACCESS_TOKEN";

export function saveTestToken() {
  localStorage.setItem("test_access_token", TEST_TOKEN);
}

export function readTestToken() {
  return localStorage.getItem("test_access_token");
}
