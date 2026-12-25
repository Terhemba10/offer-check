import { FREE_EMAIL_DOMAINS, registrableDomain } from '../../shared/domains.ts';
import { isRewardMessage, REWARD_UNVERIFIED_ACTION } from '../../shared/rewards.ts';
import type { Evidence } from '../../shared/types.ts';
import { BlockedAddressError, type SafeFetch } from '../net/safeFetch.ts';
import { result, type Check } from './types.ts';

const BOOTSTRAP = 'https://data.iana.org/rdap/dns.json';
export const NEW_DOMAIN_DAYS = 180;

type Lookup = { domain: string; created: Date } | { domain: string; reason: string; unregistered?: boolean };

export function createDomainAge(fetch: SafeFetch, now = () => Date.now()): Check {
  let services: Promise<Map<string, string>> | null = null;

  const loadServices = (signal: AbortSignal) => {
    services ??= fetch(BOOTSTRAP, { signal }).then((res) => {
      if (res.status !== 200) throw new Error(`The RDAP directory answered ${res.status}.`);
      const data = JSON.parse(res.body) as { services: [string[], string[]][] };
      const map = new Map<string, string>();
      for (const [tlds, urls] of data.services) {
        const url = urls.find((u) => u.startsWith('https:')) ?? urls[0]!;
        for (const tld of tlds) map.set(tld.toLowerCase(), url.endsWith('/') ? url : `${url}/`);
      }
      return map;
    });
    services.catch(() => (services = null)); // try again next time
    return services;
  };

  async function lookup(domain: string, signal: AbortSignal): Promise<Lookup> {
    const tld = domain.split('.').pop()!;
    try {
      const base = (await loadServices(signal)).get(tld);
      if (!base) return { domain, reason: `the .${tld} registry does not offer RDAP` };
      const res = await fetch(`${base}domain/${encodeURIComponent(domain)}`, { signal });
      if (res.status === 404) return { domain, reason: 'the registry has no record of this domain', unregistered: true };
      if (res.status !== 200) return { domain, reason: `the registry answered ${res.status}` };
      const data = JSON.parse(res.body) as { events?: { eventAction?: string; eventDate?: string }[] };
      const date = data.events?.find((e) => e.eventAction === 'registration')?.eventDate;
      const created = date ? new Date(date) : null;
      if (!created || Number.isNaN(created.getTime())) return { domain, reason: 'the registry gives no registration date' };
      return { domain, created };
    } catch (err) {
      if (signal.aborted) throw err;
      if (err instanceof BlockedAddressError) return { domain, reason: 'the registry address was refused' };
      return { domain, reason: 'the registry lookup failed' };
    }
  }

  return async ({ info, signal, text }) => {
    const rewardMessage = isRewardMessage(text);
    const senderDomain = info.senderDomain ? registrableDomain(info.senderDomain) : null;
    const domains = [...new Set([info.senderDomain, info.website]
      .map((value) => (value ? registrableDomain(value) : null))
      .filter((d): d is string => d !== null && !FREE_EMAIL_DOMAINS.has(d)))];
    if (domains.length === 0) {
      return result('unverified', "Couldn't verify: there is no company domain to look up.", [], {
        whatToDoNow: rewardMessage
          ? REWARD_UNVERIFIED_ACTION
          : "Find the employer's official website independently, then ask HR to confirm the sender and role.",
      });
    }

    const looked = await Promise.all(domains.map((d) => lookup(d, signal)));
    const evidence: Evidence[] = [];
    const young: string[] = [];
    const unregisteredSender: string[] = [];
    let unknown = 0;
    for (const item of looked) {
      if ('reason' in item) {
        if (item.unregistered && item.domain === senderDomain) {
          unregisteredSender.push(item.domain);
          evidence.push({ label: `${item.domain}: the registry has no record of this sender domain` });
          continue;
        }
        unknown++;
        evidence.push({ label: `${item.domain}: couldn't verify, ${item.reason}` });
        continue;
      }
      const days = Math.floor((now() - item.created.getTime()) / 86_400_000);
      evidence.push({ label: `${item.domain} registered ${item.created.toISOString().slice(0, 10)} (${days} days ago)` });
      if (days < NEW_DOMAIN_DAYS) young.push(item.domain);
    }
    if (young.length) {
      return result('warning', `${young.join(' and ')} was registered less than ${NEW_DOMAIN_DAYS} days ago.`, evidence);
    }
    if (unregisteredSender.length) {
      return result('warning', `${unregisteredSender.join(' and ')} does not appear to be registered.`, evidence);
    }
    if (unknown) return result('unverified', "Couldn't verify the age of every domain.", evidence, {
      whatToDoNow: rewardMessage
        ? REWARD_UNVERIFIED_ACTION
        : "Open the employer's official website and confirm the domain with its HR contact.",
    });
    return result('pass', `Registered more than ${NEW_DOMAIN_DAYS} days ago. Age alone does not prove who owns it.`, evidence);
  };
}
