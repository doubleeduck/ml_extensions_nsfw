import {chapter, filter, isoDate, manga, normalizeText, parseError, record, string} from '../core/data.mjs';
import {requireArray, requireHtmlBody, urlWithQuery} from '../core/http.mjs';
import {recent} from '../core/recent.mjs';
import {serializedPage} from '../core/serialized_page.mjs';

const sorts = [['date_created','По дате'],['likes','По лайкам'],['views','По просмотрам'],['pages','По страницам']];
const collections = [['tags','Теги'],['authors','Авторы'],['series','Серии'],['translators','Переводчики']];
const searchAction = '7fe1df09f7c8151b600f1a3e496cdda2e7ed7f0f95';
const cards = {selector:'a[href^="/manga/"]',all:true,fields:{
  href:{attr:'href'},title:{selector:'p[title]',attr:'title'},cover:{selector:'img',attr:'src'},
  coverSet:{selector:'picture source[type="image/avif"]',attr:'srcset'},
}};
const links = path => ({selector:`a[href^="${path}"]`,all:true,text:true});
const detail = {fields:{
  title:{selector:'h1',text:true},
  description:{selector:'meta[name="description"]',attr:'content'},
  cover:{selector:'meta[property="og:image"]',attr:'content'},
  authors:links('/catalog/authors/'),tags:links('/catalog/tags/'),
  chapters:{selector:'a[href^="/read/"]',all:true,fields:{href:{attr:'href'},title:{text:true}}},
  related:cards,
}};

function routeId(value, prefix, base) {
  if (!string(value)) return null;
  let url;
  try { url = new URL(value,base); } catch { return null; }
  if (url.origin !== new URL(base).origin || !url.pathname.startsWith(prefix)) return null;
  const id = url.pathname.slice(prefix.length).replace(/\/$/u,'');
  return id && !id.includes('/') ? id : null;
}

function imageUrl(raw,base) {
  if (!string(raw)) return null;
  let url;
  try { url = new URL(raw,base); } catch { return null; }
  return url.protocol === 'https:' && !url.username && !url.password ? url : null;
}

function coverUrl(raw,base,srcSet) {
  // Use the CDN renderings supplied by the site before falling back to Next's proxy.
  const variants = (string(srcSet) ?? '').split(',').flatMap(entry => {
    const match = /^(\S+)\s+(\d+)w$/u.exec(entry.trim());
    const url = match ? imageUrl(match[1],base) : null;
    return url ? [{url,width:Number(match[2])}] : [];
  }).sort((a,b) => a.width-b.width);
  const preferred = variants.find(variant => variant.width >= 480) ?? variants.at(-1);
  if (preferred) return preferred.url.href;
  const url = imageUrl(raw,base);
  if (!url) return null;
  if (url.origin === new URL(base).origin && url.pathname === '/_next/image') {
    url.searchParams.set('w','384');
  }
  return url.href;
}

function listCards(rows,base,exclude) {
  const seen = new Set([exclude]);
  return rows.flatMap(row => {
    const id = routeId(row.href,'/manga/',base), title = string(normalizeText(row.title));
    if (!id || !title || seen.has(id)) return [];
    seen.add(id);
    return [manga({id,title,coverUrl:coverUrl(row.cover,base,row.coverSet),languageCode:'ru'})];
  });
}

function catalogPath(filters) {
  const segments = ['/catalog'];
  for (const [key] of collections) {
    const values = (filters[key] ?? []).flatMap(value => {
      const slug = value.replace(/^(include|exclude):/u,'');
      if (!/^[\p{L}\p{N}_-]+$/u.test(slug)) return [];
      return [(value.startsWith('exclude:') ? '~' : '')+encodeURIComponent(slug)];
    });
    if (values.length) segments.push(key,...new Set(values));
  }
  return segments.join('/');
}

function actionRows(body) {
  // The action response identifies its result by an RSC reference in record 0.
  const lines = body.split('\n');
  const root = lines.find(line => line.startsWith('0:'));
  try {
    const id = /^\$@([a-f0-9]+)$/iu.exec(JSON.parse(root?.slice(2) ?? '{}').a)?.[1];
    const result = id && lines.find(line => line.startsWith(id+':'));
    if (result) return requireArray(JSON.parse(result.slice(id.length+1)).data,'HentaiChan search');
  } catch {
    // Surface changed responses as a parse error rather than an empty result.
  }
  throw parseError('HentaiChan search response is missing.');
}

