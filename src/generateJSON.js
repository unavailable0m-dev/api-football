import {filterMatches} from './filterMatches.js';
export function leagueJSON(id,name,matches,last_update,extra={}){
 return {source:'ESPN',stale:false,last_update,total_matches:matches.length,total_leagues:1,league_id:id,league_name:name,matches,...extra};
}
export function allJSON(leagues){
 const matches=filterMatches(leagues.flatMap(l=>l.matches));
 const times=leagues.map(l=>l.last_update).filter(Boolean).sort();
 // The aggregate last changed when its newest league changed. The oldest league's
 // timestamp made a freshly refreshed all.json look hours stale.
 return {source:'ESPN',stale:leagues.some(l=>l.stale),last_update:times.length===leagues.length?times.at(-1):null,total_matches:matches.length,total_leagues:leagues.length,league_id:null,league_name:null,matches};
}
