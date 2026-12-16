import type { ModuleEntry } from './modules';

/** Presentation order only. Runtime module keys and API categories remain stable. */
const sections: Record<string, string[]> = {
  messages: [
    'autoresponder',
    'broadcast',
    'support',
    'start-menu',
    'flows',
    'scheduler',
    'drip',
    'group-drip',
    'business',
    'ai-assistant',
    'inline-mode',
  ],
  people: [
    'connections',
    'welcome',
    'crm',
    'rules',
    'quizzes',
    'giveaways',
    'referrals',
    'message-score',
    'reactions',
    'achievements',
    'social-rating',
    'ai-member-profiles',
  ],
  shop: ['mini-apps', 'media-library', 'file-search', 'paid-media', 'vip-subs'],
  safety: [
    'captcha',
    'moderation',
    'group-moderation',
    'group-tools',
    'locks',
    'antiraid',
    'cleaning',
    'topics',
    'federation',
  ],
  settings: ['language', 'admin-log', 'webhooks', 'bot2bot'],
};

export const featureSections = Object.keys(sections);
export function featureOrder(key: string): number {
  const index = sections[sectionFor(key)].indexOf(key);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

export function sectionFor(key: string): string {
  return featureSections.find((section) => sections[section].includes(key)) ?? 'settings';
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

type SearchEntry = Pick<ModuleEntry, 'key' | 'name' | 'description' | 'searchTerms'>;

export function matchesFeature(entry: SearchEntry, query: string): boolean {
  const words = normalize(query.trim()).split(/\s+/);
  const content = normalize(
    [entry.key, entry.name, entry.description, entry.searchTerms].join(' '),
  );
  return words.every((word) => content.includes(word));
}

export function groupFeatures(entries: ModuleEntry[]): [string, ModuleEntry[]][] {
  return featureSections
    .map((section): [string, ModuleEntry[]] => [
      section,
      entries
        .filter((entry) => sectionFor(entry.key) === section)
        .sort((a, b) => featureOrder(a.key) - featureOrder(b.key)),
    ])
    .filter(([, entries]) => entries.length > 0);
}

export function featurePath(botId: string, key: string): string {
  const base = '/bots/' + botId;
  return key === 'mini-apps' ? base + '/mini-apps?create=form' : base + '/m/' + key;
}
