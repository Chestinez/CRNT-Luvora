import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreStory} from '../src/recommendations/stories.js';

const viewer={id:'v',traits:{sociability:10,communication:40,planning:50},desiredTraits:{sociability:90,communication:70,planning:50},
  relationshipGoal:'long-term',preferences:{goals:['long-term'],sharedInterests:true},interests:['music']};
const similar={id:'a',traits:{sociability:10,communication:40,planning:50},relationshipGoal:'long-term',interests:['music']};
const ideal={id:'b',traits:{sociability:90,communication:70,planning:50},relationshipGoal:'long-term',interests:['music']};
test('story role assignment is gender neutral and chooses best direction',()=>{
  const first=scoreStory(viewer,similar,ideal,['music']);
  const reversed=scoreStory(viewer,ideal,similar,['music']);
  assert.equal(first.score,reversed.score);
  assert.equal(first.similarPartnerId,'a');
  assert.equal(first.preferredPartnerId,'b');
});
