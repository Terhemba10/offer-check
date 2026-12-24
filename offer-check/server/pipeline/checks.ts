import type { SafeFetch } from '../net/safeFetch.ts';
import { createCareersPage } from './careersPage.ts';
import { createDomainAge } from './domainAge.ts';
import { redFlags } from './redFlags.ts';
import { senderDomain } from './senderDomain.ts';
import type { Checks } from './types.ts';

export const createChecks = (fetch: SafeFetch): Checks => ({
  sender_domain: senderDomain,
  domain_age: createDomainAge(fetch),
  careers_page: createCareersPage(fetch),
  red_flags: redFlags,
});
