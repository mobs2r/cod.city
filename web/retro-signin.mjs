// Genuine transparent logo assets on legacy-styled buttons. Providers
// remain contemporary Illicit handoffs; never collect platform credentials here.
export function retroSignInMarkup() {
  return '<button class="signin-close" data-close="profile-dialog" data-sfx="back" aria-label="Back">×</button><div class="retro-signins">' +
    '<button id="steam-signin" class="retro-signin steam-signin" aria-label="Sign in with Steam through Illicit" disabled><span class="steam-brand"><small>Sign in with...</small><img src="/web/assets/signin/steam-valve-official-wordmark.svg" alt="Steam" draggable="false" width="198" height="60"></span></button>' +
    '<button id="xbox-signin" class="retro-signin live-signin" aria-label="Sign in with Xbox through Illicit, Windows Live styled" title="Xbox / Microsoft sign-in; legacy logo only" disabled><img src="/web/assets/signin/windows-live.png" alt="" draggable="false"><span><small>Sign in with...</small><b>Games for Windows <em>LIVE</em></b></span></button>' +
    '<button id="psn-signin" class="retro-signin psn-signin" aria-label="Sign in with PlayStation Network through Illicit" disabled><img src="/web/assets/signin/psn.png" alt="" draggable="false"><span><small>Sign in with...</small><b>PlayStation Network</b></span></button></div><p id="signin-feedback" class="sr-only" role="status" aria-live="polite"></p>';
}
