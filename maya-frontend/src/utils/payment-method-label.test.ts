import { describe, it, expect } from 'vitest';
import { paymentMethodLabel } from './payment-method-label';

describe('paymentMethodLabel', () => {
  it('shows the card type and its last 4 digits', () => {
    expect(paymentMethodLabel('VISA', '************1234')).toBe('VISA ···· 1234');
    expect(paymentMethodLabel(null, '************1234')).toBe('Card ···· 1234');
  });

  it('shows the wallet name, and never a card number, for HelaPay', () => {
    expect(paymentMethodLabel('HELAPAY', null)).toBe('HelaPay');
    expect(paymentMethodLabel('HELAPAY', '')).toBe('HelaPay');
  });

  it('never makes up digits when the card number is missing', () => {
    expect(paymentMethodLabel('VISA', null)).toBe('VISA (no card number)');
    expect(paymentMethodLabel('VISA', '****')).toBe('VISA (no card number)');
    expect(paymentMethodLabel(undefined, undefined)).toBe('Not recorded');
  });
});
