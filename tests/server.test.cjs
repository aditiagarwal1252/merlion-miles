const {describe,it,before,after}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {norm,scoreTier}=require('../bank.cjs')

const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'merlion-miles-test-'))
const dbPath=path.join(tmpDir,'test.sqlite')
const OWNER_KEY='owner-secret-key-at-least-24-chars-long'
const EDITOR_KEY='editor-secret-key-at-least-24-chars-long'

process.env.DB_PATH=dbPath
process.env.PORT='0'
process.env.OWNER_KEY=OWNER_KEY
process.env.EDITOR_KEY=EDITOR_KEY

const {server,db,today}=require('../server.cjs')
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
})

describe('server.cjs API & persistence',()=>{
 before(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  baseUrl=`http://127.0.0.1:${server.address().port}`
 })

 after(async()=>{
  await new Promise(resolve=>server.close(resolve))
  try{db.close()}catch{}
  fs.rmSync(tmpDir,{recursive:true,force:true})
 })

 it('GET /health returns 200 and { ok: true }',async()=>{
  const {res,json}=await req('/health',{method:'GET',headers:{}})
  assert.equal(res.status,200)
  assert.equal(json.ok,true)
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

  const guesses=['16','lwn','hive','eee','nbs']
  for(let r=0;r<5;r++){
   const st=await req('/round/start',{headers:{Cookie:playerCookie},body:JSON.stringify({day:now,roundIdx:r})})
   assert.equal(st.res.status,200)
   const ans=await req('/round/answer',{headers:{Cookie:playerCookie},body:JSON.stringify({day:now,roundIdx:r,value:guesses[r]})})
   assert.equal(ans.res.status,200)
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

 it('POST /round/answer enforces 25s + 3s server timer and /submit ignores forged values',async()=>{
  const init=await req('/game',{body:'{}'})
  const playerCookie=init.cookies.find(c=>c.startsWith('player=')).split(';')[0]
  const playerId=playerCookie.split('=')[1]
  const day=today()-2

  // Start round 0 and backdate started_at by 29 seconds (> 28s grace)
  const st0=await req('/round/start',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:0})})
  assert.equal(st0.res.status,200)
  db.prepare('UPDATE rounds SET started_at = ? WHERE day = ? AND id = ? AND round_idx = 0').run(Date.now()-29000,day,playerId)

  const ans0=await req('/round/answer',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:0,value:'16'})})
  assert.equal(ans0.res.status,200)
  assert.equal(ans0.json.timedOut,true)
  assert.equal(ans0.json.matched,false)
  assert.equal(ans0.json.distance,0)

  // Complete remaining rounds 1..4 with unmatched guesses
  for(let r=1;r<5;r++){
   await req('/round/start',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:r})})
   await req('/round/answer',{headers:{Cookie:playerCookie},body:JSON.stringify({day,roundIdx:r,value:'zzzzinvalid'})})
  }

  // Submit with forged values array - server must ignore it and use recorded rounds (score 0)
  const sub=await req('/submit',{
   headers:{Cookie:playerCookie},
   body:JSON.stringify({day,name:'Cheater',values:['16','lwn','hive','eee','nbs']})
  })
  assert.equal(sub.res.status,200)
  const me=sub.json.scores.find(s=>s.you)
  assert.equal(me.score,0)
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
  assert.ok(desk.json.unmatched.some(u=>u.guess==='zzzzinvalid'))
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
})
