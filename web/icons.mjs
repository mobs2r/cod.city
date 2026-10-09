// Original, code-native channel artwork. Labels live in the accessibility tree,
// not inside the tiles. No Nintendo/third-party application logos are copied.
const drawings = {
  multiplayer: `<g class="icon-orbit"><circle cx="80" cy="64" r="43"/><path d="M80 12v19m0 65v19M28 64h19m65 0h19"/></g><g class="icon-solid"><path d="m47 29 12 2 50 55-7 7-8-5-8 8-10-11 6-6-31-34-9 1-8-9Z"/><path d="m113 29-12 2-50 55 7 7 8-5 8 8 10-11-6-6 31-34 9 1 8-9Z"/></g><circle cx="80" cy="64" r="7"/>`,
  zombies: `<g class="icon-skull"><path d="M43 61C33 34 52 14 80 14s47 20 37 47l-7 19-14 4v22H64V84l-14-4Z"/><path class="icon-dark" d="m48 47 25 8-5 17-17-4Zm64 0-25 8 5 17 17-4ZM80 71l-8 13h16Z"/><path d="M73 90v16m14-16v16"/><path class="icon-eye" d="m54 58 12 4m28 0 12-4"/></g><path class="icon-orbit" d="m32 96 16-4m64 0 16 4"/>`,
  survival: `<path class="icon-shield" d="M80 13 119 29v33c0 29-39 49-39 49S41 91 41 62V29Z"/><path class="icon-solid" d="M84 29 58 68h21l-3 31 26-43H82Z"/><path class="icon-orbit" d="M29 34v18m-9-9h18m93 40v18m-9-9h18"/>`,
  coop: `<g class="icon-squad"><path d="M40 45c0-19 11-29 25-29s25 10 25 29v10H40Z"/><path d="M45 57c2 18 10 25 20 25s18-7 20-25M25 110V99c0-14 19-19 28-19m24 0c9 0 28 5 28 19v11"/><path d="M94 37c0-11 8-19 19-19 14 0 22 11 22 28v9h-32m1 4c2 17 8 22 16 22 9 0 17-9 17-23m-27 27c13 0 27 6 27 20v5"/><path d="M47 42h36m16 0h28M65 92v15"/></g>`,
  sd: `<path d="M18 4h26l12 12v58H8V14Z"/><path d="M32 4v16h24M17 38h29v23H17Z"/><path d="M18 24v8m8-8v8m8-8v8m8-8v8"/>`,
  cloud: `<path d="M17 47C3 47 1 28 15 25c-1-18 24-24 33-7 16-2 23 23 6 29Z"/><path d="M22 37h20m-10-9v18"/>`,
  settings: `<circle cx="32" cy="32" r="10"/><path d="m26 8 12 0 2 8 7 4 8-2 6 10-6 6 0 8 6 6-6 10-8-2-7 4-2 8H26l-2-8-7-4-8 2-6-10 6-6v-8l-6-6 6-10 8 2 7-4Z" transform="translate(0 -6) scale(1 .95)"/>`,
  rank: `<path d="m32 5 23 10v20L32 58 9 35V15Z"/><path d="m19 27 13-10 13 10m-26 9 13-10 13 10m-26 9 13-10 13 10"/>`,
};

export function icon(name, className = '') {
  if (!Object.hasOwn(drawings, name)) throw new Error(`Unknown icon: ${name}`);
  const view = ['sd'].includes(name) ? '0 0 64 80' : ['settings', 'rank', 'cloud'].includes(name) ? '0 0 64 64' : '0 0 160 128';
  return `<svg class="${className}" viewBox="${view}" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">${drawings[name]}</svg>`;
}
