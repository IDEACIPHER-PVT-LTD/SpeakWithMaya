import PDFDocument from 'pdfkit';
import type { InvoiceRow } from './email-store.js';

export interface InvoiceHeader {
  companyName: string;
  postalAddress: string;
  supportEmail: string;
}

export interface BilledTo {
  name: string | null;
  email: string | null;
  phone: string | null;
}

const INK = '#0f172a';
const MUTED = '#64748b';
const SOFT = '#475569';
const FAINT = '#94a3b8';
const BLUE = '#0052FF';
const TOTAL_BLUE = '#0D4EFD';
const GREEN = '#059669';
const PANEL = '#F8FAFC';
const HEAD_ROW = '#EFF6FF';
const HEAD_INK = '#0C1B33';
const RULE = '#e2e8f0';

export function formatLkr(n: number): string {
  return `LKR ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const colomboDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', day: 'numeric', month: 'short', year: 'numeric' });
const colomboTime = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', hour: 'numeric', minute: '2-digit', hour12: true });

/** "13 Dec 2026" in Colombo time. */
export function colomboDayLabel(d: Date): string {
  return colomboDay.format(d);
}

/** Visa ending 4242 / Card ending 4242 / Card payment. */
export function cardLabel(inv: Pick<InvoiceRow, 'cardBrand' | 'cardLast4'>): string {
  if (inv.cardLast4) return `${inv.cardBrand ?? 'Card'} ending ${inv.cardLast4}`;
  return 'Card payment';
}

/** Draws the A4 invoice from the canvas "PDF invoice" board. English only; standard fonts. */
export function renderInvoicePdf(inv: InvoiceRow, header: InvoiceHeader, billedTo: BilledTo, opts: { compress?: boolean } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      compress: opts.compress ?? true,
      info: { Title: `Invoice ${inv.invoiceNo}`, Author: header.companyName },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const L = 48;
    const R = 595.28 - 48;
    const W = R - L;
    const day = colomboDayLabel(inv.paidAt);

    // Logo and company block
    doc.font('Helvetica-Bold').fontSize(22).fillColor(INK).text('Speakwith', L, 48, { continued: true }).fillColor(BLUE).text('Maya');
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text([header.companyName, header.postalAddress, header.supportEmail].join('\n'), L, 78, { width: 260, lineGap: 3 });

    // Invoice block (right)
    doc.font('Helvetica-Bold').fontSize(26).fillColor(INK).text('Invoice', L, 44, { width: W, align: 'right' });
    const meta: [string, string, string][] = [
      ['Invoice no. ', inv.invoiceNo, INK],
      ['Date ', day, INK],
      ['Status ', 'Paid', GREEN],
    ];
    meta.forEach(([label, value, color], i) => {
      const y = 80 + i * 14;
      const valueWidth = doc.font('Helvetica-Bold').fontSize(9).widthOfString(value);
      doc.fillColor(color).text(value, R - valueWidth, y, { lineBreak: false });
      const labelWidth = doc.font('Helvetica').widthOfString(label);
      doc.fillColor(MUTED).text(label, R - valueWidth - labelWidth, y, { lineBreak: false });
    });

    // Billed to / Paid with panels
    const panelY = 150;
    const panelW = (W - 24) / 2;
    const panels: [string, string[]][] = [
      ['Billed to', [billedTo.name || 'Maya learner', billedTo.email, billedTo.phone].filter((s): s is string => Boolean(s))],
      [
        'Paid with',
        [cardLabel(inv), inv.payherePaymentId ? `PayHere ref. ${inv.payherePaymentId}` : null, `${day}, ${colomboTime.format(inv.paidAt)}`].filter(
          (s): s is string => Boolean(s),
        ),
      ],
    ];
    panels.forEach(([title, lines], i) => {
      const x = L + i * (panelW + 24);
      doc.roundedRect(x, panelY, panelW, 78, 12).fill(PANEL);
      doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED).text(title, x + 14, panelY + 14, { width: panelW - 28 });
      doc.font('Helvetica').fontSize(9).fillColor(INK).text(lines.join('\n'), x + 14, panelY + 30, { width: panelW - 28, lineGap: 3 });
    });

    // Item table
    const cols = { item: L + 12, period: L + 12 + W * (3 / 9), qty: L + W * (6 / 9), amount: R - 12 };
    const qtyW = W / 9;
    let y = 256;
    doc.roundedRect(L, y, W, 30, 8).fill(HEAD_ROW);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(HEAD_INK);
    doc.text('Item', cols.item, y + 10, { lineBreak: false });
    doc.text('Period', cols.period, y + 10, { lineBreak: false });
    doc.text('Qty', cols.qty, y + 10, { width: qtyW, align: 'center', lineBreak: false });
    doc.text('Amount', L, y + 10, { width: W - 12, align: 'right', lineBreak: false });
    y += 30;
    for (const item of inv.items) {
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(item.label, cols.item, y + 12, { width: W * (3 / 9) - 12 });
      doc.font('Helvetica').fillColor(SOFT).text(item.period ?? '—', cols.period, y + 12, { width: W * (3 / 9) - 12 });
      doc.fillColor(INK).text(String(item.qty), cols.qty, y + 12, { width: qtyW, align: 'center' });
      doc.text(formatLkr(item.amount), L, y + 12, { width: W - 12, align: 'right' });
      y += 36;
      doc.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor(RULE).stroke();
    }

    // Total
    y += 14;
    const total = formatLkr(inv.amount);
    doc.font('Helvetica-Bold').fontSize(13);
    const totalW = doc.widthOfString(total);
    doc.fillColor(TOTAL_BLUE).text(total, R - 12 - totalW, y, { lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(11).fillColor(INK);
    const labelW = doc.widthOfString('Total paid');
    doc.text('Total paid', R - 12 - totalW - 40 - labelW, y + 1.5, { lineBreak: false });

    // Footer: drawn inside the bottom margin, so lift the margin or pdfkit starts a second page.
    doc.page.margins.bottom = 0;
    const footY = 841.89 - 40 - 40;
    doc.moveTo(L, footY).lineTo(R, footY).lineWidth(1).strokeColor(RULE).stroke();
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(FAINT)
      .text(
        'Thank you for practising with Maya. Questions about this invoice? Reply to the email it came with. This invoice was made by computer and needs no signature.',
        L,
        footY + 12,
        { width: W, lineGap: 2 },
      );

    doc.end();
  });
}
