const fs=require('node:fs'),path=require('node:path')
const {norm}=require('../bank.cjs')

const VALID_CATEGORIES=new Set([
 'Halls & Campus Life',
 'Food & Drinks',
 'Buildings & Landmarks',
 'Academics & Modules',
 'Jurong West & West SG',
 'Singapore Culture & Slang'
])

const jsonPath=path.join(__dirname,'..','data','question_bank.json')
const rawText=fs.readFileSync(jsonPath,'utf8')
const items=JSON.parse(rawText)

if(!Array.isArray(items))throw Error('question_bank.json must be a JSON array')

const errors=[]
const ids=new Set()
const prompts=new Map()
const catCounts=Object.fromEntries([...VALID_CATEGORIES].map(c=>[c,0]))
const tierCounts={L1:0,L2:0,L3:0,L4:0,L5:0}
let totalAnswers=0

const normPrompt=s=>String(s).toLowerCase().replace(/[^a-z0-9]/g,'')
const hasBadChars=s=>/[<>]|[\u0000-\u001f\u007f]/.test(s)

items.forEach((item,idx)=>{
 const loc=`Item #${idx+1} (${item?.id||'no-id'})`
 if(!item||typeof item!=='object'){errors.push(`${loc}: not an object`);return}
 if(typeof item.id!=='string'||!item.id.trim()){errors.push(`${loc}: missing id`)}
 else if(ids.has(item.id)){errors.push(`${loc}: duplicate id "${item.id}"`)}
 else ids.add(item.id)

 if(!VALID_CATEGORIES.has(item.category)){errors.push(`${loc}: invalid category "${item.category}"`)}
 else catCounts[item.category]++

 if(typeof item.prompt!=='string'||!item.prompt.trim()){errors.push(`${loc}: missing prompt`)}
 else{
  if(hasBadChars(item.prompt))errors.push(`${loc}: prompt has angle brackets or control chars`)
  const np=normPrompt(item.prompt)
  if(prompts.has(np))errors.push(`${loc}: duplicate/near-duplicate prompt "${item.prompt}" (matches ${prompts.get(np)})`)
  else prompts.set(np,item.id)
 }

 if(!Array.isArray(item.answers)||item.answers.length<6){
  errors.push(`${loc}: fewer than 6 answer groups (${item.answers?.length||0})`)
  return
 }

 const seenNorms=new Map()
 let l1Count=0
 item.answers.forEach((ans,aIdx)=>{
  const aloc=`${loc} answer[${aIdx}] "${ans}"`
  if(typeof ans!=='string'||!ans.trim()){errors.push(`${aloc}: empty answer`);return}
  if(hasBadChars(ans))errors.push(`${aloc}: contains angle brackets or control chars`)
  if(ans.includes(','))errors.push(`${aloc}: contains comma (commas are reserved separators)`)

  const tagMatch=ans.trim().match(/^(.*?)#(L[1-5])$/)
  if(item.scoring==='votes' && tagMatch)errors.push(aloc+' unexpected tier')
  if(!tagMatch && item.scoring!=='votes'){errors.push(`${aloc}: missing or malformed #L1-#L5 tag`);return}

  const body=(tagMatch?.[1]??ans).trim(),tier=tagMatch?.[2]
  if(tier)tierCounts[tier]++
  if(tier==='L1')l1Count++
  totalAnswers++

  const parts=body.split('|')
  if(!parts[0]||!parts[0].trim()){errors.push(`${aloc}: empty canonical name`);return}
  if(/#/.test(body))errors.push(`${aloc}: stray # inside aliases`)

  parts.forEach((rawAlias,pIdx)=>{
   const alias=rawAlias.trim()
   if(!alias){errors.push(`${aloc}: empty alias at slot ${pIdx}`);return}
   const na=norm(alias)
   if(!na){errors.push(`${aloc}: norm("${alias}") is empty`);return}
   if(seenNorms.has(na)&&seenNorms.get(na)!==aIdx){
    errors.push(`${aloc}: overlapping normalized alias "${na}" (from "${alias}") conflicts with answer[${seenNorms.get(na)}]`)
   }else{
    seenNorms.set(na,aIdx)
   }
  })
 })

 if(item.scoring!=='votes' && l1Count<1)errors.push(`${loc}: needs at least one #L1 baseline answer`)
})

if(errors.length){
 console.error(`Validation FAILED with ${errors.length} error(s):\n`)
 for(const e of errors)console.error('  - '+e)
 process.exit(1)
}

console.log('question_bank.json validation PASSED (0 errors)\n')
console.log(`Total prompts: ${items.length}`)
console.log(`Avg answers per prompt: ${(totalAnswers/items.length).toFixed(2)}\n`)
console.log('Category breakdown:')
for(const [cat,cnt] of Object.entries(catCounts))console.log(`  - ${cat.padEnd(28)} ${cnt}`)
console.log('\nTier distribution:')
for(const [tier,cnt] of Object.entries(tierCounts))console.log(`  - ${tier}: ${cnt}`)
