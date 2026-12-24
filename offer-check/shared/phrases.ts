/** Phrases that are common in job scams. Rules only; every hit is quoted back to the user. */
export type FlagKind = 'payment' | 'documents' | 'urgency' | 'process';

export interface Flag {
  kind: FlagKind;
  label: string;
  /** The exact words matched. */
  phrase: string;
  /** The sentence they appear in. */
  sentence: string;
}

const RULES: [FlagKind, string, RegExp][] = [
  ['payment', 'Asks for a fee', /\b(?:registration|processing|application|training|placement|onboarding|verification|clearance|medical|visa|insurance|administrat(?:ive|ion)|security|refundable)\s+(?:fee|charge|deposit|payment)s?\b/gi],
  ['payment', 'Asks you to pay', /\b(?:pay|send|transfer|deposit|remit)\s+(?:us\s+|me\s+)?(?:(?:a|an|the)\s+)?(?:(?:sum|amount|fee)\s+of\s+)?(?:(?:[$£€₦₹]|USD|GBP|EUR|NGN|INR|KES|GHS|ZAR)\s?\d[\d,.]*|money\b|(?:a |the )?(?:fee|deposit)\b)/gi],
  ['payment', 'Asks you to buy equipment', /\b(?:purchase|buy|pay for)\s+(?:your\s+|the\s+|a\s+)?(?:(?:work|office|training)\s+)?(?:equipment|laptop|software|starter kit|kit|materials|uniform)\b/gi],
  ['payment', 'Mentions a payment method scammers use', /\b(?:gift\s?cards?|bitcoin|usdt|crypto(?:currency)?\s+(?:wallet|payment|deposit)|western union|moneygram|wire transfer)\b/gi],
  ['payment', 'Cheque or overpayment arrangement', /\b(?:we(?:'ll| will) send you a (?:check|cheque)|(?:deposit|cash) (?:the|this) (?:check|cheque))\b/gi],
  ['documents', 'Asks for bank or card details', /\b(?:bank(?:ing)? (?:account )?(?:details|information|info|login)|account number|routing number|(?:credit|debit|atm) card (?:details|number)|BVN|one[- ]time (?:password|code)|OTP)\b/gi],
  ['documents', 'Asks for identity documents', /\b(?:(?:copy|photo|scan|picture) of (?:your )?(?:passport|national id|ID card|driver'?s licen[cs]e)|social security number|SSN|passport number|national identification number|NIN)\b/g],
  ['documents', 'Asks for identity documents', /\b(?:send|share|provide|submit|attach|upload)\b[^.!?\n]{0,40}?\b(?:passport|national id|id card|driver'?s licen[cs]e)\b/gi],
  ['urgency', 'Pressures you to act fast', /\b(?:urgent(?:ly)?|immediately|immediate (?:response|action|start|payment)|act (?:now|fast|quickly)|within (?:the next )?(?:\d{1,2}|twenty[- ]four|forty[- ]eight) ?(?:hours?|hrs?)|limited (?:slots?|positions?|spaces?)|(?:slots?|positions?|spaces?) (?:are )?(?:limited|filling)|respond (?:today|asap)|before (?:it(?:'s| is) )?too late|offer expires|last chance)\b/gi],
  ['process', 'Hiring through a chat app', /\b(?:interview|chat|contact|message|reach|text)\b[^.!?\n]{0,40}?\b(?:on|via|through)\s+(?:telegram|whats\s?app|signal|google hangouts|wickr)\b/gi],
  ['process', 'Offers a job without an interview', /\b(?:no interview (?:is )?(?:required|needed)|without (?:an |any )?interview)\b/gi],
];

// "We will never ask you to pay a fee" or "there is no registration fee" is a warning *against* paying.
const DENIAL = /\b(?:never|not|won't|will not|don't|do not|does not|doesn't)\s+(?:ever\s+)?(?:be\s+)?(?:ask(?:ed)?|require[ds]?|charge[ds]?|request(?:ed)?|need(?:ed)?|have to|expect(?:ed)?)\b[^,;:]{0,60}$|\b(?:no|without any|free of)\s+$/i;

const EMPLOYER_PAYS = /\b(?:we|company|employer)\s+(?:will\s+|would\s+|can\s+)?$/i;

/** Splits on sentence ends and line breaks, keeping "1.5" and "acme.com" together. */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

export function findFlags(text: string): Flag[] {
  const found: Flag[] = [];
  const seen = new Set<string>();
  for (const sentence of sentences(text.replace(/[\u2018\u2019]/g, "'"))) {
    for (const [kind, label, pattern] of RULES) {
      for (const match of sentence.matchAll(pattern)) {
        const phrase = match[0];
        const before = sentence.slice(0, match.index);
        if ((kind === 'payment' || kind === 'documents') && DENIAL.test(before)) continue;
        // "We pay $20 an hour" is salary, not a request.
        if (label === 'Asks you to pay' && /^pay\b/i.test(phrase) && EMPLOYER_PAYS.test(before)) continue;
        const key = `${label}|${phrase.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ kind, label, phrase, sentence: sentence.slice(0, 300) });
      }
    }
  }
  return found.slice(0, 20);
}
