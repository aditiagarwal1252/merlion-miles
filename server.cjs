const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const {Q,BANK_ITEMS,ROUND_SECONDS,norm,parseAnswerGroup,promptSeeds,matchAnswer,TIERS,scoreTier}=require('./bank.cjs')

class HttpError extends Error{
 constructor(status,message){super(message);this.status=status}
}
const fail=(msg,status=400)=>{throw new HttpError(status,msg)}

try{
 const envPath=path.join(__dirname,'.env')
 if(fs.existsSync(envPath)){
  for(const line of fs.readFileSync(envPath,'utf8').split(/\r?\n/)){
   const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
   if(!m||process.env[m[1]]!==undefined)continue
   process.env[m[1]]=m[2].replace(/^(['"])(.*)\1$/,'$2')
  }
 }
}catch{}

const preview=process.argv.includes('--preview')
const port=process.env.PORT!==undefined?Number(process.env.PORT):8155
const GOOGLE_CLIENT_ID=process.env.GOOGLE_CLIENT_ID??'854254607078-jgnauakqqeu67hdstlkmo12il5t79npt.apps.googleusercontent.com'
const TELEGRAM_BOT_TOKEN=process.env.TELEGRAM_BOT_TOKEN||''
const TELEGRAM_BOT_USERNAME=process.env.TELEGRAM_BOT_USERNAME||process.env.TELEGRAM_BOT_NAME||'merlionmilesbot'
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
CREATE TABLE IF NOT EXISTS users(
 id TEXT PRIMARY KEY,
 display_name TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_identities(
 provider TEXT NOT NULL,
 provider_id TEXT NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(provider,provider_id)
);
CREATE TABLE IF NOT EXISTS user_sessions(
 token_hash TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL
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

if(!all('PRAGMA table_info(plays)').some(col=>col.name==='user_id')){
 db.exec('ALTER TABLE plays ADD COLUMN user_id TEXT')
}

db.exec(`
CREATE INDEX IF NOT EXISTS idx_ideas_done_id ON ideas(done, id DESC);
CREATE INDEX IF NOT EXISTS idx_plays_day_hidden ON plays(day, hidden);
CREATE INDEX IF NOT EXISTS idx_plays_user_day ON plays(user_id, day);
CREATE INDEX IF NOT EXISTS idx_starts_day ON starts(day);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);
`)

const today=()=>Math.floor((Date.now()+28800000)/86400000)
const cleanName=raw=>String(raw??'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,18)||'Anonymous Lion'
const BANK_BY_CAT=(()=>{
 const groups=new Map()
 for(const item of require('./data/legacy-114.json')){
  if(!groups.has(item.category))groups.set(item.category,[])
  groups.get(item.category).push([item.prompt,item.answers.join(',')])
 }
 // Deterministic shuffle per category so rounds don't follow file order
 let s=20260809
 const nextRand=()=>{s=(s*16807)%2147483647;return s/2147483647}
 for(const arr of groups.values()){
  for(let i=arr.length-1;i>0;i--){
   const j=Math.floor(nextRand()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]]
  }
 }
 return [...groups.entries()]
})()

const legacyPick=n=>{
 const f=one("SELECT items FROM fields WHERE day=? AND status='Scheduled'",n)
 if(f)return JSON.parse(f.items)
 const numCats=BANK_BY_CAT.length
 const q=Math.floor(n/numCats),r=((n%numCats)+numCats)%numCats,skip=r
 const chosen=[]
 for(let c=0;c<numCats;c++){
  if(c===skip)continue
  const arr=BANK_BY_CAT[c][1]
  const occ=q*(numCats-1)+(r+1-(r>=c?1:0))
  chosen.push(arr[((occ%arr.length)+arr.length)%arr.length])
 }
 const rot=((n%chosen.length)+chosen.length)%chosen.length
 return chosen.slice(rot).concat(chosen.slice(0,rot))
}

// Preserve answer indices for previous games, including an active launch day.
db.exec('CREATE TABLE IF NOT EXISTS rotation_start(singleton INTEGER PRIMARY KEY,day INTEGER NOT NULL)')
const launchDay=today()
const active=one('SELECT 1 FROM starts WHERE day=? UNION SELECT 1 FROM plays WHERE day=?',launchDay,launchDay)
run('INSERT OR IGNORE INTO rotation_start VALUES(1,?)',launchDay+(active?1:0))
const epoch=one('SELECT day FROM rotation_start WHERE singleton=1').day
const byId=new Map(BANK_ITEMS.map(item=>[item.id,item]))
const rotation=require('./data/rotation.json').map(ids=>{
 const items=ids.map(id=>byId.get(id))
 const take=level=>items.filter(item=>item.difficulty===level)
 const easy=take('easy'),medium=take('medium')
 return [easy[0],medium[0],take('challenge')[0],medium[1],easy[1]]
  .map(item=>[item.prompt,item.answers.join(',')])
})
function pick(n){
 if(n<epoch)return legacyPick(n)
 const override=one("SELECT items FROM fields WHERE day=? AND status='Scheduled'",n)
 if(override)return JSON.parse(override.items)
 const skipped=one("SELECT count(*) AS total FROM fields WHERE day>=? AND day<? AND status='Scheduled'",epoch,n).total
 return rotation[(n-epoch-skipped)%rotation.length]
}

function ranking(n,id,visit,authUser=null){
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
   return scoreTier(realCount+seedWeight,rows.length+seedTotals[i],true,realCount,seedWeight,rows.length).distance
  })
  const isYou=authUser?r.user_id===authUser.id:r.id===id
  const result={
   name:r.hidden?'Anonymous Lion':r.name,
   score:points.reduce((a,b)=>a+b,0),
   rare:points.filter(p=>p===100).length,
   you:isYou,
   points:isYou?points:undefined
  }
  visit?.(r,result)
  return result
 }).sort((a,b)=>b.score-a.score)
 return {scores,counts}
}

function computeStats(now,guestId,authUser=null){
 const rows=authUser
  ?all('SELECT DISTINCT day FROM plays WHERE user_id=? ORDER BY day ASC',authUser.id)
  :all('SELECT DISTINCT day FROM plays WHERE id=? AND user_id IS NULL ORDER BY day ASC',guestId)
 const playedDays={}
 let totalPlayed=0,bestScore=0,sumScore=0,totalRare=0
 for(const {day:d} of rows){
  let found=null
  ranking(d,guestId,(_,res)=>{if(res.you)found=res},authUser)
  if(!found)continue
  playedDays[d]={score:found.score,rare:found.rare}
  totalPlayed++
  sumScore+=found.score
  if(found.score>bestScore)bestScore=found.score
  totalRare+=found.rare
 }
 const daySet=new Set(Object.keys(playedDays).map(Number))
 let currentStreak=0
 for(let k=daySet.has(now)?now:now-1;daySet.has(k);k--)currentStreak++
 let longestStreak=0,runLen=0,prev=null
 for(const d of [...daySet].sort((a,b)=>a-b)){
  runLen=prev!==null&&d===prev+1?runLen+1:1
  if(runLen>longestStreak)longestStreak=runLen
  prev=d
 }
 return {
  currentStreak,
  longestStreak,
  totalPlayed,
  bestScore,
  avgScore:totalPlayed?Math.round(sumScore/totalPlayed):0,
  totalRare,
  playedDays
 }
}

function progress(now,id,authUser=null){
 const monday=now-(now+3)%7
 const week=new Map(),history=[]
 const days=new Set((authUser
  ?all('SELECT day FROM plays WHERE user_id=? AND day<=?',authUser.id,now)
  :all('SELECT day FROM plays WHERE id=? AND user_id IS NULL AND day<=?',id,now)).map(v=>v.day))
 for(let k=monday;k<=now;k++)days.add(k)
 for(const k of [...days].sort((a,b)=>b-a)){
  ranking(k,id,(row,result)=>{
   const onTime=Math.floor((row.created_at+28800)/86400)===k
   if(result.you)history.push({day:k,score:result.score,onTime})
   if(k<monday||!onTime)return
   const wkKey=row.user_id?('u:'+row.user_id):row.id
   let entry=week.get(wkKey)
   if(!entry){entry={name:result.name,score:0,days:0,you:result.you};week.set(wkKey,entry)}
   entry.score+=result.score;entry.days++
   if(row.hidden)entry.name='Anonymous Lion'
  },authUser)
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
 '/game':{max:60,win:60000},
 '/auth/google':{max:15,win:60000},
 '/auth/telegram':{max:15,win:60000}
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
 try{run('DELETE FROM user_sessions WHERE expires_at <= unixepoch()')}catch{}
},60000)
cleanupTimer.unref()

const sha256=v=>crypto.createHash('sha256').update(v).digest('hex')
const providerCfg=()=>({
 google:Boolean(GOOGLE_CLIENT_ID),
 telegram:Boolean(TELEGRAM_BOT_TOKEN),
 googleClientId:GOOGLE_CLIENT_ID||null,
 telegramBotUsername:TELEGRAM_BOT_USERNAME||null
})
function getUserSession(cookies){
 const raw=cookies.match(/(?:^|; )user_session=([a-f0-9]{64})/)?.[1]
 if(!raw)return null
 const row=one('SELECT u.id,u.display_name FROM user_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>unixepoch()',sha256(raw))
 if(!row)return null
 const providers=all('SELECT provider FROM user_identities WHERE user_id=?',row.id).map(r=>r.provider)
 return {id:row.id,name:row.display_name,providers}
}
function mergeGuestToUser(guestId,userId){
 db.exec('BEGIN IMMEDIATE')
 try{
  const guestPlays=all('SELECT play_id,day,user_id FROM plays WHERE id=?',guestId)
  const blockedDays=new Set()
  for(const gp of guestPlays){
   if(gp.user_id&&gp.user_id!==userId){blockedDays.add(gp.day);continue}
   if(!gp.user_id&&!one('SELECT 1 FROM plays WHERE user_id=? AND day=?',userId,gp.day)){
    run('UPDATE plays SET user_id=? WHERE play_id=?',userId,gp.play_id)
   }else if(!gp.user_id){
    blockedDays.add(gp.day)
   }
  }
  const uid='u:'+userId
  for(const st of all('SELECT day FROM starts WHERE id=?',guestId)){
   if(!blockedDays.has(st.day))run('INSERT OR IGNORE INTO starts(day,id) VALUES(?,?)',st.day,uid)
  }
  for(const rd of all('SELECT day,round_idx,started_at,answered_at,answer_idx,raw_guess FROM rounds WHERE id=?',guestId)){
   if(!blockedDays.has(rd.day))run('INSERT OR IGNORE INTO rounds(day,id,round_idx,started_at,answered_at,answer_idx,raw_guess) VALUES(?,?,?,?,?,?,?)',rd.day,uid,rd.round_idx,rd.started_at,rd.answered_at,rd.answer_idx,rd.raw_guess)
  }
  db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
}
function upsertUserIdentity(provider,providerId,suggestedName,guestId,cookieFn,existingUser=null){
 const nowSec=Math.floor(Date.now()/1000)
 const row=one('SELECT user_id FROM user_identities WHERE provider=? AND provider_id=?',provider,providerId)
 let userId=row?.user_id
 if(!userId){
  if(existingUser){
   userId=existingUser.id
  }else{
   userId=crypto.randomBytes(16).toString('hex')
   run('INSERT INTO users(id,display_name,created_at) VALUES(?,?,?)',userId,cleanName(suggestedName),nowSec)
  }
  run('INSERT OR IGNORE INTO user_identities(provider,provider_id,user_id,created_at) VALUES(?,?,?,?)',provider,providerId,userId,nowSec)
 }
 mergeGuestToUser(guestId,userId)
 const rawTok=token(),exp=nowSec+2592000
 run('INSERT INTO user_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',sha256(rawTok),userId,exp)
 cookieFn('user_session',rawTok,2592000)
 const user=one('SELECT id,display_name FROM users WHERE id=?',userId)
 const providers=all('SELECT provider FROM user_identities WHERE user_id=?',userId).map(r=>r.provider)
 return {id:user.id,name:user.display_name,providers}
}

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
    'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com https://telegram.org; style-src 'self' 'unsafe-inline' https://accounts.google.com; img-src 'self' data: https:; frame-src https://accounts.google.com https://oauth.telegram.org; connect-src 'self' https://api-open.data.gov.sg https://accounts.google.com https://oauth2.googleapis.com; frame-ancestors 'none';"
   })
   return res.end(fs.readFileSync(path.join(__dirname,route.startsWith('/admin')?'admin.html':'index.html')))
  }
  if(req.method==='GET'&&route==='/auth/me'){
   const cookies=req.headers.cookie||''
   let guestId=cookies.match(/(?:^|; )player=([a-f0-9]{64})/)?.[1]
   if(!guestId){guestId=token();cookie('player',guestId,31536000)}
   const authUser=getUserSession(cookies)
   return send({user:authUser,providers:providerCfg(),stats:computeStats(now,guestId,authUser)})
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
  let guestId=cookies.match(/(?:^|; )player=([a-f0-9]{64})/)?.[1]
  if(!guestId){guestId=token();cookie('player',guestId,31536000)}
  const authUser=getUserSession(cookies)
  const id=authUser?'u:'+authUser.id:guestId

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
  if(route==='/auth/logout'){
   const rawTok=cookies.match(/(?:^|; )user_session=([a-f0-9]{64})/)?.[1]
   if(rawTok)run('DELETE FROM user_sessions WHERE token_hash=?',sha256(rawTok))
   cookie('user_session','',0)
   return send({ok:true})
  }
  if(route==='/auth/me'){
   return send({user:authUser,providers:providerCfg(),stats:computeStats(now,guestId,authUser)})
  }
  if(route==='/auth/google'){
   if(!GOOGLE_CLIENT_ID)fail('Google Sign-In not configured')
   if(typeof b.credential!=='string'||b.credential.length<20)fail('Invalid Google credential',401)
   const vr=await fetch('https://oauth2.googleapis.com/tokeninfo?id_token='+encodeURIComponent(b.credential),{signal:AbortSignal.timeout(8000)})
   if(!vr.ok)fail('Invalid Google token',401)
   const info=await vr.json()
   const emailOk=info.email_verified===undefined||info.email_verified==='true'||info.email_verified===true
   if(info.aud!==GOOGLE_CLIENT_ID||!emailOk||!['accounts.google.com','https://accounts.google.com'].includes(info.iss)||Number(info.exp)*1000<=Date.now()||typeof info.sub!=='string'){
    fail('Google token verification failed',401)
   }
   const user=upsertUserIdentity('google',info.sub,info.name||info.given_name||'NTU Lion',guestId,cookie,authUser)
   return send({ok:true,user,providers:providerCfg(),stats:computeStats(now,guestId,user)})
  }
  if(route==='/auth/telegram'){
   if(!TELEGRAM_BOT_TOKEN)fail('Telegram Login not configured')
   const tgId=b.id!==undefined&&b.id!==null?String(b.id):''
   if(!/^\d+$/.test(tgId)||!Number.isInteger(Number(b.auth_date))||typeof b.hash!=='string'||!/^[a-f0-9]{64}$/i.test(b.hash))fail('Invalid Telegram payload',401)
   if(Math.abs(Math.floor(Date.now()/1000)-Number(b.auth_date))>86400)fail('Telegram login expired',401)
   const checkStr=Object.keys(b)
    .filter(k=>k!=='hash'&&b[k]!==undefined&&b[k]!==null&&b[k]!=='')
    .sort()
    .map(k=>k+'='+b[k])
    .join('\n')
   const secret=crypto.createHash('sha256').update(TELEGRAM_BOT_TOKEN).digest()
   const expected=crypto.createHmac('sha256',secret).update(checkStr).digest()
   const actual=Buffer.from(b.hash,'hex')
   if(expected.length!==actual.length||!crypto.timingSafeEqual(expected,actual))fail('Invalid Telegram signature',401)
   const user=upsertUserIdentity('telegram',tgId,b.first_name||b.username||'NTU Lion',guestId,cookie,authUser)
   return send({ok:true,user,providers:providerCfg(),stats:computeStats(now,guestId,user)})
  }
  if(route==='/progress')return send({...progress(now,guestId,authUser),user:authUser})
  if(route==='/game'){
   const fields={}
   for(let k=now-6;k<=now;k++){
    const qs=pick(k),r=ranking(k,guestId,null,authUser),played=r.scores.some(s=>s.you)
    fields[k]={
     prompts:qs.map(([q])=>q),
     ...r,
     labels:(k===now-1||played)?qs.map(([,a])=>a.split(',').map(x=>parseAnswerGroup(x).canonical)):undefined
    }
   }
   return send({now,fields,roundSeconds:ROUND_SECONDS,user:authUser,providers:providerCfg(),stats:computeStats(now,guestId,authUser)})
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
    if(authUser?one('SELECT 1 FROM plays WHERE day=? AND user_id=?',n,authUser.id):one('SELECT 1 FROM plays WHERE day=? AND id=? AND user_id IS NULL',n,guestId))fail('Already completed this field')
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
   const r=ranking(n,guestId,null,authUser)
   const seeds=promptSeeds(answerList),sumSeeds=seeds.reduce((s,w)=>s+w,0)
   const realCount=(r.counts[roundIdx]?.[answerIdx]||0)+1
   const seedWeight=seeds[answerIdx]||0
   const tier=scoreTier(realCount+seedWeight,r.scores.length+1+sumSeeds,true,realCount,seedWeight,r.scores.length+1)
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
   run('INSERT OR IGNORE INTO plays(day,id,name,answers,user_id) VALUES(?,?,?,?,?)',n,guestId,cleanName(b.name),JSON.stringify(answers),authUser?authUser.id:null)
   const labels=pick(n).map(([,a])=>a.split(',').map(x=>parseAnswerGroup(x).canonical))
   return send({...ranking(n,guestId,null,authUser),labels,stats:computeStats(now,guestId,authUser)})
  }
  if(route==='/rename'){
   const nextName=cleanName(b.name)
   if(authUser){
    run('UPDATE plays SET name=? WHERE user_id=? AND hidden=0',nextName,authUser.id)
    run('UPDATE users SET display_name=? WHERE id=?',nextName,authUser.id)
   }else{
    run('UPDATE plays SET name=? WHERE id=? AND user_id IS NULL AND hidden=0',nextName,guestId)
   }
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
    bank:Q,bankItems:BANK_ITEMS.map(x=>({id:x.id,category:x.category,prompt:x.prompt,answers:x.answers.join(',')})),counts:ranking(now-1,id).counts,previous:pick(now-1)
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
module.exports={server,db,today,pick,progress,computeStats}
