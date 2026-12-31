const fs=require('node:fs'),path=require('node:path')

const ROUND_SECONDS=[30,25,20,15,10]

const SEED_WEIGHTS={L1:70,L2:16,L3:5,L4:1,L5:0}

const BANK_ITEMS=JSON.parse(fs.readFileSync(path.join(__dirname,'data','question_bank.json'),'utf8'))
const Q=BANK_ITEMS.map(item=>[item.prompt,item.answers.join(',')])

const compact=s=>s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/\bcentres?\b/g,'center').replace(/\bgardens\b/g,'garden').replace(/^\s*the\s+(?=\S)/,'').replace(/[^a-z0-9]/g,'')
const norm=s=>{
 const key=compact(s)
 if(['bioengineering','pioneermrt','pioneerstation'].includes(key))return key.replace('station','mrt')
 return key.replace(/^hall|hall$|library$|engineering$|mrt$|station$/g,'')||key
}

function parseAnswerGroup(rawGroup){
 const m=String(rawGroup).trim().match(/^(.*?)#(L[1-5]|\d+)$/i)
 let body=String(rawGroup).trim(),seed=0
 if(m){
  body=m[1].trim()
  const tag=m[2].toUpperCase()
  seed=tag.startsWith('L')?(SEED_WEIGHTS[tag]??0):Math.max(0,Number(tag)||0)
 }
 const aliases=body.split('|').map(s=>s.trim()).filter(Boolean)
 return {canonical:aliases[0]||'',aliases,seed}
}

function promptSeeds(answerList){
 return String(answerList).split(',').map(g=>parseAnswerGroup(g).seed)
}

function levenshtein(a,b,maxDist=2){
 const m=a.length,n=b.length
 if(Math.abs(m-n)>maxDist)return maxDist+1
 let prev=Array.from({length:n+1},(_,j)=>j)
 for(let i=1;i<=m;i++){
  const cur=[i];let rowMin=i
  for(let j=1;j<=n;j++){
   const cost=a[i-1]===b[j-1]?0:1
   const val=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+cost)
   cur.push(val);if(val<rowMin)rowMin=val
  }
  if(rowMin>maxDist)return maxDist+1
  prev=cur
 }
 return prev[n]
}

function matchAnswer(guess,groups){
 const v=norm(guess)
 if(!v)return -1
 // Step 1: exact normalized match
 const exact=groups.findIndex(g=>g.aliases.some(y=>norm(y)===v))
 if(exact>=0)return exact
 // Step 2: generous Levenshtein fallback (skip 1-3 letter acronyms)
 if(v.length<4||/\d/.test(v))return -1
 let bestIdx=-1,bestDist=4
 for(let i=0;i<groups.length;i++){
  for(const y of groups[i].aliases){
   const ny=norm(y)
   if(ny.length<4)continue
   if((v.length===4||ny.length===4)&&v[0]!==ny[0])continue
   const maxDist=ny.length<=6?1:ny.length<=10?2:3
   const d=levenshtein(v,ny,maxDist)
   if(d<=maxDist&&d<bestDist){bestDist=d;bestIdx=i}
  }
 }
 return bestIdx
}

const TIERS={
 dry:{distance:0,key:'dry',name:'Dry Spout',color:'#833c3b',flavor:'Not a drop!'},
 classic:{distance:10,key:'classic',name:'Campus Classic',color:'#7b8fa6',flavor:'Every freshman knows this.'},
 regular:{distance:30,key:'regular',name:'Spine Regular',color:'#4a9d8f',flavor:'Solid campus pick.'},
 insider:{distance:60,key:'insider',name:'Hall Insider',color:'#f67348',flavor:'Nice! Deep campus cut.'},
 gem:{distance:85,key:'gem',name:'Hive Hidden Gem',color:'#b85cd9',flavor:'Rare NTU knowledge!'},
 merlion:{distance:100,key:'merlion',name:'One in a Merlion',color:'#ffbe2e',flavor:'ONE IN A MERLION!'}
}

function scoreTier(count,total,matched,realCount=count,seedWeight=0,players=realCount){
 if(!matched)return TIERS.dry
 if((seedWeight===0&&realCount===1)||count<=1||total<=1)return TIERS.merlion
 const p=count/total
 // Long lists can dilute a seed below 2% before any player evidence exists.
 if(p<=0.02 && (seedWeight===0 || realCount<=players*0.02))return TIERS.merlion
 if(p<=0.05)return TIERS.gem
 if(p<=0.15)return TIERS.insider
 if(p<=0.30)return TIERS.regular
 return TIERS.classic
}

module.exports={Q,BANK_ITEMS,ROUND_SECONDS,SEED_WEIGHTS,norm,parseAnswerGroup,promptSeeds,levenshtein,matchAnswer,TIERS,scoreTier}
