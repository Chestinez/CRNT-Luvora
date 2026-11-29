import {randomUUID} from 'node:crypto';
import {allProfiles,learnedFor} from '../repositories/profiles.js';
import {query} from '../db.js';
import {eligibility} from './eligibility.js';
import {ageOn} from './eligibility.js';
import {scoreReciprocal} from './scoring.js';
import {rankForYou} from './learning.js';
import {rankForYouWithBio} from './profile-bio-learning.js';
import {bioLabEnabled,loadProfileBioTaste} from '../repositories/profile-bio.js';
import {confirmedEvidence} from '../onboarding-evidence.js';
import {scoreOnboarding} from './onboarding-score.js';

const options={matchPolicy:process.env.MATCH_POLICY || 'limited_active_matches',matchCap:Number(process.env.MATCH_CAP || 3)};
export async function createSnapshot(viewerId,mode='compatibility') {
  const people=await allProfiles(), viewer=people.get(viewerId);
  if (!viewer) throw Object.assign(new Error('Unknown viewer'),{status:404});
  const learned=mode==='for-you' && viewer.allowPersonalization ? await learnedFor(viewerId) : {};
  const evidence = process.env.NODE_ENV !== 'production' && process.env.LUVORA_ONBOARDING_DEMO === '1'
    ? await confirmedEvidence() : null;
  const rejected={}, candidates=[], items=[];
  for (const candidate of people.values()) {
    const check=eligibility(viewer,candidate,options);
    if (!check.eligible) { for(const reason of check.reasons) rejected[reason]=(rejected[reason] || 0)+1; continue; }
    candidates.push(candidate);
  }
  const bio = mode==='for-you' && viewer.allowPersonalization && viewer.isSynthetic && bioLabEnabled()
    ? await loadProfileBioTaste(query, viewerId, candidates.map(candidate => candidate.id), Date.now()) : null;
  for (const candidate of candidates) {
    const scoring=scoreReciprocal(viewer,candidate);
    if (evidence?.size) {
      const enriched = scoreOnboarding(viewer, candidate, evidence);
      if (enriched.usedAdditionalEvidence) {
        scoring.preferenceAlignmentScore = enriched.reciprocal;
        scoring.coverage = enriched.coverage;
        scoring.algorithmVersion = 'structured-v3-confirmed';
        scoring.viewerToCandidate = { score: enriched.forward.score, coverage: enriched.forward.coverage, components: [] };
        scoring.candidateToViewer = { score: enriched.reverse.score, coverage: enriched.reverse.coverage, components: [] };
      }
    }
    const semantic=bio && rankForYouWithBio(scoring.preferenceAlignmentScore, learned, candidate,
      bio.taste, bio.sources.get(candidate.id)?.vector);
    const rank=semantic?.score ?? (mode==='for-you'
      ? rankForYou(scoring.preferenceAlignmentScore,learned,candidate) : (scoring.preferenceAlignmentScore ?? -1));
    items.push({candidate,scoring,feedRankingScore:rank,
      ...(semantic ? {bioLearning:{weight:semantic.bioWeight,evidenceCount:bio.taste.evidenceCount}} : {})});
  }
  items.sort((a,b)=>b.feedRankingScore-a.feedRankingScore || a.candidate.id.localeCompare(b.candidate.id));
  const id=randomUUID();
  await query('INSERT INTO ranking_snapshots(id,viewer_id,mode,algorithm_version,expires_at,item_ids,scores) VALUES($1,$2,$3,$4,now()+interval \'1 hour\',$5,$6)',
    [id,viewerId,mode,items.some(item => item.scoring.algorithmVersion === 'structured-v3-confirmed') ? 'structured-v3-confirmed' : 'structured-v1',
      items.map(x=>x.candidate.id),JSON.stringify(items.map(({candidate, ...score})=>score))]);
  return {id,total:items.length,rejected};
}

export async function pageSnapshot(viewerId,id,offset=0,limit=12) {
  const {rows}=await query('SELECT * FROM ranking_snapshots WHERE id=$1 AND viewer_id=$2 AND expires_at>now()', [id,viewerId]);
  if (!rows.length) throw Object.assign(new Error('Snapshot unavailable or expired'),{status:404});
  const snap=rows[0], people=await allProfiles();
  const viewer=people.get(viewerId);
  if (!viewer || (snap.scores[0]?.bioLearning && (!bioLabEnabled() || !viewer.allowPersonalization || !viewer.isSynthetic))) {
    throw Object.assign(new Error('Snapshot unavailable or expired'),{status:404});
  }
  const checkOptions={...options,now:new Date()};
  const eligible=[];
  for (const [index,personId] of snap.item_ids.entries()) {
    const candidate=people.get(personId);
    if (candidate && eligibility(viewer,candidate,checkOptions).eligible) eligible.push({candidate,index});
  }
  // Keep cursor offsets in the original snapshot so a disappearing card cannot shift an existing cursor.
  const remaining=eligible.filter(row=>row.index>=offset);
  const items=remaining.slice(0,limit).map(({candidate,index})=>({profile:publicProfile(candidate),...snap.scores[index]}));
  const nextIndex=remaining[limit]?.index;
  const nextCursor=nextIndex===undefined ? null : Buffer.from(String(nextIndex)).toString('base64url');
  return {snapshotId:id,mode:snap.mode,total:eligible.length,items,nextCursor};
}

export function publicProfile(p) { return p && {id:p.id,displayName:p.displayName,age:ageOn(p.birthDate),genderIdentity:p.genderIdentity,regionCode:p.regionCode,bio:p.bio,relationshipGoal:p.relationshipGoal,traits:p.traits,interests:p.interests}; }
