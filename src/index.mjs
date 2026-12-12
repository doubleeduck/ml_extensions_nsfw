import createLibGroup from './engines/libgroup.mjs';
import createThreeHentai from './sources/threehentai.mjs';
import createNhentaiTo from './sources/nhentaito.mjs';
import createGrouple from './engines/grouple.mjs';
import createSenkuro from './engines/senkuro.mjs';
import createIMHentai from './sources/imhentai.mjs';
import createPururin from './sources/pururin.mjs';
import createChan from './engines/chan.mjs';
import createHentaiChan from './sources/hentaichan.mjs';
import createNudeMoon from './sources/nudemoon.mjs';
import createAkuma from './sources/akuma.mjs';

const factories = new Map([
  ['all.nsfw.akuma',createAkuma],
  ['all.nsfw.threehentai',createThreeHentai],
  ['all.nsfw.nhentaito',createNhentaiTo],
  ['ru.nsfw.hentailib',createLibGroup],
  ['ru.nsfw.yaoilib',createLibGroup],
  ['ru.nsfw.allhentai',createGrouple],
  ['ru.nsfw.senkognito',createSenkuro],
  ['all.nsfw.imhentai',createIMHentai],
  ['en.nsfw.imhentai',createIMHentai],
  ['ru.nsfw.imhentai',createIMHentai],
  ['all.nsfw.pururin',createPururin],
  ['ru.nsfw.hchan',createChan],
  ['ru.nsfw.hentaichan',createHentaiChan],
  ['ru.nsfw.nudemoon',createNudeMoon],
]);
export default function createSource(context) {
  const factory = factories.get(context.sourceId);
  if (!factory) throw Object.assign(Error('Source ID is not registered in this package.'),{code:'source_unavailable',phase:'factory'});
  return factory(context);
}
