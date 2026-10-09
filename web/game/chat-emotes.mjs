import {emoteLibrary,ownedTokens} from './chat-protocol.mjs';

// Only normalize the authenticated endpoint's response, not user-supplied URLs.
export const chatLibrary=rows=>emoteLibrary(rows);
export function emoteCompletion(text,caret,library) {
  if(!Number.isInteger(caret)||caret<0||caret>text.length)return null;
  const match=/(?:^|\s)(:([A-Za-z0-9_]{0,40}):?)$/.exec(text.slice(0,caret));
  if(!match)return null;
  const query=match[2].toLowerCase(),start=caret-match[1].length;
  const matches=library.filter(e=>e.name.startsWith(query)).sort((a,b)=>(a.name===query?-1:0)-(b.name===query?-1:0)||a.name.localeCompare(b.name)).slice(0,8);
  return {start,end:caret,matches};
}
export function insertEmote(text,start,end,emote) {
  if(!/^:[A-Za-z0-9_]{1,40}:$/.test(emote?.code)||start<0||end<start||end>text.length)return null;
  const code=emote.code,suffix=text.slice(end),space=/^\s/.test(suffix)?'':' ';
  const value=text.slice(0,start)+code+space+suffix;
  return value.length<=240?{value,caret:start+code.length+space.length}:null;
}
export function localChatMessage(text,channel,library) {
  return {name:'You',channel,text,emotes:ownedTokens(text,library)};
}
