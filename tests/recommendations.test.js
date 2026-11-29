import test from 'node:test';
import assert from 'node:assert/strict';
import {eligibility} from '../src/recommendations/eligibility.js';
import {scoreDirectional,scoreReciprocal,aggregate,rangeScore} from '../src/recommendations/scoring.js';
import {learnTrait,rankForYou,decay} from '../src/recommendations/learning.js';

const now=new Date('2026-11-04T00:00:00Z');
function person(id,overrides={}) { return {id,birthDate:'1995-01-01',genderIdentity:'nonbinary',seekingGenders:['any'],regionCode:'SG',
  relationshipGoal:'long-term',datingStatus:'single',accountStatus:'active',discoverable:true,
  preferences:{ageMin:20,ageMax:50,hardAge:true,goals:['long-term'],sharedInterests:true},
  traits:{sociability:50,communication:50,planning:50},desiredTraits:{sociability:50,communication:50,planning:50},
  interests:['music'],activeMatches:0,blockedIds:[],...overrides}; }

test('eligibility is mutual and does not consider soft scores',()=>{
  const a=person('a'), b=person('b',{preferences:{ageMin:18,ageMax:25,hardAge:true}});
  assert.deepEqual(eligibility(a,b,{now}).reasons,['candidate_age']);
  assert.equal(eligibility(a,person('c',{traits:{sociability:0}}),{now}).eligible,true);
});
test('gender and blocks work in both directions',()=>{
  const a=person('a',{blockedIds:['b']}),b=person('b',{seekingGenders:['woman']});
  assert.deepEqual(eligibility(a,b,{now}).reasons.sort(),['blocked','candidate_gender_preference']);
});
test('match policy changes eligibility without changing schema',()=>{
  const a=person('a',{activeMatches:1}),b=person('b');
  assert.equal(eligibility(a,b,{now,matchPolicy:'single_active_match'}).eligible,false);
  assert.equal(eligibility(a,b,{now,matchPolicy:'limited_active_matches',matchCap:3}).eligible,true);
});
test('directional preference differs from profile similarity',()=>{
  const a=person('a',{traits:{sociability:20,communication:20,planning:20},desiredTraits:{sociability:90,communication:90,planning:90}});
  const b=person('b',{traits:{sociability:90,communication:90,planning:90}});
  assert.ok(scoreDirectional(a,b).score > scoreDirectional(b,a).score);
});
test('harmonic reciprocal score penalizes one-sided alignment',()=>{
  assert.equal(aggregate(1,0),0);
  assert.ok(aggregate(1,0.2)<aggregate(1,0.2,'arithmetic'));
  assert.equal(scoreReciprocal(person('a'),person('b')).preferenceAlignmentScore,1);
});
test('missing features reduce coverage, not alignment',()=>{
  const result=scoreDirectional(person('a'),person('b',{traits:{}}));
  assert.equal(result.score,1);assert.ok(result.coverage<1);
  assert.equal(rangeScore(null,1,2),null);
});
test('intentional recent actions learn and decay',()=>{
  const recent=[{eventType:'profile_saved',context:'romantic',createdAt:now,traits:{sociability:10}}];
  const old=[{...recent[0],createdAt:new Date('2025-01-01')}];
  assert.ok(learnTrait(recent,'sociability',now).value<learnTrait(old,'sociability',now).value);
  assert.equal(decay(45,45),0.5);
  assert.equal(learnTrait([{...recent[0],eventType:'impression'}],'sociability',now).value,0);
});
test('For You can reorder while alignment stays fixed',()=>{
  const quiet=person('quiet',{traits:{sociability:10}}),outgoing=person('outgoing',{traits:{sociability:90}});
  assert.ok(rankForYou(.7,{sociability:-1},quiet)>rankForYou(.7,{sociability:-1},outgoing));
});
