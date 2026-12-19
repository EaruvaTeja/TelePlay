import { describe, expect, it } from "vitest";
import { COPY, failureCopy, isTransientFailure } from "./loginText";

// T-U1.2.2-01..03 (unit layer): one rule decides the message for each kind of failure.
describe("failureCopy", () => {
  it("offline shows the connection message", () => {
    expect(failureCopy({ error: "NETWORK", message: "" }, "family")).toBe(COPY.network);
  });
  it("a timeout shows its own message, not the connection one", () => {
    expect(failureCopy({ error: "TIMEOUT", message: "" }, "family")).toBe(COPY.timeout);
    expect(COPY.timeout).not.toBe(COPY.network);
  });
  it("a 5xx shows the unavailable message", () => {
    expect(failureCopy({ error: "AUTH_FAILED", message: "", status: 500 }, "family")).toBe(COPY.unavailable);
    expect(failureCopy({ error: "AUTH_FAILED", message: "", status: 503 }, "guest")).toBe(COPY.unavailable);
  });
  it("a rejected code or PIN keeps the design message for its mode", () => {
    expect(failureCopy({ error: "AUTH_FAILED", message: "", status: 400 }, "family")).toBe(COPY.expiredFamily);
    expect(failureCopy({ error: "AUTH_FAILED", message: "", status: 401 }, "guest")).toBe(COPY.expiredGuest);
  });
  it("an answer without a session shows the session message", () => {
    expect(failureCopy({ error: "AUTH_FAILED", message: "", noSession: true }, "family")).toBe(COPY.noSession);
  });
});

describe("isTransientFailure", () => {
  it("offline, timeout and 5xx are transient: the code may still be valid", () => {
    expect(isTransientFailure({ error: "NETWORK", message: "" })).toBe(true);
    expect(isTransientFailure({ error: "TIMEOUT", message: "" })).toBe(true);
    expect(isTransientFailure({ error: "AUTH_FAILED", message: "", status: 502 })).toBe(true);
  });
  it("a rejection is not transient", () => {
    expect(isTransientFailure({ error: "AUTH_FAILED", message: "", status: 400 })).toBe(false);
    expect(isTransientFailure({ error: "AUTH_FAILED", message: "", status: 401 })).toBe(false);
  });
});
