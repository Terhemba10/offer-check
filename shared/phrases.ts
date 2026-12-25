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
  ['payment', 'Asks for a fee', /\b(?:(?:registration|processing|application|training|placement|onboarding|verification|clearance|medical|visa|insurance|administrat(?:ive|ion)|security|refundable|exam(?:ination)?|screening|work permit|work|activation|joining|membership|unlock|release)\s+){1,3}(?:fee|charge|deposit|payment)s?\b/gi],
  ['payment', 'Requires a paid medical, training or visa step', /\bpaid\s+(?:medical|training|visa)\s+(?:test|exam(?:ination)?|screening|fee|charge|process|service)\b/gi],
  ['payment', 'Asks you to pay for medical, training or visa steps', /\bpay\s+for\s+(?:the\s+|your\s+)?(?:medical|training|visa)(?:\s+(?:test|exam(?:ination)?|screening|fee|charge|process|service))?\b/gi],
  ['payment', 'Asks you to send a currency amount', /\b(?:send|pay|transfer|deposit|remit)\s+(?:(?:[$£€₦₹]|AED|QAR|SAR|KWD|BHD|OMR|USD|GBP|EUR|NGN|INR|KES|GHS|ZAR|USDT|USDC|BTC|ETH)\s?\d[\d,.]*|\d[\d,.]*\s*(?:AED|QAR|SAR|KWD|BHD|OMR|USD|GBP|EUR|NGN|INR|KES|GHS|ZAR|USDT|USDC|BTC|ETH))\s+(?:for|towards)\s+[^.!?\n,;]{1,80}/gi],
  ['payment', 'Asks you to pay', /\b(?:pay|send|transfer|deposit|remit)\s+(?:us\s+|me\s+)?(?:(?:a|an|the)\s+)?(?:(?:sum|amount|fee)\s+of\s+)?(?:(?:[$£€₦₹]|AED|QAR|SAR|KWD|BHD|OMR|USD|GBP|EUR|NGN|INR|KES|GHS|ZAR|USDT|USDC|BTC|ETH)\s?\d[\d,.]*|\d[\d,.]*\s*(?:AED|QAR|SAR|KWD|BHD|OMR|USD|GBP|EUR|NGN|INR|KES|GHS|ZAR|USDT|USDC|BTC|ETH)|money\b|(?:a |the )?(?:fee|deposit)\b)/gi],
  ['payment', 'Asks you to buy equipment', /\b(?:purchase|buy|pay for)\s+(?:your\s+|the\s+|a\s+)?(?:(?:work|office|training)\s+)?(?:equipment|laptop|software|starter kit|kit|materials|uniform)\b/gi],
  ['payment', 'Requests use of your bank account', /\b(?:your|personal)\s+(?:personal\s+)?bank account\s+(?:is\s+)?(?:needed|required|necessary|must be used)\b/gi],
  ['payment', 'Asks you to receive and transfer payments', /\b(?:receive|accept|collect)\s+(?:the\s+)?(?:payments?|funds?|money)\s+(?:into|in|to)\s+(?:your\s+)?personal account\b[^.!?\n]{0,80}\btransfer\b/gi],
  ['payment', 'Offers commission for moving money', /\b(?:keep|keeping|retain|retaining)\s+(?:a\s+)?(?:\d+(?:\.\d+)?\s*%|ten percent|10 percent)\s+(?:of\s+(?:each|the)?\s*(?:payments?|transfers?|transactions?)\s+)?(?:as\s+)?commission\b/gi],
  ['payment', 'Asks you to buy or send gift cards or vouchers', /\b(?:buy|purchase|send|pay|deposit|transfer|load|share)\b[^.!?\n]{0,100}\b(?:gift\s?cards?|vouchers?)\b/gi],
  ['payment', 'Asks you to pay using a transfer or crypto service', /\b(?:buy|purchase|send|pay|deposit|transfer|load|share|remit)\b[^.!?\n]{0,100}\b(?:bitcoin|btc|usdt|crypto(?:currency)?|western union|moneygram|wire transfer)\b/gi],
  ['payment', 'Asks you to share gift-card codes or photos', /\b(?:share|send|transfer|load)\b[^.!?\n]{0,80}\b(?:codes?|photos?|pictures?)\b[^.!?\n]{0,50}\b(?:gift\s?cards?|vouchers?)\b/gi],
  ['payment', 'Cheque or overpayment arrangement', /\b(?:we(?:'ll| will) send you a (?:check|cheque)|(?:deposit|cash) (?:the|this) (?:check|cheque))\b/gi],
  ['documents', 'Asks for bank or card details', /\b(?:bank(?:ing)? (?:account )?(?:details|information|info|login)|account number|routing number|(?:credit|debit|atm) card (?:details|number)|BVN|one[- ]time (?:password|code)|OTP)\b/gi],
  ['documents', 'Asks for identity documents', /\b(?:(?:copy|photo|scan|picture) of (?:your )?(?:passport|national id|ID card|driver'?s licen[cs]e)|social security number|SSN|passport number|national identification number|NIN)\b/g],
  ['documents', 'Asks for identity documents', /\b(?:send|share|provide|submit|attach|upload)\b[^.!?\n]{0,40}?\b(?:passport|national id|id card|driver'?s licen[cs]e)\b/gi],
  ['urgency', 'Pressures you to act fast', /\b(?:urgent(?:ly)?|immediately|immediate (?:response|action|start|payment)|act (?:now|fast|quickly)|within (?:the next )?(?:\d{1,2}|twenty[- ]four|forty[- ]eight) ?(?:hours?|hrs?)|limited (?:slots?|positions?|spaces?)|(?:slots?|positions?|spaces?) (?:are )?(?:limited|filling)|respond (?:today|asap)|before (?:it(?:'s| is) )?too late|offer expires|last chance)\b/gi],
  ['process', 'Unsolicited contact about a job', /\bwe\s+(?:have\s+)?got\s+your\s+(?:phone\s+)?number\b/gi],
  ['process', 'Asks you to start through WhatsApp', /\breply\s+(?:yes|start)\s+(?:on|via|through)\s+whats?\s?app\b(?:[^.!?\n]{0,30}\bstart\b)?/gi],
  ['process', 'Promises high earnings for little work', /\b(?:earn|make)\s+(?:[$£€]\s?\d[\d,.]*|(?:AED|USD|GBP|EUR|NGN|INR|KES|GHS|ZAR)\s?\d[\d,.]*)\s+(?:daily|per day|a day)\b[^.!?\n]{0,80}\b(?:little|easy|simple)\s+work\b/gi],
  ['process', 'Pays for rating or liking online content', /\b(?:rate|review|like)\s+(?:hotels?|videos?|posts?)(?:\s*\/\s*(?:rate|review|like)\s+(?:hotels?|videos?|posts?))*[^.!?\n]{0,60}\bfor\s+(?:money|cash|payment)\b/gi],
  ['process', 'Hiring through a chat app', /\b(?:interview|chat|contact|message|reach|text)\b[^.!?\n]{0,40}?\b(?:on|via|through)\s+(?:telegram|whats\s?app|signal|google hangouts|wickr)\b/gi],
  ['process', 'Offers a job without an interview', /\b(?:no interview (?:is )?(?:required|needed)|without (?:an |any )?interview)\b/gi],
];

// "We will never ask you to pay a fee" or "there is no registration fee" is a warning *against* paying.
const DENIAL = /\b(?:never|not|won't|will not|don't|do not|does not|doesn't)\s+(?:ever\s+)?(?:be\s+)?(?:ask(?:ed)?|require[ds]?|charge[ds]?|request(?:ed)?|need(?:ed)?|have to|expect(?:ed)?)\b[^,;:]{0,60}$|\b(?:no|without any|free of)\s+$/i;

const EMPLOYER_PAYS = /\b(?:we|company|employer)\s+(?:will\s+|would\s+|can\s+)?$/i;

/** Splits on sentence ends and line breaks, keeping "1.5" and "acme.com" together. */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

export function findFlags(text: string): Flag[] {
  const found: { flag: Flag; sentenceIndex: number; start: number; end: number }[] = [];
  const seen = new Set<string>();
  for (const [sentenceIndex, sentence] of sentences(text.replace(/[\u2018\u2019]/g, "'")).entries()) {
    for (const [kind, label, pattern] of RULES) {
      for (const match of sentence.matchAll(pattern)) {
        const phrase = match[0];
        const before = sentence.slice(0, match.index);
        if (DENIAL.test(before)) continue;
        // "We pay $20 an hour" is salary, not a request.
        if (label === 'Asks you to pay' && /^pay\b/i.test(phrase) && EMPLOYER_PAYS.test(before)) continue;
        const key = `${label}|${phrase.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const start = match.index ?? 0;
        const end = start + phrase.length;
        const overlaps = found.some((entry) =>
          entry.sentenceIndex === sentenceIndex
          && entry.flag.kind === kind
          && start < entry.end
          && entry.start < end);
        if (overlaps) continue;
        found.push({
          flag: { kind, label, phrase, sentence: sentence.slice(0, 300) },
          sentenceIndex, start, end,
        });
      }
    }
  }
  return found.slice(0, 20).map(({ flag }) => flag);
}
