// The last match each league actually had on. Not the next fixture: a match that has
// never kicked off is never returned, however close in time it is.
import {LEAGUE_IDS} from './leagues.js';
import {normalizeAny} from './filterMatches.js';
import {fetchScoreboard} from './espn.js';

const day=d=>d.toISOString().slice(0,10).replaceAll('-','');
// How far back a league with nothing stored is searched once, so a league on a break
// still reports the last match it played instead of an empty slot.
export const BACKFILL_DAYS=21;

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
const newest=(a,b)=>Date.parse(b.date)-Date.parse(a.date)||String(b.id).localeCompare(String(a.id));
// A live match always wins over a finished one, whatever the kickoff times say.
// Within the winning group the latest kickoff wins, then the higher event id, so the
// pick is stable between runs.
export function pickLastStarted(matches){
 const started=(matches??[]).filter(hasStarted);
 const live=started.filter(m=>m.state==='in');
 const pool=live.length?live:started;
 return pool.length?pool.slice().sort(newest)[0]:null;
}
// The same event keeps its freshest status: a match stored as live must not stay live
// after ESPN reports it finished. A match this run's data did not include is never
// evidence that a match is on now, so an observed pick always beats a carried one.
export function chooseLastStarted(candidate,previous){
 const stored=previous?.found?previous.match:null;
 if(candidate&&stored&&String(candidate.id)===String(stored.id))return candidate;
 if(candidate)return candidate;
 return pickLastStarted([stored]);
}
// One league's most recent started match, searched backwards a day at a time. ESPN
// refuses a date range on this endpoint, so this is the only way to look before the
// updater's normal three-day window. Only runs when nothing is stored yet.
export async function backfillStarted(id,{now=new Date(),days=BACKFILL_DAYS,fetcher=fetchScoreboard}={}){
 const errors=[];
 for(let back=1;back<=days;back++){
  const d=new Date(now);d.setUTCDate(d.getUTCDate()-back);
  let body;
  try{body=await fetcher(id,day(d));}catch(e){errors.push(`${day(d)} ${String(e.message).slice(0,120)}`);continue;}
  const league=body.leagues?.find(l=>l.slug===id);
  if(!league||!Array.isArray(body.events)||!body.events.length)continue;
  const found=pickLastStarted(body.events.map(e=>normalizeAny(e,league)));
  if(found)return {match:found,searched:back,errors};
 }
 return {match:null,searched:days,errors};
}
// One entry per league. `state` is live, finished, or stopped for a match that kicked
// off and never completed (suspended, abandoned, delayed in play). `unverified` marks a
// match carried from an earlier run because this run's ESPN data did not include it.
export function buildEntry({leagueId,leagueName,chosen,fromRun,previous,stale=false,backfillAt=null}){
 const base={league_id:leagueId,league_name:leagueName,stale};
 const backfill_at=backfillAt??previous?.backfill_at??null;
 if(!chosen)return {...base,found:false,state:null,match:null,unverified:false,backfill_at,
  note:stale?'No started match available: this run could not refresh the league from ESPN'
   :`No match has started in the last ${BACKFILL_DAYS} days`};
 const state=chosen.state==='in'?'live':chosen.finished?'finished':'stopped';
 // A carried match is only uncertain when its status could still change. A finished
 // result is final, and a league that has not played for a few days is normal, so a
 // finished match outside the refresh window is not flagged.
 const unverified=!fromRun&&chosen.finished!==true;
 // The per-match detail file is kept only for matches still in the feed, so a finished
 // match has none: null it here rather than point at a file that 404s. match.link still
 // opens the full ESPN match page. Copied, never mutated: the feed shares these objects.
 return {...base,found:true,state,match:{...chosen,detail_file:null},unverified,backfill_at};
}
// No per-run timestamp: the file only changes when a match does, and freshness comes
// from api/health.json (last_attempt), the same source the main feed uses.
export function lastStartedJSON(entries){
 const count=s=>entries.filter(e=>e.state===s).length;
 return {source:'ESPN',stale:entries.some(e=>e.stale),total_leagues:entries.length,
  live_count:count('live'),finished_count:count('finished'),stopped_count:count('stopped'),
  empty_count:entries.filter(e=>!e.found).length,
  leagues:entries.slice().sort((a,b)=>LEAGUE_IDS.indexOf(a.league_id)-LEAGUE_IDS.indexOf(b.league_id))};
}
