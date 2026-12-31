const {describe,it,before,after}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const crypto=require('node:crypto')
const {Q,BANK_ITEMS,norm,parseAnswerGroup,matchAnswer,scoreTier,promptSeeds,ROUND_SECONDS}=require('../bank.cjs')

const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'merlion-miles-test-'))
const dbPath=path.join(tmpDir,'test.sqlite')
const OWNER_KEY='owner-secret-key-at-least-24-chars-long'
const EDITOR_KEY='editor-secret-key-at-least-24-chars-long'
const TG_BOT_TOKEN='123456:TEST_TELEGRAM_BOT_TOKEN'

process.env.DB_PATH=dbPath
process.env.PORT='0'
process.env.OWNER_KEY=OWNER_KEY
process.env.EDITOR_KEY=EDITOR_KEY
process.env.TELEGRAM_BOT_TOKEN=TG_BOT_TOKEN
process.env.TELEGRAM_BOT_USERNAME='MerlionTestBot'

const {server,db,ready,today,pick,normalizeTursoUrl,encodeTursoArg,decodeTursoValue,decodeTursoResult}=require('../server.cjs')
let baseUrl=''

async function req(route,opts={}){
 const headers={'Content-Type':'application/json',...(opts.headers||{})}
 const res=await fetch(baseUrl+route,{method:opts.method||'POST',headers,body:opts.body!==undefined?opts.body:undefined})
 const text=await res.text()
 let json=null;try{json=JSON.parse(text)}catch{}
 return {res,json,text,cookies:res.headers.getSetCookie()}
}

describe('bank.cjs helpers',()=>{
 it('norm() handles case, punctuation, and campus suffixes',()=>{
  assert.equal(norm('Hall 5'),norm('5'))
  assert.equal(norm('  hall 16!! '),norm('16'))
  assert.equal(norm('Lee Wee Nam Library'),norm('Lee Wee Nam'))
  assert.equal(norm('Jurong East MRT'),norm('Jurong East'))
  assert.equal(norm('Mechanical Engineering'),norm('Mechanical'))
 })

 it('scoreTier() returns exact thresholds and tier metadata',()=>{
  assert.equal(scoreTier(1,100,false).distance,0)
  assert.equal(scoreTier(1,100,false).key,'dry')

  assert.equal(scoreTier(1,100,true).distance,100)
  assert.equal(scoreTier(1,100,true).key,'merlion')

  assert.equal(scoreTier(5,100,true).distance,85)
  assert.equal(scoreTier(5,100,true).key,'gem')

  assert.equal(scoreTier(6,100,true).distance,60)
  assert.equal(scoreTier(15,100,true).distance,60)
  assert.equal(scoreTier(15,100,true).key,'insider')

  assert.equal(scoreTier(16,100,true).distance,30)
  assert.equal(scoreTier(30,100,true).distance,30)
  assert.equal(scoreTier(30,100,true).key,'regular')

  assert.equal(scoreTier(31,100,true).distance,10)
  assert.equal(scoreTier(31,100,true).key,'classic')
 })

 it('matchAnswer() accepts NTU shorthand and safe Levenshtein typos without fuzzy-matching short acronyms',()=>{
  const engGroups=BANK_ITEMS.find(x=>x.id==='ntu-acad-01').answers.map(parseAnswerGroup)
  assert.equal(engGroups[matchAnswer('Mech',engGroups)].canonical,'Mechanical')
  assert.equal(engGroups[matchAnswer('MAE',engGroups)].canonical,'Mechanical')
  assert.equal(engGroups[matchAnswer('CS',engGroups)].canonical,'Computer')
  assert.equal(engGroups[matchAnswer('SCSE',engGroups)].canonical,'Computer')
  // Typo of length 8+ (distance <= 2)
  assert.equal(engGroups[matchAnswer('Mechanicl',engGroups)].canonical,'Mechanical')
  assert.equal(engGroups[matchAnswer('Environmntal',engGroups)].canonical,'Environmental')
  // Short 3-letter typo must NOT fuzzy-match; 4-letter same-initial & longer typos DO match
  assert.equal(matchAnswer('eex',engGroups),-1)
  assert.equal(engGroups[matchAnswer('mexh',engGroups)].canonical,'Mechanical')

  const landmarkGroups=BANK_ITEMS.find(x=>x.id==='ntu-bldg-01').answers.map(parseAnswerGroup)
  assert.equal(landmarkGroups[matchAnswer('LHS',landmarkGroups)].canonical,'The Hive')
  assert.equal(landmarkGroups[matchAnswer('NS',landmarkGroups)].canonical,'North Spine')
  // Canonical never includes | or #L tags
  assert.ok(!landmarkGroups[0].canonical.includes('|')&&!landmarkGroups[0].canonical.includes('#'))
 })
})