function readerPages(scripts,base) {
  const state = serializedPage(scripts);
  const access = record(state.values('access')[0]);
  let pages = state.values('pages').find(Array.isArray) ?? [];
  if (access.state === 'paid') {
    const previewCount = Number.isSafeInteger(access.previewPages) ? Math.max(0,access.previewPages) : 0;
    pages = pages.slice(0,previewCount);
    if (!pages.length) {
      throw Object.assign(Error('This chapter requires paid access on the source.'),{
        code:'chapter_unavailable',access:{type:'paid',availableAt:isoDate(access.freeAt),
          priceLabel:Number.isFinite(access.price) ? String(access.price) : null,message:null},
      });
    }
  }
  if (!pages.length) throw parseError('HentaiChan reader pages are empty.');
  return pages.map((page,index) => {
    // Signed page URLs must keep the original query string.
    const url = imageUrl(page.originalSrc,base) ?? imageUrl(page.src,base);
    if (!url) throw parseError('HentaiChan reader page is missing an image.');
    return {imageUrl:url.href,index};
  });
}

export default function createHentaiChan(ctx) {
  const base = new URL(ctx.baseUrl).origin;
  const request = (url,responseType='text',extra={}) => ctx.http.request({
    method:'GET',url,responseType,userAgentProfile:'browser',...extra,
  });
  const project = async (url,projection) => {
    const response = await request(url);
    return ctx.html.extract(requireHtmlBody(response,'HentaiChan'),projection);
  };
  const catalog = async (page=1,selectedFilters={}) => {
    const [sort,order] = selectedFilters.sort ?? [];
    const url = urlWithQuery(catalogPath(selectedFilters),base,{
      page,
      sort:sorts.some(([key]) => key === sort) ? sort : undefined,
      order:order === 'asc' ? 'asc' : undefined,
    });
    return listCards(await project(url,cards),base);
  };
  const titlePage = recent(id => project(urlWithQuery('/manga/'+encodeURIComponent(id),base),detail));
  async function getDetails({mangaId:id}) {
    const data = await titlePage(id), title = string(normalizeText(data.title));
    if (!title) throw parseError('HentaiChan title is missing.');
    return manga({id,title,coverUrl:coverUrl(data.cover,base),description:string(data.description),
      author:string(data.authors.map(normalizeText).filter(Boolean).join(', ')),
      tags:[...new Set(data.tags.map(normalizeText).filter(Boolean))],languageCode:'ru'});
  }
  const filterOptions = recent(async () => Promise.all(collections.map(async ([key,label]) => {
    const response = await request(urlWithQuery(`/api/meta/${key}/list`,base,{limit:100,sort:key === 'tags' ? 'popular' : undefined}),'json');
    const options = new Map();
    for (const item of requireArray(response.body?.items,'HentaiChan filter options')) {
      if (string(item.slug) && string(item.name)) options.set(item.slug,item.name);
    }
    return filter('triStateMultiSelect',key,label,[...options]);
  })));
  return {
    getLatest: ({page} = {}) => catalog(page),
    getPopular: ({page} = {}) => catalog(page,{sort:['views','desc']}),
    async getFilters() {
      return [filter('sort','sort','Сортировка',sorts),...await filterOptions('catalog')];
    },
    async search({page=1,searchTerm='',selectedFilters={}}) {
      const query = searchTerm.trim();
      if (!query) return catalog(page,selectedFilters);
      const directId = routeId(query,'/manga/',base);
      if (directId) return page === 1 ? [await getDetails({mangaId:directId})] : [];
      const response = await request(base+'/','text',{
        method:'POST',headers:{Accept:'text/x-component','Content-Type':'text/plain;charset=UTF-8',
          'Next-Action':searchAction,Origin:base},
        body:JSON.stringify([{name:query,page,limit:12}]),
      });
      return listCards(actionRows(response.body).map(row => ({
        href:`/manga/${row.slug ?? ''}`,title:row.name,cover:row.src,coverSet:row.srcSet,
      })),base);
    },
    getDetails,
    async getChapters({mangaId:id}) {
      const data = await titlePage(id), seen = new Set();
      return data.chapters.flatMap(row => {
        const id = routeId(row.href,'/read/',base);
        if (!id || seen.has(id)) return [];
        seen.add(id);
        const title = string(normalizeText(row.title));
        return [chapter({id,title:title ?? 'Читать онлайн',number:seen.size})];
      });
    },
    async getPages({chapterId:id}) {
      const scripts = await project(urlWithQuery('/read/'+encodeURIComponent(id),base),
        {selector:'script:not([src])',all:true,text:true,normalizeWhitespace:false});
      return readerPages(scripts,base);
    },
    async getRecommendations({mangaId:id,page=1}) {
      const items = page === 1 ? listCards((await titlePage(id)).related,base,id) : [];
      return {items,page,hasNextPage:false};
    },
  };
}
