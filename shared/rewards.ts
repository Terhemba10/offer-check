export const isRewardMessage = (text: string): boolean =>
  /\b(?:gift\s?cards?|vouchers?|rewards?)\b/i.test(text);

export const REWARD_WARNING_NEXT_STEP =
  'Do not share gift-card codes, payment details or personal information. Verify the message with whoever sent it before opening the link.';

export const REWARD_NEXT_STEPS = [
  'Open the reward link only if you were expecting it.',
  'Confirm the message with whoever sent it using a contact method you already trust.',
];

export const REWARD_UNVERIFIED_ACTION =
  'Do not open the link yet. Confirm the sender and link with whoever sent the reward using a contact method you already trust.';

export const REWARD_VERIFICATION_NOTE =
  'The sender domain is established and the link matches it, so nothing suspicious was found in these checks. A sender address can be faked, so open the reward only if you were expecting it and confirm it with whoever sent it.';
