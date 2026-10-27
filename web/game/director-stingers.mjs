// Canned DiRECTOR wall-PA lines. The live microphone stays in director-voice.mjs.
// A short band-pass in the voice board makes these sound like a speaker.
import { DIRECTOR_CAMPAIGN } from './director-campaign.mjs';

export function createDirectorStingers(voice) {
  let round = 0, hurried = 0, over = false;
  return {
    reset() { round = 0; hurried = 0; over = false; },
    sync(state) {
      if (!state || !voice) return;
      if (state.round < round) { round = 0; hurried = 0; over = false; }
      if (state.phase === 'over') {
        if (!over) {
          over = true;
          voice.line(state.winner === 'survivors' ? 'missionWon' : 'missionLost', { radio: true });
        }
        return;
      }
      if (state.phase === 'preparation' && state.round !== round) {
        round = state.round;
        hurried = 0;
        const ids = ['voice-round'];
        if (state.round >= 1 && state.round <= 10) ids.push('voice-' + state.round);
        if (state.round >= DIRECTOR_CAMPAIGN.rounds) ids.push('voice-final');
        voice.speak(ids, { radio: true });
      } else if (state.phase === 'assault' && state.remaining <= 10 && state.remaining > 0 && hurried !== state.round) {
        hurried = state.round;
        voice.line('hurry', { radio: true });
      }
    },
  };
}