describe('server.cjs API & persistence',()=>{
 before(async()=>{
  await ready
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  baseUrl=`http://127.0.0.1:${server.address().port}`
 })

 after(async()=>{
  await new Promise(resolve=>server.close(resolve))
  try{db.close()}catch{}
  fs.rmSync(tmpDir,{recursive:true,force:true})
 })

 it('GET /health returns 200 and { ok: true, db: "sqlite" }',async()=>{
  const {res,json}=await req('/health',{method:'GET',headers:{}})
  assert.equal(res.status,200)
  assert.equal(json.ok,true)
  assert.equal(json.db,'sqlite')
  assert.equal(typeof json.now,'number')
 })

 it('POST /login returns both player and admin Set-Cookie headers',async()=>{
  const {res,json,cookies}=await req('/login',{body:JSON.stringify({key:OWNER_KEY})})
  assert.equal(res.status,200)
  assert.equal(json.ok,true)
  assert.ok(cookies.some(c=>c.startsWith('player=')),'Expected player cookie')
  assert.ok(cookies.some(c=>c.startsWith('admin=')),'Expected admin cookie')
 })

 it('accepts Content-Type: application/json; charset=utf-8',async()=>{
  const {res,json}=await req('/idea',{
   headers:{'Content-Type':'application/json; charset=utf-8'},
   body:JSON.stringify({text:'Name an NTU canteen'})
  })
  assert.equal(res.status,200)
  assert.equal(json.ok,true)
 })

 it('/save rejects stale rev and day <= now',async()=>{
  const login=await req('/login',{body:JSON.stringify({key:EDITOR_KEY})})
  const adminCookie=login.cookies.find(c=>c.startsWith('admin=')).split(';')[0]
  const now=today()
  const items=[
   ['Q1','a,b'],
   ['Q2','c,d'],
   ['Q3','e,f'],
   ['Q4','g,h'],
   ['Q5','i,j']
  ]

  const pastRes=await req('/save',{
   headers:{Cookie:adminCookie},
   body:JSON.stringify({day:now,items,rev:0,status:'Draft'})
  })
  assert.equal(pastRes.res.status,400)

  const okRes=await req('/save',{
   headers:{Cookie:adminCookie},
   body:JSON.stringify({day:now+1,items,rev:0,status:'Scheduled'})
  })
  assert.equal(okRes.res.status,200)
  assert.equal(okRes.json.rev,1)

  const staleRes=await req('/save',{
   headers:{Cookie:adminCookie},
   body:JSON.stringify({day:now+1,items,rev:0,status:'Scheduled'})
  })
  assert.equal(staleRes.res.status,409)
 })

 it('/hide uses play_id and returns 404 for non-existent IDs',async()=>{
  const login=await req('/login',{body:JSON.stringify({key:OWNER_KEY})})
  const adminCookie=login.cookies.find(c=>c.startsWith('admin=')).split(';')[0]
  const now=today()

  const init=await req('/game',{body:'{}'})
  const playerCookie=init.cookies.find(c=>c.startsWith('player=')).split(';')[0]

  for(let r=0;r<5;r++){
   const st=await req('/round/start',{headers:{Cookie:playerCookie},body:JSON.stringify({day:now,roundIdx:r})})
   assert.equal(st.res.status,200)
   const validGuess=parseAnswerGroup((await pick(now))[r][1].split(',')[0]).canonical
   const ans=await req('/round/answer',{headers:{Cookie:playerCookie},body:JSON.stringify({day:now,roundIdx:r,value:validGuess})})
   assert.equal(ans.res.status,200)
   assert.equal(ans.json.matched,true)
  }

  const sub=await req('/submit',{
   headers:{Cookie:playerCookie},
   body:JSON.stringify({day:now,name:'Test Lion'})
  })
  assert.equal(sub.res.status,200)

  const desk=await req('/desk',{headers:{Cookie:adminCookie},body:'{}'})
  assert.equal(desk.res.status,200)
  assert.ok(desk.json.players.length>=1)
  const playId=desk.json.players[0].num
  assert.ok(Number.isInteger(playId)&&playId>0)

  const hideOk=await req('/hide',{
   headers:{Cookie:adminCookie},
   body:JSON.stringify({id:playId,hidden:true})
  })
  assert.equal(hideOk.res.status,200)

  const hideMissing=await req('/hide',{
   headers:{Cookie:adminCookie},
   body:JSON.stringify({id:999999,hidden:true})
  })
  assert.equal(hideMissing.res.status,404)
 })

 it('POST /game never leaks answer strings for unplayed days',async()=>{
  const game=await req('/game',{body:'{}'})
  assert.equal(game.res.status,200)
  const now=today()
  const todayField=game.json.fields[now]
  assert.ok(Array.isArray(todayField.prompts)&&todayField.prompts.length===5)
  assert.equal(todayField.items,undefined)
  assert.equal(todayField.labels,undefined)
  const yesterdayField=game.json.fields[now-1]
  assert.ok(Array.isArray(yesterdayField.labels))
 })

 it('records a blank at timeout during grace and recovers missed timeout on submit',async()=>{
  const init=await req('/game',{body:'{}'})
  const Cookie=init.cookies.find(c=>c.startsWith('player=')).split(';')[0]
  const id=Cookie.split('=')[1],day=today()
  const send=(url,extra={})=>req(url,{headers:{Cookie},body:JSON.stringify({day,...extra})})
  for(let roundIdx=0;roundIdx<5;roundIdx++){
   await send('/round/start',{roundIdx})
   const early=await send('/round/answer',{roundIdx,value:''})
   assert.equal(early.json.blank,true)
   if(roundIdx===4)assert.equal((await send('/submit')).res.status,400)
   db.prepare('UPDATE rounds SET started_at=? WHERE day=? AND id=? AND round_idx=?').run(Date.now()-ROUND_SECONDS[roundIdx]*1000-150,day,id,roundIdx)
   if(roundIdx!==0)assert.equal((await send('/round/answer',{roundIdx,value:''})).json.timedOut,true)
  }
  const result=await send('/submit')
  assert.equal(result.res.status,200)
  assert.deepEqual(result.json.scores.find(s=>s.you).points,[0,0,0,0,0])
 })

 it('POST /round/answer enforces 25s + 3s server timer and /submit ignores forged values',async()=>{
  const init=await req('/game',{body:'{}'})
  const playerCookie=init.cookies.find(c=>c.startsWith('player=')).split(';')[0]
  const playerId=playerCookie.split('=')[1]
  const day=today()-2

  // Start round 0 and backdate started_at by 34 seconds (> 30s + 3s grace)
  const st0=await req('/round/start',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:0})})
  assert.equal(st0.res.status,200)
  assert.equal(st0.json.durationMs,30000)
  db.prepare('UPDATE rounds SET started_at = ? WHERE day = ? AND id = ? AND round_idx = 0').run(Date.now()-34000,day,playerId)

  const ans0=await req('/round/answer',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:0,value:'16'})})
  assert.equal(ans0.res.status,200)
  assert.equal(ans0.json.timedOut,true)
  assert.equal(ans0.json.matched,false)
  assert.equal(ans0.json.distance,0)

  // Complete remaining rounds 1..4: test unrecognised retry on round 1, then valid/timeout
  const st1=await req('/round/start',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:1})})
  assert.equal(st1.json.durationMs,25000)
  const miss1=await req('/round/answer',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:1,value:'zzzzinvalid'})})
  assert.equal(miss1.res.status,200)
  assert.equal(miss1.json.matched,false)
  assert.equal(miss1.json.timedOut,false)
  // Round 1 must still be open for a valid retry
  const validGuess1=parseAnswerGroup((await pick(day))[1][1].split(',')[0]).canonical
  const hit1=await req('/round/answer',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:1,value:validGuess1})})
  assert.equal(hit1.res.status,200)
  assert.equal(hit1.json.matched,true)

  for(let r=2;r<5;r++){
   const st=await req('/round/start',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:r})})
   assert.equal(st.json.durationMs,ROUND_SECONDS[r]*1000)
   db.prepare('UPDATE rounds SET started_at = ? WHERE day = ? AND id = ? AND round_idx = ?').run(Date.now()-(ROUND_SECONDS[r]*1000+4000),day,playerId,r)
   const tmo=await req('/round/answer',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:r,value:'zzzzinvalid'})})
   assert.equal(tmo.json.timedOut,true)
  }

  // Submit with forged values array - server must ignore it and use recorded rounds
  const sub=await req('/submit',{
   headers:{Cookie:playerCookie},
   body:JSON.stringify({day,name:'Cheater',values:['16','lwn','hive','eee','nbs']})
  })
  assert.equal(sub.res.status,200)
  const me=sub.json.scores.find(s=>s.you)
  // Only round 1 (L1 -> 10m) scored; rounds 0,2,3,4 timed out (0m)
  assert.equal(me.score,hit1.json.distance)
 })

 it('computes SGT day rollover accurately (UTC+8)',()=>{
  const origNow=Date.now
  try{
   Date.now=()=>Date.UTC(2026,11,30,15,59,59) // 23:59:59 SGT
   const beforeMidnight=today()
   Date.now=()=>Date.UTC(2026,11,30,16,0,0) // 00:00:00 SGT
   const atMidnight=today()
   assert.equal(atMidnight,beforeMidnight+1)
  }finally{
   Date.now=origNow
  }
 })

 it('HTML responses include CSP and security headers, and /desk includes unmatched analytics & audit_log',async()=>{
  const page=await req('/',{method:'GET',headers:{}})
  assert.equal(page.res.status,200)
  assert.ok(page.res.headers.get('content-security-policy')?.includes('https://api-open.data.gov.sg'))
  assert.equal(page.res.headers.get('x-content-type-options'),'nosniff')
  assert.equal(page.res.headers.get('referrer-policy'),'same-origin')

  const login=await req('/login',{body:JSON.stringify({key:OWNER_KEY})})
  const adminCookie=login.cookies.find(c=>c.startsWith('admin=')).split(';')[0]
  const desk=await req('/desk',{headers:{Cookie:adminCookie},body:'{}'})
  assert.equal(desk.res.status,200)
  assert.ok(Array.isArray(desk.json.unmatched))
  assert.ok(desk.json.unmatched.some(u=>u.guess==='hive'||u.guess==='zzzzinvalid'))
  const logs=db.prepare('SELECT * FROM audit_log').all()
  assert.ok(logs.length>=2)
 })

 it('rate limits /idea after 5 requests',async()=>{
  for(let k=0;k<4;k++){
   const r=await req('/idea',{body:JSON.stringify({text:'Idea '+k})})
   assert.equal(r.res.status,200)
  }
  const blocked=await req('/idea',{body:JSON.stringify({text:'Too many'})})
  assert.equal(blocked.res.status,429)
 })

 it('cold-start baseline popularity scores L1 as 10m and L5 as 100m on empty day',async()=>{
  const login=await req('/login',{body:JSON.stringify({key:OWNER_KEY})})
  const adminCookie=login.cookies.find(c=>c.startsWith('admin=')).split(';')[0]
  const targetDay=today()+2
  const items=[
   ['Name an NTU landmark or building','the hive|hive#L1,north spine|ns#L2,gaia#L3,chinese heritage centre|chc#L4,the wave|wave#L5'],
   ['Q2','a#L1,b#L5'],
   ['Q3','c#L1,d#L5'],
   ['Q4','e#L1,f#L5'],
   ['Q5','g#L1,h#L5']
  ]
  const saveRes=await req('/save',{headers:{Cookie:adminCookie},body:JSON.stringify({day:targetDay,items,rev:0,status:'Scheduled'})})
  assert.equal(saveRes.res.status,200)

  const parsed=parseAnswerGroup('The Hive|Hive#L1')
  assert.equal(parsed.canonical,'The Hive')
  assert.equal(parsed.seed,70)

  const game=await req('/game',{body:'{}'})
  const pCookie=game.cookies.find(c=>c.startsWith('player=')).split(';')[0]
  const testDay=today()-3
  const prompts=game.json.fields[testDay].prompts
  const landmarkIdx=prompts.findIndex(p=>p.includes('landmark'))
  if(landmarkIdx>=0){
   await req('/round/start',{headers:{Cookie:pCookie},body:JSON.stringify({day:testDay,roundIdx:landmarkIdx,practice:true})})
   const hiveAns=await req('/round/answer',{headers:{Cookie:pCookie},body:JSON.stringify({day:testDay,roundIdx:landmarkIdx,value:'The Hive',practice:true})})
   assert.equal(hiveAns.res.status,200)
   assert.equal(hiveAns.json.matched,true)
   assert.equal(hiveAns.json.distance,10)
   assert.equal(hiveAns.json.tier.key,'classic')

   const waveAns=await req('/round/answer',{headers:{Cookie:pCookie},body:JSON.stringify({day:testDay,roundIdx:landmarkIdx,value:'The Wave',practice:true})})
   assert.equal(waveAns.res.status,200)
   assert.equal(waveAns.json.matched,true)
   assert.equal(waveAns.json.distance,100)
   assert.equal(waveAns.json.tier.key,'merlion')
  }
 })
