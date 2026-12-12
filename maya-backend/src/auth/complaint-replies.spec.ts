import { describe, expect, it, vi } from 'vitest';
import {
  COMPLAINT_REPLY_SMS,
  listMyComplaints,
  markComplaintReplySeen,
  resolveComplaintWithReply,
} from './complaint-replies.js';
import { renderSmsTemplate, smsSegments } from './sms/sms-template.js';

/** Minimal chainable Supabase fake: records each query and answers from `respond`. */
type Call = { table: string; op: string; payload?: any; filters: Array<[string, string, any]> };
function fakeDb(respond: (call: Call) => { data?: any; error?: any }) {
  const calls: Call[] = [];
  const db: any = {
    from(table: string) {
      const call: Call = { table, op: 'select', filters: [] };
      calls.push(call);
      const q: any = {
        select: (_cols?: string) => {
          if (call.op === 'select') call.op = 'select';
          return q;
        },
        update: (payload: any) => {
          call.op = 'update';
          call.payload = payload;
          return q;
        },
        eq: (col: string, val: any) => {
          call.filters.push(['eq', col, val]);
          return q;
        },
        order: () => q,
        limit: () => q,
        maybeSingle: () => Promise.resolve(respond(call)),
        then: (resolve: any, reject: any) => Promise.resolve(respond(call)).then(resolve, reject),
      };
      return q;
    },
  };
  return { db, calls };
}

const log = { log: vi.fn(), warn: vi.fn() };
const complaintRow = { id: 'c1', user_id: 'u1', display_name: 'Old Name', phone_number: '+94770000000' };

function standardDb() {
  return fakeDb((call) => {
    if (call.table === 'user_complaints' && call.op === 'select') return { data: complaintRow };
    if (call.table === 'profiles') return { data: { display_name: 'Nimali Perera', phone_number: '+94771111111' } };
    return { data: null, error: null };
  });
}

