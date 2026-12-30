const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const preview=process.argv.includes('--preview'),port=Number(process.env.PORT||8155)
const accounts=['OWNER_KEY','EDITOR_KEY'].map(k=>process.env[k])
if(!preview&&(!accounts.every(v=>v&&v.length>=24)||accounts[0]===accounts[1]))throw Error('Set distinct OWNER_KEY and EDITOR_KEY (24+ random characters each)')
const db=new DatabaseSync(process.env.DB_PATH||'miles.sqlite')
db.exec(`CREATE TABLE IF NOT EXISTS fields(day INTEGER PRIMARY KEY,items TEXT,status TEXT,author TEXT,rev INTEGER);
CREATE TABLE IF NOT EXISTS ideas(id INTEGER PRIMARY KEY,body TEXT,day INTEGER,done INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS plays(day INTEGER,id TEXT,name TEXT,answers TEXT,hidden INTEGER DEFAULT 0,PRIMARY KEY(day,id));
CREATE TABLE IF NOT EXISTS starts(day INTEGER,id TEXT,PRIMARY KEY(day,id));`)
const all=(sql,...v)=>db.prepare(sql).all(...v),one=(sql,...v)=>db.prepare(sql).get(...v),run=(sql,...v)=>db.prepare(sql).run(...v)
const today=()=>Math.floor((Date.now()+28800000)/86400000)
const {Q,norm}=require('./bank.cjs')
const pick=n=>{let f=one("SELECT items FROM fields WHERE day=? AND status='Scheduled'",n);return f?JSON.parse(f.items):Array.from({length:5},(_,j)=>Q[(n+j)%Q.length])}
function ranking(n,id){
 const qs=pick(n),rows=all('SELECT rowid AS num,* FROM plays WHERE day=?',n),counts=qs.map(()=>({}))
 for(let r of rows){r.a=JSON.parse(r.answers);r.a.forEach((j,i)=>{if(j>=0)counts[i][j]=(counts[i][j]||0)+1})}
 const scores=rows.map(r=>{
 const points=r.a.map((j,i)=>{if(j<0)return 0;let c=counts[i][j],p=c/rows.length;return c===1?100:p<=.05?85:p<=.15?60:p<=.3?30:10})
 return {name:r.hidden?'Anonymous Lion':r.name,score:points.reduce((a,b)=>a+b,0),rare:points.filter(p=>p===100).length,you:r.id===id,points:r.id===id?points:undefined}
 }).sort((a,b)=>b.score-a.score)
 return {scores,counts}
}
const sessions=new Map(),attempts=new Map(),token=()=>crypto.randomBytes(32).toString('hex')
function fail(msg){throw Error(msg)}
const server=http.createServer(async(req,res)=>{
 const send=(obj,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
 try{
 const route=req.url.split('?')[0],now=today()
 if(preview&&req.headers.host!=='127.0.0.1:'+port)return send({error:'Local preview only'},403)
 if(req.method==='GET'&&['/','/index.html','/admin','/admin.html'].includes(route)){
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY'});return res.end(fs.readFileSync(path.join(__dirname,route.startsWith('/admin')?'admin.html':'index.html')))}
 if(req.method!=='POST'||req.headers['content-type']!=='application/json'||(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host))return send({error:'Invalid request'},403)
 let raw='';req.setEncoding('utf8');for await(let chunk of req){raw+=chunk;if(raw.length>60000)fail('Too large')}
 const b=JSON.parse(raw),n=b.day,valid=Number.isInteger(n)&&n<=now&&n>=now-6
 const cookies=req.headers.cookie||'',sid=cookies.match(/(?:^|; )admin=([a-f0-9]+)/)?.[1],session=sessions.get(sid)
 let id=cookies.match(/(?:^|; )player=([a-f0-9]{64})/)?.[1]
 const cookie=(key,val,age)=>res.setHeader('Set-Cookie',key+'='+val+'; HttpOnly; Path=/; SameSite=Strict; Max-Age='+age+(preview?'':'; Secure'))
 if(!id){id=token();cookie('player',id,31536000)}
 if(route==='/login'){
 const ip=req.socket.remoteAddress,at=attempts.get(ip)||[]
 const recent=at.filter(t=>Date.now()-t<60000);if(recent.length>=10)fail('Try again in one minute')
 const idx=accounts.findIndex(k=>k&&typeof b.key==='string'&&crypto.timingSafeEqual(crypto.hash('sha256',k,'buffer'),crypto.hash('sha256',b.key,'buffer')))
 if(idx<0){attempts.set(ip,[...recent,Date.now()]);fail('Invalid sign-in key')}
 const key=token();sessions.set(key,{name:['Owner','Editor'][idx],until:Date.now()+28800000});cookie('admin',key,28800);return send({ok:true})}
 if(route==='/logout'){sessions.delete(sid);cookie('admin','',0);return send({ok:true})}
 if(route==='/game'){
 const fields={};for(let k=now-6;k<=now;k++)fields[k]={items:pick(k),...ranking(k,id)}
 return send({now,fields})}
 if(route==='/idea'){if(!b.text?.trim()||b.text.length>240)fail('Enter a short question');run('INSERT INTO ideas(body,day) VALUES(?,?)',b.text.trim(),now);return send({ok:true})}
 if(route==='/start'&&valid){run('INSERT OR IGNORE INTO starts VALUES(?,?)',n,id);return send({ok:true})}
 if(route==='/submit'&&valid){
 if(!Array.isArray(b.values)||b.values.length!==5)fail('Five answers required')
 const answers=pick(n).map(([,a],i)=>{let v=norm(String(b.values[i]).slice(0,80));return a.split(',').findIndex(x=>v&&x.split('|').some(y=>norm(y)===v))})
 run('INSERT OR IGNORE INTO plays(day,id,name,answers) VALUES(?,?,?,?)',n,id,String(b.name||'Anonymous Lion').slice(0,18),JSON.stringify(answers));return send(ranking(n,id))}
 if(route==='/rename'){run('UPDATE plays SET name=? WHERE id=? AND hidden=0',String(b.name||'Anonymous Lion').slice(0,18),id);return send({ok:true})}
 const user=preview?'Local preview':session?.until>Date.now()?session.name:null
 if(!user)return send({error:'Sign in first'},401)
 if(route==='/desk')return send({now,user,preview,fields:all('SELECT * FROM fields WHERE day>=?',now-6),ideas:all('SELECT * FROM ideas WHERE done=0 ORDER BY id DESC LIMIT 100'),players:all('SELECT rowid AS num,day,name,hidden FROM plays WHERE day>=? ORDER BY day DESC',now-6),starts:all('SELECT day,count(*) AS count FROM starts WHERE day>=? GROUP BY day',now-6),bank:Q,counts:ranking(now-1,id).counts,previous:pick(now-1)})
 if(route==='/review')run('UPDATE ideas SET done=1 WHERE id=?',b.id)
 else if(route==='/hide')run('UPDATE plays SET hidden=? WHERE rowid=?',b.hidden?1:0,b.id)
 else if(route==='/save'){
 if(!Number.isInteger(n)||n<=now||n>now+365)fail('Pick a future date within one year')
 let old=one('SELECT * FROM fields WHERE day=?',n)
 if((old?.rev||0)!==b.rev)fail('Another editor saved changes. Copy your edits, then reload.')
 if(!Array.isArray(b.items)||b.items.length!==5)fail('Five slots required')
 const ready=b.status==='Scheduled',seen=new Set()
 for(const [q,a] of b.items){
 if(typeof q!=='string'||typeof a!=='string'||q.length>200||a.length>8000||/[<>]/.test(q+a))fail('Check length and remove angle brackets')
 if(!ready)continue
 if(!q.trim()||seen.has(q.trim().toLowerCase()))fail('Use five different prompts')
 seen.add(q.trim().toLowerCase())
 const aliases=new Map(),lines=a.split(',')
 if(lines.length<2)fail('Enter at least two answers per prompt')
 lines.forEach((line,j)=>line.split('|').forEach(v=>{let k=norm(v);if(!k||v.length>80||aliases.has(k)&&aliases.get(k)!==j)fail('Empty or overlapping answer in '+q);aliases.set(k,j)}))}
 run('INSERT OR REPLACE INTO fields VALUES(?,?,?,?,?)',n,JSON.stringify(b.items),ready?'Scheduled':'Draft',user,b.rev+1)
 }else fail('Unknown request')
 send({ok:true})
 }catch(e){send({error:e.message},400)}
})
server.listen(port,preview?'127.0.0.1':'0.0.0.0')
