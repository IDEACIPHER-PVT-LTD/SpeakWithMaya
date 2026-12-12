import { InternalServerErrorException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SmsDeliveryResult } from './sms/sms-gateway.interface.js';
import { renderSmsTemplate } from './sms/sms-template.js';

/**
 * Complaint replies: an admin resolves a complaint with a short reply. The learner sees it once
 * in the app (reply popup) and in Account -> My feedback, and can get an SMS telling them to look.
 * Needs migration 033 (admin_reply, resolved_at, reply_seen_at, sms_status, sms_sent_at).
 */

/** One GSM-7 SMS (under 160 characters). Does not include the reply itself: that is read in the web app (link below). */
export const COMPLAINT_REPLY_SMS =
  'Hi {{first_name|there}}, Maya here. We fixed the issue you reported. Read our reply and try again: https://app.speakwithmaya.com';

export const MAX_COMPLAINT_REPLY_LENGTH = 500;

export type ComplaintSmsStatus = 'sent' | 'failed' | 'skipped';

export interface ComplaintSmsSender {
  sendRawMessage?(phoneNumber: string, message: string): Promise<SmsDeliveryResult>;
}

interface Log {
  log(message: string): void;
  warn(message: string): void;
}

export interface MyComplaint {
  id: string;
  message: string;
  status: 'open' | 'resolved';
  adminReply: string | null;
  resolvedAt: string | null;
  replySeenAt: string | null;
  createdAt: string;
}

/**
 * Resolves the complaint with a reply and (optionally) texts the learner.
 * An SMS failure never undoes the resolve: the result says what happened to the SMS.
 * Saving clears reply_seen_at, so a new reply pops up again even if an older one was seen.
 */
export async function resolveComplaintWithReply(
  db: SupabaseClient,
  sms: ComplaintSmsSender,
  log: Log,
  input: { complaintId: string; reply: string; sendSms: boolean; now?: Date },
): Promise<{ success: true; id: string; status: 'resolved'; smsStatus: ComplaintSmsStatus }> {
  const reply = input.reply.trim().slice(0, MAX_COMPLAINT_REPLY_LENGTH);
  const nowIso = (input.now ?? new Date()).toISOString();

  const { data: complaint, error: findErr } = await db
    .from('user_complaints')
    .select('id, user_id, display_name, phone_number')
    .eq('id', input.complaintId)
    .maybeSingle();
  if (findErr) throw new InternalServerErrorException(`Could not load complaint: ${findErr.message}`);
  if (!complaint) throw new NotFoundException('Complaint not found.');

  const { error: saveErr } = await db
    .from('user_complaints')
    .update({
      status: 'resolved',
      admin_reply: reply,
      resolved_at: nowIso,
      reply_seen_at: null,
      sms_status: input.sendSms ? null : 'skipped',
      sms_sent_at: null,
      updated_at: nowIso,
    })
    .eq('id', input.complaintId);
  if (saveErr) throw new InternalServerErrorException(`Could not save the reply: ${saveErr.message}`);

  let smsStatus: ComplaintSmsStatus = 'skipped';
  if (input.sendSms) {
    // Prefer the learner's current profile phone and name (they may have changed since complaining)
    let phone: string = complaint.phone_number || '';
    let name: string = complaint.display_name || '';
    if (complaint.user_id) {
      const { data: profile } = await db
        .from('profiles')
        .select('display_name, phone_number')
        .eq('id', complaint.user_id)
        .maybeSingle();
      phone = profile?.phone_number || phone;
      name = profile?.display_name || name;
    }

    if (!phone || !sms.sendRawMessage) {
      smsStatus = 'failed';
      log.warn(`[Complaints] ${input.complaintId} resolved, SMS not sent (${!phone ? 'no phone number' : 'SMS provider cannot send messages'})`);
    } else {
      try {
        const res = await sms.sendRawMessage(phone, renderSmsTemplate(COMPLAINT_REPLY_SMS, { name }));
        smsStatus = res.success ? 'sent' : 'failed';
        if (!res.success) log.warn(`[Complaints] ${input.complaintId} resolved, SMS failed: ${res.error || 'unknown error'}`);
      } catch (e: any) {
        smsStatus = 'failed';
        log.warn(`[Complaints] ${input.complaintId} resolved, SMS failed: ${e?.message || e}`);
      }
    }

    await db
      .from('user_complaints')
      .update({ sms_status: smsStatus, sms_sent_at: smsStatus === 'sent' ? new Date().toISOString() : null })
      .eq('id', input.complaintId);
  }

  log.log(`[Complaints] ${input.complaintId} resolved with a reply (sms=${smsStatus})`);
  return { success: true, id: input.complaintId, status: 'resolved', smsStatus };
}

/** The learner's own complaints, newest first. */
export async function listMyComplaints(db: SupabaseClient, userId: string): Promise<MyComplaint[]> {
  const { data, error } = await db
    .from('user_complaints')
    .select('id, message, status, admin_reply, resolved_at, reply_seen_at, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new InternalServerErrorException(`Could not load your feedback: ${error.message}`);
  return ((data || []) as any[]).map((row) => ({
    id: row.id,
    message: row.message,
    status: row.status === 'resolved' ? 'resolved' : 'open',
    adminReply: row.admin_reply || null,
    resolvedAt: row.resolved_at || null,
    replySeenAt: row.reply_seen_at || null,
    createdAt: row.created_at,
  }));
}

/** The learner closed the reply popup. Only touches the caller's own complaint. */
export async function markComplaintReplySeen(
  db: SupabaseClient,
  userId: string,
  complaintId: string,
  now: Date = new Date(),
): Promise<{ success: true; updated: boolean }> {
  const { data, error } = await db
    .from('user_complaints')
    .update({ reply_seen_at: now.toISOString() })
    .eq('id', complaintId)
    .eq('user_id', userId)
    .select('id');
  if (error) throw new InternalServerErrorException(`Could not update your feedback: ${error.message}`);
  return { success: true, updated: Array.isArray(data) && data.length > 0 };
}
