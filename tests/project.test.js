import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {normalizeEvent,normalizeEventLegacy,filterMatches,normalizeAny} from '../src/filterMatches.js';
import {fetchScoreboard} from '../src/espn.js';
import {fetchMatches,dateQueries} from '../src/fetchMatches.js';
import {update,saveChanged} from '../src/update.js';
import {matchDetails} from '../src/extra.js';
import {createHandler} from '../src/handler.js';
import {LEAGUE_IDS} from '../src/leagues.js';
import {hasStarted,orderMatches,mergeStarted,historyStarted,fillFinishedMinutes,buildEntry,PER_LEAGUE} from '../src/lastStarted.js';
const league={slug:'eng.1',name:'English Premier League'};
const fixture=(id='101',state='pre',score='0',completed=false)=>({id,date:'2026-11-21T20:00:00Z',name:'Home vs Away',competitions:[{status:{type:{state,completed},displayClock:'67:00'},competitors:[{homeAway:'home',score,team:{displayName:'Home'}},{homeAway:'away',score:'1',team:{displayName:'Away'}}]}]});
// The real ESPN event that exposed the bug: kickoff still ahead, status STATUS_SUSPENDED.
const suspended=()=>({id:'401882849',date:'2026-12-09T19:00:00Z',name:'Athletic Club at Rayo Vallecano',shortName:'ATH @ RAY',competitions:[{status:{displayClock:"33'",period:1,type:{id:'8',name:'STATUS_SUSPENDED',state:'post',completed:false,description:'Suspended',detail:'Suspended',shortDetail:'Susp'}},competitors:[{homeAway:'home',score:'0',winner:false,team:{displayName:'Rayo Vallecano',abbreviation:'RAY'}},{homeAway:'away',score:'0',winner:false,team:{displayName:'Athletic Club',abbreviation:'ATH'}}]}]});
test('pre: preserve original names, null missing values and pre scores',()=>{const m=normalizeEvent(fixture(),league);assert.equal(m.state,'pre');assert.equal(m.home_score,null);assert.equal(m.home_team.logo,null);assert.equal(m.venue,null);assert.equal(m.minute,null);});
test('live: ESPN clock and numeric scores update',()=>{const a=normalizeEvent(fixture('101','in','2'),league),b=normalizeEvent(fixture('101','in','3'),league);assert.equal(a.minute,'67:00');assert.equal(b.home_score,3);});
test('completed post removed; live/pre retained; unique IDs; chronological order',()=>{const list=['pre','in','post'].map((s,i)=>normalizeEvent(fixture(String(i),s,'0',s==='post'),league));assert.equal(list[2],null);assert.equal(filterMatches([...list,list[0]]).length,2);});
test('invalid state/schema rejected, never silently treated as empty',()=>{assert.throws(()=>normalizeEvent(fixture('1','unknown'),league));});
test('HTTP errors and invalid ESPN JSON do not become empty successes',async()=>{
 await assert.rejects(fetchScoreboard('eng.1','20261121',{retries:0,fetchImpl:async()=>({ok:false,status:403})}));
 await assert.rejects(fetchScoreboard('eng.1','20261121',{retries:0,fetchImpl:async()=>({ok:true,json:async()=>({})})}));
 await assert.rejects(fetchScoreboard('eng.1','20261121',{retries:0,fetchImpl:async()=>({ok:true,json:async()=>{throw new Error('JSON');}})}));
});
test('prior cached dates outside horizon are rechecked',()=>{const dates=dateQueries({matches:[{date:'2026-10-01T20:00Z'},{date:'2026-12-05T20:00Z'}]},new Date('2026-11-21T18:00Z'));assert.ok(dates.includes('20261001'));assert.ok(dates.includes('20261205'));});
test('in to post transition is removed on authoritative refresh; valid empty supported',async()=>{
 const old={matches:[normalizeEvent(fixture('101','in'),league)]};
 const result=await fetchMatches('eng.1',old,{now:new Date('2026-11-21'),fetcher:async()=>({leagues:[league],events:[fixture('101','post','0',true)]})});assert.deepEqual(result.matches,[]);
 const empty=await fetchMatches('eng.1',null,{now:new Date('2026-11-21'),fetcher:async()=>({leagues:[league],events:[]})});assert.deepEqual(empty.matches,[]);
});
test('missing prior event is uncertain, not permission to delete pre/in',async()=>{await assert.rejects(fetchMatches('eng.1',{matches:[normalizeEvent(fixture(),league)]},{now:new Date('2026-11-21'),fetcher:async()=>({leagues:[league],events:[]})}));});
test('suspended match with a future kickoff stays in the feed with its status carried through',()=>{
 const m=normalizeEvent(suspended(),league);
 assert.ok(m,'a suspended match must not be dropped');
 assert.equal(m.state,'post');assert.equal(m.status_type_name,'STATUS_SUSPENDED');assert.equal(m.status_short_detail,'Susp');
 assert.equal(m.status_completed,false);assert.equal(m.status_display_clock,"33'");
 assert.equal(m.live,false);assert.equal(m.finished,false);assert.equal(m.suspended,true);
 assert.equal(m.winner,null,'a suspended match is not a draw');
 assert.equal(m.home_score,0);assert.equal(m.away_score,0);
 assert.deepEqual(filterMatches([m]).map(x=>x.id),['401882849']);
});
test('postponed, delayed and abandoned matches are kept; only a completed match is dropped',()=>{
 for(const [name,detail] of [['STATUS_POSTPONED','Postponed'],['STATUS_DELAYED','Delayed'],['STATUS_ABANDONED','Abandoned'],['STATUS_SUSPENDED','Suspended']]){
  const e=suspended();e.competitions[0].status.type={...e.competitions[0].status.type,name,detail,shortDetail:detail};
  const m=normalizeEvent(e,league);assert.ok(m,`${name} must be kept`);assert.equal(m.finished,false);assert.equal(m.suspended,true);
 }
 const done=suspended();done.competitions[0].status.type={id:'28',name:'STATUS_FULL_TIME',state:'post',completed:true,description:'Full Time',detail:'FT',shortDetail:'FT'};
 assert.equal(normalizeEvent(done,league),null,'a completed match must still be dropped');
 assert.deepEqual(filterMatches([normalizeEvent(done,league),normalizeEvent(suspended(),league)]).map(m=>m.id),['401882849']);
});
test('the suspended match survives a full fetch and reaches the written league file',async()=>{
 const now=new Date('2026-12-09T17:00:00Z');
 const r=await fetchMatches('eng.1',null,{now,fetcher:async()=>({leagues:[league],events:[suspended()]})});
 assert.equal(r.matches.length,1);assert.equal(r.matches[0].status_type_name,'STATUS_SUSPENDED');assert.equal(r.matches[0].suspended,true);
 const root=await mkdtemp(join(tmpdir(),'football-suspended-'));
 await update({root,now,fetcher:async id=>({league:{slug:id,name:id},matches:[normalizeEvent(suspended(),league)]})});
 const file=JSON.parse(await readFile(join(root,'api/leagues/eng.1.json'),'utf8'));
 assert.equal(file.matches.length,1);assert.equal(file.matches[0].state,'post');assert.equal(file.matches[0].suspended,true);
});
test('a non-completed match ESPN stops returning is reported, not fatal to the league',async()=>{
 const gone=await fetchMatches('eng.1',{matches:[normalizeEvent(suspended(),league)]},{now:new Date('2026-12-09T17:00:00Z'),fetcher:async()=>({leagues:[league],events:[]})});
 assert.deepEqual(gone.matches,[]);assert.deepEqual(gone.coverage.previously_tracked_absent,['401882849']);
});
test('12-league update, failure isolation, aggregate, JSON validity, no unchanged rewrites',async()=>{
 const root=await mkdtemp(join(tmpdir(),'football-test-'));const now=new Date('2026-11-21T18:00Z');
 const good=async id=>({league:{slug:id,name:id},matches:[]});
 await update({root,now,fetcher:good});
 const file=join(root,'api/leagues/eng.1.json'),before=await readFile(file,'utf8');
 const health=await update({root,now:new Date('2026-11-21T18:05Z'),fetcher:async id=>{if(id==='eng.1')throw new Error('offline');return good(id);}});
 assert.equal(health.leagues['eng.1'].status,'stale');assert.equal(health.leagues['esp.1'].status,'ok');assert.deepEqual(JSON.parse(await readFile(file,'utf8')).matches,JSON.parse(before).matches);assert.equal(JSON.parse(await readFile(file,'utf8')).stale,true);
 assert.equal(JSON.parse(await readFile(join(root,'api/all.json'),'utf8')).total_leagues,12);
 assert.equal(await saveChanged(file,JSON.parse(await readFile(file,'utf8'))),false);
});
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.body=v;}};}
test('dynamic all and all 12 league routes; invalid ID 404; no ESPN fetch from a route',async()=>{
 const calls=[];const time=Date.now();
 const h=createHandler(async url=>{calls.push(String(url));return {ok:true,json:async()=>String(url).endsWith('health.json')?{last_attempt:new Date(time).toISOString(),leagues:Object.fromEntries(LEAGUE_IDS.map(id=>[id,{status:'ok',last_success:new Date(time).toISOString()}]))}:{matches:[],total_matches:0,last_update:new Date(time).toISOString()}};},()=>time);
 for(const id of ['all',...LEAGUE_IDS]){const r=response();await h({url:'/api/'+id,method:'GET'},r);assert.equal(r.statusCode,200);assert.deepEqual(JSON.parse(r.body).matches,[]);}
 const r=response();await h({url:'/api/not-real',method:'GET'},r);assert.equal(r.statusCode,404);
 assert.ok(calls.every(url=>url.startsWith('https://raw.githubusercontent.com/')));
});
test('ESPN season calendar extends beyond seven days until minimum five pre, without capping live or upcoming',async()=>{
 const calls=[]; const calendar=['2026-11-21T08:00Z','2026-12-05T08:00Z','2026-12-12T08:00Z'];
 const l={...league,calendarType:'day',calendarIsWhitelist:true,calendar,calendarEndDate:'2027-06-01T00:00Z'};
 const r=await fetchMatches('eng.1',null,{now:new Date('2026-11-21T18:00Z'),fetcher:async(id,date)=>{calls.push(date);return {leagues:[l],events:date==='20261121'?[fixture('live','in')]:date==='20261205'?Array.from({length:6},(_,i)=>({...fixture(String(i)),date:'2026-12-05T20:00Z'})):[]};}});
 assert.equal(r.matches.filter(m=>m.state==='pre').length,6);assert.equal(r.matches.filter(m=>m.state==='in').length,1);assert.ok(calls.includes('20261205'));assert.ok(!calls.includes('20261212'));assert.equal(r.coverage.upcoming_shortfall,0);
});
test('exhausted ESPN calendar reports real shortfall, never fake matches',async()=>{
 const l={...league,calendarType:'day',calendarIsWhitelist:true,calendar:['2026-12-05T08:00Z']};
 const r=await fetchMatches('eng.1',null,{now:new Date('2026-11-21'),fetcher:async()=>({leagues:[l],events:[]})});
 assert.equal(r.coverage.upcoming_count,0);assert.equal(r.coverage.upcoming_shortfall,5);assert.deepEqual(r.matches,[]);
});
test('Netlify adapter uses same real stored-data handler and honors HEAD/OPTIONS/404',async()=>{
 const {default:api,config}=await import('../netlify/functions/api.js');assert.equal(config.path,'/api/*');
 for(const [path,method,status] of [['/api/not-real','GET',404],['/api/all','OPTIONS',204],['/api/all','POST',405]]){const r=await api(new Request('https://example.test'+path,{method}));assert.equal(r.status,status);assert.equal(r.headers.get('access-control-allow-origin'),'*');}
});

