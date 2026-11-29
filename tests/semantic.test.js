import test from 'node:test';
import assert from 'node:assert/strict';
import {embedMock,cosine,compatibleEmbedding,DIMENSIONS} from '../src/recommendations/semantic.js';

test('mock vector dimension and identical-text cosine',()=>{
  const a=embedMock('love music and hiking');
  assert.equal(a.length,DIMENSIONS);
  assert.ok(Math.abs(cosine(a,embedMock('love music and hiking'))-1)<1e-6);
  assert.equal(cosine(embedMock(''),a),null);
});
test('semantic comparisons require category and model version match',()=>{
  const a={textCategory:'humour',textRole:'desired',embeddingModel:'mock',embeddingVersion:'1'};
  const b={...a,textRole:'self'};
  assert.equal(compatibleEmbedding(a,b),true);
  assert.equal(compatibleEmbedding(a,{...b,textCategory:'values'}),false);
  assert.equal(compatibleEmbedding(a,{...b,embeddingVersion:'2'}),false);
});
