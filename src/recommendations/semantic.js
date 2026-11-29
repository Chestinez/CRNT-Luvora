import {createHash} from 'node:crypto';

export const MODEL='token-hash-mock';
export const VERSION='1';
export const DIMENSIONS=384;

/** Deterministic token hashing for vector plumbing tests. It does not understand meaning. */
export function embedMock(text) {
  const vector=new Float32Array(DIMENSIONS);
  for(const token of (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])) {
    const hash=createHash('sha256').update(token).digest();
    const index=hash.readUInt16BE(0)%DIMENSIONS;
    vector[index]+=hash[2]%2 ? 1 : -1;
  }
  const norm=Math.hypot(...vector);
  return norm ? Array.from(vector,x=>x/norm) : Array(DIMENSIONS).fill(0);
}

export function cosine(a,b) {
  if(a.length!==b.length) throw new Error('Vector dimensions differ');
  let dot=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}
  return aa && bb ? dot/Math.sqrt(aa*bb) : null;
}

export function compatibleEmbedding(a,b) {
  return a.textCategory===b.textCategory && a.textRole==='desired' && b.textRole==='self' &&
    a.embeddingModel===b.embeddingModel && a.embeddingVersion===b.embeddingVersion;
}