describe('Singapore daily and weekly stats',()=>{
 it('counts past fields only in lifetime totals, retains streak until midnight and resets Monday',async()=>{
  const {progress}=require('../server.cjs')
  const monday=21004
  const put=(n,when=n)=>db.prepare('INSERT INTO plays(day,id,name,answers,created_at) VALUES(?,?,?,?,?)').run(n,'test-streak','A','[-1,-1,-1,-1,-1]',when*86400-28800)
  assert.equal((monday+3)%7,0)
  put(monday-4);put(monday-3,monday);put(monday-2);put(monday-1)
  const before=await progress(monday,'test-streak')
  assert.equal(before.games,4);assert.equal(before.streak,2);assert.equal(before.weekly.length,0)
  assert.equal((await progress(monday+1,'test-streak')).streak,0)
  put(monday);put(monday+1)
  const after=await progress(monday+1,'test-streak')
  assert.equal(after.streak,4);assert.equal(after.weekly[0].days,2)
  assert.equal(after.weekly[0].you,true);assert.equal(after.average,0)
 })

 it('Telegram Login verifies HMAC, rejects tampered/expired payloads, merges guest plays without duplicates, and supports /auth/me + logout',async()=>{
  const gInit=await req('/game',{body:'{}'})
  const guestCookie=gInit.cookies.find(c=>c.startsWith('player=')).split(';')[0]
  assert.equal(gInit.json.providers.google,true)
  assert.equal(gInit.json.providers.telegram,true)
  assert.equal(gInit.json.providers.telegramBotUsername,'MerlionTestBot')
  const day=today()-4
  for(let r=0;r<5;r++){
   await req('/round/start',{headers:{Cookie:guestCookie},body:JSON.stringify({day,roundIdx:r})})
   const valid=parseAnswerGroup((await pick(day))[r][1].split(',')[0]).canonical
   await req('/round/answer',{headers:{Cookie:guestCookie},body:JSON.stringify({day,roundIdx:r,value:valid})})
  }
  const sub=await req('/submit',{headers:{Cookie:guestCookie},body:JSON.stringify({day,name:'Guest Lion'})})
  assert.equal(sub.res.status,200)

  const authDate=Math.floor(Date.now()/1000)
  const signTg=obj=>{
   const checkStr=Object.keys(obj).sort().map(k=>k+'='+obj[k]).join('\n')
   const secret=crypto.createHash('sha256').update(TG_BOT_TOKEN).digest()
   return crypto.createHmac('sha256',secret).update(checkStr).digest('hex')
  }

  // Tampered field fails
  const basePayload={auth_date:authDate,first_name:'Merlion',id:998877,username:'merlion_ntu'}
  const validHash=signTg(basePayload)
  const tampered=await req('/auth/telegram',{
   headers:{Cookie:guestCookie},
   body:JSON.stringify({...basePayload,first_name:'Tampered',hash:validHash})
  })
  assert.equal(tampered.res.status,401)

  // Expired auth_date fails
  const oldPayload={...basePayload,auth_date:authDate-90000}
  const expired=await req('/auth/telegram',{
   headers:{Cookie:guestCookie},
   body:JSON.stringify({...oldPayload,hash:signTg(oldPayload)})
  })
  assert.equal(expired.res.status,401)

  // Valid login merges guest play
  const okTg=await req('/auth/telegram',{
   headers:{Cookie:guestCookie},
   body:JSON.stringify({...basePayload,hash:validHash})
  })
  assert.equal(okTg.res.status,200)
  assert.equal(okTg.json.ok,true)
  assert.equal(okTg.json.user.name,'Merlion')
  assert.deepEqual(okTg.json.user.providers,['telegram'])
  const userCookie=okTg.cookies.find(c=>c.startsWith('user_session=')).split(';')[0]
  assert.ok(userCookie)

  // GET /auth/me & POST /auth/me return synced user and stats on fresh device
  const meGet=await req('/auth/me',{method:'GET',headers:{Cookie:userCookie}})
  assert.equal(meGet.res.status,200)
  assert.equal(meGet.json.user.id,okTg.json.user.id)
  assert.equal(meGet.json.stats.totalPlayed,1)
  assert.ok(meGet.json.stats.playedDays[day])

  // Guest-to-user merge with a duplicate day from another guest keeps only 1 row for the user
  const g2=await req('/game',{body:'{}'})
  const guest2=g2.cookies.find(c=>c.startsWith('player=')).split(';')[0]
  for(let r=0;r<5;r++){
   await req('/round/start',{headers:{Cookie:guest2},body:JSON.stringify({day,roundIdx:r})})
   const valid=parseAnswerGroup((await pick(day))[r][1].split(',')[0]).canonical
   await req('/round/answer',{headers:{Cookie:guest2},body:JSON.stringify({day,roundIdx:r,value:valid})})
  }
  await req('/submit',{headers:{Cookie:guest2},body:JSON.stringify({day,name:'Guest2'})})
  const reLogin=await req('/auth/telegram',{headers:{Cookie:guest2},body:JSON.stringify({...basePayload,hash:validHash})})
  assert.equal(reLogin.res.status,200)
  const userDayRows=db.prepare('SELECT count(*) AS c FROM plays WHERE user_id=? AND day=?').get(okTg.json.user.id,day)
  assert.equal(userDayRows.c,1)

  // Second user logging in from the same guest browser must NOT inherit stale answered rounds
  const payload2={auth_date:authDate,first_name:'Merlion2',id:998878,username:'merlion_ntu2'}
  const login2=await req('/auth/telegram',{headers:{Cookie:guestCookie},body:JSON.stringify({...payload2,hash:signTg(payload2)})})
  assert.equal(login2.res.status,200)
  const user2Cookie=login2.cookies.find(c=>c.startsWith('user_session=')).split(';')[0]
  const st2=await req('/round/start',{headers:{Cookie:user2Cookie},body:JSON.stringify({day,roundIdx:1})})
  assert.equal(st2.res.status,200)
  const valid2=parseAnswerGroup((await pick(day))[1][1].split(',')[0]).canonical
  const ans2=await req('/round/answer',{headers:{Cookie:user2Cookie},body:JSON.stringify({day,roundIdx:1,value:valid2})})
  assert.equal(ans2.res.status,200)
  assert.equal(ans2.json.matched,true)

  // Logout clears session
  const lo=await req('/auth/logout',{headers:{Cookie:userCookie},body:'{}'})
  assert.equal(lo.res.status,200)
  const afterLo=await req('/auth/me',{method:'GET',headers:{Cookie:userCookie}})
  assert.equal(afterLo.json.user,null)
 })

 it('computeStats() calculates streaks for played today, yesterday only, and missed yesterday',async()=>{
  const {computeStats}=require('../server.cjs')
  const base=21100
  const guest='streak-guest-id'
  const insert=(d)=>db.prepare('INSERT INTO plays(day,id,name,answers) VALUES(?,?,?,?)').run(d,guest,'S','[-1,-1,-1,-1,-1]')
  insert(base-2);insert(base-1)
  // Played yesterday only -> currentStreak = 2
  assert.equal((await computeStats(base,guest,null)).currentStreak,2)
  // Missed yesterday (querying at base+1) -> currentStreak = 0, longestStreak = 2
  const missed=await computeStats(base+1,guest,null)
  assert.equal(missed.currentStreak,0)
  assert.equal(missed.longestStreak,2)
  // Played today -> currentStreak = 3
  insert(base)
  assert.equal((await computeStats(base,guest,null)).currentStreak,3)
 })

 it('cycles through all 100 prompts once with balanced daily sets',async()=>{
  const bank=new Map(BANK_ITEMS.map(item=>[item.prompt,item]))
  const seen=new Set()
  for(let d=today()+50;d<today()+70;d++){
   const items=await pick(d)
   assert.deepEqual(items,await pick(d+20))
   const row=items.map(([prompt])=>bank.get(prompt))
   assert.deepEqual(row.map(x=>x.rotationTopic).sort(),['campus','campus','culture','food','places'])
   assert.deepEqual(row.map(x=>x.difficulty),['easy','medium','challenge','medium','easy'])
   assert.ok([2,3].includes(row.filter(x=>x.id.startsWith('miles-')).length))
   row.forEach(x=>seen.add(x.id))
  }
  assert.equal(seen.size,100)
 })

 it('pauses the rotation for scheduled fields',async()=>{
  const day=today()+100
  const original=await pick(day),custom=await pick(day+4)
  db.prepare("INSERT INTO fields(day,items,status) VALUES(?,?,'Scheduled')").run(day,JSON.stringify(custom))
  try{
   assert.deepEqual(await pick(day),custom)
   assert.deepEqual(await pick(day+1),original)
  }finally{db.prepare('DELETE FROM fields WHERE day=?').run(day)}
 })

 it('keeps 50 original answer sets and resolves every alias to its own group',()=>{
  const old=require('../data/legacy-114.json')
  const classics=BANK_ITEMS.filter(x=>!x.id.startsWith('miles-'))
  assert.equal(classics.length,50)
  const labels=x=>x.answers.map(a=>parseAnswerGroup(a).aliases)
  for(const x of classics)assert.deepEqual(labels(x),labels(old.find(y=>y.id===x.id)))
  for(const x of BANK_ITEMS){
   const groups=x.answers.map(parseAnswerGroup)
   groups.forEach((g,i)=>{
    assert.match(x.answers[i],/#L[1-5]$/)
    for(const alias of g.aliases)assert.equal(matchAnswer(alias,groups),i,x.id+' '+alias)
   })
  }
  assert.equal(matchAnswer('CC0008',BANK_ITEMS.find(x=>x.id==='miles-51').answers.map(parseAnswerGroup)),-1)
 })

 it('reserves first-play 100s for rare answers across all 100 prompts',()=>{
  assert.equal(BANK_ITEMS.length,100)
  for(const item of BANK_ITEMS){
   const weights=promptSeeds(item.answers.join(','))
   const total=weights.reduce((sum,w)=>sum+w,1)
   assert.ok(weights.includes(0),item.id)
   for(const w of weights){
    assert.equal(scoreTier(w+1,total,true,1,w,1).distance===100,w===0,item.id)
   }
  }
  assert.equal(scoreTier(2,150,true,1,1,49).distance,85)
  assert.equal(scoreTier(2,151,true,1,1,50).distance,100)
  assert.equal(scoreTier(17,151,true,1,16,50).distance,60)
 })

 it('scores the first play using estimated popularity on every new prompt',()=>{
  function firstScore(item,guess){
   const groups=item.answers.map(parseAnswerGroup)
   const index=matchAnswer(guess,groups)
   assert.ok(index>=0,guess)
   const seed=groups[index].seed
   return scoreTier(seed+1,groups.reduce((n,g)=>n+g.seed,1),true,1,seed).distance
  }
  const added=BANK_ITEMS.filter(x=>x.id.startsWith('miles-'))
  assert.equal(added.length,50)
  for(const item of added){
   for(const [tag,score] of [['#L1',10],['#L5',100]]){
    const answer=item.answers.find(a=>a.endsWith(tag))
    assert.ok(answer,item.id)
    assert.equal(firstScore(item,parseAnswerGroup(answer).canonical),score,item.id)
   }
  }
  for(const [id,guess,expected] of [[53,'CS',60],[53,'Environmental Engineering',100],[51,'CC3',60]]){
   assert.equal(firstScore(added.find(x=>x.id==='miles-'+id),guess),expected)
  }
  const examples=[[53,'Biz'],[51,'CC0005'],[97,'Summer'],[90,'Library'],[73,'Maggi']]
  const scores=examples.map(([id,guess])=>firstScore(added.find(x=>x.id==='miles-'+id),guess))
  assert.deepEqual(scores,[10,10,10,10,10])
 })

 it('Turso URL normalizer, arg encoder, and row decoder handle null, integers, floats, and strings',()=>{
  assert.equal(normalizeTursoUrl('libsql://merlion-miles-test.turso.io/'),'https://merlion-miles-test.turso.io')
  assert.deepEqual(encodeTursoArg(null),{type:'null'})
  assert.deepEqual(encodeTursoArg(undefined),{type:'null'})
  assert.deepEqual(encodeTursoArg(42),{type:'integer',value:'42'})
  assert.deepEqual(encodeTursoArg(3.14),{type:'float',value:3.14})
  assert.deepEqual(encodeTursoArg('hello'),{type:'text',value:'hello'})

  assert.equal(decodeTursoValue({type:'null'}),null)
  assert.equal(decodeTursoValue({type:'integer',value:'20818'}),20818)
  assert.equal(decodeTursoValue({type:'float',value:2.5}),2.5)
  assert.equal(decodeTursoValue({type:'text',value:'bhu'}),'bhu')

  const rows=decodeTursoResult({
   cols:[{name:'day'},{name:'name'},{name:'ratio'},{name:'user_id'}],
   rows:[[{type:'integer',value:'20818'},{type:'text',value:'bhu'},{type:'float',value:0.5},{type:'null'}]]
  })
  assert.deepEqual(rows,[{day:20818,name:'bhu',ratio:0.5,user_id:null}])
 })

 it('spot-checks 10+ NTU shorthand answers across curated prompts and confirms #L1 scores 10 m on cold start',()=>{
  const checks=[
   ['ntu-hall-01','1','Hall 1',10],
   ['ntu-hall-02','tam','Tamarind Hall',10],
   ['ntu-food-01','can 2','Canteen 2',10],
   ['ntu-food-01','koufu','North Spine Food Court',10],
   ['ntu-bldg-01','lhs','The Hive',10],
   ['ntu-bldg-01','ns','North Spine',null],
   ['ntu-bldg-02','lwn','Lee Wee Nam Library',10],
   ['ntu-acad-01','mech','Mechanical',null],
   ['ntu-acad-01','cs','Computer',10],
   ['ntu-acad-02','eee','EEE',10],
   ['ntu-acad-02','nbs','NBS',null],
   ['ntu-west-02','jp','Jurong Point',10]
  ]
  for(const [id,shorthand,expectedCanonical,expectedColdScore] of checks){
   const item=BANK_ITEMS.find(x=>x.id===id)
   assert.ok(item,`Missing prompt ${id}`)
   const answerList=item.answers.join(',')
   const groups=item.answers.map(parseAnswerGroup)
   const idx=matchAnswer(shorthand,groups)
   assert.ok(idx>=0,`Expected "${shorthand}" to match in ${id}`)
   assert.equal(groups[idx].canonical,expectedCanonical)
   const seeds=promptSeeds(answerList),sumSeeds=seeds.reduce((s,w)=>s+w,0)
   const tier=scoreTier(1+seeds[idx],1+sumSeeds,true,1,seeds[idx])
   if(expectedColdScore!==null)assert.equal(tier.distance,expectedColdScore,`Cold-start score mismatch for "${shorthand}" in ${id}`)
   else assert.ok(tier.distance>=30&&tier.distance<=60,`Expected mid-tier score for "${shorthand}", got ${tier.distance}`)
  }
 })
})

})
