export const isRewardMessage = (text: string): boolean =>
  /\b(?:gift\s?cards?|vouchers?|rewards?)\b/i.test(text);

export const REWARD_WARNING_NEXT_STEP =
  'Do not share gift-card codes, payment details or personal information. Verify the message with whoever sent it before opening the link.';

export const REWARD_NEXT_STEPS = [
  "If you weren't expecting it, confirm with the sender before opening.",
  'Use a contact method you already trust to confirm the message.',
];

export const REWARD_UNVERIFIED_ACTION = REWARD_NEXT_STEPS[0]!;

export const REWARD_VERIFICATION_NOTE =
  'The sender domain is established and the link matches it, so nothing suspicious was found in these checks. A sender address can be faked, so open the reward only if you were expecting it and confirm it with whoever sent it.';
