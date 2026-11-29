const $=id=>document.getElementById(id);
const make=(tag,text)=>{const item=document.createElement(tag);item.textContent=text;return item;};
const names={structured:'Structured',fixed80:'Fixed 80/20',adaptive:'Adaptive',trait_hybrid:'Adaptive with tags',
  viewer_only:'Viewer only',reciprocal:'Reciprocal harmonic',geometric:'Reciprocal geometric',minimum:'Reciprocal minimum'};
const api=async(path,body)=>{
  const r=await fetch('/api/matching-v5/'+path,body===undefined ? undefined : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  });
  const result=await r.json();
  if (!r.ok) throw new Error(result.error ?? 'Matching lab unavailable.');
  return result;
};
let running=false;
async function run(work) {
  if(running)return;
  running=true;
  const buttons=[...document.querySelectorAll('button')];
  buttons.forEach(button=>button.disabled=true);
  try {await work();$('status').textContent='Ready';}
  catch(error){$('status').textContent=error.message;}
  finally {running=false;buttons.forEach(button=>button.disabled=false);}
}
const labels={open:'Open',save:'Save',unsave:'Undo save',like:'Like',not_my_type:'Not my type',request:'Request',dismiss:'Hide'};
let current, observer;
function render(feed) {
  observer?.disconnect();
  observer=new IntersectionObserver(entries=>{
    const cards=entries.filter(entry=>entry.isIntersecting).map(({target})=>{
      observer.unobserve(target);
      return {id:crypto.randomUUID(),target:Number(target.dataset.target),position:Number(target.dataset.position)};
    });
    if(cards.length)api('impressions',{delivery:feed.delivery,cards}).catch(()=>{});
  },{threshold:0.25});
  $('cards').replaceChildren();
  for (const card of feed.cards) {
    const article=make('article','');
    article.dataset.target=card.id;
    article.dataset.position=card.position;
    article.append(make('h3',card.name),make('p',card.tags.join(' · ')+' · version '+card.revision),
      make('p','Compatibility '+card.compatibility.toFixed(3)+' · '+names[feed.method]+' '+card.rank.toFixed(3)+
        ' · evidence confidence '+card.confidence.toFixed(2)));
    const buttons=make('div',''); buttons.className='buttons';
    for (const type of ['open',card.saved?'unsave':'save','like','not_my_type','request','dismiss']) {
      const button=make('button',labels[type]);
      button.onclick=()=>run(async()=>{
        const event=kind=>api('event',{id:crypto.randomUUID(),delivery:feed.delivery,position:card.position,target:card.id,type:kind});
        await event('impression');
        await event(type);
        await refresh();
      });
      buttons.append(button);
    }
    const edit=make('button','Edit sociability');
    edit.onclick=()=>run(async()=>{
      const input=prompt('New fictional sociability score',String(card.traits.sociability ?? 50));
      if(input===null)return;
      await api('change',{type:'edit',value:Number(input),target:card.id});await refresh();
    });
    const block=make('button','Block');
    block.onclick=()=>run(async()=>{await api('change',{type:'block',target:card.id});await refresh();});
    buttons.append(edit,block); article.append(buttons); $('cards').append(article);
    observer.observe(article);
  }
}
async function refresh(){
  render(await api('feed',{method:$('method').value}));
  current=await api('state');
  $('personalize').checked=current.enabled;
  $('state').replaceChildren(make('p','Day '+current.day+' · profile v'+current.revision+' · '+current.eventCount+' recorded events'),
    make('p','Stated sociability '+(current.stated.sociability ?? 'unknown')),
    ...current.taste.map((window,i)=>make('p',(i===0?'Recent':'Long-term')+' · '+window.evidence+' profiles · '+
      Object.entries(window.tags).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([tag,value])=>tag+' '+value.toFixed(2)).join(', '))));
  $('events').replaceChildren(...current.recent.map(row=>make('li',row.type+' · profile '+(row.target+1)+' · version '+row.version)));
}
const change=body=>run(async()=>{await api('change',body);await refresh();});
$('session').onclick=()=>run(async()=>{await api('session',{viewer:Number($('viewer').value)});await refresh();});
$('refresh').onclick=()=>run(refresh);
$('week').onclick=()=>change({type:'advance',value:7});
$('month').onclick=()=>change({type:'advance',value:30});
$('reset').onclick=()=>change({type:'reset'});
$('personalize').onchange=event=>change({type:'personalize',value:event.target.checked});
$('mute').onclick=()=>change({type:'mute',value:$('tag').value});
$('preference').onsubmit=event=>{event.preventDefault();change({type:'preference',value:Number($('desired').value)});};
$('traits').onsubmit=event=>{event.preventDefault();run(async()=>{
  const result=await api('suggest',{text:$('description').value});
  $('suggestions').textContent=result.suggestions.length?result.suggestions.join(' · '):'No precise tag found.';
});};
run(async()=>{
  const options=await api('options');
  $('viewer').append(...options.viewers.map(id=>new Option('Fictional viewer '+(id+1),id)));
  $('method').append(...options.choices.map(name=>new Option(names[name],name)));
  $('tag').append(...options.tags.map(tag=>new Option(tag,tag)));
  $('method').value='trait_hybrid';
  await api('session',{viewer:Number($('viewer').value)});await refresh();
});

