import { findFlags } from '../../shared/phrases.ts';
import { result, type Check } from './types.ts';

export const redFlags: Check = async ({ text }) => {
  const flags = findFlags(text);
  if (!flags.length) return result('pass', 'No payment requests or pressure phrases matched the rules.');
  const kinds = new Set(flags.map((f) => f.kind));
  const parts = [
    kinds.has('payment') && 'asks for money',
    kinds.has('documents') && 'asks for sensitive details',
    kinds.has('urgency') && 'pushes you to hurry',
    kinds.has('process') && 'uses an unusual hiring process',
  ].filter(Boolean);
  return result('warning', `The message ${parts.join(', ')}.`,
    flags.map((f) => ({ label: `${f.label}: "${f.phrase}"`, quote: f.sentence })));
};
