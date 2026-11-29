import {pool} from '../src/db.js';

const names=['Avery','Mika','Noor','Jules','Riley','Kai','Toni','Sam','Alex','Robin','Morgan','Taylor'];
const genders=['woman','man','nonbinary'];
const regions=['SG','MY','AU'];
const interests=['music','hiking','cooking','books','games','travel','art','sports','coffee','film'];
const goals=['long-term','open-to-exploring'];
let state=123456789;
const rand=()=>((state=(1664525*state+1013904223)>>>0)/4294967296);
const pick=a=>a[Math.floor(rand()*a.length)];
const client=await pool.connect();
try {
  await client.query('BEGIN');
  for(const name of interests) await client.query('INSERT INTO interests(name) VALUES($1) ON CONFLICT DO NOTHING',[name]);
  const interestRows=(await client.query('SELECT id,name FROM interests')).rows;
  const people=[];
  for(let i=0;i<120;i++) {
    const name=`${names[i%names.length]} ${i+1}`;
    const email=`demo${i+1}@luvora.example`;
    const u=await client.query('INSERT INTO users(email) VALUES($1) ON CONFLICT(email) DO UPDATE SET email=EXCLUDED.email RETURNING id',[email]);
    const id=u.rows[0].id, gender=pick(genders), goal=pick(goals);
    const birth=new Date(Date.UTC(1985+Math.floor(rand()*20),Math.floor(rand()*12),1+Math.floor(rand()*28))).toISOString().slice(0,10);
    const region=pick(regions);
    const seeking=i%7===0?['any']:[pick(genders),gender].filter((x,j,a)=>a.indexOf(x)===j);
    await client.query(`INSERT INTO profiles(user_id,display_name,birth_date,gender_identity,seeking_genders,region_code,bio,relationship_goal)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(user_id) DO UPDATE SET display_name=$2,birth_date=$3,gender_identity=$4,seeking_genders=$5,region_code=$6,bio=$7,relationship_goal=$8`,
      [id,name,birth,gender,seeking,region,`I enjoy ${pick(interests)} and ${pick(interests)}. Looking for honest conversation.`,goal]);
    await client.query(`INSERT INTO partner_preferences(user_id,preferred_age_min,preferred_age_max,preferred_relationship_goals,hard_age)
      VALUES($1,22,50,$2,true) ON CONFLICT(user_id) DO UPDATE SET preferred_relationship_goals=$2`,[id,goals]);
    for(const key of ['sociability','communication','planning']) {
      const score=Math.floor(rand()*101), desired=Math.floor(rand()*101);
      await client.query(`INSERT INTO user_traits(user_id,trait_key,score) VALUES($1,$2,$3) ON CONFLICT(user_id,trait_key) DO UPDATE SET score=$3`,[id,key,score]);
      await client.query(`INSERT INTO preference_items(user_id,feature_key,desired_value) VALUES($1,$2,$3) ON CONFLICT(user_id,feature_key) DO UPDATE SET desired_value=$3`,[id,key,desired]);
    }
    const selected=[...interestRows].sort(()=>rand()-.5).slice(0,3);
    await client.query('DELETE FROM user_interests WHERE user_id=$1',[id]);
    for(const item of selected) await client.query('INSERT INTO user_interests(user_id,interest_id) VALUES($1,$2)',[id,item.id]);
    people.push(id);
  }
  for(let i=0;i<8;i++) {
    const id=people[i];
    await client.query(`INSERT INTO posts(author_id,post_type,title,body,publication_status,published_at)
      SELECT $1,'dating',$2,$3,'published',now() WHERE NOT EXISTS (SELECT 1 FROM posts WHERE author_id=$1 AND title=$2)`,
      [id,`A small dating story ${i+1}`,`An afternoon exploring ${pick(interests)} led to a good conversation about ${pick(interests)}.`]);
  }
  for(let i=0;i<5;i++) {
    const members=[people[i*2],people[i*2+1]].sort();
    const existing=await client.query('SELECT id FROM relationship_pairs WHERE user_low_id=$1 AND user_high_id=$2 AND relationship_status=$3',[...members,'confirmed']);
    const pairId=existing.rows[0]?.id || (await client.query(`INSERT INTO relationship_pairs(user_low_id,user_high_id,relationship_status,confirmed_at)
      VALUES($1,$2,'confirmed',now()) RETURNING id`,members)).rows[0].id;
    for(const member of members) await client.query(`INSERT INTO relationship_confirmations(pair_id,user_id,confirmation_status,confirmed_at)
      VALUES($1,$2,'approved',now()) ON CONFLICT(pair_id,user_id) DO UPDATE SET confirmation_status='approved'`,[pairId,member]);
    await client.query("UPDATE profiles SET dating_status='relationship',is_discoverable=false WHERE user_id=ANY($1::uuid[])",[members]);
    const title=`A relationship story ${i+1}`;
    const existingPost=(await client.query('SELECT id FROM posts WHERE relationship_pair_id=$1 AND title=$2 LIMIT 1',[pairId,title])).rows[0];
    const postId=existingPost?.id || (await client.query(`INSERT INTO posts(author_id,relationship_pair_id,post_type,title,body,publication_status,published_at)
      VALUES($1,$2,'relationship',$3,$4,'published',now()) RETURNING id`,
      [members[0],pairId,title,`We made time for ${interests[i]} and learned to communicate clearly.`])).rows[0].id;
    for(const member of members) await client.query(`INSERT INTO post_participant_approvals(post_id,user_id,approval_status,approved_at)
      VALUES($1,$2,'approved',now()) ON CONFLICT(post_id,user_id) DO UPDATE SET approval_status='approved'`,[postId,member]);
    await client.query('INSERT INTO post_topics(post_id,topic_key) VALUES($1,$2) ON CONFLICT DO NOTHING',[postId,interests[i]]);
  }
  await client.query('COMMIT');
  console.log('Seeded 120 synthetic profiles, 8 dating stories, and 5 approved couple stories.');
} catch(error) {await client.query('ROLLBACK'); throw error;}
finally {client.release(); await pool.end();}
