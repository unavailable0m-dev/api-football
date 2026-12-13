// A match leaves the feed only when ESPN marks it completed. Suspended, postponed,
// delayed, abandoned and every other non-completed state is a fixture that has not
// been played out, so dropping it would hide a real match the widget must show.
export const isFinished=m=>!!m&&m.state==='post'&&m.status_completed===true;
export function filterMatches(matches){
 const unique=new Map();
 for(const m of matches) if(m&&!isFinished(m)) unique.set(m.id,m);
 return [...unique.values()].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date)||a.id.localeCompare(b.id));
}
const text=v=>typeof v==='string'&&v.trim()?v:null;
const relOf=l=>Array.isArray(l?.rel)?l.rel:[];
// A live ESPN event carries only live/team-stats/player-stats links, never a summary
// link, so fall back to the event's own gamecast URL instead of shipping null.
function eventLink(event){
 const links=event?.links??[];
 const pick=rel=>links.find(l=>relOf(l).includes(rel))?.href??null;
 return pick('summary')??pick('event')??links[0]?.href??null;
}
function score(v){if(v===null||v===undefined||v==='')return null;const n=Number(typeof v==='object'?(v.value??v.displayValue):v);return Number.isFinite(n)?n:null;}
// Minutes played according to ESPN's clock. "0'" is ESPN's placeholder for a match that
// never kicked off, so it is not time played and must not count as a start.
function clockStarted(c){
 const d=c?.status?.displayClock;
 if(typeof d==='string'){const n=parseFloat(d);if(Number.isFinite(n)&&n>0)return true;}
 const n=Number(c?.status?.clock);return Number.isFinite(n)&&n>0;
}
// The last clock a match actually reached. ESPN's displayClock is the same string a live
// match carries ("67'", "90'+4'", "120'+2'"), so a finished match keeps the format the
// widget already reads rather than inventing a number. A 0 clock is ESPN's placeholder for
// time that was never played, so it is not a minute; the seconds clock is the fallback when
// ESPN sends no display clock.
function lastClock(c){
 const d=text(c?.status?.displayClock);
 if(d&&Number.parseFloat(d)>0)return d;
 const secs=Number(c?.status?.clock);
 return Number.isFinite(secs)&&secs>0?`${Math.round(secs/60)}'`:null;
}
// A match that never kicked off has no score: ESPN still sends a placeholder 0-0 on
// postponed, canceled and other never-started events. A match that stopped after kickoff
// (suspended, abandoned, delayed in play) keeps the score it had when it stopped, and its
// clock is what proves it started.
function neverStarted(c,s){
 const name=String(c?.status?.type?.name??'');
 if(s==='pre')return true;
 if(/POSTPONED|CANCEL/.test(name))return true;
 return s==='post'&&!clockStarted(c);
}
function team(c){
 const t=c?.team; if(!t?.displayName&&!t?.name)throw new Error('Missing ESPN team name');
 return {name:t.displayName??t.name,abbreviation:text(t.abbreviation),logo:text(t.logo)??text(t.logos?.[0]?.href),
  id:t.id??null,uid:text(t.uid),short_display_name:text(t.shortDisplayName),location:text(t.location),
  color:text(t.color),alternate_color:text(t.alternateColor),is_active:t.isActive??null,
  links:t.links??[],venue:t.venue??null,logos:t.logos??[]};
}
const statMap=l=>Object.fromEntries((l??[]).filter(x=>x?.name).map(x=>[x.name,x.displayValue??x.value??null]));
function extras(event,c,home,away,s){
 const det=(c.details??[]).map(d=>({minute:d.clock?.displayValue??null,type:d.type?.text??null,team_id:d.team?.id??null,scoring:!!d.scoringPlay,yellow_card:!!d.yellowCard,red_card:!!d.redCard,penalty:!!d.penaltyKick,own_goal:!!d.ownGoal,players:(d.athletesInvolved??[]).map(a=>a.displayName).filter(Boolean)}));
 const side=x=>({id:x.team?.id??null,form:text(x.form),records:(x.records??[]).map(r=>({name:r.name??r.type??null,summary:r.summary??null})),stats:statMap(x.statistics),winner:x.winner??null,shootout_score:x.shootoutScore??null,
  uid:text(x.uid),type:text(x.type),order:x.order??null,raw_score:x.score??null,linescores:x.linescores??[],
  statistics:x.statistics??[],leaders:x.leaders??[],probables:x.probables??[],roster:x.roster??[],
  curated_rank:x.curatedRank??null,advancement:x.advancement??null,records_full:x.records??[],
  home_away:text(x.homeAway)});
 const o=(c.odds??[]).filter(Boolean)[0];
 const statusName=text(c.status?.type?.name),completed=c.status?.type?.completed===true,finished=s==='post'&&completed;
 return {status_detail:text(c.status?.type?.detail),status_description:text(c.status?.type?.description),period:c.status?.period??null,attendance:c.attendance??null,
  home:side(home),away:side(away),events:det,
  odds:o?{provider:o.provider?.name??null,details:o.details??null,over_under:o.overUnder??null,home_moneyline:o.moneyline?.home?.close?.odds??null,away_moneyline:o.moneyline?.away?.close?.odds??null,draw_moneyline:o.drawOdds?.moneyLine??o.moneyline?.draw?.close?.odds??null}:null,
  odds_all:(c.odds??[]).filter(Boolean),
  headline:text(c.headlines?.[0]?.description),headlines:c.headlines??[],notes:(c.notes??[]).map(n=>n.headline).filter(Boolean),notes_full:c.notes??[],
  link:eventLink(event),links:event.links??[],season:event.season?.slug??null,season_full:event.season??null,
  status_clock:c.status?.clock??null,status_type_id:c.status?.type?.id??null,status_type_name:statusName,status_completed:c.status?.type?.completed??null,
  status_short_detail:text(c.status?.type?.shortDetail),status_display_clock:text(c.status?.displayClock),
  // Derived status flags for the widget: a suspended/postponed match is neither live nor finished.
  live:s==='in',finished,suspended:s==='post'&&!completed,
  // Why a stopped match stopped, so a widget does not label a postponed fixture "suspended".
  postponed:s==='post'&&!completed&&String(statusName??'').includes('POSTPONED'),
  abandoned:s==='post'&&!completed&&String(statusName??'').includes('ABANDONED'),
  canceled:s==='post'&&!completed&&/CANCEL/.test(String(statusName??'')),
  delayed:s==='post'&&!completed&&String(statusName??'').includes('DELAYED'),
  venue_details:c.venue??null,tickets:c.tickets??[],format:c.format??null,alt_game_note:text(c.altGameNote),
  broadcasts_full:c.broadcasts??[],geo_broadcasts:c.geoBroadcasts??[],broadcast_raw:text(c.broadcast),
  details_full:c.details??[],situation:c.situation??null,
  competition_meta:{id:c.id??null,uid:text(c.uid),date:c.date??null,start_date:c.startDate??null,time_valid:c.timeValid??null,recent:c.recent??null},
  winner:finished?(home.winner?'home':away.winner?'away':'draw'):null,detail_file:`matches/${event.id}.json`,
  // Verbatim ESPN event, so nothing ESPN sends can be dropped. Every field above is also readable here.
  espn:event};
}
export function normalizeAny(event,league){
 const c=event.competitions?.[0],s=c?.status?.type?.state;
 if(!['pre','in','post'].includes(s))throw new Error(`Unknown ESPN state for ${event.id}`);
 const home=c.competitors?.find(x=>x.homeAway==='home'),away=c.competitors?.find(x=>x.homeAway==='away');
 if(!event.id||!home||!away||!Number.isFinite(Date.parse(event.date)))throw new Error('Incomplete ESPN event');
 const broadcasts=(c.broadcasts??[]).flatMap(b=>b.names??[]).filter(v=>typeof v==='string');
 const stoppedClock=s==='post'&&c.status?.type?.completed!==true&&/SUSPENDED|ABANDONED|DELAYED/.test(String(c.status?.type?.name??''));
 // A finished match keeps the last minute it played, so a widget showing a completed
 // match has a clock instead of an empty field. Live and stopped matches are unchanged.
 const finishedClock=s==='post'&&c.status?.type?.completed===true;
 const noScore=neverStarted(c,s);
 return {id:String(event.id),uid:text(event.uid),short_name:text(event.shortName),league_id:league.slug,league_name:league.name,date:event.date,name:text(event.name),status:s,state:s,
 minute:s==='in'||stoppedClock?text(c.status.displayClock):finishedClock?lastClock(c):null,home_team:team(home),away_team:team(away),
 home_score:noScore?null:score(home.score),away_score:noScore?null:score(away.score),venue:text(c.venue?.fullName),broadcast:broadcasts.length?[...new Set(broadcasts)].join(', '):null,...extras(event,c,home,away,s)};
}
// Only a completed match is omitted; every other state is returned as-is.
export function normalizeEvent(event,league){
 const match=normalizeAny(event,league);
 return isFinished(match)?null:match;
}
export function normalizeEventLegacy(event,league){
 const c=event.competitions?.[0],s=c?.status?.type?.state;
 const home=c.competitors?.find(x=>x.homeAway==='home'),away=c.competitors?.find(x=>x.homeAway==='away');
 if(!event.id||!home||!away||!Number.isFinite(Date.parse(event.date)))throw new Error('Incomplete ESPN event');
 const broadcasts=(c.broadcasts??[]).flatMap(b=>b.names??[]).filter(v=>typeof v==='string'),noScore=neverStarted(c,s);
 return {id:String(event.id),league_id:league.slug,league_name:league.name,date:event.date,name:text(event.name),status:s,state:s,
 minute:s==='in'?text(c.status.displayClock):null,home_team:team(home),away_team:team(away),
 home_score:noScore?null:score(home.score),away_score:noScore?null:score(away.score),venue:text(c.venue?.fullName),broadcast:broadcasts.length?[...new Set(broadcasts)].join(', '):null};
}
