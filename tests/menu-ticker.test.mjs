import test from 'node:test';
import assert from 'node:assert/strict';
import {menuTickerContent,menuTickerTrackMarkup,updateMenuTicker} from '../web/menu-ticker.mjs';

test('home and multiplayer share escaped profile stats and a seamless duplicated cycle',()=>{
  const profile={name:'<player>',kills:23,wins:7,level:4};
  const content=menuTickerContent('0.1.0',profile),markup=menuTickerTrackMarkup('0.1.0',profile);
  assert.match(content, /cod.city v0.1.0/);
  assert.match(content, /&lt;player&gt; · Device Stats/);
  assert.match(content, /Kills: 23/);
  assert.match(content, /Wins: 7/);
  assert.match(content, /Rank 4/);
  assert.match(content, /Zombie Kills: 0/);
  assert.match(content, /Sodas Drank: 0/);
  assert.match(content, /Multiplayer Rank: Unranked/);
  assert.equal(markup,content+`<span aria-hidden="true" class="cod-ticker-copy">${content}</span>`);
  assert.equal((menuTickerTrackMarkup('0.1.0',profile,3).match(/Rank 4/g)||[]).length,6);
  assert.doesNotMatch(menuTickerContent('<script>',{name:'<img>',kills:'bad',wins:-3,level:Infinity}),/<script>|<img>|NaN|Infinity/);
});

test('wide ticker fills the viewport without rebuilding on every clock tick',()=>{
  let html='',writes=0;
  const track={parentElement:{clientWidth:1920},scrollWidth:1200,get innerHTML(){return html;},set innerHTML(value){html=value;writes++;}};
  const profile={name:'Player',kills:3,wins:2,level:1};
  updateMenuTicker(track,'0.1.0',profile);
  assert.equal((html.match(/Rank 1/g)||[]).length,8);
  const first=writes;updateMenuTicker(track,'0.1.0',profile);assert.equal(writes,first);
  updateMenuTicker(track,'0.1.0',{...profile,kills:4});assert.ok(writes>first);assert.match(html,/Kills: 4/);
  track.parentElement.clientWidth=390;updateMenuTicker(track,'0.1.0',profile);assert.equal((html.match(/Rank 1/g)||[]).length,2);
  assert.doesNotThrow(()=>updateMenuTicker(null,'0.1.0',profile));
});