describe('resolveComplaintWithReply', () => {
  it('saves the reply, resolves, and sends one SMS to the current profile phone', async () => {
    const { db, calls } = standardDb();
    const sms = { sendRawMessage: vi.fn().mockResolvedValue({ success: true }) };
    const now = new Date('2026-12-12T10:00:00Z');

    const res = await resolveComplaintWithReply(db, sms, log, { complaintId: 'c1', reply: '  Fixed it!  ', sendSms: true, now });

    expect(res).toEqual({ success: true, id: 'c1', status: 'resolved', smsStatus: 'sent' });
    const save = calls.find((c) => c.op === 'update' && c.payload.admin_reply !== undefined)!;
    expect(save.payload).toMatchObject({
      status: 'resolved',
      admin_reply: 'Fixed it!',
      resolved_at: now.toISOString(),
      reply_seen_at: null,
    });
    expect(save.filters).toContainEqual(['eq', 'id', 'c1']);
    expect(sms.sendRawMessage).toHaveBeenCalledTimes(1);
    expect(sms.sendRawMessage).toHaveBeenCalledWith('+94771111111', expect.stringContaining('Hi Nimali, Maya here.'));
    const smsUpdate = calls.filter((c) => c.op === 'update').pop()!;
    expect(smsUpdate.payload.sms_status).toBe('sent');
    expect(smsUpdate.payload.sms_sent_at).toEqual(expect.any(String));
  });

  it('keeps the complaint resolved when the SMS fails', async () => {
    const { db, calls } = standardDb();
    const sms = { sendRawMessage: vi.fn().mockResolvedValue({ success: false, error: 'gateway down' }) };

    const res = await resolveComplaintWithReply(db, sms, log, { complaintId: 'c1', reply: 'Fixed', sendSms: true });

    expect(res.status).toBe('resolved');
    expect(res.smsStatus).toBe('failed');
    expect(calls.filter((c) => c.op === 'update').pop()!.payload).toMatchObject({ sms_status: 'failed', sms_sent_at: null });
  });

  it('treats a thrown SMS error as failed, not as a failed resolve', async () => {
    const { db } = standardDb();
    const sms = { sendRawMessage: vi.fn().mockRejectedValue(new Error('timeout')) };
    const res = await resolveComplaintWithReply(db, sms, log, { complaintId: 'c1', reply: 'Fixed', sendSms: true });
    expect(res.smsStatus).toBe('failed');
  });

  it('sends no SMS when sendSms is false', async () => {
    const { db, calls } = standardDb();
    const sms = { sendRawMessage: vi.fn() };

    const res = await resolveComplaintWithReply(db, sms, log, { complaintId: 'c1', reply: 'Fixed', sendSms: false });

    expect(res.smsStatus).toBe('skipped');
    expect(sms.sendRawMessage).not.toHaveBeenCalled();
    expect(calls.some((c) => c.table === 'profiles')).toBe(false);
    expect(calls.find((c) => c.op === 'update')!.payload.sms_status).toBe('skipped');
  });

  it('throws NotFound for an unknown complaint and writes nothing', async () => {
    const { db, calls } = fakeDb(() => ({ data: null }));
    await expect(
      resolveComplaintWithReply(db, {}, log, { complaintId: 'nope', reply: 'x', sendSms: true }),
    ).rejects.toThrow('Complaint not found.');
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('fails clearly when the reply columns are missing (migration 033 not applied)', async () => {
    const { db } = fakeDb((call) =>
      call.op === 'update' ? { error: { message: 'column "admin_reply" does not exist' } } : { data: complaintRow },
    );
    await expect(
      resolveComplaintWithReply(db, {}, log, { complaintId: 'c1', reply: 'x', sendSms: false }),
    ).rejects.toThrow(/admin_reply/);
  });

  it('caps the reply at 500 characters', async () => {
    const { db, calls } = standardDb();
    await resolveComplaintWithReply(db, {}, log, { complaintId: 'c1', reply: 'a'.repeat(900), sendSms: false });
    expect(calls.find((c) => c.op === 'update')!.payload.admin_reply).toHaveLength(500);
  });
});

describe('COMPLAINT_REPLY_SMS', () => {
  it('fits in one GSM-7 SMS even with a long name', () => {
    const text = renderSmsTemplate(COMPLAINT_REPLY_SMS, { name: 'Wickramasinghearachchige Dilrukshi' });
    expect(smsSegments(text)).toMatchObject({ segments: 1, unicode: false });
  });

  it('links to the web app', () => {
    expect(renderSmsTemplate(COMPLAINT_REPLY_SMS, { name: 'Nimali' })).toContain('https://app.speakwithmaya.com');
  });

  it('falls back to "there" without a name', () => {
    expect(renderSmsTemplate(COMPLAINT_REPLY_SMS, { name: '' })).toMatch(/^Hi there, Maya here\./);
  });
});

describe('listMyComplaints', () => {
  it("returns only the caller's complaints, mapped for the app", async () => {
    const { db, calls } = fakeDb(() => ({
      data: [
        { id: 'c2', message: 'Too fast', status: 'resolved', admin_reply: 'Fixed', resolved_at: 't2', reply_seen_at: null, created_at: 't1' },
        { id: 'c1', message: 'Hi', status: null, admin_reply: null, resolved_at: null, reply_seen_at: null, created_at: 't0' },
      ],
    }));

    const list = await listMyComplaints(db, 'u1');

    expect(calls[0].filters).toEqual([['eq', 'user_id', 'u1']]);
    expect(list).toEqual([
      { id: 'c2', message: 'Too fast', status: 'resolved', adminReply: 'Fixed', resolvedAt: 't2', replySeenAt: null, createdAt: 't1' },
      { id: 'c1', message: 'Hi', status: 'open', adminReply: null, resolvedAt: null, replySeenAt: null, createdAt: 't0' },
    ]);
  });
});

describe('markComplaintReplySeen', () => {
  it("only updates the caller's own complaint", async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ id: 'c1' }] }));
    const now = new Date('2026-12-12T10:00:00Z');

    const res = await markComplaintReplySeen(db, 'u1', 'c1', now);

    expect(res).toEqual({ success: true, updated: true });
    expect(calls[0].payload).toEqual({ reply_seen_at: now.toISOString() });
    expect(calls[0].filters).toEqual([
      ['eq', 'id', 'c1'],
      ['eq', 'user_id', 'u1'],
    ]);
  });

  it("reports updated=false for someone else's complaint (no row matched)", async () => {
    const { db } = fakeDb(() => ({ data: [] }));
    expect(await markComplaintReplySeen(db, 'intruder', 'c1')).toEqual({ success: true, updated: false });
  });
});
