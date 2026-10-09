// Shared lowercase pearl/mint identity. The splash uses these same CSS tokens
// while retaining its draggable letters and interactive period / i-dot.
export function cityWordmark(className = '') {
  if (!/^[a-z0-9 _-]*$/i.test(className)) throw Error('Invalid logo class');
  return `<span class="city-wordmark ${className}" role="img" aria-label="cod.city"><span class="city-wordmark-pearl" aria-hidden="true">cod.</span><span class="city-wordmark-mint" aria-hidden="true">city</span></span>`;
}
