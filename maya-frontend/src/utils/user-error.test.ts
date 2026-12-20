import { describe, it, expect } from 'vitest';
import { toUserMessage, displayMessage, NETWORK_ERROR_MESSAGE, GENERIC_ERROR_MESSAGE } from './user-error';

describe('toUserMessage', () => {
  it('turns the iOS cancelled-fetch error into the network message', () => {
    const err = new Error(
      'fetch failed: FetchRequestCanceledException: Fetch request has been canceled (at Expo/NativeResponse.swift:63)',
    );
    expect(toUserMessage(err, 'Could not send the code.')).toBe(NETWORK_ERROR_MESSAGE);
  });

  it.each([
    'Network request failed',
    'TypeError: Failed to fetch',
    'NetworkError when attempting to fetch resource.',
    'The operation was aborted.',
    'AbortError: signal is aborted without reason',
    'The request timed out.',
    'java.net.SocketTimeoutException: timeout',
    'Load failed',
  ])('treats "%s" as a network problem', (msg) => {
    expect(toUserMessage(new Error(msg))).toBe(NETWORK_ERROR_MESSAGE);
  });

  it.each([
    "TypeError: Cannot read properties of undefined (reading 'id')",
    'Unexpected token < in JSON at position 0',
    'Error: something at Object.<anonymous> (/app/index.js:10:5)',
    'Request failed with status code 500',
    'Internal Server Error',
    'undefined',
    '[object Object]',
  ])('hides technical text "%s" behind the fallback', (msg) => {
    expect(toUserMessage(new Error(msg), 'Could not send the code.')).toBe('Could not send the code.');
  });

  it('keeps a plain sentence the backend wrote for the user', () => {
    const msg = 'Please enter a valid Sri Lankan mobile number.';
    expect(toUserMessage(new Error(msg), 'fallback')).toBe(msg);
  });

  it('uses the generic message when there is no fallback', () => {
    expect(toUserMessage(new Error('TypeError: x is not a function'))).toBe(GENERIC_ERROR_MESSAGE);
  });

  it('accepts strings, empty values and non-errors', () => {
    expect(toUserMessage('Your session expired. Please log in again.')).toBe('Your session expired. Please log in again.');
    expect(toUserMessage(undefined, 'fallback')).toBe('fallback');
    expect(toUserMessage('', 'fallback')).toBe('fallback');
    expect(toUserMessage({ foo: 1 }, 'fallback')).toBe('fallback');
  });
});

describe('displayMessage (AlertHost)', () => {
  it('cleans error and warning text for learners, keeps raw text on admin pages', () => {
    const raw = 'fetch failed: FetchRequestCanceledException: Fetch request has been canceled (at Expo/NativeResponse.swift:63)';
    expect(displayMessage(raw, 'error', false)).toBe(NETWORK_ERROR_MESSAGE);
    expect(displayMessage(raw, 'warning', false)).toBe(NETWORK_ERROR_MESSAGE);
    expect(displayMessage(raw, 'error', true)).toBe(raw);
    expect(displayMessage('Saved!', 'success', false)).toBe('Saved!');
  });
});
