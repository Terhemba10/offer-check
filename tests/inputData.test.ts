import { describe, expect, it } from 'vitest';
import { decodeRunInput, encodeRunInput } from '../server/inputData.ts';

describe('run input text storage', () => {
  it('keeps old plain-text rows readable', () => {
    const message = 'Please review my offer for Cloud Support Engineer.';
    expect(decodeRunInput(message)).toEqual({ message, jobPostingUrl: null });
  });

  it('round-trips a job posting link without changing the message', () => {
    const message = 'Job title: Cloud Support Engineer';
    const jobPostingUrl = 'https://acme.com/jobs/cloud-support-engineer';
    expect(decodeRunInput(encodeRunInput(message, jobPostingUrl))).toEqual({ message, jobPostingUrl });
  });

  it('leaves plain text unchanged when no posting link is supplied', () => {
    const message = 'Please review my offer.';
    expect(encodeRunInput(message, null)).toBe(message);
    expect(decodeRunInput(message)).toEqual({ message, jobPostingUrl: null });
  });

  it('keeps malformed prefixed legacy text readable', () => {
    const message = 'OFFER_CHECK_INPUT_V1:not-json';
    expect(decodeRunInput(message)).toEqual({ message, jobPostingUrl: null });
  });
});
