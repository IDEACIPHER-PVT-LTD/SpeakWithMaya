import type { Metadata } from "next";
import Link from "next/link";
import { LegalNavbar } from "@/components/LegalNavbar";
import { LegalFooter } from "@/components/LegalFooter";
import { DeleteAccountFlow } from "@/components/DeleteAccountFlow";

const SUPPORT_EMAIL = "speakwithmaya.com@gmail.com";
const MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
  "Delete my SpeakwithMaya account",
)}&body=${encodeURIComponent(
  "Please delete my SpeakwithMaya account and its data.\n\nMobile number on the account: \nName on the account (optional): ",
)}`;

export const metadata: Metadata = {
  title: "Delete Your Account - SpeakwithMaya",
  description:
    "Delete your SpeakwithMaya account and data on this page, in the app or by email, and see what is deleted.",
};

export default function DeleteAccountPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <LegalNavbar />

      <main className="flex-1 py-12 md:py-16">
        <div className="max-w-[920px] mx-auto px-5 sm:px-8">
          {/* Header Banner */}
          <div className="mb-10 text-center md:text-left">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#EDF3FE] text-[#0D4EFD] text-[12px] font-semibold tracking-wide uppercase mb-4">
              <span className="w-2 h-2 rounded-full bg-[#10B981]"></span>
              Account & Data Deletion
            </div>
            <h1 className="text-3xl sm:text-4xl md:text-[42px] font-extrabold tracking-[-0.03em] text-[#0F172A] leading-tight mb-4">
              Delete your SpeakwithMaya account
            </h1>
            <p className="text-[15px] sm:text-[16px] text-[#64748B] max-w-[720px] leading-relaxed">
              You can delete your <strong>SpeakwithMaya</strong> account and its data at any time: right here, in the app, or by email. SpeakwithMaya is operated by <strong>IDEACIPHER (PVT) LTD</strong>.
            </p>
          </div>

          {/* Main action: verify the number by SMS code, then delete */}
          <DeleteAccountFlow />

          {/* Content Document */}
          <div className="bg-white rounded-3xl border border-[#E2E8F0] p-6 sm:p-10 md:p-12 shadow-[0_8px_30px_rgba(15,23,42,0.03)] space-y-10 text-[14.5px] text-[#334155] leading-relaxed">
            <section className="space-y-3">
              <h3 className="text-[18px] font-bold text-[#0F172A] tracking-[-0.01em]">
                Delete it in the app
              </h3>
              <ol className="list-decimal pl-6 space-y-1.5 text-[#475569]">
                <li>Open SpeakwithMaya and sign in.</li>
                <li>Go to <strong>Account</strong>.</li>
                <li>Tap <strong>Delete Account</strong> and confirm.</li>
              </ol>
              <p>Your account is deleted straight away.</p>
            </section>

            <section className="space-y-3">
              <h3 className="text-[18px] font-bold text-[#0F172A] tracking-[-0.01em]">
                No longer have your number?
              </h3>
              <p>
                Email us from any device with the mobile number you signed up with. We process email requests within 14 business days and reply when it is done.
              </p>
              <a
                href={MAILTO}
                className="inline-flex items-center justify-center px-5 py-2.5 rounded-full border border-[#0D4EFD] text-[#0D4EFD] text-[14px] font-semibold hover:bg-[#EDF3FE] transition-colors"
              >
                Email a deletion request
              </a>
              <p className="text-[13px] text-[#64748B]">
                Or write to{" "}
                <a href={MAILTO} className="text-[#0D4EFD] underline font-medium">
                  {SUPPORT_EMAIL}
                </a>{" "}
                with the subject &ldquo;Delete my SpeakwithMaya account&rdquo;.
              </p>
            </section>

            <section className="space-y-3">
              <h3 className="text-[18px] font-bold text-[#0F172A] tracking-[-0.01em]">
                Subscriptions
              </h3>
              <p>
                Deleting your account also cancels an active Premium subscription paid through PayHere and a Starter plan billed by your mobile operator, so you are not charged again. Payments already made are covered by our{" "}
                <Link href="/refund" className="text-[#0D4EFD] underline font-medium">
                  Refund Policy
                </Link>
                .
              </p>
            </section>

            <section className="space-y-3">
              <h3 className="text-[18px] font-bold text-[#0F172A] tracking-[-0.01em]">
                What is deleted
              </h3>
              <ul className="list-disc pl-6 space-y-1.5 text-[#475569]">
                <li>Your profile: mobile number, name, language and level settings.</li>
                <li>Your practice history: calls, recordings, transcripts, grammar corrections and feedback.</li>
                <li>Your progress: roadmap levels and minutes used.</li>
                <li>Your subscription, and everything in your payment records that identifies you (see below).</li>
                <li>Your sign-in and phone verification records.</li>
              </ul>
              <p>Deletion is permanent. A deleted account cannot be restored.</p>
            </section>

            <section className="space-y-3">
              <h3 className="text-[18px] font-bold text-[#0F172A] tracking-[-0.01em]">
                What may be kept, and for how long
              </h3>
              <ul className="list-disc pl-6 space-y-1.5 text-[#475569]">
                <li>
                  Encrypted daily backups of our database may still hold a copy for up to 7 days, until those backups expire. They are not used for anything else.
                </li>
                <li>
                  A record of each payment you made: amount, date, plan, whether it went through, and the PayHere order and payment numbers. Your name, phone number and card details are removed from it. We keep these for our accounts and tax, and to handle payment disputes and refunds.
                </li>
                <li>
                  A note that your account was deleted, and when. It does not include your name or phone number.
                </li>
                <li>
                  A one-way code made from your phone number, which cannot be turned back into the number. It only records which one-time offers (such as the introductory price or a free pass) that number has already used, so they cannot be claimed again with a new account.
                </li>
                <li>
                  Call-cost figures we use for our own accounts, with nothing linking them to you.
                </li>
                <li>
                  Payment records held by PayHere and by your mobile operator, under their own rules and the law.
                </li>
                <li>
                  Information we must keep for fraud prevention, security or a legal requirement, only for as long as that requirement lasts.
                </li>
              </ul>
              <p>
                More detail is in our{" "}
                <Link href="/privacy" className="text-[#0D4EFD] underline font-medium">
                  Privacy Policy
                </Link>
                .
              </p>
            </section>
          </div>
        </div>
      </main>

      <LegalFooter active="delete-account" />
    </div>
  );
}
