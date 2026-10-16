// Five scratched tally marks per group, then a legible worn numeral after 20.
export function roundMarkup(round){
  const n=Math.max(0,Math.min(9999,Math.floor(Number(round)||0)));
  if(n>20)return `<span class="round-number">${n}</span>`;
  return Array.from({length:Math.ceil(n/5)},(_,g)=>`<span class="round-tallies" aria-hidden="true">${Array.from({length:Math.min(5,n-g*5)},(_,i)=>`<i${i===4?' class="slash"':''}></i>`).join('')}</span>`).join('')+`<span class="sr-only">Round ${n}</span>`;
}