const richEvent=()=>({
 id:'900',uid:'s:600~l:700~e:900',date:'2026-12-12T15:00:00Z',name:'Away at Home',shortName:'Away @ Home',
 season:{year:2026,type:14308,slug:'2026-27-english-premier-league'},
 status:{type:{id:'1',name:'STATUS_SCHEDULED',state:'pre',completed:false,description:'Scheduled',detail:'Sat, December 12th at 10:00 AM EST',shortDetail:'Scheduled'}},
 venue:{id:'279',fullName:'Craven Cottage',address:{city:'London',country:'England'}},
 links:[{rel:['summary','desktop'],href:'https://www.espn.com/soccer/match/_/gameId/900'},{rel:['tickets'],href:'https://tickets.example/900'}],
 competitions:[{id:'900',uid:'s:600~l:700~e:900~c:900',date:'2026-12-12T15:00:00Z',startDate:'2026-12-12T15:00:00Z',attendance:0,timeValid:true,recent:false,
  status:{clock:0,displayClock:"0'",type:{id:'1',name:'STATUS_SCHEDULED',state:'pre',completed:false,description:'Scheduled',detail:'Sat, December 12th at 10:00 AM EST',shortDetail:'Scheduled'}},
  venue:{id:'279',fullName:'Craven Cottage',address:{city:'London',country:'England'}},
  tickets:[{summary:'Tickets as low as $133',numberAvailable:755,links:[{href:'https://tickets.example/900'}]}],
  format:{regulation:{periods:2}},altGameNote:'English Premier League',
  notes:[{type:'event',headline:'Match moved for TV'}],geoBroadcasts:[{type:{id:'1'},market:{id:'1'},media:{shortName:'Sky'}}],
  broadcasts:[{market:'national',names:['Sky Sports']}],broadcast:'Sky Sports',
  odds:[{provider:{name:'DraftKings'},details:'FUL -155',overUnder:2.5,homeTeamOdds:{},moneyline:{home:{close:{odds:'+425'}},away:{close:{odds:'-155'}}}},{provider:{name:'ESPN BET'},details:'FUL -150',overUnder:2.5}],
  headlines:[{description:'Fulham host Brentford',type:'HeadlineNews'}],
  details:[{clock:{displayValue:"12'"},type:{text:'Goal'},team:{id:'370'},scoringPlay:true,athletesInvolved:[{displayName:'R. Muniz'}]}],
  competitors:[
   {id:'370',uid:'s:600~t:370',type:'team',order:0,homeAway:'home',winner:false,form:'DDLDD',score:'0',
    records:[{name:'All Splits',type:'total',summary:'2-7-5',abbreviation:'Total'}],
    team:{id:'370',uid:'s:600~t:370',abbreviation:'FUL',displayName:'Fulham',shortDisplayName:'Fulham',name:'Fulham',location:'Fulham',color:'ffffff',alternateColor:'CC0000',isActive:true,logo:'https://a.espncdn.com/i/teamlogos/soccer/500/370.png',links:[{rel:['clubhouse'],href:'https://www.espn.com/soccer/club/_/id/370/fulham'}],venue:{id:'279'}},
    statistics:[{name:'possession',displayValue:'55',value:55}],leaders:[{name:'goals',displayName:'Goals',leaders:[{displayValue:'4',value:4,athlete:{displayName:'R. Muniz'}}]}],
    linescores:[{value:0},{value:0}]},
   {id:'337',uid:'s:600~t:337',type:'team',order:1,homeAway:'away',winner:false,form:'WDLWW',score:'0',
    records:[{name:'All Splits',type:'total',summary:'5-3-6',abbreviation:'Total'}],
    team:{id:'337',uid:'s:600~t:337',abbreviation:'BRE',displayName:'Brentford',shortDisplayName:'Brentford',name:'Brentford',location:'Brentford',color:'e30613',alternateColor:'ffffff',isActive:true,logo:'https://a.espncdn.com/i/teamlogos/soccer/500/337.png'},
    statistics:[],leaders:[],linescores:[{value:0},{value:0}]}
  ]}]
});
test('every ESPN field survives: nothing ESPN sends is dropped from the match entry',()=>{
 const event=richEvent(),m=normalizeEvent(event,league),legacy=normalizeEventLegacy(event,league);
 for(const k of Object.keys(legacy)) assert.ok(k in m,`lost legacy key ${k}`);
 assert.deepEqual(m.espn,event);
 for(const k of ['uid','shortName','season','links','status','venue','competitions']) assert.ok(k in m.espn);
 const c=event.competitions[0];
 assert.equal(m.uid,'s:600~l:700~e:900');assert.equal(m.short_name,'Away @ Home');assert.equal(m.season_full.year,2026);
 assert.equal(m.links.length,2);assert.equal(m.odds_all.length,2);assert.equal(m.tickets[0].numberAvailable,755);
 assert.equal(m.venue_details.address.city,'London');assert.equal(m.alt_game_note,'English Premier League');
 assert.equal(m.status_short_detail,'Scheduled');assert.equal(m.status_type_name,'STATUS_SCHEDULED');assert.equal(m.status_completed,false);
 assert.equal(m.headlines[0].description,'Fulham host Brentford');assert.equal(m.notes_full[0].headline,'Match moved for TV');
 assert.equal(m.geo_broadcasts[0].media.shortName,'Sky');assert.equal(m.details_full.length,1);assert.equal(m.competition_meta.time_valid,true);
 assert.equal(m.home.leaders[0].name,'goals');assert.equal(m.home.linescores.length,2);assert.equal(m.home.records_full[0].abbreviation,'Total');
 assert.equal(m.home.raw_score,'0');assert.equal(m.home.order,0);
 assert.equal(m.home_team.color,'ffffff');assert.equal(m.home_team.alternate_color,'CC0000');assert.equal(m.home_team.id,'370');assert.equal(m.home_team.links.length,1);
 assert.equal(c.odds.length,2);
});
test('league file keeps the ESPN league payload, season metadata, coverage and extras',async()=>{
 const root=await mkdtemp(join(tmpdir(),'football-extra-'));
 const meta={season:{year:2026},day:{date:'2026-12-09'},provider:{name:'ESPN'}};
 await update({root,now:new Date('2026-12-09T12:00Z'),fetcher:async id=>({league:{slug:id,name:id,id:'700',calendarType:'day',calendarIsWhitelist:true,calendar:['2026-12-12T08:00Z']},matches:[],meta,coverage:{minimum_upcoming:5,upcoming_count:0,upcoming_shortfall:5,queried_dates:3}})});
 const leagueFile=JSON.parse(await readFile(join(root,'api/leagues/eng.1.json'),'utf8'));
 assert.equal(leagueFile.espn_league.slug,'eng.1');assert.equal(leagueFile.espn_league.calendar.length,1);
 assert.equal(leagueFile.season.year,2026);assert.equal(leagueFile.provider.name,'ESPN');
 assert.equal(leagueFile.coverage.upcoming_shortfall,5);
 assert.equal(leagueFile.extras.standings,'standings/eng.1.json');assert.equal(leagueFile.extras.news,'news/eng.1.json');
});

