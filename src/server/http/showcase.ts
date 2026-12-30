// The showcase's front door (SHOWCASE=on): a tiny page that sets this browser up and goes on to the town.
//   /showcase            a new game: this browser gets a new player
//   /, /play, /play/     the same game goes on, without the wallet and the story film
/** null = not one of these addresses (the usual pages) */
export function showcasePage(url: URL): string | null {
  const fresh = /^\/showcase\/?$/.test(url.pathname);
  if (!fresh && !(/^\/(play\/?)?$/.test(url.pathname) && url.searchParams.get('chain') !== '0')) return null;
  return `<!DOCTYPE html><meta charset="utf-8"><title>Mochi Moon</title><script>
try{${fresh ? "localStorage.removeItem('mochi.pid');localStorage.removeItem('mochi.serverName');" : ''}localStorage.setItem('mm.story.prologue.v1','1');localStorage.setItem('mochi.guildTown','1')}catch(e){}
location.replace('/play/?chain=0')</script>`;
}
