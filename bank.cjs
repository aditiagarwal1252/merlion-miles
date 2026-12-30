const Q=[
['Name an NTU hall','16|hall16,6|hall6,tamarind,banyan,binjai,tanjong,pioneer,crescent,saraca,meranti,1,2,3,4,5,7,8,9,10,11,12,13,14,15'],
['Name an NTU library','lee wee nam|lwn|lwnl,business|biz,humanities and social sciences|hss,art design and media|adm,wang gungwu|wgw,communication and information|cmil|communications and information'],
['Name an NTU landmark or building','the hive|hive,gaia,north spine|ns,south spine|ss,the arc|arc,yunnan garden,adm|school of art design and media,chinese heritage centre|chc,nanyang auditorium,the wave|wave,the quad|quad'],
['Name an engineering discipline at NTU','mechanical,electrical and electronic|eee,computer,civil,chemical,environmental,aerospace,materials|materials science,bioengineering|bio'],
['Name an NTU school by acronym','nbs,ccds,eee,mae,adm,wkwsci,sss,soh,spms,sbs,cee,mse,cceb,ase,lkcmedicine,rsis'],
['Name a station on the East West Line from Jurong East westwards, including Jurong East','boon lay,pioneer,jurong east,lakeside,chinese garden,joo koon,gul circle,tuas crescent,tuas west road,tuas link'],
['Name a direction in a campus location name','north,south,west,east']]

const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^hall|hall$|library$|engineering$|mrt$/g,'')

const TIERS={
 dry:{distance:0,key:'dry',name:'Dry Spout',color:'#833c3b',flavor:'Not a drop!'},
 classic:{distance:10,key:'classic',name:'Campus Classic',color:'#7b8fa6',flavor:'Every freshman knows this.'},
 regular:{distance:30,key:'regular',name:'Spine Regular',color:'#4a9d8f',flavor:'Solid campus pick.'},
 insider:{distance:60,key:'insider',name:'Hall Insider',color:'#f67348',flavor:'Nice! Deep campus cut.'},
 gem:{distance:85,key:'gem',name:'Hive Hidden Gem',color:'#b85cd9',flavor:'Rare NTU knowledge!'},
 merlion:{distance:100,key:'merlion',name:'One in a Merlion',color:'#ffbe2e',flavor:'ONE IN A MERLION!'}
}

function scoreTier(count,total,matched){
 if(!matched)return TIERS.dry
 if(count<=1||total<=1)return TIERS.merlion
 const p=count/total
 if(p<=0.05)return TIERS.gem
 if(p<=0.15)return TIERS.insider
 if(p<=0.30)return TIERS.regular
 return TIERS.classic
}

module.exports={Q,norm,TIERS,scoreTier}
