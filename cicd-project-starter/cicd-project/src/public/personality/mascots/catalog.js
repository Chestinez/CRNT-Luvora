(function (root) {
  // Cell order matches the approved 4 × 4 Luvora character collection.
  const groups = [
    {
      theme: 'analyst',
      label: 'Analyst',
      types: [
        ['INTJ', 'Architect'],
        ['INTP', 'Logician'],
        ['ENTJ', 'Commander'],
        ['ENTP', 'Debater'],
      ],
    },
    {
      theme: 'diplomat',
      label: 'Diplomat',
      types: [
        ['INFJ', 'Advocate'],
        ['INFP', 'Mediator'],
        ['ENFJ', 'Protagonist'],
        ['ENFP', 'Campaigner'],
      ],
    },
    {
      theme: 'sentinel',
      label: 'Sentinel',
      types: [
        ['ISTJ', 'Logistician'],
        ['ISFJ', 'Defender'],
        ['ESTJ', 'Executive'],
        ['ESFJ', 'Consul'],
      ],
    },
    {
      theme: 'explorer',
      label: 'Explorer',
      types: [
        ['ISTP', 'Virtuoso'],
        ['ISFP', 'Adventurer'],
        ['ESTP', 'Entrepreneur'],
        ['ESFP', 'Entertainer'],
      ],
    },
  ];
  const characters = {};
  groups.forEach((group, row) => {
    group.types.forEach(([type, role], column) => {
      characters[type] = {
        name: `The ${role}`,
        group: group.label,
        theme: group.theme,
        row,
        column,
      };
    });
  });
  const catalog = {
    atlas: '/personality/mascots/mbti-atlas.png',
    neutral: '/assets/luvora-curious.png',
    characters,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = catalog;
  else root.LuvoraMascots = catalog;
})(globalThis);
