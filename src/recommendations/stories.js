import {scoreDirectional,jaccard} from './scoring.js';

function traitSimilarity(a,b) {
  const keys=['sociability','communication','planning'].filter(k=>a.traits?.[k]!=null && b.traits?.[k]!=null);
  return keys.length ? keys.reduce((sum,key)=>sum+1-Math.abs(a.traits[key]-b.traits[key])/100,0)/keys.length : null;
}

/** Try both partner roles: one resembles the viewer, the other matches their desired partner.
 * Content relevance is separate from romantic preference learning.
 */
export function scoreStory(viewer,partnerA,partnerB,topics=[]) {
  const arrangements=[[partnerA,partnerB],[partnerB,partnerA]].map(([similar,desired])=>{
    const self=traitSimilarity(viewer,similar);
    const ideal=scoreDirectional(viewer,desired).score;
    const topic=jaccard(viewer.interests,topics);
    const available=[[self,.4],[ideal,.4],[topic,.2]].filter(([value])=>value!=null);
    const total=available.reduce((s,[v,w])=>s+w,0);
    return {score:total?available.reduce((s,[v,w])=>s+v*w,0)/total:null,
      similarPartnerId:similar.id,preferredPartnerId:desired.id,components:{selfSimilarity:self,partnerAlignment:ideal,topicRelevance:topic}};
  });
  return arrangements.sort((a,b)=>(b.score ?? -1)-(a.score ?? -1))[0];
}
