import { describe, expect, it, vi } from "vitest";
import {
  normalizePhone,
  sendDeletionCode,
  verifyDeletionCode,
  deleteAccount,
  NETWORK_MESSAGE,
} from "./delete-account";

const API = "https://api.example.test";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("normalizePhone", () => {
  it.each([
    ["0771234567", "+94771234567"],
    ["771234567", "+94771234567"],
    ["+94 77 123 4567", "+94771234567"],
    ["94771234567", "+94771234567"],
    ["+44 7700 900123", "+447700900123"],
  ])("%s -> %s", (input, out) => {
    expect(normalizePhone(input)).toBe(out);
  });

  it.each(["", "abc", "12", "077-12"])("rejects %s", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

describe("sendDeletionCode", () => {
  it("sends in login mode, so no account is ever created", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(201, { success: true }));
    expect(await sendDeletionCode(API, "+94771234567", fetchFn)).toEqual({ kind: "sent" });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API}/v1/auth/otp/send`);
    expect(JSON.parse(String(init.body))).toEqual({ phoneNumber: "+94771234567", isLoginMode: true });
  });

  it("reports a number with no account", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(201, { success: false, notRegistered: true, message: "x" }));
    expect(await sendDeletionCode(API, "+94771234567", fetchFn)).toEqual({ kind: "not_registered" });
  });

  it("never uses the test-account bypass token", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(201, { success: true, isTestAccount: true, accessToken: "t" }));
    expect(await sendDeletionCode(API, "+94771234567", fetchFn)).toEqual({ kind: "not_allowed" });
  });

  it("passes on the backend's wait message", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(429, { statusCode: 429, message: "Please wait 42 seconds before requesting another code." }),
    );
    expect(await sendDeletionCode(API, "+94771234567", fetchFn)).toEqual({
      kind: "error",
      message: "Please wait 42 seconds before requesting another code.",
    });
  });

  it("hides network failures behind a plain message", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await sendDeletionCode(API, "+94771234567", fetchFn)).toEqual({ kind: "error", message: NETWORK_MESSAGE });
  });

  it("hides technical server text", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(500, { statusCode: 500, message: "Internal server error" }));
    const res = await sendDeletionCode(API, "+94771234567", fetchFn);
    expect(res.kind).toBe("error");
    expect(res.kind === "error" && res.message).not.toMatch(/internal/i);
  });
});

describe("verifyDeletionCode", () => {
  it("returns the access token in login mode", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(201, { success: true, accessToken: "tok" }));
    expect(await verifyDeletionCode(API, "+94771234567", "123456", fetchFn)).toEqual({ kind: "verified", token: "tok" });
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ phoneNumber: "+94771234567", code: "123456", isLoginMode: true });
  });

  it("shows the backend's wrong-code message", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(400, { statusCode: 400, message: "Invalid verification code. 2 attempts remaining." }),
    );
    expect(await verifyDeletionCode(API, "+94771234567", "000000", fetchFn)).toEqual({
      kind: "error",
      message: "Invalid verification code. 2 attempts remaining.",
    });
  });

  it("joins validation message arrays", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(400, { statusCode: 400, message: ["OTP must be exactly 6 digits."] }),
    );
    const res = await verifyDeletionCode(API, "+94771234567", "12", fetchFn);
    expect(res).toEqual({ kind: "error", message: "OTP must be exactly 6 digits." });
  });

  it("treats a success with no token as an error", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(201, { success: true }));
    expect((await verifyDeletionCode(API, "+94771234567", "123456", fetchFn)).kind).toBe("error");
  });
});

describe("deleteAccount", () => {
  it("calls DELETE /v1/auth/me with the bearer token", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(200, { success: true, message: "User deleted." }));
    expect(await deleteAccount(API, "tok", fetchFn)).toEqual({ kind: "deleted" });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API}/v1/auth/me`);
    expect(init.method).toBe("DELETE");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("asks to start again when the token has expired", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(401, { statusCode: 401, message: "Invalid Bearer token" }));
    const res = await deleteAccount(API, "tok", fetchFn);
    expect(res.kind).toBe("error");
    expect(res.kind === "error" && res.message).toMatch(/start again/i);
  });
});
