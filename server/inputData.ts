const PREFIX = 'OFFER_CHECK_INPUT_V1:';

export interface RunInputData {
  message: string;
  jobPostingUrl: string | null;
}

export function encodeRunInput(message: string, jobPostingUrl: string | null): string {
  if (!jobPostingUrl) return message;
  return `${PREFIX}${JSON.stringify({ message, jobPostingUrl })}`;
}

export function decodeRunInput(stored: string): RunInputData {
  if (!stored.startsWith(PREFIX)) return { message: stored, jobPostingUrl: null };
  try {
    const value: unknown = JSON.parse(stored.slice(PREFIX.length));
    if (typeof value === 'object' && value !== null
      && 'message' in value && typeof value.message === 'string'
      && 'jobPostingUrl' in value && typeof value.jobPostingUrl === 'string') {
      return { message: value.message, jobPostingUrl: value.jobPostingUrl };
    }
  } catch {
    // A malformed or legacy text value must remain readable as-is.
  }
  return { message: stored, jobPostingUrl: null };
}
