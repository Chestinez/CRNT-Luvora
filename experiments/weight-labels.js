// Independent text judgments over the unchanged fixtures. These labels never read model scores.
const reverseConflict = new Set(['complement-2', 'reverse-2', 'few-2']);
const forwardOverrides = { 'complement-2': 2, 'reverse-2': 2, 'few-2': 2, 'few-3': null };
const controlledGroups = new Set(['complement', 'reverse', 'few']);

export function labelsFor(fixture) {
  const forward = Object.hasOwn(forwardOverrides, fixture.id) ? forwardOverrides[fixture.id] : fixture.grade;
  // In the authored prompts the default reverse preference is shared and supported by viewerSelf.
  const reverse = reverseConflict.has(fixture.id) ? 0 : 2;
  // Only these grade-2/grade-0 pairs have independently judged text in both directions
  // AND identical structured scores by construction. Exclude the uncontrolled third profile.
  const reciprocal = controlledGroups.has(fixture.groupId) && /-[12]$/u.test(fixture.id) && forward === 2
    ? Math.min(forward, reverse) : null;
  return { forward, reverse, reciprocal };
}
