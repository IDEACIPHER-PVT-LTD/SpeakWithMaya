"use client";

import { useEffect, useRef, useState } from "react";
import {
  API_BASE_URL,
  deleteAccount,
  normalizePhone,
  sendDeletionCode,
  verifyDeletionCode,
} from "@/lib/delete-account";

type Step = "phone" | "code" | "confirm" | "done";

const RESEND_SECONDS = 60;
const SUPPORT_EMAIL = "speakwithmaya.com@gmail.com";

const inputClass =
  "w-full px-4 py-3 rounded-xl border border-[#E2E8F0] bg-white text-[15px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#0D4EFD]/30 focus:border-[#0D4EFD]";
const primaryBtn =
  "inline-flex items-center justify-center px-6 py-3 rounded-full bg-[#0D4EFD] text-white text-[14.5px] font-semibold hover:bg-[#0B42D8] transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
const dangerBtn =
  "inline-flex items-center justify-center px-6 py-3 rounded-full bg-[#DC2626] text-white text-[14.5px] font-semibold hover:bg-[#B91C1C] transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
const linkBtn = "text-[13.5px] text-[#0D4EFD] underline font-medium disabled:text-[#94A3B8] disabled:no-underline";

export function DeleteAccountFlow() {
  const [step, setStep] = useState<Step>("phone");
  const [phoneInput, setPhoneInput] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  // Kept in memory only, for this one action; dropped once the account is deleted.
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const startOver = (message?: string) => {
    tokenRef.current = null;
    setCode("");
    setUnderstood(false);
    setStep("phone");
    setError(message ?? null);
  };

  const sendCode = async (target: string) => {
    setBusy(true);
    setError(null);
    const res = await sendDeletionCode(API_BASE_URL, target);
    setBusy(false);
    if (res.kind === "sent") {
      setPhone(target);
      setCode("");
      setStep("code");
      setResendIn(RESEND_SECONDS);
    } else if (res.kind === "not_registered") {
      setError("No SpeakwithMaya account uses this number. Check the number, or email us if you signed up with a different one.");
    } else if (res.kind === "not_allowed") {
      setError(`This account can't be deleted here. Please email ${SUPPORT_EMAIL}.`);
    } else {
      setError(res.message);
    }
  };

  const onSubmitPhone = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizePhone(phoneInput);
    if (!normalized) {
      setError("Please enter the mobile number you signed up with, for example 077 123 4567.");
      return;
    }
    void sendCode(normalized);
  };

  const onSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError("Please enter the 6-digit code we sent you.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await verifyDeletionCode(API_BASE_URL, phone, code);
    setBusy(false);
    if (res.kind === "verified") {
      tokenRef.current = res.token;
      setStep("confirm");
    } else {
      setError(res.message);
    }
  };

  const onDelete = async () => {
    const token = tokenRef.current;
    if (!token) return startOver("Your verification has expired. Please start again.");
    setBusy(true);
    setError(null);
    const res = await deleteAccount(API_BASE_URL, token);
    setBusy(false);
    if (res.kind === "deleted") {
      tokenRef.current = null;
      setStep("done");
    } else if (/start again/i.test(res.message)) {
      startOver(res.message);
    } else {
      setError(res.message);
    }
  };

  return (
    <div className="mb-10 p-6 sm:p-8 rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_4px_20px_rgba(15,23,42,0.04)]">
      {step !== "done" && (
        <>
          <h2 className="text-[18px] font-bold text-[#0F172A] mb-1">Delete your account here</h2>
          <p className="text-[13px] text-[#64748B] mb-5">
            Step {step === "phone" ? 1 : step === "code" ? 2 : 3} of 3
          </p>
        </>
      )}

      {step === "phone" && (
        <form onSubmit={onSubmitPhone} className="space-y-4" noValidate>
          <label htmlFor="delete-phone" className="block text-[14.5px] text-[#475569]">
            Enter the mobile number you use to sign in. We&rsquo;ll text you a code to confirm it&rsquo;s you.
          </label>
          <input
            id="delete-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="077 123 4567"
            value={phoneInput}
            onChange={(e) => setPhoneInput(e.target.value)}
            className={inputClass}
            disabled={busy}
          />
          <p className="text-[12.5px] text-[#94A3B8]">Outside Sri Lanka? Start with your country code, like +44.</p>
          <button type="submit" className={primaryBtn} disabled={busy || !phoneInput.trim()}>
            {busy ? "Sending…" : "Send code"}
          </button>
        </form>
      )}

      {step === "code" && (
        <form onSubmit={onSubmitCode} className="space-y-4" noValidate>
          <label htmlFor="delete-code" className="block text-[14.5px] text-[#475569]">
            Enter the 6-digit code we sent to <strong>{phone}</strong>. It expires in 5 minutes.
          </label>
          <input
            id="delete-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            className={`${inputClass} tracking-[0.3em] max-w-[220px]`}
            disabled={busy}
          />
          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" className={primaryBtn} disabled={busy || code.length !== 6}>
              {busy ? "Checking…" : "Verify"}
            </button>
            <button
              type="button"
              className={linkBtn}
              disabled={busy || resendIn > 0}
              onClick={() => void sendCode(phone)}
            >
              {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
            </button>
            <button type="button" className={linkBtn} disabled={busy} onClick={() => startOver()}>
              Change number
            </button>
          </div>
        </form>
      )}

      {step === "confirm" && (
        <div className="space-y-4">
          <p className="text-[14.5px] text-[#475569]">
            You&rsquo;re about to permanently delete the SpeakwithMaya account for <strong>{phone}</strong>. Your
            practice history, progress and recordings will be deleted, and any active subscription will be cancelled.
          </p>
          <label className="flex items-start gap-3 text-[14px] text-[#334155] cursor-pointer">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#DC2626]"
              disabled={busy}
            />
            <span>I understand this can&rsquo;t be undone.</span>
          </label>
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" className={dangerBtn} disabled={busy || !understood} onClick={() => void onDelete()}>
              {busy ? "Deleting…" : "Delete my account"}
            </button>
            <button type="button" className={linkBtn} disabled={busy} onClick={() => startOver()}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === "done" && (
        <div className="space-y-2" role="status">
          <h2 className="text-[18px] font-bold text-[#0F172A]">Your account has been deleted</h2>
          <p className="text-[14.5px] text-[#475569]">
            Your SpeakwithMaya account and its data have been deleted, and any active subscription has been cancelled.
            You can still create a new account in the app at any time.
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-4 p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[13.5px] text-[#B91C1C]">
          {error}
        </p>
      )}
    </div>
  );
}
