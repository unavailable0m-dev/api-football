import {readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {LEAGUE_IDS} from './leagues.js';
import {pool} from './espn.js';
import {fetchMatches} from './fetchMatches.js';
import {enrichAll} from './extra.js';
import {leagueJSON,allJSON} from './generateJSON.js';
import {pickLastStarted,chooseLastStarted,backfillStarted,buildEntry,lastStartedJSON} from './lastStarted.js';
export async function readJSON(path){try{return JSON.parse(await readFile(path,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
export async function saveChanged(path,value){const text=JSON.stringify(value)+'\n';let old;try{old=await readFile(path,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}if(old===text)return false;await mkdir(join(path,'..'),{recursive:true});await writeFile(path+'.tmp',text);await rename(path+'.tmp',path);return true;}
export async function update({root=process.cwd(),now=new Date(),fetcher=fetchMatches,enrich=null,backfill=null}={}){
 const timestamp=now.toISOString(),dir=join(root,'api'),leagues=[],health={last_attempt:timestamp,source:'ESPN',leagues:{}};let failures=0;const rawByLeague=new Map();
 // The last match each league actually had on lives beside the feed and is carried
 // between runs, because a finished match is deliberately absent from the feed itself.
 const previousLast=await readJSON(join(dir,'last-started.json'));
 const previousLastByLeague=new Map((previousLast?.leagues??[]).map(e=>[e.league_id,e]));
 const lastSeen=new Map();
 await pool(LEAGUE_IDS,3,async id=>{
   const file=join(dir,'leagues',`${id}.json`),previous=await readJSON(file);
   try{
     const result=await fetcher(id,previous,{now});
     lastSeen.set(id,{ok:true,name:result.league.name,candidate:pickLastStarted(result.all??result.matches??[])});
     // Keep data files untouched when payload is unchanged; health tracks successful checks.
     const identical=previous&&previous.league_name===result.league.name&&JSON.stringify(previous.matches)===JSON.stringify(result.matches);
     const current=identical?{...previous,stale:false}:leagueJSON(id,result.league.name,result.matches,timestamp,{
       // League-level ESPN payload and pointers to the per-league ESPN extras, kept alongside the matches.
       espn_league:result.league??null,season:result.meta?.season??null,day:result.meta?.day??null,provider:result.meta?.provider??null,
       coverage:result.coverage??null,
       extras:{standings:`standings/${id}.json`,scorers:`scorers/${id}.json`,teams:`teams/${id}.json`,news:`news/${id}.json`}});
     await saveChanged(file,current);leagues.push(current);rawByLeague.set(id,result.raw);
     health.leagues[id]={status:'ok',last_success:timestamp,last_change:current.last_update,error:null,...result.coverage};
   }catch(e){
     failures++;lastSeen.set(id,{ok:false,name:previousLastByLeague.get(id)?.league_name??null,candidate:null});if(previous){const retained={...previous,stale:true};leagues.push(retained);await saveChanged(file,retained);}
     let oldHealth;try{oldHealth=await readJSON(join(dir,'health.json'));}catch{}
     health.leagues[id]={status:previous?'stale':'unavailable',last_success:oldHealth?.leagues?.[id]?.last_success??null,last_change:previous?.last_update??null,error:String(e.message).slice(0,300)};
     console.error(`${id}: ${e.message}`);
   }
 });
 if(enrich){try{const forDetail=leagues.map(l=>({matches:l.matches,raw:rawByLeague.get(l.league_id)}));health.enrichment=await enrich({root,now,leagues:forDetail,ids:LEAGUE_IDS});}catch(e){health.enrichment={error:String(e.message).slice(0,200)};}}
 // A league with nothing stored yet is searched backwards once, so a league on a
 // break reports the last match it played instead of an empty slot. Throttled to six
 // hours so a league that has never had a started match cannot cost 21 requests a run.
 const SIX_HOURS=6*60*60*1000;
 const searched=id=>{const at=previousLastByLeague.get(id)?.backfill_at;return !!at&&now-Date.parse(at)<SIX_HOURS;};
 const needBackfill=backfill?LEAGUE_IDS.filter(id=>!lastSeen.get(id)?.candidate&&!previousLastByLeague.get(id)?.found&&!searched(id)):[];
 const backfilled=new Map();
 if(needBackfill.length)await pool(needBackfill,2,async id=>{try{backfilled.set(id,await backfill(id,{now}));}catch(e){backfilled.set(id,{match:null,error:String(e.message).slice(0,200)});}});
 const lastEntries=LEAGUE_IDS.map(id=>{
   const seen=lastSeen.get(id)??{ok:false,name:null,candidate:null},previous=previousLastByLeague.get(id)??null,search=backfilled.get(id);
   const candidate=seen.candidate??search?.match??null,chosen=chooseLastStarted(candidate,previous);
   const fromRun=!!candidate&&!!chosen&&String(chosen.id)===String(candidate.id);
   return buildEntry({leagueId:id,leagueName:seen.name??previous?.league_name??id,chosen,fromRun,previous,stale:!seen.ok,
     backfillAt:search&&!search.error?timestamp:null});
 });
 const last=lastStartedJSON(lastEntries);
 await saveChanged(join(dir,'last-started.json'),last);
 for(const entry of last.leagues)await saveChanged(join(dir,'last-started',`${entry.league_id}.json`),{source:'ESPN',...entry});
 health.last_started={live:last.live_count,finished:last.finished_count,stopped:last.stopped_count,empty:last.empty_count,
  backfilled:needBackfill.filter(id=>backfilled.get(id)?.match).length};
 leagues.sort((a,b)=>LEAGUE_IDS.indexOf(a.league_id)-LEAGUE_IDS.indexOf(b.league_id));
 health.ok=failures===0;health.failed_leagues=LEAGUE_IDS.filter(id=>health.leagues[id].status!=='ok');
 // Never replace a complete aggregate with a partial first-run result.
 if(leagues.length===LEAGUE_IDS.length)await saveChanged(join(dir,'all.json'),allJSON(leagues));
 await saveChanged(join(dir,'health.json'),health);
 console.log(JSON.stringify({successful:12-failures,failed:failures,total_matches:leagues.reduce((n,l)=>n+l.total_matches,0)}));
 return health;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const h=await update({enrich:enrichAll,backfill:backfillStarted});if(!h.ok)process.exitCode=1;}
