const $=s=>document.querySelector(s);
let viewerId='',mode='compatibility',snapshotId='',cursor=null;
const cards=$('#cards');
async function api(path,options) { const response=await fetch(path,options); const data=await response.json(); if(!response.ok) throw new Error(data.error || 'Request failed'); return data; }
function render(item) {
  const p=item.profile, c=$('#card').content.cloneNode(true);
  c.querySelector('.avatar').textContent=p.displayName[0];
  c.querySelector('h2').textContent=`${p.displayName}, ${p.age}`;
  c.querySelector('.score').textContent=item.scoring.preferenceAlignmentScore == null?'Not enough data':`${Math.round(item.scoring.preferenceAlignmentScore*100)}% alignment`;
  c.querySelector('.meta').textContent=`${p.regionCode} · ${p.genderIdentity} · ${p.relationshipGoal}`;
  c.querySelector('.bio').textContent=p.bio;
  for(const interest of p.interests){const tag=document.createElement('span');tag.textContent=interest;c.querySelector('.tags').append(tag);}
  const f=item.scoring.viewerToCandidate, r=item.scoring.candidateToViewer;
  c.querySelector('.explain').textContent=`Your preferences → ${p.displayName}: ${Math.round((f.score || 0)*100)}%. Reverse direction: ${Math.round((r.score || 0)*100)}%. Coverage: ${Math.round(item.scoring.coverage*100)}%. Feed rank: ${Math.round(item.feedRankingScore*100)}%. Your feature scores: ${f.components.map(x=>`${x.key} ${Math.round(x.score*100)}%`).join(', ')}. Reverse feature details are shown only in this local demo.`;
  if(item.bioLearning) {
    const {weight,evidenceCount}=item.bioLearning;
    c.querySelector('.explain').textContent+=` Experimental bio signal: ${(weight*100).toFixed(1)}% of ranking weight, from ${evidenceCount} distinct profiles.`;
  }
  c.querySelector('.save').onclick=async()=>{await api('/api/interactions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({viewerId,targetUserId:p.id,eventType:'profile_saved',idempotencyKey:crypto.randomUUID()})});await refreshLearning();if(mode==='for-you') await load();};
  cards.append(c);
}
async function refreshLearning() { if(!viewerId)return;const rows=await api(`/api/learning/${viewerId}`);$('#learning').textContent=rows.length?`Learned signals: ${rows.map(x=>`${x.feature_key} ${Number(x.long_term_value).toFixed(2)}`).join(' · ')}`:'No learned signals yet. Save a profile to see the feed adapt.'; }
async function load(more=false) {
  if(!viewerId)return;
  if(!more){cards.replaceChildren();snapshotId='';cursor=null;}
  if(mode==='stories') {const stories=await api(`/api/stories?viewer=${viewerId}`);$('#heading').textContent='Stories';$('#summary').textContent='Synthetic stories. Couple stories compare one partner to you and the other to your stated preferences.';for(const story of stories){const article=document.createElement('article');article.className='card details';const h=document.createElement('h2');h.textContent=story.title;const p=document.createElement('p');p.textContent=story.body;const small=document.createElement('small');small.textContent=story.pairRelevance==null?'Dating story':`Pair relevance ${Math.round(story.pairRelevance*100)}%`;article.append(h,p,small);cards.append(article);}$('#more').hidden=true;return;}
  const params=new URLSearchParams({viewer:viewerId,mode,limit:'12'});if(snapshotId){params.set('snapshot',snapshotId);if(cursor)params.set('cursor',cursor);}
  const data=await api(`/api/discover?${params}`);snapshotId=data.snapshotId;cursor=data.nextCursor;
  $('#heading').textContent=mode==='for-you'?'For You':'Compatibility';
  $('#summary').textContent=`${data.total} eligible people. ${mode==='for-you'?'Ranking includes learned signals.':'Sorted by reciprocal stated preference alignment.'} All eligible profiles remain reachable.`;
  data.items.forEach(render);$('#more').hidden=!cursor;await refreshLearning();
}
async function start(){try{const users=await api('/api/demo/users');for(const u of users){const o=document.createElement('option');o.value=u.id;o.textContent=u.name;$('#viewer').append(o);}viewerId=users[0]?.id || '';await load();}catch(e){$('#summary').textContent=`Setup needed: ${e.message}. See README for database steps.`;}}
$('#viewer').onchange=async e=>{viewerId=e.target.value;await load();};
for(const [id,value] of [['compat','compatibility'],['foryou','for-you'],['stories','stories']]) $('#'+id).onclick=async()=>{mode=value;document.querySelectorAll('.tabs button').forEach(b=>b.classList.remove('active'));$('#'+id).classList.add('active');await load();};
$('#reset').onclick=async()=>{if(!viewerId)return;await api(`/api/learning/${viewerId}`,{method:'DELETE'});await load();};
$('#more').onclick=()=>load(true);
start();
