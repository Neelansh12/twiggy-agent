import { describe, expect, it } from 'vitest';
import { resolveApiBase } from './api';

describe('frontend API base', () => {
  it('uses the local backend in development when VITE_API_URL is not configured', () => {
    expect(resolveApiBase(undefined, true)).toBe('http://localhost:3000');
  });

  it('uses same-origin in production unless VITE_API_URL is configured', () => {
    expect(resolveApiBase(undefined, false)).toBe('');
    expect(resolveApiBase('https://api.example.com/', false)).toBe(
      'https://api.example.com',
    );
  });
});
