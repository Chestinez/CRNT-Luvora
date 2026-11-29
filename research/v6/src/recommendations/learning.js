export const EVENT_WEIGHTS = Object.freeze({impression:0, profile_opened:0.1, profile_saved:0.7, connection_requested:1,
  profile_dismissed:0, not_my_type:0, connection_accepted:1, post_liked:0.5, post_saved:0.7, post_hidden:-0.5, story_opened:0.05});
export const decay = (days,halfLife) => 2 ** (-Math.max(0,days)/halfLife);

/** Only intentional profile interest teaches a romantic trait preference.
 * A single event is shrunk toward zero by evidence/(evidence+3).
 */
export function learnTrait(events, traitKey, now = new Date()) {
  let numerator=0, denominator=0, count=0;
  for (const event of events) {
    const weight=EVENT_WEIGHTS[event.eventType] ?? 0;
    if (event.context !== 'romantic' || weight <= 0 || event.traits?.[traitKey] == null) continue;
    const ageDays=(now-new Date(event.createdAt))/86400000;
    const effective=weight*decay(ageDays,45);
    numerator += effective*(event.traits[traitKey]-50)/50;
    denominator += effective; count++;
  }
  return {value: denominator ? (numerator/denominator)*(denominator/(denominator+3)) : 0, evidenceCount:count};
}

export function learnedTraitFit(learned, candidate) {
  const learnedSignal = Object.entries(learned).reduce((sum,[key,value]) => sum + (value || 0)*((candidate.traits?.[key] ?? 50)-50)/50,0);
  return Math.max(0,Math.min(1,(learnedSignal+1)/2));
}

export function rankForYou(alignment, learned, candidate) {
  return 0.8*(alignment ?? 0.5)+0.2*learnedTraitFit(learned,candidate);
}