test('a live event without a summary link still gets its gamecast URL',()=>{
 const e=suspended();
 e.competitions[0].status={...e.competitions[0].status,displayClock:"22'",type:{id:'2',name:'STATUS_IN_PROGRESS',state:'in',completed:false,description:'In Progress',detail:"22'",shortDetail:"22'"}};
 e.links=[{rel:['live','desktop','event'],href:'https://www.espn.com/soccer/match/_/gameId/401882849'},{rel:['team-stats','desktop','event'],href:'https://www.espn.com/soccer/boxscore/_/gameId/401882849'}];
 const m=normalizeEvent(e,league);
 assert.equal(m.state,'in');assert.equal(m.link,'https://www.espn.com/soccer/match/_/gameId/401882849');
 const pre=normalizeEvent(richEvent(),league);
 assert.equal(pre.link,'https://www.espn.com/soccer/match/_/gameId/900');
});
test('postponed, abandoned, canceled and delayed are distinguishable; stopped clocks survive',()=>{
 const mk=(name,clock)=>{const e=suspended();e.competitions[0].status={...e.competitions[0].status,displayClock:clock,type:{...e.competitions[0].status.type,name}};return normalizeEvent(e,league);};
 const pp=mk('STATUS_POSTPONED',"0'"),ab=mk('STATUS_ABANDONED',"33'"),cn=mk('STATUS_CANCELED',"0'"),dl=mk('STATUS_DELAYED',"67'");
 assert.equal(pp.postponed,true);assert.equal(pp.abandoned,false);assert.equal(pp.canceled,false);assert.equal(pp.minute,null,'a postponed fixture has no minute played');
 assert.equal(ab.abandoned,true);assert.equal(ab.postponed,false);assert.equal(ab.minute,"33'",'the abandoned match stopped at 33 minutes');
 assert.equal(cn.canceled,true);assert.equal(cn.minute,null);
 assert.equal(dl.delayed,true);assert.equal(dl.minute,"67'");
 for(const m of [pp,ab,cn,dl]){assert.equal(m.suspended,true);assert.equal(m.finished,false);assert.equal(m.live,false);}
});
test('a match that never kicked off ships null scores; a stopped match keeps its real score',()=>{
 const mk=(name,clock)=>{const e=suspended();e.competitions[0].status={...e.competitions[0].status,displayClock:clock,type:{...e.competitions[0].status.type,name}};return normalizeEvent(e,league);};
 const pp=mk('STATUS_POSTPONED',"0'"),cn=mk('STATUS_CANCELED',"0'"),ab=mk('STATUS_ABANDONED',"33'"),su=mk('STATUS_SUSPENDED',"33'"),dl=mk('STATUS_DELAYED',"67'");
 for(const [m,label] of [[pp,'postponed'],[cn,'canceled']]){assert.equal(m.home_score,null,`${label} never kicked off`);assert.equal(m.away_score,null,`${label} never kicked off`);}
 for(const [m,label] of [[ab,'abandoned'],[su,'suspended'],[dl,'delayed in play']]){assert.equal(m.home_score,0,`${label} keeps the score at the point it stopped`);assert.equal(m.away_score,0);}
 assert.equal(mk('STATUS_POSTPONED',"45'").home_score,null,'a postponed match has no score even when ESPN leaves a stray clock');
 const raw=suspended();raw.competitions[0].status={...raw.competitions[0].status,displayClock:"0'",type:{...raw.competitions[0].status.type,name:'STATUS_POSTPONED'}};
 assert.equal(normalizeEventLegacy(raw,league).home_score,null,'the legacy shape follows the same rule');
});
test('a finished match keeps the last minute it played instead of null',()=>{
 const mk=(clock,period,name,seconds)=>{const e=suspended();e.competitions[0].status={displayClock:clock,clock:seconds,period,type:{state:'post',completed:true,name,detail:'FT'}};return normalizeAny(e,league);};
 assert.equal(mk("90'+4'",2,'STATUS_FULL_TIME',5400).minute,"90'+4'",'a normal match keeps ESPN’s own stoppage-time clock');
 assert.equal(mk("120'+2'",4,'STATUS_FINAL_AET',7200).minute,"120'+2'",'extra time keeps its clock');
 assert.equal(mk("120'",5,'STATUS_FINAL_PEN',7200).minute,"120'",'a shootout ends after the last minute played');
 assert.equal(mk("0'",2,'STATUS_FULL_TIME',0).minute,null,'a 0 clock is ESPN placeholder, not time played');
 const bare=normalizeAny(ev('701','2026-12-06T16:30Z','post','2','1',true),league);
 assert.equal(bare.finished,true);assert.equal(bare.minute,null,'a clock ESPN never sent is not invented');
 assert.equal(normalizeAny(ev('702','2026-12-06T16:30Z','post','2','1',true),league).status_completed,true);
});
test('a stored finished match without a clock is filled from ESPN’s own day, once',async()=>{
 const calls=[];
 const e=()=>{const x=suspended();x.competitions[0].status={displayClock:"90'+4'",clock:5400,period:2,type:{state:'post',completed:true,name:'STATUS_FULL_TIME',detail:'FT'}};return x;};
 const bare={...normalizeAny(e(),league),minute:null};
 const fetcher=async(id,ds)=>{calls.push(`${id} ${ds}`);return {leagues:[league],events:[e()]};};
 const out=await fillFinishedMinutes('eng.1',[bare],{fetcher});
 assert.deepEqual(calls,['eng.1 20261209'],'the day the match was played is asked for once');
 assert.equal(out[0].minute,"90'+4'");assert.equal(out[0].id,bare.id,'only the clock is added to the stored match');
 assert.equal(out[0].home_team.name,bare.home_team.name);
 const again=await fillFinishedMinutes('eng.1',out,{fetcher:async()=>{throw new Error('a filled match must not be asked for again');}});
 assert.equal(again[0].minute,"90'+4'");
 const missingDay=await fillFinishedMinutes('eng.1',[bare],{fetcher:async()=>({leagues:[league],events:[]})});
 assert.equal(missingDay[0].minute,null,'a day ESPN will not return is left alone, not guessed');
});
test('a carried finished match without a clock gets one on the next run',async()=>{
 const root=await mkdtemp(join(tmpdir(),'football-minute-'));
 await mkdir(join(root,'api'),{recursive:true});
 const bare={id:'801',date:'2026-12-06T16:30Z',state:'post',status:'post',finished:true,minute:null,home_team:{name:'H'},away_team:{name:'A'}};
 await writeFile(join(root,'api/last-started.json'),JSON.stringify({source:'ESPN',leagues:[{league_id:'eng.1',league_name:'x',matches:[bare]}]}));
 const minutes=async(id,ds)=>({leagues:[{slug:id,name:id}],events:[{id:'801',date:'2026-12-06T16:30Z',name:'H vs A',competitions:[{status:{displayClock:"90'+4'",clock:5400,period:2,type:{state:'post',completed:true,name:'STATUS_FULL_TIME'}},competitors:[{homeAway:'home',score:'2',team:{displayName:'H'}},{homeAway:'away',score:'1',team:{displayName:'A'}}]}]}]});
 await update({root,now:new Date('2026-12-09T21:00:00Z'),fetcher:async()=>({league:{slug:'eng.1',name:'x'},matches:[]}),minutes});
 const e=JSON.parse(await readFile(join(root,'api/last-started.json'),'utf8')).leagues.find(x=>x.league_id==='eng.1');
 assert.equal(e.matches[0].minute,"90'+4'");assert.equal(e.matches[0].match_state,'finished');
});
test('null odds entries are dropped instead of shipped as [null]',()=>{
 const e=suspended();e.competitions[0].odds=[null];
 const m=normalizeEvent(e,league);
 assert.deepEqual(m.odds_all,[]);assert.equal(m.odds,null);
});
test('season metadata falls back to the league payload when the scoreboard omits it',async()=>{
 const l={...league,season:{year:2026,slug:'2026-27-english-premier-league'}};
 const r=await fetchMatches('eng.1',null,{now:new Date('2026-12-09T17:00:00Z'),fetcher:async()=>({leagues:[l],events:[suspended()]})});
 assert.equal(r.meta.season.year,2026);
 const plain=await fetchMatches('eng.1',null,{now:new Date('2026-12-09T17:00:00Z'),fetcher:async()=>({leagues:[league],events:[]})});
 assert.equal(plain.meta.season,null);
});
test('aggregate last_update is the newest league change, not the oldest',async()=>{
 const root=await mkdtemp(join(tmpdir(),'football-lastupdate-'));
 const empty=async id=>({league:{slug:id,name:id},matches:[]});
 await update({root,now:new Date('2026-12-09T10:00:00Z'),fetcher:empty});
 assert.equal(JSON.parse(await readFile(join(root,'api/all.json'),'utf8')).last_update,'2026-12-09T10:00:00.000Z');
 await update({root,now:new Date('2026-12-09T12:00:00Z'),fetcher:async id=>id==='eng.1'?{league:{slug:id,name:id},matches:[normalizeEvent(fixture('101'),league)]}:empty(id)});
 const all=JSON.parse(await readFile(join(root,'api/all.json'),'utf8'));
 assert.equal(all.last_update,'2026-12-09T12:00:00.000Z','the aggregate changed at the newest league change');
 assert.equal(JSON.parse(await readFile(join(root,'api/leagues/esp.1.json'),'utf8')).last_update,'2026-12-09T10:00:00.000Z','an unchanged league keeps its own timestamp');
});
test('a detail file is refetched when its stored match copy changed, skipped when unchanged',async()=>{
 const root=await mkdtemp(join(tmpdir(),'football-detail-'));
 await mkdir(join(root,'api','matches'),{recursive:true});
 const m=normalizeEvent(fixture('101'),league);
 const old={source:'ESPN',fetched_at:'2026-12-09T10:00:00.000Z',id:'101',league_id:'eng.1',state:'pre',match:{...m,status_detail:'OLD'},scoreboard_event:null,summary:{}};
 await writeFile(join(root,'api/matches/101.json'),JSON.stringify(old));
 const far=normalizeEvent({...fixture('102'),date:'2026-12-20T20:00:00Z'},league);
 await writeFile(join(root,'api/matches/102.json'),JSON.stringify({source:'ESPN',fetched_at:'2026-12-09T11:00:00.000Z',id:'102',league_id:'eng.1',state:'pre',match:far,scoreboard_event:null,summary:{kept:true}}));
 const realFetch=globalThis.fetch;let urls=[];
 globalThis.fetch=async url=>{urls.push(String(url));return {ok:true,json:async()=>({header:{}})}};
 try{
  const r=await matchDetails([m,far],new Map(),root,new Date('2026-12-09T12:00:00Z'));
  assert.equal(r.ok,1);assert.equal(r.skipped,1);
  assert.equal(urls.length,1);assert.ok(urls[0].includes('event=101'));
  assert.equal(JSON.parse(await readFile(join(root,'api/matches/101.json'),'utf8')).match.status_detail,m.status_detail);
  assert.equal(JSON.parse(await readFile(join(root,'api/matches/102.json'),'utf8')).summary.kept,true);
 } finally {globalThis.fetch=realFetch;}
});

