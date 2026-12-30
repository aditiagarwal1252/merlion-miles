const ROUND_SECONDS=[30,25,20,15,10]

const SEED_WEIGHTS={L1:24,L2:8,L3:2,L4:1,L5:0}

const Q=[
['Name an NTU hall','Hall 1|1|Hall One#L1,Hall 2|2|Hall Two#L2,Hall 3|3|Hall Three#L2,Hall 16|16|Hall Sixteen|Hall XVI#L2,Hall 6|6|Hall Six|Hall VI#L2,Tamarind Hall|Tamarind|Tam#L2,Banyan Hall|Banyan#L3,Binjai Hall|Binjai#L3,Tanjong Hall|Tanjong#L3,Pioneer Hall|Pioneer|Pio#L3,Crescent Hall|Crescent|Cres#L3,Hall 4|4|Hall Four#L3,Hall 5|5|Hall Five#L3,Hall 7|7|Hall Seven#L3,Saraca Hall|Saraca#L4,Meranti Hall|Meranti#L4,Hall 8|8|Hall Eight#L4,Hall 9|9|Hall Nine#L4,Hall 10|10|Hall Ten#L4,Hall 11|11|Hall Eleven#L4,Hall 12|12|Hall Twelve#L5,Hall 13|13|Hall Thirteen#L5,Hall 14|14|Hall Fourteen#L5,Hall 15|15|Hall Fifteen#L5'],
['Name an NTU library','Lee Wee Nam Library|Lee Wee Nam|LWN|LWNL#L1,Business Library|Business|Biz|Biz Lib|NBS Library#L2,Humanities and Social Sciences Library|Humanities and Social Sciences|HSS|HSSL#L2,Art Design and Media Library|Art Design and Media|ADM|ADM Library#L3,Wang Gungwu Library|Wang Gungwu|WGW#L4,Communication and Information Library|Communication and Information|Communications and Information|CMIL|WKWSCI Library#L5'],
['Name an NTU landmark or building','The Hive|Hive|Learning Hub South|LHS|Dim Sum#L1,North Spine|NS#L2,South Spine|SS#L2,Gaia|ABS|NBS Building#L3,The Arc|Arc|Learning Hub North|LHN#L3,Yunnan Garden|Yunnan#L3,School of Art Design and Media|ADM|ADM Building#L4,Chinese Heritage Centre|CHC#L4,Nanyang Auditorium|Nanyang Aud|Aud#L4,The Wave|Wave|Sports Hall#L5,The Quad|Quad#L5'],
['Name an engineering discipline at NTU','Computer|Computer Engineering|Computer Science|CS|CSC|CE|SCSE|CCDS#L1,Electrical and Electronic|EEE|Electrical|Electronic#L2,Mechanical|Mechanical Engineering|Mech|ME|MAE#L2,Civil|Civil Engineering|CEE#L3,Aerospace|Aerospace Engineering|Aero#L3,Chemical|Chemical Engineering|Chem|Chem Eng|CCEB#L4,Materials|Materials Science|Materials Engineering|MSE|MatSci#L4,Bioengineering|Bio|BIE#L5,Environmental|Environmental Engineering|Env|ENE#L5'],
['Name an NTU school by acronym','EEE|Electrical and Electronic Engineering#L1,CCDS|SCSE|College of Computing and Data Science#L2,NBS|Nanyang Business School#L2,MAE|Mechanical and Aerospace Engineering#L2,ADM|Art Design and Media#L3,SSS|School of Social Sciences#L3,SOH|School of Humanities#L3,SBS|School of Biological Sciences#L4,SPMS|School of Physical and Mathematical Sciences#L4,CEE|Civil and Environmental Engineering#L4,MSE|Materials Science and Engineering#L4,WKWSCI|WKW|Wee Kim Wee#L4,CCEB|SCBE|Chemistry Chemical Engineering and Biotechnology#L5,ASE|Asian School of the Environment#L5,LKCMedicine|LKC|Lee Kong Chian#L5,RSIS|S Rajaratnam#L5'],
['Name a station on the East West Line from Jurong East westwards, including Jurong East','Jurong East|JE|EW24#L1,Boon Lay|BL|EW27#L2,Pioneer|Pio|EW28#L2,Lakeside|LS|EW26#L3,Chinese Garden|CG|EW25#L3,Joo Koon|JK|EW29#L4,Gul Circle|Gul|EW30#L4,Tuas Crescent|EW31#L5,Tuas West Road|EW32#L5,Tuas Link|EW33#L5'],
['Name a direction in a campus location name','North|North Spine|North Hill#L1,South|South Spine#L2,West#L3,East#L5']]

const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^hall|hall$|library$|engineering$|mrt$/g,'')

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
 // Step 2: safe Levenshtein fallback for length >= 5 only
 if(v.length<5)return -1
 let bestIdx=-1,bestDist=3
 for(let i=0;i<groups.length;i++){
  for(const y of groups[i].aliases){
   const ny=norm(y)
   if(ny.length<5)continue
   const maxDist=ny.length<=7?1:2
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

function scoreTier(count,total,matched,realCount=count,seedWeight=0){
 if(!matched)return TIERS.dry
 if((seedWeight===0&&realCount===1)||count<=1||total<=1)return TIERS.merlion
 const p=count/total
 if(p<=0.02)return TIERS.merlion
 if(p<=0.05)return TIERS.gem
 if(p<=0.15)return TIERS.insider
 if(p<=0.30)return TIERS.regular
 return TIERS.classic
}

module.exports={Q,ROUND_SECONDS,SEED_WEIGHTS,norm,parseAnswerGroup,promptSeeds,levenshtein,matchAnswer,TIERS,scoreTier}
