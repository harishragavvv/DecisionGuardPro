// TEST FIXTURE ONLY — NEVER USE FOR REAL AUTHENTICATION.
// Uses a fake token to test Decision Guard Pro's evidence detection.

const TEST_TOKEN = "TEST_ONLY_FAKE_ACCESS_TOKEN";

export function saveTestToken() {
  localStorage.setItem("test_access_token", TEST_TOKEN);
}

export function readTestToken() {
  return localStorage.getItem("test_access_token");
}
