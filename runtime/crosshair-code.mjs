// Server-side re-export. The browser and the match server share one codec.
export {
  acceptCrosshairCode, CROSSHAIR_CODE_MAX, CROSSHAIR_CODE_RE, CROSSHAIR_INFO_KEY,
  crosshairPlayerInfo, decodeCrosshair, encodeCrosshair,
} from '../web/game/crosshair-style.mjs';
