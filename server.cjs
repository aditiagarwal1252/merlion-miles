const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const {Q,ROUND_SECONDS,norm,parseAnswerGroup,promptSeeds,matchAnswer,TIERS,scoreTier}=require('./bank.cjs')

class HttpError extends Error{
 constructor(status,message){super(message);this.status=status}
}
const fail=(msg,status=400)=>{throw new HttpError(status,msg)}

const preview=process.argv.includes('--preview')
const port=process.env.PORT!==undefined?Number(process.env.PORT):8155
const accounts=['OWNER_KEY','EDITOR_KEY'].map(k=>process.env[k])
if(!preview&&(!accounts.every(v=>v&&v.length>=24)||accounts[0]===accounts[1])){
 throw Error('Set distinct OWNER_KEY and EDITOR_KEY (24+ random characters each)')
}

const db=new DatabaseSync(process.env.DB_PATH||'miles.sqlite')
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS fields(day INTEGER PRIMARY KEY,items TEXT,status TEXT,author TEXT,rev INTEGER);
CREATE TABLE IF NOT EXISTS ideas(id INTEGER PRIMARY KEY,body TEXT,day INTEGER,done INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS plays(
 play_id INTEGER PRIMARY KEY AUTOINCREMENT,
 day INTEGER NOT NULL,
 id TEXT NOT NULL,
 name TEXT NOT NULL,
 answers TEXT NOT NULL,
 hidden INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 UNIQUE(day,id)
);
CREATE TABLE IF NOT EXISTS starts(day INTEGER,id TEXT,PRIMARY KEY(day,id));
CREATE TABLE IF NOT EXISTS rounds(
 day INTEGER NOT NULL,
 id TEXT NOT NULL,
 round_idx INTEGER NOT NULL,
 started_at INTEGER NOT NULL,
 answered_at INTEGER,
 answer_idx INTEGER,
 raw_guess TEXT,
 PRIMARY KEY(day,id,round_idx)
);
CREATE TABLE IF NOT EXISTS audit_log(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 actor TEXT NOT NULL,
 action TEXT NOT NULL,
 target TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS unmatched_guesses(
 day INTEGER NOT NULL,
 prompt_idx INTEGER NOT NULL,
 norm_guess TEXT NOT NULL,
 raw_sample TEXT NOT NULL,
 count INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(day,prompt_idx,norm_guess)
);
`)

const all=(sql,...v)=>db.prepare(sql).all(...v)
const one=(sql,...v)=>db.prepare(sql).get(...v)
const run=(sql,...v)=>db.prepare(sql).run(...v)

if(!all('PRAGMA table_info(plays)').some(col=>col.name==='play_id')){
 db.exec(`BEGIN IMMEDIATE;
  CREATE TABLE plays_new (
   play_id INTEGER PRIMARY KEY AUTOINCREMENT,
   day INTEGER NOT NULL,
   id TEXT NOT NULL,
   name TEXT NOT NULL,
   answers TEXT NOT NULL,
   hidden INTEGER NOT NULL DEFAULT 0,
   created_at INTEGER NOT NULL DEFAULT (unixepoch()),
   UNIQUE(day, id)
  );
  INSERT INTO plays_new(day, id, name, answers, hidden)
   SELECT day, id, name, answers, hidden FROM plays;
  DROP TABLE plays;
  ALTER TABLE plays_new RENAME TO plays;
 COMMIT;`)
}

db.exec(`
CREATE INDEX IF NOT EXISTS idx_ideas_done_id ON ideas(done, id DESC);
CREATE INDEX IF NOT EXISTS idx_plays_day_hidden ON plays(day, hidden);
CREATE INDEX IF NOT EXISTS idx_starts_day ON starts(day);
`)

const today=()=>Math.floor((Date.now()+28800000)/86400000)
const cleanName=raw=>String(raw??'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,18)||'Anonymous Lion'
const pick=n=>{
 const f=one("SELECT items FROM fields WHERE day=? AND status='Scheduled'",n)
 return f?JSON.parse(f.items):Array.from({length:5},(_,j)=>Q[(n+j)%Q.length])
}

function ranking(n,id,visit){
 const qs=pick(n),rows=all('SELECT play_id AS num,* FROM plays WHERE day=?',n),counts=qs.map(()=>({}))
 const seedWeights=qs.map(([,a])=>promptSeeds(a))
 const seedTotals=seedWeights.map(sw=>sw.reduce((s,w)=>s+w,0))
 for(const r of rows){
  r.a=JSON.parse(r.answers)
  r.a.forEach((j,i)=>{if(j>=0)counts[i][j]=(counts[i][j]||0)+1})
 }
 const scores=rows.map(r=>{
  const points=r.a.map((j,i)=>{
   if(j<0)return 0
   const realCount=counts[i][j]||0,seedWeight=seedWeights[i][j]||0
   return scoreTier(realCount+seedWeight,rows.length+seedTotals[i],true,realCount,seedWeight).distance
  })
  const result={
   name:r.hidden?'Anonymous Lion':r.name,
   score:points.reduce((a,b)=>a+b,0),
   rare:points.filter(p=>p===100).length,
   you:r.id===id,
   points:r.id===id?points:undefined
  }
  visit?.(r,result)
  return result
 }).sort((a,b)=>b.score-a.score)
 return {scores,counts}
}

function progress(now,id){
 const monday=now-(now+3)%7
 const week=new Map(),history=[]
 const days=new Set(all('SELECT day FROM plays WHERE id=? AND day<=?',id,now).map(v=>v.day))
 for(let k=monday;k<=now;k++)days.add(k)
 for(const k of [...days].sort((a,b)=>b-a)){
  ranking(k,id,(row,result)=>{
   const onTime=Math.floor((row.created_at+28800)/86400)===k
   if(result.you)history.push({day:k,score:result.score,onTime})
   if(k<monday||!onTime)return
   let entry=week.get(row.id)
   if(!entry){entry={name:result.name,score:0,days:0,you:result.you};week.set(row.id,entry)}
   entry.score+=result.score;entry.days++
   if(row.hidden)entry.name='Anonymous Lion'
  })
 }
 const played=new Set(history.filter(h=>h.onTime).map(h=>h.day))
 let streak=0
 for(let k=played.has(now)?now:now-1;played.has(k);k--)streak++
 const games=history.length
 return {now,monday,streak,games,best:history.reduce((m,h)=>Math.max(m,h.score),0),
 average:games?Math.round(history.reduce((a,h)=>a+h.score,0)/games*10)/10:0,
 recent:history.filter(h=>h.day>=now-6),weekly:[...week.values()].sort((a,b)=>b.score-a.score)}
}

const sessions=new Map(),attempts=new Map(),routeHits=new Map(),token=()=>crypto.randomBytes(32).toString('hex')
const RATE_LIMITS={
 '/idea':{max:5,win:600000},
 '/rename':{max:10,win:60000},
 '/start':{max:60,win:60000},
 '/round/start':{max:60,win:60000},
 '/round/answer':{max:60,win:60000},
 '/submit':{max:60,win:60000},
 '/progress':{max:60,win:60000},
 '/game':{max:60,win:60000}
}
function clientIp(req){
 if(process.env.TRUST_PROXY==='1'){
  const xff=req.headers['x-forwarded-for']
  if(typeof xff==='string'&&xff.trim())return xff.split(',')[0].trim()
 }
 return req.socket.remoteAddress||'unknown'
}
function checkRate(route,ip){
 const lim=RATE_LIMITS[route];if(!lim)return
 const key=route+':'+ip,now=Date.now()
 const list=(routeHits.get(key)||[]).filter(t=>now-t<lim.win)
 if(list.length>=lim.max)fail('Too many requests, try again shortly',429)
 list.push(now);routeHits.set(key,list)
}
const cleanupTimer=setInterval(()=>{
 const now=Date.now()
 for(const [k,v] of sessions)if(v.until<=now)sessions.delete(k)
 for(const [ip,list] of attempts){
  const fresh=list.filter(t=>now-t<60000)
  if(fresh.length)attempts.set(ip,fresh);else attempts.delete(ip)
 }
 for(const [k,list] of routeHits){
  const route=k.slice(0,k.indexOf(':')),win=RATE_LIMITS[route]?.win||60000
  const fresh=list.filter(t=>now-t<win)
  if(fresh.length)routeHits.set(k,fresh);else routeHits.delete(k)
 }
},60000)
cleanupTimer.unref()

const server=http.createServer(async(req,res)=>{
 const setCookies=[]
 const cookie=(key,val,age)=>setCookies.push(key+'='+val+'; HttpOnly; Path=/; SameSite=Strict; Max-Age='+age+(preview?'':'; Secure'))
 const secHeaders={
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'same-origin',
  'Permissions-Policy':'geolocation=(), camera=(), microphone=()'
 }
 if(!preview)secHeaders['Strict-Transport-Security']='max-age=31536000; includeSubDomains'
 const send=(obj,status=200)=>{
  if(setCookies.length)res.setHeader('Set-Cookie',setCookies)
  res.writeHead(status,{...secHeaders,'Content-Type':'application/json','Cache-Control':'no-store'})
  res.end(JSON.stringify(obj))
 }
 try{
  const route=req.url.split('?')[0],now=today(),listenPort=server.address()?.port??port
  if(preview&&req.headers.host!=='127.0.0.1:'+listenPort)return send({error:'Local preview only'},403)
  if(req.method==='GET'&&route==='/health')return send({ok:true,now})
  if(req.method==='GET'&&['/','/index.html','/admin','/admin.html'].includes(route)){
   res.writeHead(200,{
    ...secHeaders,
    'Content-Type':'text/html; charset=utf-8',
    'Cache-Control':'no-store',
    'X-Frame-Options':'DENY',
    'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://api-open.data.gov.sg; frame-ancestors 'none';"
   })
   return res.end(fs.readFileSync(path.join(__dirname,route.startsWith('/admin')?'admin.html':'index.html')))
  }
  const ct=(req.headers['content-type']||'').split(';')[0].trim().toLowerCase()
  if(req.method!=='POST'||ct!=='application/json'||(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)){
   return send({error:'Invalid request'},403)
  }
  let raw='';req.setEncoding('utf8')
  for await(const chunk of req){raw+=chunk;if(raw.length>60000)fail('Too large',413)}
  const b=JSON.parse(raw),n=b.day,valid=Number.isInteger(n)&&n<=now&&n>=now-6
  const cookies=req.headers.cookie||''
  const sid=cookies.match(/(?:^|; )admin=([a-f0-9]+)/)?.[1],session=sessions.get(sid)
  let id=cookies.match(/(?:^|; )player=([a-f0-9]{64})/)?.[1]
  if(!id){id=token();cookie('player',id,31536000)}

  const ip=clientIp(req)
  checkRate(route,ip)

  if(route==='/login'){
   const at=attempts.get(ip)||[]
   const recent=at.filter(t=>Date.now()-t<60000)
   if(recent.length>=10)fail('Try again in one minute',429)
   const idx=accounts.findIndex(k=>k&&typeof b.key==='string'&&crypto.timingSafeEqual(crypto.hash('sha256',k,'buffer'),crypto.hash('sha256',b.key,'buffer')))
   if(idx<0){attempts.set(ip,[...recent,Date.now()]);fail('Invalid sign-in key',401)}
   const key=token();sessions.set(key,{name:['Owner','Editor'][idx],until:Date.now()+28800000});cookie('admin',key,28800)
   return send({ok:true})
  }
  if(route==='/logout'){sessions.delete(sid);cookie('admin','',0);return send({ok:true})}
  if(route==='/progress')return send(progress(now,id))
  if(route==='/game'){
   const fields={}
   for(let k=now-6;k<=now;k++){
    const qs=pick(k),r=ranking(k,id),played=r.scores.some(s=>s.you)
    fields[k]={
     prompts:qs.map(([q])=>q),
     ...r,
     labels:(k===now-1||played)?qs.map(([,a])=>a.split(',').map(x=>parseAnswerGroup(x).canonical)):undefined
    }
   }
   return send({now,fields,roundSeconds:ROUND_SECONDS})
  }
  if(route==='/idea'){
   if(typeof b.text!=='string')fail('Enter a short question')
   const text=b.text.replace(/[\u0000-\u001f\u007f]/g,'').trim()
   if(!text||text.length>240)fail('Enter a short question')
   run('INSERT INTO ideas(body,day) VALUES(?,?)',text,now)
   return send({ok:true})
  }
  if(route==='/start'&&valid){run('INSERT OR IGNORE INTO starts VALUES(?,?)',n,id);return send({ok:true})}
  if(route==='/round/start'&&valid){
   const roundIdx=b.roundIdx,practice=Boolean(b.practice)
   if(!Number.isInteger(roundIdx)||roundIdx<0||roundIdx>4)fail('Invalid round index')
   let startedAt=Date.now()
   if(!practice){
    if(one('SELECT 1 FROM plays WHERE day=? AND id=?',n,id))fail('Already completed this field')
    run('INSERT OR IGNORE INTO starts VALUES(?,?)',n,id)
    run('INSERT OR IGNORE INTO rounds(day,id,round_idx,started_at) VALUES(?,?,?,?)',n,id,roundIdx,startedAt)
    startedAt=one('SELECT started_at FROM rounds WHERE day=? AND id=? AND round_idx=?',n,id,roundIdx).started_at
   }
   return send({ok:true,startedAt,durationMs:ROUND_SECONDS[roundIdx]*1000})
  }
  if(route==='/round/answer'&&valid){
   const roundIdx=b.roundIdx,practice=Boolean(b.practice)
   if(!Number.isInteger(roundIdx)||roundIdx<0||roundIdx>4)fail('Invalid round index')
   if(typeof b.value!=='string')fail('Invalid answer')
   const guess=b.value.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,80)
   const [,answerList]=pick(n)[roundIdx],groups=answerList.split(',').map(parseAnswerGroup)
   const maxMs=ROUND_SECONDS[roundIdx]*1000+3000
   let answerIdx=-1,timedOut=false
   if(!practice){
    const row=one('SELECT started_at,answered_at FROM rounds WHERE day=? AND id=? AND round_idx=?',n,id,roundIdx)
    if(!row)fail('Round not started')
    if(row.answered_at!==null)fail('Round already answered')
    const nowMs=Date.now()
    if(nowMs-row.started_at>maxMs||(!guess&&nowMs-row.started_at>=maxMs-3000)){
     timedOut=true
     run('UPDATE rounds SET answered_at=?,answer_idx=-1 WHERE day=? AND id=? AND round_idx=?',nowMs,n,id,roundIdx)
    }else if(!guess){
     return send({matched:false,timedOut:false,blank:true,message:'Type an answer'})
    }else{
     answerIdx=matchAnswer(guess,groups)
     if(answerIdx<0){
      run('UPDATE rounds SET raw_guess=? WHERE day=? AND id=? AND round_idx=?',guess,n,id,roundIdx)
      const ng=norm(guess)
      if(ng)run('INSERT INTO unmatched_guesses(day,prompt_idx,norm_guess,raw_sample,count) VALUES(?,?,?,?,1) ON CONFLICT(day,prompt_idx,norm_guess) DO UPDATE SET count=count+1,raw_sample=excluded.raw_sample',n,roundIdx,ng,guess)
      return send({matched:false,timedOut:false,message:'Answer not recognised — try again!'})
     }
     run('UPDATE rounds SET answered_at=?,answer_idx=?,raw_guess=? WHERE day=? AND id=? AND round_idx=?',nowMs,answerIdx,guess,n,id,roundIdx)
    }
   }else{
    if(!guess)return send({matched:false,timedOut:false,blank:true,message:'Type an answer'})
    answerIdx=matchAnswer(guess,groups)
    if(answerIdx<0)return send({matched:false,timedOut:false,message:'Answer not recognised — try again!'})
   }
   if(timedOut){
    return send({
     matched:false,answerIdx:-1,canonical:null,hint:groups[0]?.canonical||'',
     distance:0,tier:TIERS.dry,timedOut:true
    })
   }
   const r=ranking(n,id)
   const seeds=promptSeeds(answerList),sumSeeds=seeds.reduce((s,w)=>s+w,0)
   const realCount=(r.counts[roundIdx]?.[answerIdx]||0)+1
   const seedWeight=seeds[answerIdx]||0
   const tier=scoreTier(realCount+seedWeight,r.scores.length+1+sumSeeds,true,realCount,seedWeight)
   return send({
    matched:true,
    answerIdx,
    canonical:groups[answerIdx].canonical,
    distance:tier.distance,
    tier:{key:tier.key,name:tier.name,color:tier.color,flavor:tier.flavor},
    timedOut:false
   })
  }
  if(route==='/submit'&&valid){
   // Recover expired rounds when a timeout arrived during grace or was lost.
   const at=Date.now()
   const pending=all('SELECT round_idx,started_at FROM rounds WHERE day=? AND id=? AND answered_at IS NULL',n,id)
   for(const row of pending){
    if(at-row.started_at>=ROUND_SECONDS[row.round_idx]*1000)
     run('UPDATE rounds SET answered_at=?,answer_idx=-1 WHERE day=? AND id=? AND round_idx=? AND answered_at IS NULL',at,n,id,row.round_idx)
   }
   const rows=all('SELECT round_idx,answer_idx,answered_at FROM rounds WHERE day=? AND id=? ORDER BY round_idx ASC',n,id)
   if(rows.length!==5||rows.some((r,idx)=>r.round_idx!==idx||r.answered_at===null))fail('Complete all five rounds first')
   const answers=rows.map(r=>r.answer_idx)
   run('INSERT OR IGNORE INTO plays(day,id,name,answers) VALUES(?,?,?,?)',n,id,cleanName(b.name),JSON.stringify(answers))
   const labels=pick(n).map(([,a])=>a.split(',').map(x=>parseAnswerGroup(x).canonical))
   return send({...ranking(n,id),labels})
  }
  if(route==='/rename'){
   run('UPDATE plays SET name=? WHERE id=? AND hidden=0',cleanName(b.name),id)
   return send({ok:true})
  }

  const user=preview?'Local preview':session?.until>Date.now()?session.name:null
  if(!user)return send({error:'Sign in first'},401)
  if(route==='/desk'){
   return send({
    now,user,preview,
    fields:all('SELECT * FROM fields WHERE day>=?',now-6),
    ideas:all('SELECT * FROM ideas WHERE done=0 ORDER BY id DESC LIMIT 100'),
    players:all('SELECT play_id AS num,day,name,hidden FROM plays WHERE day>=? ORDER BY day DESC',now-6),
    starts:all('SELECT day,count(*) AS count FROM starts WHERE day>=? GROUP BY day',now-6),
    unmatched:all('SELECT day,prompt_idx,norm_guess,raw_sample AS guess,count FROM unmatched_guesses WHERE day>=? ORDER BY count DESC LIMIT 30',now-6),
    bank:Q,counts:ranking(now-1,id).counts,previous:pick(now-1)
   })
  }
  if(route==='/review'){
   if(!Number.isInteger(b.id)||b.id<=0)fail('Invalid idea id')
   const r=run('UPDATE ideas SET done=1 WHERE id=?',b.id)
   if(r.changes===0)fail('Not found',404)
   run('INSERT INTO audit_log(actor,action,target) VALUES(?,?,?)',user,'review',String(b.id))
   return send({ok:true})
  }
  if(route==='/hide'){
   if(!Number.isInteger(b.id)||b.id<=0)fail('Invalid play id')
   const r=run('UPDATE plays SET hidden=? WHERE play_id=?',b.hidden?1:0,b.id)
   if(r.changes===0)fail('Not found',404)
   run('INSERT INTO audit_log(actor,action,target) VALUES(?,?,?)',user,b.hidden?'hide':'restore',String(b.id))
   return send({ok:true})
  }
  if(route==='/save'){
   if(!Number.isInteger(n)||n<=now||n>now+365)fail('Pick a future date within one year')
   if(!Number.isInteger(b.rev)||b.rev<0)fail('Invalid revision')
   const old=one('SELECT * FROM fields WHERE day=?',n)
   if((old?.rev||0)!==b.rev)fail('Another editor saved changes. Copy your edits, then reload.',409)
   if(!Array.isArray(b.items)||b.items.length!==5)fail('Five slots required')
   const ready=b.status==='Scheduled',seen=new Set()
   for(const [q,a] of b.items){
    if(typeof q!=='string'||typeof a!=='string'||q.length>200||a.length>8000||/[<>]/.test(q+a))fail('Check length and remove angle brackets')
    if(!ready)continue
    if(!q.trim()||seen.has(q.trim().toLowerCase()))fail('Use five different prompts')
    seen.add(q.trim().toLowerCase())
    const aliases=new Map(),lines=a.split(',')
    if(lines.length<2)fail('Enter at least two answers per prompt')
    lines.forEach((line,j)=>parseAnswerGroup(line).aliases.forEach(v=>{
     const k=norm(v)
     if(!k||v.length>80||(aliases.has(k)&&aliases.get(k)!==j))fail('Empty or overlapping answer in '+q)
     aliases.set(k,j)
    }))
   }
   const nextRev=b.rev+1,nextStatus=ready?'Scheduled':'Draft'
   run('INSERT OR REPLACE INTO fields VALUES(?,?,?,?,?)',n,JSON.stringify(b.items),nextStatus,user,nextRev)
   run('INSERT INTO audit_log(actor,action,target) VALUES(?,?,?)',user,'save:'+nextStatus,String(n))
   return send({ok:true,rev:nextRev,author:user,status:nextStatus})
  }
  fail('Unknown request',404)
 }catch(e){
  if(e instanceof HttpError)return send({error:e.message},e.status)
  if(e instanceof SyntaxError)return send({error:'Invalid JSON'},400)
  console.error(new Date().toISOString(),e)
  return send({error:'Internal server error'},500)
 }
})

function shutdown(){
 clearInterval(cleanupTimer)
 server.close(()=>{try{db.close()}catch{}process.exit(0)})
 setTimeout(()=>process.exit(0),3000).unref()
}
process.on('SIGINT',shutdown)
process.on('SIGTERM',shutdown)

if(require.main===module){
 server.listen(port,preview?'127.0.0.1':'0.0.0.0')
}
module.exports={server,db,today,progress}
