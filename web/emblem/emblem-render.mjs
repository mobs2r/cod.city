// Emblem to SVG. Image decals come only from the local customization catalogue.
import { shapeMarkup } from './emblem-shapes.mjs';
import { acceptEmblemArt } from '../social/emblem-art.mjs';

const assetRoute = route => typeof route === 'string' && /^\/api\/customization\/files\/[a-z0-9_-]+$/i.test(route);

export function layerMarkup(layer, index, assets, prefix) {
  if (layer.hidden) return '';
  const id = prefix + '-' + index, asset = layer.asset ? assets.find(a => a.kind === 'emblem' && a.id === layer.asset && assetRoute(a.route)) : null;
  let content;
  if (layer.asset) {
    if (!asset) return '';
    const rgb = [1, 3, 5].map(n => parseInt(layer.color.slice(n, n + 2), 16) / 255);
    const filter = layer.tint ? '<defs><filter id="' + prefix + '-tint-' + index + '" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 ' + rgb[0] + ' 0 0 0 0 ' + rgb[1] + ' 0 0 0 0 ' + rgb[2] + ' 0 0 0 1 0"/></filter></defs>' : '';
    content = filter + '<image ' + (layer.tint ? 'filter="url(#' + prefix + '-tint-' + index + ')" ' : '') + 'href="' + asset.route + '" x="-.5" y="-.5" width="1" height="1" preserveAspectRatio="xMidYMid meet"/>';
  } else content = shapeMarkup(layer.shape, id, layer.color);
  return '<g data-emblem-layer="' + index + '" opacity="' + layer.opacity + '" fill="' + layer.color + '" transform="translate(' + layer.x + ' ' + layer.y + ') rotate(' + layer.rotation + ') scale(' + layer.size + ')"><g transform="scale(' + (layer.stretchX * (layer.flipX ? -1 : 1)) + ' ' + (layer.stretchY * (layer.flipY ? -1 : 1)) + ')">' + content + '</g></g>';
}

// `emblem` must already be normalized. `prefix` keeps ids unique when several
// emblems share one page (editor, playercard, lobby).
export function renderEmblem(emblem, assets = [], prefix = 'emblem', { transparent = false } = {}) {
  const safePrefix = /^[a-z0-9_-]+$/i.test(prefix) ? prefix : 'emblem';
  const art = acceptEmblemArt(emblem?.art);
  const image = art ? '<image href="' + art + '" x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid slice"/>' : '';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="Custom player emblem"><defs><clipPath id="' + safePrefix + '-canvas"><rect width="100" height="100"/></clipPath></defs>'
    + (transparent ? '' : '<rect width="100" height="100" fill="' + emblem.background + '"/>')
    + '<g clip-path="url(#' + safePrefix + '-canvas)">' + image + emblem.layers.map((layer, i) => layerMarkup(layer, i, assets, safePrefix)).join('') + '</g></svg>';
}
