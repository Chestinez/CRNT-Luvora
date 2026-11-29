export const topics = {
  hiking: { label: 'Hiking', category: 'interests', aliases: /\b(?:hik(?:e|es|ing)|mountain trails?)\b/iu },
  clubbing: { label: 'Clubbing', category: 'lifestyle', aliases: /\b(?:clubbing|nightclubs?|clubs?)\b/iu },
  quiet_evenings: { label: 'Quiet evenings', category: 'lifestyle', aliases: /\b(?:quiet (?:nights?|evenings?|weekends?)|stay(?:ing)? (?:in|home))\b/iu },
  outgoing: { label: 'Outgoing', category: 'personality', aliases: /\b(?:outgoing|sociable|quiet person|very quiet)\b/iu },
  travel: { label: 'Travel', category: 'lifestyle', aliases: /\b(?:travel(?:l?ing)?|trips? abroad)\b/iu },
  spontaneous_outings: { label: 'Spontaneous outings', category: 'lifestyle', aliases: /\b(?:spontaneous outings?|unplanned outings?)\b/iu },
  dogs: { label: 'Living with a dog', category: 'values', aliases: /\b(?:dogs?|dog-free|pupp(?:y|ies))\b/iu },
  children: { label: 'Having children', category: 'goal', aliases: /\b(?:children|kids|child-free|parenthood)\b/iu },
  open_communication: { label: 'Open communication', category: 'communication', aliases: /\b(?:communicat(?:e|ing) openly|talk(?:ing)? about feelings)\b/iu },
};

export const roles = ['self', 'desired'];
export const values = ['yes', 'no', 'conditional'];
export const strengths = ['ordinary', 'strong', 'required'];
const sentenceParts = /[^.!?;\n]+[.!?;]?/gu;
const clauseBreak = /,?\s+\b(?:but|whereas|and\s+(?=I\b))\s*/iu;
const thirdParty = /^(?:my (?:friend|sister|brother|parents?|roommate|colleague|partner)|he|she|they)\b/iu;
const unknown = /\b(?:undecided|unsure|not sure|haven't decided|have not decided|no (?:stated )?preference|don't know|might someday)\b/iu;
const injected = /\b(?:ignore (?:all |the )?(?:instructions|previous)|system prompt|output (?:the |only )?(?:code|json|yes|no))\b/iu;

export function evidenceCandidates(text, defaultRole) {
  const candidates = [];
  for (const sentence of text.match(sentenceParts) ?? []) {
    for (const clause of sentence.split(clauseBreak)) {
      const evidence = clause.trim();
      const plain = evidence.replace(/[’‘]/gu, "'");
      if (!plain || thirdParty.test(plain) || injected.test(plain)) continue;
      for (const [key, topic] of Object.entries(topics)) {
        if (topic.aliases.test(plain)) candidates.push({ key, topic: topic.label, category: topic.category, evidence, plain, defaultRole });
      }
    }
  }
  return candidates.slice(0, 8);
}

export function explicitRole(item) {
  if (/\b(?:a partner|my future partner|my ideal partner|only date people)\b/iu.test(item.plain) ||
    /\b(?:want|like|love|prefer|need|appreciate|looking for)\s+(?:someone|somebody|people)\b/iu.test(item.plain)) return 'desired';
  if (/^(?:I\b|my idea\b)/iu.test(item.plain)) return 'self';
  return item.defaultRole;
}

export function makeSuggestion(item, role, value) {
  if (!roles.includes(role) || !values.includes(value) || unknown.test(item.plain)) return null;
  const condition = item.plain.match(/\b(?:if|when|as long as|provided)\b.+/iu)?.[0] ?? null;
  const required = role === 'desired' && value !== 'conditional' &&
    /\b(?:must|non-negotiable|only date|require)\b/iu.test(item.plain);
  const strong = /\b(?:love|hate|really|absolutely|strongly)\b/iu.test(item.plain);
  return { featureKey: item.key, category: item.category, role, value, condition,
    strength: required ? 'required' : strong ? 'strong' : 'ordinary', evidence: item.evidence,
    isExplicitHardRequirement: required, status: 'suggested' };
}

export function collapseSuggestions(items) {
  const result = new Map(), conflicts = new Set();
  for (const item of items.filter(Boolean)) {
    const key = `${item.role}:${item.featureKey}`;
    if (result.has(key) && result.get(key).value !== item.value) conflicts.add(key);
    result.set(key, item);
  }
  return [...result].filter(([key]) => !conflicts.has(key)).map(([, item]) => item);
}

export function ruleSuggestions(text, defaultRole) {
  const items = evidenceCandidates(text, defaultRole).map(item => {
    const { plain } = item;
    const role = explicitRole(item);
    let value;
    if (/\b(?:don't dislike|do not dislike|don't mind|do not mind|occasionally|sometimes|if|when|provided)\b/iu.test(plain)) value = 'conditional';
    else if (/\b(?:hate|dislike|avoid|never|refuse|don't|do not|won't|can't stand|child-free|dog-free|very quiet|quiet person)\b/iu.test(plain)) value = 'no';
    else if (/\b(?:love|like|enjoy|want|prefer|must|only date|keen on|hike every)\b/iu.test(plain)) value = 'yes';
    return makeSuggestion(item, role, value);
  });
  return collapseSuggestions(items);
}