const ev=(id,date,state,hs='0',as_='0',completed=false)=>({id,date,name:'Home '+id+' vs Away '+id,competitions:[{status:{displayClock:state==='in'?"67'":'FT',type:{state,completed}},competitors:[{homeAway:'home',score:hs,team:{displayName:'Home '+id}},{homeAway:'away',score:as_,team:{displayName:'Away '+id}}]}]});
const iso=ds=>`${ds.slice(0,4)}-${ds.slice(4,6)}-${ds.slice(6,8)}T20:00:00Z`;
test('a fixture that never kicked off is never "the last match on"',()=>{
 assert.equal(hasStarted(normalizeAny(ev('101','2026-12-09T19:00Z','pre'),league)),false);
 const post=(name,clock)=>{const e=ev('102','2026-12-09T19:00Z','post');e.competitions[0].status={displayClock:clock,type:{state:'post',completed:false,name}};return normalizeAny(e,league);};
 assert.equal(hasStarted(post('STATUS_POSTPONED',"0'")),false);
 assert.equal(hasStarted(post('STATUS_CANCELED',"0'")),false);
 assert.equal(hasStarted(post('STATUS_SUSPENDED',"33'")),true);
 assert.equal(hasStarted(normalizeAny(ev('103','2026-12-08T20:00Z','post','2','1',true),league)),true);
 assert.equal(mergeStarted([normalizeAny(ev('104','2026-12-09T19:00Z','pre'),league)],[]).length,0);
});
test('live matches come first, then newest kickoff first',()=>{
 const live=normalizeAny(ev('a','2026-12-09T18:00Z','in','1','0'),league);
 const laterDone=normalizeAny(ev('b','2026-12-09T21:00Z','post','1','0',true),league);
 const older=normalizeAny(ev('c','2026-12-07T21:00Z','post','1','0',true),league);
 assert.deepEqual(orderMatches([older,laterDone,live]).map(m=>m.id),['a','b','c']);
});
test('merge keeps the freshest status of the same event, dedupes, and caps the list',()=>{
 const live=normalizeAny(ev('901','2026-12-09T19:00Z','in','1','0'),league);
 const done=normalizeAny(ev('901','2026-12-09T19:00Z','post','2','0',true),league);
 const older=normalizeAny(ev('902','2026-12-01T19:00Z','post','0','0',true),league);
 const out=mergeStarted([done],[live,older]);
 assert.equal(out.length,2);assert.equal(out[0].id,'901');assert.equal(out[0].state,'post','a stored live match takes the status this run saw');
 const many=Array.from({length:14},(_,i)=>normalizeAny(ev('m'+i,`2026-12-0${i%9+1}T19:00Z`,'post','1','0',true),league));
 assert.equal(mergeStarted(many,[]).length,PER_LEAGUE);
});
test('history fills a league up to ten started matches and stops early',async()=>{
 const calls=[];
 const fetcher=async(id,ds)=>{calls.push(ds);const n=calls.length;
  return {leagues:[league],events:n<=5?[ev('h'+n+'a',iso(ds),'post','1','0',true),ev('h'+n+'b',iso(ds),'post','2','0',true)]:[]};};
 const r=await historyStarted('eng.1',{now:new Date('2026-12-10T12:00:00Z'),have:[],fetcher});
 assert.equal(r.matches.length,10,'ten started matches collected');
 assert.ok(calls.length<=6,`stopped once ten were found (queried ${calls.length} dates)`);
 assert.ok(r.matches.every(m=>m.state==='post'));
 for(let i=1;i<r.matches.length;i++)assert.ok(Date.parse(r.matches[i-1].date)>=Date.parse(r.matches[i].date),'newest first');
});
test('last-started snapshot: up to ten started matches per league, never a pre fixture',async()=>{
 const root=await mkdtemp(join(tmpdir(),'football-list-'));
 const live=normalizeAny(ev('201','2026-12-09T20:00Z','in','1','0'),league);
 const f1=normalizeAny(ev('202','2026-12-09T17:00Z','post','2','1',true),league);
 const f2=normalizeAny(ev('203','2026-12-06T15:00Z','post','0','0',true),league);
 const upcoming=normalizeAny(ev('204','2026-12-12T20:00Z','pre'),league);
 const single=normalizeAny(ev('301','2026-12-07T18:00Z','post','3','0',true),league);
 await update({root,now:new Date('2026-12-09T21:00:00Z'),fetcher:async id=>({league:{slug:id,name:id},matches:id==='eng.1'?[live,f1,f2,upcoming]:id==='esp.1'?[single]:[upcoming]})});
 const snap=JSON.parse(await readFile(join(root,'api/last-started.json'),'utf8'));
 const eng=snap.leagues.find(e=>e.league_id==='eng.1'),esp=snap.leagues.find(e=>e.league_id==='esp.1'),ita=snap.leagues.find(e=>e.league_id==='ita.1');
 assert.equal(eng.count,3);assert.equal(eng.matches.length,3);assert.equal(eng.live,true);assert.equal(eng.live_count,1);
 assert.deepEqual(eng.matches.map(i=>i.id),['201','202','203'],'live first, then newest kickoff');
 assert.deepEqual(eng.matches.map(i=>i.match_state),['live','finished','finished']);
 assert.equal(eng.matches[0].state,'in','ESPN state is untouched on the item');
 assert.deepEqual(Object.keys(eng.matches[0]).sort(),Object.keys(live).concat(['match_state','unverified']).sort(),'item carries exactly the feed fields plus match_state and unverified');
 assert.equal(eng.matches[0].detail_file,null);assert.equal(eng.matches[0].date,'2026-12-09T20:00Z','match fields sit on the item');assert.ok(eng.matches[0].home_team,'home_team sits on the item');assert.equal(eng.matches[0].match,undefined,'no nested match object');
 assert.equal(esp.count,1);assert.equal(esp.shortfall,9);assert.equal(esp.live,false);assert.match(esp.note,/Only 1 started match/);
 assert.equal(ita.found,false);assert.equal(ita.count,0);assert.equal(ita.live,false);
 for(const e of snap.leagues)for(const i of e.matches)assert.notEqual(i.status,'pre',`${e.league_id} returned a not-started match`);
 assert.equal(snap.total_matches,4);assert.equal(snap.live_leagues,1);
 const one=JSON.parse(await readFile(join(root,'api/last-started/eng.1.json'),'utf8'));
 assert.deepEqual(one.matches.map(i=>i.id),eng.matches.map(i=>i.id),'per-league file agrees with the aggregate');
 assert.equal(one.count,3);
});
test('a carried live match is flagged unverified; a carried finished one is not',()=>{
 const live=normalizeAny(ev('x','2026-12-09T18:00Z','in'),league);
 const done=normalizeAny(ev('y','2026-12-01T18:00Z','post','1','0',true),league);
 const entry=buildEntry({leagueId:'eng.1',leagueName:'x',matches:[live,done],observedIds:new Set(),previous:null});
 assert.equal(entry.matches[0].unverified,true);assert.equal(entry.matches[1].unverified,false);
 assert.equal(entry.live,true);assert.equal(entry.count,2);assert.equal(entry.shortfall,8);
 const seen=buildEntry({leagueId:'eng.1',leagueName:'x',matches:[live,done],observedIds:new Set(['x','y']),previous:null});
 assert.equal(seen.matches[0].unverified,false);
});
test('stored flattened items survive the next run instead of being dropped',async()=>{
 const root=await mkdtemp(join(tmpdir(),'football-keep-'));
 const f1=normalizeAny(ev('401','2026-12-08T17:00Z','post','2','1',true),league);
 const f2=normalizeAny(ev('402','2026-12-05T15:00Z','post','0','0',true),league);
 await update({root,now:new Date('2026-12-09T21:00:00Z'),fetcher:async id=>({league:{slug:id,name:id},matches:id==='eng.1'?[f1,f2]:[]})});
 const first=JSON.parse(await readFile(join(root,'api/last-started.json'),'utf8')).leagues.find(e=>e.league_id==='eng.1');
 assert.equal(first.count,2);
 // Second run sees no match today and must still carry the two stored flattened items.
 await update({root,now:new Date('2026-12-09T22:00:00Z'),fetcher:async id=>({league:{slug:id,name:id},matches:[]})});
 const second=JSON.parse(await readFile(join(root,'api/last-started.json'),'utf8')).leagues.find(e=>e.league_id==='eng.1');
 assert.equal(second.count,2,'stored flattened matches are carried, not dropped');
 assert.deepEqual(second.matches.map(i=>i.id),['401','402']);
});
test('a first run that cannot reach ESPN says so instead of claiming no match has started',async()=>{
 const root=await mkdtemp(join(tmpdir(),'football-stale-'));
 await update({root,now:new Date('2026-12-09T21:00:00Z'),fetcher:async()=>{throw new Error('offline');}});
 const e=JSON.parse(await readFile(join(root,'api/last-started.json'),'utf8')).leagues[0];
 assert.equal(e.found,false);assert.equal(e.stale,true);assert.equal(e.count,0);assert.match(e.note,/could not refresh/);
});
test('last-started routes serve the stored snapshot, 404 an unsupported league, 503 without one',async()=>{
 const time=Date.now();
 const item=id=>({id:String(id),date:'2026-12-06T16:30Z',home_team:{name:'H'},state:'finished',unverified:false});
 const snap={source:'ESPN',stale:false,total_leagues:12,total_matches:24,live_count:1,finished_count:23,stopped_count:0,live_leagues:1,empty_leagues:1,
  leagues:LEAGUE_IDS.map((id,i)=>({league_id:id,league_name:id,found:i!==0,count:i!==0?2:0,live:i===1,stale:false,matches:i!==0?[item(i),item(i+100)]:[]}))};
 const health={last_attempt:new Date(time).toISOString(),leagues:Object.fromEntries(LEAGUE_IDS.map(id=>[id,{status:'ok',last_success:new Date(time).toISOString()}]))};
 const h=createHandler(async url=>{const u=String(url);return {ok:true,json:async()=>u.endsWith('health.json')?health:u.includes('last-started/')?snap.leagues.find(e=>u.endsWith(`${e.league_id}.json`)):snap};},()=>time);
 const r=response();await h({url:'/api/last-started',method:'GET'},r);
 assert.equal(r.statusCode,200);const body=JSON.parse(r.body);
 assert.equal(body.leagues.length,12);assert.equal(body.last_check,health.last_attempt);assert.equal(body.stale,false);
 assert.equal(body.leagues.find(e=>e.league_id==='esp.1').matches.length,2);
 const one=response();await h({url:'/api/last-started/esp.1',method:'GET'},one);
 assert.equal(one.statusCode,200);assert.equal(JSON.parse(one.body).league_id,'esp.1');
 const bad=response();await h({url:'/api/last-started/not-real',method:'GET'},bad);assert.equal(bad.statusCode,404);
 const missing=createHandler(async()=>{throw new Error('offline');},()=>time);
 const m=response();await missing({url:'/api/last-started',method:'GET'},m);assert.equal(m.statusCode,503);
});
