// The last matches each league actually had on. Not the next fixture: a match that has
// never kicked off is never returned, however close in time it is.
import {LEAGUE_IDS} from './leagues.js';
import {normalizeAny} from './filterMatches.js';
import {fetchScoreboard} from './espn.js';

const day=d=>d.toISOString().slice(0,10).replaceAll('-','');
// How many started matches each league carries, and how far back the one-time search
// for them may look.
export const PER_LEAGUE=10;
export const HISTORY_DAYS=120;
// A backwards search stops here rather than sweeping the whole window day by day.
export const MAX_HISTORY_REQUESTS=90;

// A match has been on when ESPN has it live, or when it stopped after kickoff:
// finished, suspended, abandoned or delayed in play. A fixture that never started -
// a pre match, a postponed or canceled one, or a post ESPN still reports on a 0'
// clock - never counts.
export function hasStarted(m){
 if(!m)return false;
 if(m.state==='in')return true;
 if(m.state!=='post')return false;
 if(m.postponed||m.canceled)return false;
 return m.finished===true||m.status_completed===true||m.minute!=null;
}
export const stateOf=m=>m.state==='in'?'live':m.finished?'finished':'stopped';
const newest=(a,b)=>Date.parse(b.date)-Date.parse(a.date)||String(b.id).localeCompare(String(a.id));
// Live matches first, each group newest kickoff first. Simultaneous kickoffs are all
// kept, so there is no arbitrary pick between them; only the order is fixed.
export function orderMatches(matches){
 const live=matches.filter(m=>m.state==='in').slice().sort(newest);
 const rest=matches.filter(m=>m.state!=='in').slice().sort(newest);
 return [...live,...rest];
}
// Everything a league has had on, newest first: this run's ESPN data wins over the
// stored copy of the same event, so a match stored live takes its finished status as
// soon as a run sees it finished.
export function mergeStarted(observed,stored,limit=PER_LEAGUE){
 const byId=new Map();
 for(const m of stored??[])if(m&&m.id!=null)byId.set(String(m.id),m);
 for(const m of observed??[])if(m&&m.id!=null)byId.set(String(m.id),m);
 return orderMatches([...byId.values()].filter(hasStarted)).slice(0,limit);
}
export function startedFrom(matches){return (matches??[]).filter(hasStarted);}
// Past dates to search for more started matches: the league's own season calendar when
// ESPN publishes a usable day whitelist, otherwise day by day.
function pastDates(calendar,now,days){
 const from=new Date(now);from.setUTCDate(from.getUTCDate()-days);
 const out=new Set();
 const valid=Array.isArray(calendar)&&calendar.length;
 if(valid)for(const c of calendar){const t=new Date(c);if(Number.isFinite(t)&&t<now&&t>=from)out.add(day(t));}
 if(!out.size)for(let i=1;i<=days;i++){const d=new Date(now);d.setUTCDate(d.getUTCDate()-i);out.add(day(d));}
 return [...out].sort().reverse();
}
// Fill a league up to PER_LEAGUE from its own past. Only runs when a league has fewer
// stored than asked for, and the caller throttles it: one search per league per six
// hours is enough, because older results never change.
export async function historyStarted(id,{now=new Date(),have=[],want=PER_LEAGUE,days=HISTORY_DAYS,calendar=null,fetcher=fetchScoreboard}={}){
 const found=new Map((have??[]).filter(hasStarted).map(m=>[String(m.id),m]));
 const errors=[];
 let requests=0;
 for(const ds of pastDates(calendar,now,days)){
  if(found.size>=want||requests>=MAX_HISTORY_REQUESTS)break;
  requests++;
  let body;
  try{body=await fetcher(id,ds);}catch(e){errors.push(`${ds} ${String(e.message).slice(0,80)}`);continue;}
  const league=body.leagues?.find(l=>l.slug===id);
  if(!league)continue;
  for(const event of body.events??[]){
   let m;try{m=normalizeAny(event,league);}catch{continue;}
   if(hasStarted(m))found.set(String(m.id),m);
  }
 }
 return {matches:mergeStarted([...found.values()],have),requests,errors,searched:pastDates(calendar,now,days).length};
}
// A finished match written before the minute rule carries no clock of its own, and a
// finished match never comes back through the feed. ESPN's own final clock for the day it
// was played is the only honest source, so it is asked once per day and stored with the
// match; a filled match is never asked for again. A day ESPN will not return leaves the
// match as it was rather than inventing a clock.
export async function fillFinishedMinutes(id,matches,{fetcher=fetchScoreboard}={}){
 const missing=(matches??[]).filter(m=>m?.state==='post'&&m.finished===true&&m.minute==null&&Number.isFinite(Date.parse(m.date)));
 if(!missing.length)return matches??[];
 const byDay=new Map();
 for(const m of missing){const ds=day(new Date(m.date));if(!byDay.has(ds))byDay.set(ds,new Set());byDay.get(ds).add(String(m.id));}
 const filled=new Map();
 for(const [ds,ids] of byDay){
 let body;
 try{body=await fetcher(id,ds);}catch{continue;}
 const league=body.leagues?.find(l=>l.slug===id);
 for(const event of body.events??[]){
 const key=String(event.id);
 if(!ids.has(key))continue;
 let m;try{m=normalizeAny(event,league);}catch{continue;}
 if(m.minute!=null)filled.set(key,m.minute);
 }
 }
 if(!filled.size)return matches;
 return matches.map(m=>filled.has(String(m.id))?{...m,minute:filled.get(String(m.id))}:m);
}
// One entry per league: the list is explicit (matches plus count), and the league says
// whether any of them is live. `unverified` marks a carried match whose status could
// still change; a finished result is final and is never flagged.
export function buildEntry({leagueId,leagueName,matches,observedIds,previous,stale=false,historyAt=null}){
 const seen=observedIds??new Set();
 // The item is the feed's own match object, field for field, so one widget works
 // against either file: matches[0].date, matches[0].home_team, matches[0].state
 // (ESPN's pre/in/post) and every other field read exactly as they do in all.json.
 // Two fields are added: match_state is the started label live/finished/stopped, and
 // unverified marks a carried match whose status could still change. detail_file is
 // nulled because the per-match file is deleted once a match leaves the feed.
 const items=(matches??[]).filter(hasStarted).map(m=>({...m,detail_file:null,match_state:stateOf(m),
  unverified:!seen.has(String(m.id))&&m.finished!==true}));
 const history_checked_at=historyAt??previous?.history_checked_at??null;
 const live_count=items.filter(i=>i.match_state==='live').length;
 const base={league_id:leagueId,league_name:leagueName,stale,found:items.length>0,count:items.length,
  requested:PER_LEAGUE,shortfall:Math.max(0,PER_LEAGUE-items.length),live:live_count>0,live_count,
  state:items.length?items[0].match_state:null,matches:items,history_checked_at};
 if(!items.length)return {...base,note:stale?'No started match available: this run could not refresh the league from ESPN'
  :`No match has started in the last ${HISTORY_DAYS} days`};
 return {...base,note:items.length<PER_LEAGUE?`Only ${items.length} started match${items.length===1?'':'es'} available`:null};
}
export function lastStartedJSON(entries){
 const all=entries.flatMap(e=>e.matches);
 const count=s=>all.filter(i=>i.match_state===s).length;
 return {source:'ESPN',stale:entries.some(e=>e.stale),total_leagues:entries.length,
  total_matches:all.length,live_count:count('live'),finished_count:count('finished'),
  stopped_count:count('stopped'),live_leagues:entries.filter(e=>e.live).length,
  empty_leagues:entries.filter(e=>!e.found).length,
  leagues:entries.slice().sort((a,b)=>LEAGUE_IDS.indexOf(a.league_id)-LEAGUE_IDS.indexOf(b.league_id))};
}
